import type { ChatCompletionChunk } from "openai/resources/chat/completions.js";

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface TokenUsage {
  prompt: number;
  completion: number;
}

export class StreamAccumulator {
  text = "";
  toolCalls: ToolCall[] = [];
  usage: TokenUsage | null = null;

  private _argBuffers = new Map<number, string>();
  private _tcIds = new Map<number, string>();
  private _tcNames = new Map<number, string>();

  processChunk(chunk: ChatCompletionChunk): string | null {
    // usage приходит последним чанком с пустым choices — забираем до проверки delta
    const usage = (chunk as { usage?: { prompt_tokens?: number; completion_tokens?: number } })
      .usage;
    if (usage) {
      this.usage = { prompt: usage.prompt_tokens ?? 0, completion: usage.completion_tokens ?? 0 };
    }

    const choice = chunk.choices[0];
    if (!choice?.delta) return null;

    const { delta } = choice;

    // Текстовый контент — отдаём сразу
    if (delta.content) {
      this.text += delta.content;
      return delta.content;
    }

    // Фрагменты tool_calls — аккумулируем
    if (delta.tool_calls) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index;
        if (tc.id) this._tcIds.set(idx, tc.id);
        if (tc.function?.name) this._tcNames.set(idx, tc.function.name);
        if (tc.function?.arguments) {
          const prev = this._argBuffers.get(idx) || "";
          this._argBuffers.set(idx, prev + tc.function.arguments);
        }
      }
    }

    return null;
  }

  finalize(): void {
    const indices = [...this._tcIds.keys()].sort((a, b) => a - b);
    for (const idx of indices) {
      this.toolCalls.push({
        id: this._tcIds.get(idx)!,
        type: "function",
        function: {
          name: this._tcNames.get(idx) || "",
          arguments: this._argBuffers.get(idx) || "{}",
        },
      });
    }
  }

  tryParseTextAsToolCalls(): ToolCall[] | null {
    if (this.toolCalls.length > 0) return null;
    if (!this.text) return null;

    const pattern = /\{[^{}]*"name"\s*:\s*"([^"]+)"\s*,\s*"arguments"\s*:\s*(\{[^}]*\})[^}]*\}/g;
    const results: ToolCall[] = [];
    let match;

    while ((match = pattern.exec(this.text)) !== null) {
      const name = match[1];
      const args = match[2];
      results.push({
        id: `fallback_${results.length}`,
        type: "function",
        function: { name, arguments: args },
      });
    }

    return results.length > 0 ? results : null;
  }
}
