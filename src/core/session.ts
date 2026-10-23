import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions.js";

export interface SessionUsage {
  prompt: number;
  completion: number;
}

export interface SessionMeta {
  id: string;
  createdAt: number;
  updatedAt: number;
  projectPath: string;
  profile: string;
  model: string;
  /** Сколько ходов пользователя в сессии. */
  turns: number;
  usage: SessionUsage;
}

export interface SessionFile {
  meta: SessionMeta;
  messages: ChatCompletionMessageParam[];
  /** Чек-лист задачи — переживает `/resume`. */
  todos?: unknown[];
}

/** `~/.local/share/ai-assistant/sessions` (или `$XDG_DATA_HOME/...`). */
export function sessionsDir(env: Record<string, string | undefined> = process.env): string {
  const base = env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  return join(base, "ai-assistant", "sessions");
}

/** Идентификатор вида `2026-10-23_11-05_a1b2` — сортируется как строка и безопасен для файла. */
export function newSessionId(date: Date = new Date(), suffix?: string): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}-${pad(date.getMinutes())}`;
  const tail = suffix ?? Math.random().toString(16).slice(2, 6);
  return `${day}_${time}_${tail}`;
}

function sessionPath(id: string, env?: Record<string, string | undefined>): string {
  if (!/^[\w.-]+$/.test(id)) throw new Error(`Некорректный идентификатор сессии: ${id}`);
  return join(sessionsDir(env), `${id}.json`);
}

export function saveSession(
  session: SessionFile,
  env?: Record<string, string | undefined>,
): string {
  const dir = sessionsDir(env);
  mkdirSync(dir, { recursive: true });
  const path = sessionPath(session.meta.id, env);
  session.meta.updatedAt = Date.now();
  writeFileSync(path, JSON.stringify(session, null, 2), "utf-8");
  return path;
}

export function loadSession(id: string, env?: Record<string, string | undefined>): SessionFile {
  const path = sessionPath(id, env);
  if (!existsSync(path)) throw new Error(`Сессия '${id}' не найдена`);
  const parsed = JSON.parse(readFileSync(path, "utf-8")) as SessionFile;
  if (!parsed?.meta || !Array.isArray(parsed.messages)) {
    throw new Error(`Файл сессии '${id}' повреждён`);
  }
  return parsed;
}

/** Свежие сессии первыми. Битые файлы пропускаются молча — они не должны ломать `/sessions`. */
export function listSessions(limit = 20, env?: Record<string, string | undefined>): SessionMeta[] {
  const dir = sessionsDir(env);
  if (!existsSync(dir)) return [];

  const metas: SessionMeta[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf-8")) as SessionFile;
      if (parsed?.meta?.id) metas.push(parsed.meta);
    } catch {
      // битый файл — не повод падать
    }
  }

  return metas.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
}

/** Последняя сессия — для `/resume` без аргумента. */
export function latestSession(env?: Record<string, string | undefined>): SessionMeta | undefined {
  return listSessions(1, env)[0];
}
