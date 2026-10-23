import OpenAI from "openai";
import type { ModelProfile } from "../config.js";
import { activeProfile, getConfig } from "./config.js";

let _client: OpenAI | null = null;

export function getClient(): OpenAI {
  if (!_client) {
    const { baseUrl, apiKey } = getConfig();
    _client = new OpenAI({ baseURL: baseUrl, apiKey });
  }
  return _client;
}

/** Профиль активного хода: настройки профиля + переопределение модели. */
export function getProfile(): ModelProfile {
  return activeProfile(getConfig());
}

/** Список моделей, которые отдаёт endpoint. Best-effort: сеть может быть недоступна. */
export async function listModels(timeoutMs = 3000): Promise<string[]> {
  const { baseUrl, apiKey } = getConfig();
  const resp = await fetch(`${baseUrl}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} на ${baseUrl}/models`);
  const data = (await resp.json()) as { data?: { id?: string }[] };
  return (data.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
}
