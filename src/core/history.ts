import type {
  ChatCompletionAssistantMessageParam,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions.js";
import type { ModelProfile } from "../config.js";
import type { ToolCall } from "./streaming.js";

/**
 * Длинный `content` у write_file в истории не нужен: модель уже записала файл,
 * ей достаточно знать, что запись была и сколько строк. Экономит контекст.
 */
function compactWriteFileCall(call: ToolCall): ToolCall {
  if (call.function.name !== "write_file") return call;

  try {
    const args = JSON.parse(call.function.arguments) as { content?: unknown };
    if (typeof args.content === "string" && args.content.length > 500) {
      const lines = args.content.split("\n").length;
      return {
        ...call,
        function: {
          ...call.function,
          arguments: JSON.stringify({ ...args, content: `[записано ${lines} строк]` }),
        },
      };
    }
  } catch {
    /* невалидный JSON оставляем как есть */
  }

  return call;
}

export class ConversationHistory {
  messages: ChatCompletionMessageParam[];
  private profile: ModelProfile;

  constructor(systemPrompt: string, profile: ModelProfile) {
    this.profile = profile;
    this.messages = [{ role: "system", content: systemPrompt }];
  }

  addUserMessage(content: string): void {
    this.messages.push({ role: "user", content });
  }

  addAssistantMessage(content: string | null, toolCalls: ToolCall[] | null): void {
    const msg: ChatCompletionAssistantMessageParam = { role: "assistant" };
    if (content) msg.content = content;
    if (toolCalls && toolCalls.length > 0) {
      msg.tool_calls = toolCalls.map(compactWriteFileCall);
    }
    this.messages.push(msg);
  }

  addToolResult(toolCallId: string, content: string): void {
    const maxLen = this.profile.truncate_tool_result;
    if (content.length > maxLen) {
      content = content.slice(0, maxLen) + "\n... [обрезано]";
    }
    this.messages.push({
      role: "tool",
      tool_call_id: toolCallId,
      content,
    });
  }

  /** Заменяет историю целиком — для `/resume`. Профиль остаётся текущим. */
  replaceMessages(messages: ChatCompletionMessageParam[]): void {
    if (messages.length > 0) this.messages = [...messages];
  }

  /** Смена профиля на ходу (`/profile`) — меняет лимиты усечения и обрезки. */
  setProfile(profile: ModelProfile): void {
    this.profile = profile;
  }

  getMessages(): ChatCompletionMessageParam[] {
    this.compactIfNeeded();
    return this.messages;
  }

  clear(): void {
    const system = this.messages[0];
    this.messages = [system];
  }

  /** Оценка размера истории в токенах (грубо: символы / 3.5). */
  estimateTokens(): number {
    let total = 0;
    for (const msg of this.messages) {
      if (typeof msg.content === "string") total += msg.content.length;
      if (msg.role === "assistant" && msg.tool_calls) {
        for (const call of msg.tool_calls) {
          total += call.function.name.length + call.function.arguments.length;
        }
      }
    }
    return Math.floor(total / 3.5);
  }

  /** Не влезаем в бюджет профиля? */
  isOverBudget(): boolean {
    return this.estimateTokens() > this.profile.max_history_tokens;
  }

  /**
   * Забирает самый старый обмен (user + ответы/тулы до следующего user) из истории.
   * Возвращает его сообщения — их можно отдать на суммаризацию. null, если забирать нечего.
   */
  takeOldestExchange(): ChatCompletionMessageParam[] | null {
    let start = -1;
    for (let i = 1; i < this.messages.length; i++) {
      if (this.messages[i].role === "user") {
        start = i;
        break;
      }
    }
    if (start === -1) return null;

    let end = start + 1;
    while (end < this.messages.length && this.messages[end].role !== "user") end++;

    const removed = this.messages.splice(start, end - start);
    return removed.length > 0 ? removed : null;
  }

  /** Кладёт сжатое резюме сразу после системного промпта. */
  insertSummary(text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.messages.splice(1, 0, {
      role: "user",
      content: `Краткое содержание предыдущей части диалога:\n${trimmed}`,
    });
  }

  private compactIfNeeded(): void {
    const maxTokens = this.profile.max_history_tokens;
    while (this.estimateTokens() > maxTokens && this.messages.length > 4) {
      this.removeOldestExchange();
    }
  }

  private removeOldestExchange(): void {
    // Ищем первый user message после system prompt
    let start = -1;
    for (let i = 1; i < this.messages.length; i++) {
      if (this.messages[i].role === "user") {
        start = i;
        break;
      }
    }
    if (start === -1) return;

    // Находим конец обмена: до следующего user message
    let end = start + 1;
    while (end < this.messages.length) {
      if (this.messages[end].role === "user") break;
      end++;
    }

    this.messages.splice(start, end - start);
  }
}
