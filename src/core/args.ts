/**
 * Разбор аргументов tool_call, которые прислала модель.
 *
 * Слабые локальные модели любят висячие запятые и обрезанный JSON — поэтому
 * прежде чем отдать аргументы в инструмент, пробуем починить строку, а если
 * не вышло, возвращаем объект с полями `_raw` и `_error`, чтобы вызывающий код
 * показал модели внятную ошибку вместо исключения.
 */

// Аргументы приходят из JSON модели: форма произвольная, типизировать нечем.
type ToolArgs = Record<string, any>;

export function tryRepairJson(s: string): string {
  return s.replace(/,\s*}/g, "}").replace(/,\s*]/g, "]");
}

export function parseArguments(raw: string): ToolArgs {
  try {
    return JSON.parse(raw);
  } catch {
    try {
      return JSON.parse(tryRepairJson(raw));
    } catch {
      return { _raw: raw, _error: "invalid JSON" };
    }
  }
}
