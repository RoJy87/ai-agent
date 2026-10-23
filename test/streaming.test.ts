import { describe, expect, it } from "vitest";
import type { ChatCompletionChunk } from "openai/resources/chat/completions.js";
import { StreamAccumulator } from "../src/core/streaming.js";

/** Минимальный чанк в форме, которую отдаёт OpenAI-совместимый endpoint. */
const chunk = (delta: Record<string, unknown>): ChatCompletionChunk =>
  ({ choices: [{ delta }] }) as unknown as ChatCompletionChunk;

describe("StreamAccumulator: текст", () => {
  it("склеивает дельты и отдаёт их по одной", () => {
    const acc = new StreamAccumulator();
    const deltas = ["При", "вет", ", мир"].map((content) => acc.processChunk(chunk({ content })));

    expect(deltas).toEqual(["При", "вет", ", мир"]);
    expect(acc.text).toBe("Привет, мир");
    expect(acc.toolCalls).toHaveLength(0);
  });

  it("молчит на чанке без delta", () => {
    const acc = new StreamAccumulator();
    const empty = { choices: [] } as unknown as ChatCompletionChunk;
    expect(acc.processChunk(empty)).toBeNull();
  });
});

describe("StreamAccumulator: tool calls", () => {
  it("собирает разрезанный по чанкам tool_call", () => {
    const acc = new StreamAccumulator();

    acc.processChunk(
      chunk({
        tool_calls: [{ index: 0, id: "call_1", function: { name: "read_file", arguments: "" } }],
      }),
    );
    acc.processChunk(chunk({ tool_calls: [{ index: 0, function: { arguments: '{"path":' } }] }));
    acc.processChunk(chunk({ tool_calls: [{ index: 0, function: { arguments: '"a.ts"}' } }] }));
    acc.finalize();

    expect(acc.toolCalls).toEqual([
      {
        id: "call_1",
        type: "function",
        function: { name: "read_file", arguments: '{"path":"a.ts"}' },
      },
    ]);
  });

  it("держит несколько вызовов в порядке индексов", () => {
    const acc = new StreamAccumulator();

    acc.processChunk(
      chunk({ tool_calls: [{ index: 1, id: "call_b", function: { name: "search_files" } }] }),
    );
    acc.processChunk(
      chunk({ tool_calls: [{ index: 0, id: "call_a", function: { name: "list_files" } }] }),
    );
    acc.processChunk(chunk({ tool_calls: [{ index: 0, function: { arguments: "{}" } }] }));
    acc.finalize();

    expect(acc.toolCalls.map((tc) => tc.id)).toEqual(["call_a", "call_b"]);
    expect(acc.toolCalls[1].function.arguments).toBe("{}");
  });

  it("не теряет текст, пришедший вместе с tool_call", () => {
    const acc = new StreamAccumulator();
    acc.processChunk(chunk({ content: "Читаю файл" }));
    acc.processChunk(
      chunk({
        tool_calls: [{ index: 0, id: "c1", function: { name: "read_file", arguments: "{}" } }],
      }),
    );
    acc.finalize();

    expect(acc.text).toBe("Читаю файл");
    expect(acc.toolCalls).toHaveLength(1);
  });
});

describe("StreamAccumulator: фолбэк для слабых моделей", () => {
  it("достаёт tool_call из текста, если модель написала его как JSON", () => {
    const acc = new StreamAccumulator();
    acc.processChunk(
      chunk({
        content: 'Сейчас посмотрю. {"name": "read_file", "arguments": {"path": "package.json"}}',
      }),
    );
    acc.finalize();

    const fallback = acc.tryParseTextAsToolCalls();
    expect(fallback).toEqual([
      {
        id: "fallback_0",
        type: "function",
        function: { name: "read_file", arguments: '{"path": "package.json"}' },
      },
    ]);
  });

  it("не подменяет настоящие tool_calls фолбэком", () => {
    const acc = new StreamAccumulator();
    acc.processChunk(
      chunk({
        tool_calls: [{ index: 0, id: "c1", function: { name: "list_files", arguments: "{}" } }],
      }),
    );
    acc.processChunk(chunk({ content: '{"name": "read_file", "arguments": {}}' }));
    acc.finalize();

    expect(acc.tryParseTextAsToolCalls()).toBeNull();
  });

  it("возвращает null на обычном тексте", () => {
    const acc = new StreamAccumulator();
    acc.processChunk(chunk({ content: "Готово, всё сделал." }));
    acc.finalize();

    expect(acc.tryParseTextAsToolCalls()).toBeNull();
  });
});

describe("StreamAccumulator: usage", () => {
  it("забирает usage из финального чанка с пустым choices", () => {
    const acc = new StreamAccumulator();
    acc.processChunk(chunk({ content: "готово" }));
    acc.processChunk({
      choices: [],
      usage: { prompt_tokens: 120, completion_tokens: 34, total_tokens: 154 },
    } as unknown as ChatCompletionChunk);

    expect(acc.usage).toEqual({ prompt: 120, completion: 34 });
  });

  it("без usage остаётся null", () => {
    const acc = new StreamAccumulator();
    acc.processChunk(chunk({ content: "x" }));
    expect(acc.usage).toBeNull();
  });
});
