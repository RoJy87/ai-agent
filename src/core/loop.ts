import { getClient, getProfile } from "./client.js";
import { StreamAccumulator, type ToolCall } from "./streaming.js";
import { ConversationHistory } from "./history.js";
import { MCPManager } from "./mcp.js";
import { parseArguments } from "./args.js";
import { TOOL_SCHEMAS, TOOL_REGISTRY } from "../tools/definitions.js";
import { getConfig } from "./config.js";
import { UI } from "../ui/console.js";
import type { ChatCompletionTool } from "openai/resources/chat/completions.js";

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

async function executeTool(
  name: string,
  args: Record<string, any>,
  ui: UI,
  mcpManager?: MCPManager,
): Promise<string> {
  ui.showToolCall(name, args);

  if ("_error" in args) {
    const result = `Ошибка: невалидный JSON в аргументах: ${(args._raw || "").slice(0, 200)}`;
    ui.showToolResult(name, result);
    return result;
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

async function runStreamingTurn(
  history: ConversationHistory,
  ui: UI,
  allSchemas: ChatCompletionTool[],
  mcpManager?: MCPManager,
): Promise<void> {
  const client = getClient();
  const profile = getProfile();
  const { maxToolRounds } = getConfig();
  let rounds = 0;

  while (rounds < maxToolRounds) {
    rounds++;
    checkInterrupted();

    const stream = await client.chat.completions.create(
      {
        model: profile.model,
        messages: history.getMessages(),
        tools: allSchemas.length > 0 ? allSchemas : undefined,
        temperature: profile.temperature,
        max_tokens: profile.max_tokens,
        stream: true,
      },
      { signal: _abortController?.signal },
    );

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
}

async function runNonStreamingTurn(
  history: ConversationHistory,
  ui: UI,
  allSchemas: ChatCompletionTool[],
  mcpManager?: MCPManager,
): Promise<void> {
  const client = getClient();
  const profile = getProfile();
  const { maxToolRounds } = getConfig();
  let rounds = 0;

  while (rounds < maxToolRounds) {
    rounds++;
    checkInterrupted();

    const response = await client.chat.completions.create(
      {
        model: profile.model,
        messages: history.getMessages(),
        tools: allSchemas.length > 0 ? allSchemas : undefined,
        temperature: profile.temperature,
        max_tokens: profile.max_tokens,
        stream: false,
      },
      { signal: _abortController?.signal },
    );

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
}

export async function runAgentTurn(
  history: ConversationHistory,
  ui: UI,
  mcpManager?: MCPManager,
): Promise<void> {
  _abortController = new AbortController();

  try {
    const allSchemas = [...TOOL_SCHEMAS];

    if (getConfig().stream) {
      await runStreamingTurn(history, ui, allSchemas, mcpManager);
    } else {
      await runNonStreamingTurn(history, ui, allSchemas, mcpManager);
    }
  } catch (e) {
    if (e instanceof InterruptedError) {
      throw e; // Propagate to main REPL
    }
    throw e;
  } finally {
    _abortController = null;
  }
}
