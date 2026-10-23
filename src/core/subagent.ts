import { getClient, getProfile } from "./client.js";
import { parseArguments, type ToolArgs } from "./args.js";
import { errMsg } from "./errors.js";
import { ConversationHistory } from "./history.js";
import { StreamAccumulator, type TokenUsage } from "./streaming.js";
import { TOOL_REGISTRY, TOOL_SCHEMAS } from "../tools/definitions.js";
import type { ChatCompletionTool } from "openai/resources/chat/completions.js";

/**
 * Субагент — отдельный прогон модели со своей историей: он изучает вопрос и возвращает
 * только финальный отчёт. Родительский контекст не забивается промежуточными чтениями.
 *
 * Безопасность: субагенту доступны ТОЛЬКО читающие инструменты. Правки файлов и команды
 * остаются у родителя, где их подтверждает человек. Вложенность запрещена конструктивно —
 * инструмент делегирования не входит в набор субагента.
 */

const READONLY_TOOLS = [
  "read_file",
  "list_files",
  "search_files",
  "glob_files",
  "git_status",
  "git_diff",
  "git_log",
  "web_fetch",
  "web_search",
] as const;

const READONLY = new Set<string>(READONLY_TOOLS);

const MAX_OUTPUT = 4000;
const MAX_PARALLEL = 3;

export interface SubagentOptions {
  maxRounds?: number;
  timeoutMs?: number;
  /** Родительский сигнал: Ctrl+C в чате останавливает и детей. */
  signal?: AbortSignal;
}

export interface SubagentResult {
  task: string;
  ok: boolean;
  output: string;
  rounds: number;
  usage: TokenUsage;
}

const SUBAGENT_PROMPT = `Ты — субагент-исследователь внутри агента-программиста: выполняешь одну задачу, которую присылает родитель, и возвращаешь отчёт.

Правила:
1. Ты можешь только читать: read_file, list_files, search_files, glob_files, git_*, web_fetch, web_search.
2. Ничего не меняй и не запускай команды — у тебя нет таких инструментов.
3. Работай самостоятельно, не задавай вопросов.
4. В конце выдай короткий отчёт по делу: факты, пути файлов, номера строк, выводы. Без вступлений и извинений.`;

function schemasForSubagent(): ChatCompletionTool[] {
  return TOOL_SCHEMAS.filter((schema) => READONLY.has(schema.function.name));
}

/** Один субагент: свой контекст, только чтение, ограничение по раундам и времени. */
export async function runSubagent(
  task: string,
  options: SubagentOptions = {},
): Promise<SubagentResult> {
  const client = getClient();
  const profile = getProfile();
  const maxRounds = options.maxRounds ?? 8;
  const timeoutMs = options.timeoutMs ?? 120_000;

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;

  const history = new ConversationHistory(SUBAGENT_PROMPT, profile);
  // Задача идёт пользовательским сообщением: без него некоторые модели возвращают пустой ответ.
  history.addUserMessage(task);
  const schemas = schemasForSubagent();
  const usage: TokenUsage = { prompt: 0, completion: 0 };
  let rounds = 0;
  let lastText = "";

  try {
    while (rounds < maxRounds) {
      rounds++;

      const stream = await client.chat.completions.create(
        {
          model: profile.model,
          messages: history.getMessages(),
          tools: schemas.length > 0 ? schemas : undefined,
          temperature: profile.temperature,
          max_tokens: profile.max_tokens,
          stream: true,
          stream_options: { include_usage: true },
        },
        { signal },
      );

      const accumulator = new StreamAccumulator();
      for await (const chunk of stream) accumulator.processChunk(chunk);
      accumulator.finalize();

      if (accumulator.usage) {
        usage.prompt += accumulator.usage.prompt;
        usage.completion += accumulator.usage.completion;
      }
      if (accumulator.text) lastText = accumulator.text;

      const calls = accumulator.toolCalls;
      history.addAssistantMessage(accumulator.text || null, calls.length > 0 ? calls : null);
      if (calls.length === 0) break;

      for (const call of calls) {
        const args: ToolArgs = parseArguments(call.function.arguments);
        const handler = READONLY.has(call.function.name)
          ? TOOL_REGISTRY.get(call.function.name)
          : undefined;
        let result: string;

        if (!handler) {
          // Модель может вызвать что угодно — проверяем не только схемы, но и исполнение.
          result = `Ошибка: инструмент '${call.function.name}' субагенту недоступен (только чтение)`;
        } else {
          try {
            result = await handler(args);
          } catch (e) {
            result = `Ошибка ${call.function.name}: ${errMsg(e)}`;
          }
        }
        history.addToolResult(call.id, result);
      }
    }
  } catch (e) {
    return {
      task,
      ok: false,
      output: `Субагент остановлен: ${errMsg(e)}`.slice(0, MAX_OUTPUT),
      rounds,
      usage,
    };
  }

  const output = (lastText.trim() || "(субагент не дал текстового ответа)").slice(0, MAX_OUTPUT);
  return { task, ok: true, output, rounds, usage };
}

/** Несколько задач параллельно (не больше MAX_PARALLEL за раз). */
export async function runSubagents(
  tasks: string[],
  options: SubagentOptions = {},
): Promise<SubagentResult[]> {
  const batch = tasks
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, MAX_PARALLEL);
  return Promise.all(batch.map((task) => runSubagent(task, options)));
}

// ── Бюджет на сессию ──────────────────────────────────────────────────────

let _used = 0;

export function delegationsUsed(): number {
  return _used;
}

export function resetDelegations(): void {
  _used = 0;
}

/** true — бюджет исчерпан, делегировать нельзя. */
export function consumeDelegation(limit: number): boolean {
  if (_used >= limit) return true;
  _used++;
  return false;
}
