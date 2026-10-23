import { describe, expect, it } from "vitest";
import type { ModelProfile } from "../src/config.js";
import { ConversationHistory } from "../src/core/history.js";

const profile: ModelProfile = {
  model: "test",
  context_window: 1024,
  max_tokens: 128,
  max_history_tokens: 60,
  temperature: 0,
  truncate_tool_result: 50,
  truncate_command_output: 50,
};

const system = "SYS";

describe("ConversationHistory: базовое поведение", () => {
  it("начинается с системного промпта", () => {
    const h = new ConversationHistory(system, profile);
    expect(h.getMessages()).toHaveLength(1);
    expect(h.getMessages()[0]).toMatchObject({ role: "system", content: system });
  });

  it("добавляет user / assistant / tool в правильном порядке", () => {
    const h = new ConversationHistory(system, profile);
    h.addUserMessage("привет");
    h.addAssistantMessage(null, [
      { id: "c1", type: "function", function: { name: "list_files", arguments: "{}" } },
    ]);
    h.addToolResult("c1", "a.ts\nb.ts");

    expect(h.getMessages().map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"]);
  });

  it("обрезает результат инструмента по лимиту профиля", () => {
    const h = new ConversationHistory(system, profile);
    h.addUserMessage("покажи файлы");
    h.addAssistantMessage(null, [
      { id: "c1", type: "function", function: { name: "list_files", arguments: "{}" } },
    ]);
    h.addToolResult("c1", "x".repeat(200));

    const toolMessage = h.getMessages()[3];
    const content = toolMessage.content as string;
    expect(content.startsWith("x".repeat(50))).toBe(true);
    expect(content.endsWith("... [обрезано]")).toBe(true);
    expect(content.length).toBeLessThan(80);
  });

  it("сжимает огромный content у write_file в сообщении ассистента", () => {
    const h = new ConversationHistory(system, profile);
    h.addAssistantMessage(null, [
      {
        id: "c1",
        type: "function",
        function: {
          name: "write_file",
          arguments: JSON.stringify({ path: "big.ts", content: "x\n".repeat(1000) }),
        },
      },
    ]);

    const call = (h.getMessages()[1] as any).tool_calls[0];
    const args = JSON.parse(call.function.arguments);
    expect(args.content).toMatch(/^\[записано \d+ строк\]$/);
    expect(args.path).toBe("big.ts");
  });

  it("не сжимает content у write_file короче 500 символов", () => {
    const h = new ConversationHistory(system, profile);
    h.addAssistantMessage(null, [
      {
        id: "c1",
        type: "function",
        function: {
          name: "write_file",
          arguments: JSON.stringify({ path: "s.ts", content: "ok" }),
        },
      },
    ]);

    const call = (h.getMessages()[1] as any).tool_calls[0];
    expect(JSON.parse(call.function.arguments).content).toBe("ok");
  });

  it("/clear оставляет только системный промпт", () => {
    const h = new ConversationHistory(system, profile);
    h.addUserMessage("привет");
    h.addAssistantMessage("ответ", null);
    h.clear();

    expect(h.getMessages()).toHaveLength(1);
    expect(h.getMessages()[0]).toMatchObject({ role: "system", content: system });
  });
});

describe("ConversationHistory: компакция", () => {
  const longText = "x".repeat(120);

  const build = () => {
    const h = new ConversationHistory(system, profile);
    for (let i = 0; i < 4; i++) {
      h.addUserMessage(`${i}-${longText}`);
      h.addAssistantMessage(`${i}-${longText}`, null);
    }
    return h;
  };

  it("выкидывает старые обмены, когда история не влезает в бюджет профиля", () => {
    const h = build();
    const before = h.messages.length;
    const messages = h.getMessages();

    expect(messages.length).toBeLessThan(before);
    expect(h.messages.length).toBeGreaterThanOrEqual(1);
  });

  it("никогда не выкидывает системный промпт", () => {
    const h = build();
    for (let i = 0; i < 10; i++) h.getMessages();

    expect(h.messages[0]).toMatchObject({ role: "system", content: system });
  });

  it("не оставляет tool-сообщений без предшествующего assistant", () => {
    const h = new ConversationHistory(system, profile);
    h.addUserMessage("1".repeat(120));
    h.addAssistantMessage(null, [
      { id: "c1", type: "function", function: { name: "list_files", arguments: "{}" } },
    ]);
    h.addToolResult("c1", "y".repeat(120));
    h.addUserMessage("2".repeat(120));
    h.addAssistantMessage("готово", null);
    h.getMessages();

    const roles = h.messages.map((m) => m.role);
    const firstTool = roles.indexOf("tool");
    if (firstTool !== -1) expect(roles[firstTool - 1]).toBe("assistant");
  });

  it("короткая история не трогается", () => {
    const h = new ConversationHistory(system, profile);
    h.addUserMessage("привет");
    h.addAssistantMessage("ответ", null);

    expect(h.getMessages()).toHaveLength(3);
  });
});

describe("ConversationHistory: суммаризация (--summarize)", () => {
  const longText = "y".repeat(120);

  it("isOverBudget отражает бюджет профиля", () => {
    const h = new ConversationHistory(system, profile);
    expect(h.isOverBudget()).toBe(false);

    for (let i = 0; i < 4; i++) {
      h.addUserMessage(`${i}${longText}`);
      h.addAssistantMessage(`${i}${longText}`, null);
    }
    expect(h.isOverBudget()).toBe(true);
  });

  it("takeOldestExchange отдаёт самый старый обмен и убирает его из истории", () => {
    const h = new ConversationHistory(system, profile);
    h.addUserMessage("первый вопрос");
    h.addAssistantMessage("первый ответ", null);
    h.addUserMessage("второй вопрос");
    h.addAssistantMessage("второй ответ", null);

    const before = h.messages.length;
    const exchange = h.takeOldestExchange();

    expect(exchange?.map((m) => m.content)).toEqual(["первый вопрос", "первый ответ"]);
    expect(h.messages.length).toBe(before - 2);
    expect(h.messages[1]).toMatchObject({ role: "user", content: "второй вопрос" });
  });

  it("takeOldestExchange возвращает null, когда забирать нечего", () => {
    const h = new ConversationHistory(system, profile);
    h.addAssistantMessage("ответ без вопроса", null);

    expect(h.takeOldestExchange()).toBeNull();
  });

  it("резюме встаёт сразу после системного промпта", () => {
    const h = new ConversationHistory(system, profile);
    h.addUserMessage("вопрос");
    h.addAssistantMessage("ответ", null);
    h.insertSummary("• обсуждали X\n• сделали Y");

    expect(h.messages[0].role).toBe("system");
    expect(h.messages[1]).toMatchObject({ role: "user" });
    expect(String((h.messages[1] as { content: string }).content)).toContain("обсуждали X");
    expect(h.messages[2]).toMatchObject({ role: "user", content: "вопрос" });
  });

  it("пустое резюме не добавляется", () => {
    const h = new ConversationHistory(system, profile);
    h.insertSummary("   ");
    expect(h.messages).toHaveLength(1);
  });
});
