import type { ChatCompletionMessageParam } from "openai/resources/chat/completions.js";
import type { ModelProfile } from "../config.js";
import type { ToolCall } from "./streaming.js";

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
    const msg: any = { role: "assistant" };
    if (content) msg.content = content;
    if (toolCalls && toolCalls.length > 0) {
      // Для write_file: заменяем длинный content на summary
      const compactCalls = toolCalls.map((tc) => {
        if (tc.function.name === "write_file") {
          try {
            const args = JSON.parse(tc.function.arguments);
            if (args.content && args.content.length > 500) {
              const lines = args.content.split("\n").length;
              args.content = `[записано ${lines} строк]`;
              return {
                ...tc,
                function: { ...tc.function, arguments: JSON.stringify(args) },
              };
            }
          } catch {
            /* ignore */
          }
        }
        return tc;
      });
      msg.tool_calls = compactCalls;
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

  private estimateTokens(): number {
    let total = 0;
    for (const msg of this.messages) {
      if (typeof msg.content === "string") total += msg.content.length;
      const toolCalls = (msg as any).tool_calls;
      if (toolCalls) {
        for (const tc of toolCalls) {
          total += tc.function?.arguments?.length || 0;
          total += tc.function?.name?.length || 0;
        }
      }
    }
    return Math.floor(total / 3.5);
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
