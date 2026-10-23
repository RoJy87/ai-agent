import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  latestSession,
  listSessions,
  loadSession,
  newSessionId,
  saveSession,
  sessionsDir,
  type SessionFile,
} from "../src/core/session.js";

let dir: string;
let env: Record<string, string>;

const makeSession = (id: string, turns = 1): SessionFile => ({
  meta: {
    id,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    projectPath: "/tmp/project",
    profile: "medium",
    model: "test-model",
    turns,
    usage: { prompt: 10, completion: 20 },
  },
  messages: [
    { role: "system", content: "SYS" },
    { role: "user", content: "привет" },
    { role: "assistant", content: "ответ" },
  ],
});

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ai-assistant-session-"));
  env = { XDG_DATA_HOME: dir };
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("newSessionId", () => {
  it("формат: дата_время_суффикс", () => {
    const id = newSessionId(new Date(2026, 9, 23, 11, 5), "ab12");
    expect(id).toBe("2026-10-23_11-05_ab12");
  });

  it("подходит как имя файла и проходит проверку в loadSession", () => {
    const id = newSessionId();
    saveSession(makeSession(id), env);
    expect(() => loadSession(id, env)).not.toThrow();
  });

  it("некорректный идентификатор — ошибка, а не выход за пределы директории", () => {
    expect(() => loadSession("../evil", env)).toThrowError(/Некорректный идентификатор/);
  });
});

describe("save / load / list", () => {
  it("сохраняет в XDG_DATA_HOME и читает обратно", () => {
    const id = newSessionId(new Date(2026, 9, 23, 12, 0), "aaaa");
    saveSession(makeSession(id, 3), env);

    const loaded = loadSession(id, env);
    expect(loaded.meta.id).toBe(id);
    expect(loaded.meta.turns).toBe(3);
    expect(loaded.messages).toHaveLength(3);
    expect(loaded.messages[2]).toMatchObject({ role: "assistant", content: "ответ" });
  });

  it("кладёт файлы в sessions-директорию", () => {
    expect(sessionsDir(env)).toBe(join(dir, "ai-assistant", "sessions"));
    expect(readdirSync(sessionsDir(env)).some((f) => f.endsWith(".json"))).toBe(true);
  });

  it("listSessions отдаёт свежие первыми", async () => {
    const older = makeSession(newSessionId(new Date(2026, 9, 20, 9, 0), "old1"));
    saveSession(older, env);
    await new Promise((r) => setTimeout(r, 5)); // save проставляет updatedAt = сейчас

    const newer = makeSession(newSessionId(new Date(2026, 9, 21, 9, 0), "new1"));
    saveSession(newer, env);

    const list = listSessions(50, env);
    expect(list[0].id).toBe(newer.meta.id);
    expect(latestSession(env)?.id).toBe(newer.meta.id);
  });

  it("битый файл не ломает список", () => {
    writeFileSync(join(sessionsDir(env), "broken.json"), "{ не json");
    expect(() => listSessions(50, env)).not.toThrow();
  });

  it("несуществующая сессия — понятная ошибка", () => {
    expect(() => loadSession("2020-01-01_00-00_ffff", env)).toThrowError(/не найдена/);
  });

  it("пустая директория — пустой список", () => {
    expect(listSessions(10, { XDG_DATA_HOME: join(dir, "empty") })).toEqual([]);
  });
});
