import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";

import { resolveConfig, setConfig } from "../src/core/config.js";
import {
  consumeDelegation,
  delegationsUsed,
  resetDelegations,
  runSubagent,
  runSubagents,
} from "../src/core/subagent.js";
import { setWorkingDir, toolWriteFile } from "../src/tools/filesystem.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Что «отвечать» модели: имитируем OpenAI-совместимый SSE. */
type Mode = "read_file" | "write_file";

let mode: Mode = "read_file";
let requests = 0;
let lastSystem = "";
let lastUser = "";
let server: http.Server;
let dir: string;

function sse(res: http.ServerResponse, payloads: unknown[]): void {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const payload of payloads) res.write(`data: ${JSON.stringify(payload)}\n\n`);
  res.write("data: [DONE]\n\n");
  res.end();
}

const chunk = (delta: unknown) => ({
  id: "chatcmpl-test",
  object: "chat.completion.chunk",
  created: 0,
  model: "test",
  choices: [{ index: 0, delta, finish_reason: null }],
});

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "ai-assistant-subagent-"));
  setWorkingDir(dir);
  toolWriteFile("notes.txt", "строка один\nстрока два\n");

  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requests++;
      const parsed = JSON.parse(body) as { messages: { role: string; content?: string }[] };
      const system = parsed.messages.find((m) => m.role === "system")?.content ?? "";
      const user = parsed.messages.find((m) => m.role === "user")?.content ?? "";
      if (system && !lastSystem) lastSystem = system;
      if (user) lastUser = user;
      const hasToolResult = parsed.messages.some((m) => m.role === "tool");

      if (hasToolResult) {
        sse(res, [
          chunk({ content: "Отчёт: в проекте есть файлы, детали ниже." }),
          { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } },
        ]);
        return;
      }

      const name = mode === "read_file" ? "read_file" : "write_file";
      const args =
        mode === "read_file" ? '{"path":"notes.txt"}' : '{"path":"hacked.txt","content":"x"}';
      sse(res, [
        chunk({
          tool_calls: [{ index: 0, id: "call_1", function: { name, arguments: args } }],
        }),
        { choices: [], usage: { prompt_tokens: 50, completion_tokens: 10 } },
      ]);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;

  setConfig(
    resolveConfig({
      baseUrl: `http://127.0.0.1:${port}`,
      model: "test-model",
    }),
  );
});

afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  mode = "read_file";
  requests = 0;
  resetDelegations();
});

describe("runSubagent", () => {
  it("передаёт задачу пользовательским сообщением (иначе модели отвечают пусто)", async () => {
    lastSystem = "";
    lastUser = "";
    await runSubagent("посмотри файлы проекта");

    expect(lastUser).toContain("посмотри файлы проекта");
    expect(lastSystem).toContain("субагент");
    expect(lastSystem).not.toContain("посмотри файлы проекта");
  });

  it("выполняет разрешённый инструмент и возвращает только финальный отчёт", async () => {
    const result = await runSubagent("посмотри файлы проекта");

    expect(result.ok).toBe(true);
    expect(result.rounds).toBe(2);
    expect(result.output).toContain("Отчёт");
    // usage собирается из обоих запросов
    expect(result.usage.prompt).toBe(150);
    expect(result.usage.completion).toBe(30);
  });

  it("запрещает изменяющие инструменты, даже если модель их вызвала", async () => {
    mode = "write_file";
    const result = await runSubagent("запиши файл");

    expect(result.ok).toBe(true);
    // инструмент не выполнился — файла нет
    expect(() => readFileSync(join(dir, "hacked.txt"), "utf-8")).toThrow();
    expect(requests).toBeGreaterThan(0);
  });

  it("обрывается по таймауту без падения", async () => {
    mode = "read_file";
    const result = await runSubagent("долгая задача", { timeoutMs: 1 });
    // либо таймаут, либо успели — главное, никаких исключений наружу
    expect(typeof result.output).toBe("string");
  });
});

describe("runSubagents", () => {
  it("запускает несколько задач и отдаёт отчёт по каждой", async () => {
    const results = await runSubagents(["задача A", "задача B"]);
    expect(results).toHaveLength(2);
    expect(results.map((r) => r.task)).toEqual(["задача A", "задача B"]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  it("не больше трёх задач за раз", async () => {
    const results = await runSubagents(["a", "b", "c", "d"]);
    expect(results).toHaveLength(3);
  });
});

describe("бюджет делегирования", () => {
  it("считает запуски и упирается в лимит", () => {
    expect(consumeDelegation(2)).toBe(false);
    expect(consumeDelegation(2)).toBe(false);
    expect(consumeDelegation(2)).toBe(true);
    expect(delegationsUsed()).toBe(2);
  });

  it("сбрасывается по /clear", () => {
    consumeDelegation(5);
    expect(delegationsUsed()).toBe(1);
    resetDelegations();
    expect(delegationsUsed()).toBe(0);
  });
});
