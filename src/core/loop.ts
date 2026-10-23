import { getClient, getProfile } from "./client.js";
import { StreamAccumulator, type TokenUsage, type ToolCall } from "./streaming.js";
import { ConversationHistory } from "./history.js";
import { MCPManager } from "./mcp.js";
import { parseArguments } from "./args.js";
import { TOOL_SCHEMAS, TOOL_REGISTRY } from "../tools/definitions.js";
import { getConfig } from "./config.js";
import { UI } from "../ui/console.js";
import type {
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions.js";

// ── Abort mechanism for Ctrl+C ─────────────────────────────────────────────

let _abortController: AbortController | null = null;

export function interruptCurrentTurn(): void {
  if (_abortController) {
    _abortController.abort();
  }
}

class InterruptedError extends Error {
  constructor() {
    super("Interrupted");
    this.name = "InterruptedError";
  }
}

function checkInterrupted(): void {
  if (_abortController?.signal.aborted) {
    throw new InterruptedError();
  }
}

// ── Ретраи: 429/5xx/сетевые сбои — не повод ронять ход ─────────────────────

const RETRY_STATUSES = new Set([408, 409, 429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 3;

function isRetryable(e: any): boolean {
  const status = e?.status ?? e?.response?.status;
  if (typeof status === "number") return RETRY_STATUSES.has(status);
  return /connection error|timeout|ECONNRESET|ETIMEDOUT|fetch failed|socket hang up/i.test(
    String(e?.message ?? ""),
  );
}

/** Пауза, которая прерывается Ctrl+C, а не висит до конца. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const signal = _abortController?.signal;
    if (signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

async function withRetry<T>(ui: UI, fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const aborted = _abortController?.signal.aborted;
      if (aborted || attempt >= MAX_ATTEMPTS || !isRetryable(e)) throw e;

      const delay = 1000 * 2 ** (attempt - 1);
      ui.showRetry(attempt, delay, (e as Error).message);
      await sleep(delay);
      checkInterrupted();
    }
  }
}

// ── Сжатие истории (--summarize) ───────────────────────────────────────────

const SUMMARY_PROMPT =
  "Сожми приведённый фрагмент диалога агента-программиста в короткое резюме на русском: " +
  "что просил пользователь, какие решения приняты, какие файлы менялись и что осталось. " +
  "Только факты, списком, без вступлений.";

function messagesToText(messages: ChatCompletionMessageParam[]): string {
  const parts: string[] = [];
  for (const msg of messages) {
    const role = msg.role;
    const content =
      typeof (msg as { content?: unknown }).content === "string"
        ? (msg as { content: string }).content
        : "";
    const toolCalls = (msg as { tool_calls?: { function?: { name?: string } }[] }).tool_calls;
    const calls = toolCalls
      ?.map((tc) => tc.function?.name)
      .filter(Boolean)
      .join(", ");
    if (content) parts.push(`${role}: ${content}`);
    else if (calls) parts.push(`${role}: вызваны инструменты ${calls}`);
  }
  return parts.join("\n").slice(0, 12000);
}

/**
 * Пока история выходит за бюджет профиля — вынимаем старейший обмен и просим модель
 * сжать его в резюме. Резюме встаёт в начало истории, факты не теряются.
 */
async function summarizeOverflow(history: ConversationHistory, ui: UI): Promise<void> {
  if (!history.isOverBudget()) return;

  const dropped: ChatCompletionMessageParam[] = [];
  while (history.isOverBudget()) {
    const exchange = history.takeOldestExchange();
    if (!exchange) break;
    dropped.push(...exchange);
  }
  if (dropped.length === 0) return;

  const profile = getProfile();
  try {
    const response = await getClient().chat.completions.create(
      {
        model: profile.model,
        messages: [
          { role: "system", content: SUMMARY_PROMPT },
          { role: "user", content: messagesToText(dropped) },
        ],
        temperature: 0,
        max_tokens: 500,
        stream: false,
      },
      { signal: _abortController?.signal },
    );

    const summary = response.choices[0]?.message?.content ?? "";
    if (summary.trim()) {
      history.insertSummary(summary);
      ui.showInfo(`История сжата: ${dropped.length} сообщений → резюме`);
    }
  } catch (e) {
    // Сжатие — оптимизация: не смогли, значит просто потеряем старые обмены как раньше
    ui.showWarning(`Не удалось сжать историю: ${(e as Error).message}`);
  }
}

/** Некоторые прокси/бэкенды не знают stream_options — запоминаем и больше не просим. */
let _streamUsageSupported = true;

const emptyUsage = (): TokenUsage => ({ prompt: 0, completion: 0 });

const addUsage = (total: TokenUsage, part: TokenUsage | null): void => {
  if (!part) return;
  total.prompt += part.prompt;
  total.completion += part.completion;
};

/** Инструменты, которые меняют состояние машины: на них спрашиваем разрешение. */
const APPROVAL_TOOLS = new Set([
  "run_command",
  "write_file",
  "apply_patch",
  "edit_file",
  "replace_lines",
  "insert_lines",
]);

/** «always» в рамках одного запуска агента. */
const _alwaysAllowed = new Set<string>();

function approvalDetail(name: string, args: Record<string, any>): string {
  if (name === "run_command") return String(args.command ?? "");
  if (name === "apply_patch") return `${args.path ?? ""} (правок: ${args.edits?.length ?? "?"})`;
  return String(args.path ?? "");
}

async function executeTool(
  name: string,
  args: Record<string, any>,
  ui: UI,
  mcpManager?: MCPManager,
): Promise<string> {
  ui.showToolCall(name, args);

  const { dryRun, approvals } = getConfig();
  if (dryRun && name !== "read_file" && name !== "list_files" && name !== "search_files") {
    const plan = `[dry-run] ${name}: ${approvalDetail(name, args)} — не выполнено`;
    ui.showToolResult(name, plan);
    return plan;
  }

  if ("_error" in args) {
    const result = `Ошибка: невалидный JSON в аргументах: ${(args._raw || "").slice(0, 200)}`;
    ui.showToolResult(name, result);
    return result;
  }

  if (APPROVAL_TOOLS.has(name) && approvals && !_alwaysAllowed.has(name)) {
    const decision = await ui.confirm(name, approvalDetail(name, args));
    if (decision === "no") {
      const denied = `Отклонено пользователем: ${name} не выполнялся`;
      ui.showToolResult(name, denied);
      return denied;
    }
    if (decision === "always") _alwaysAllowed.add(name);
  }

  let result: string;

  // Встроенные инструменты
  const handler = TOOL_REGISTRY.get(name);
  if (handler) {
    try {
      result = await handler(args);
    } catch (e: any) {
      result = `Ошибка ${name}: ${e.message}`;
    }
  }
  // MCP-инструменты
  else if (mcpManager?.hasTool(name)) {
    try {
      result = await mcpManager.callTool(name, args);
    } catch (e: any) {
      result = `Ошибка MCP ${name}: ${e.message}`;
    }
  } else {
    result = `Ошибка: неизвестный инструмент '${name}'`;
  }

  ui.showToolResult(name, result);
  return result;
}

async function requestStream(body: Record<string, unknown>, options: { signal?: AbortSignal }) {
  const client = getClient();
  const params = { ...body, stream: true } as unknown as ChatCompletionCreateParamsStreaming;

  if (_streamUsageSupported) {
    try {
      return await client.chat.completions.create(
        { ...params, stream_options: { include_usage: true } },
        options,
      );
    } catch (e: any) {
      // бэкенд может не знать stream_options: живём без точных токенов, но не падаем
      if (options.signal?.aborted || !/stream_options|include_usage/i.test(String(e?.message))) {
        throw e;
      }
      _streamUsageSupported = false;
    }
  }

  return await client.chat.completions.create(params, options);
}

async function runStreamingTurn(
  history: ConversationHistory,
  ui: UI,
  allSchemas: ChatCompletionTool[],
  mcpManager?: MCPManager,
): Promise<TokenUsage> {
  const profile = getProfile();
  const { maxToolRounds } = getConfig();
  const usage = emptyUsage();
  let rounds = 0;

  while (rounds < maxToolRounds) {
    rounds++;
    checkInterrupted();
    if (getConfig().summarize) await summarizeOverflow(history, ui);

    const body = {
      model: profile.model,
      messages: history.getMessages(),
      tools: allSchemas.length > 0 ? allSchemas : undefined,
      temperature: profile.temperature,
      max_tokens: profile.max_tokens,
    };
    const options = { signal: _abortController?.signal };

    const stream = await withRetry(ui, () => requestStream(body, options));

    const accumulator = new StreamAccumulator();
    ui.startAssistantResponse();

    for await (const chunk of stream) {
      checkInterrupted();
      const textDelta = accumulator.processChunk(chunk);
      if (textDelta) ui.streamText(textDelta);
    }

    // Прерывание рвёт соединение, и итератор может просто закончиться —
    // без этой проверки ход завершился бы молча, без "Прервано." в консоли.
    checkInterrupted();

    accumulator.finalize();
    addUsage(usage, accumulator.usage);
    ui.endAssistantResponse();

    // Fallback для слабых моделей
    if (accumulator.toolCalls.length === 0) {
      const fallback = accumulator.tryParseTextAsToolCalls();
      if (fallback) accumulator.toolCalls = fallback;
    }

    history.addAssistantMessage(
      accumulator.text || null,
      accumulator.toolCalls.length > 0 ? accumulator.toolCalls : null,
    );

    if (accumulator.toolCalls.length === 0) break;

    for (const tc of accumulator.toolCalls) {
      checkInterrupted();
      const name = tc.function.name;
      const args = parseArguments(tc.function.arguments);
      const result = await executeTool(name, args, ui, mcpManager);
      history.addToolResult(tc.id, result);
    }
  }

  if (rounds >= maxToolRounds) {
    ui.showToolRoundsLimit();
  }

  return usage;
}

async function runNonStreamingTurn(
  history: ConversationHistory,
  ui: UI,
  allSchemas: ChatCompletionTool[],
  mcpManager?: MCPManager,
): Promise<TokenUsage> {
  const client = getClient();
  const profile = getProfile();
  const { maxToolRounds } = getConfig();
  const usage = emptyUsage();
  let rounds = 0;

  while (rounds < maxToolRounds) {
    rounds++;
    checkInterrupted();
    if (getConfig().summarize) await summarizeOverflow(history, ui);

    const response = await withRetry(ui, () =>
      client.chat.completions.create(
        {
          model: profile.model,
          messages: history.getMessages(),
          tools: allSchemas.length > 0 ? allSchemas : undefined,
          temperature: profile.temperature,
          max_tokens: profile.max_tokens,
          stream: false,
        },
        { signal: _abortController?.signal },
      ),
    );

    if (response.usage) {
      addUsage(usage, {
        prompt: response.usage.prompt_tokens ?? 0,
        completion: response.usage.completion_tokens ?? 0,
      });
    }

    const message = response.choices[0].message;
    const text = message.content || "";
    const rawToolCalls = message.tool_calls || [];

    if (text) ui.printText(text);

    const toolCalls: ToolCall[] = rawToolCalls.map((tc) => ({
      id: tc.id,
      type: "function" as const,
      function: {
        name: tc.function.name,
        arguments: tc.function.arguments,
      },
    }));

    history.addAssistantMessage(text || null, toolCalls.length > 0 ? toolCalls : null);

    if (toolCalls.length === 0) break;

    for (const tc of toolCalls) {
      const name = tc.function.name;
      const args = parseArguments(tc.function.arguments);
      const result = await executeTool(name, args, ui, mcpManager);
      history.addToolResult(tc.id, result);
    }
  }

  if (rounds >= maxToolRounds) {
    ui.showToolRoundsLimit();
  }

  return usage;
}

export async function runAgentTurn(
  history: ConversationHistory,
  ui: UI,
  mcpManager?: MCPManager,
): Promise<TokenUsage> {
  _abortController = new AbortController();

  try {
    const allSchemas = [...TOOL_SCHEMAS];

    const usage = getConfig().stream
      ? await runStreamingTurn(history, ui, allSchemas, mcpManager)
      : await runNonStreamingTurn(history, ui, allSchemas, mcpManager);

    ui.showUsage(usage);
    return usage;
  } catch (e) {
    if (e instanceof InterruptedError) {
      throw e; // Propagate to main REPL
    }
    throw e;
  } finally {
    _abortController = null;
  }
}
