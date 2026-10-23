/**
 * Разбор аргументов tool_call, которые прислала модель.
 *
 * Слабые локальные модели любят висячие запятые и обрезанный JSON — поэтому
 * прежде чем отдать аргументы в инструмент, пробуем починить строку, а если
 * не вышло, возвращаем объект с полями `_raw` и `_error`, чтобы вызывающий код
 * показал модели внятную ошибку вместо исключения.
 *
 * Здесь же — узкие хелперы: наружу из JSON приходит `unknown`, инструменты
 * работают с настоящими типами, поэтому приведение делается в одном месте.
 */

/** Аргументы инструмента: форма произвольная, источник — JSON модели. */
export type ToolArgs = Record<string, unknown>;

export function tryRepairJson(s: string): string {
  return s.replace(/,\s*}/g, "}").replace(/,\s*]/g, "]");
}

export function parseArguments(raw: string): ToolArgs {
  try {
    return JSON.parse(raw) as ToolArgs;
  } catch {
    try {
      return JSON.parse(tryRepairJson(raw)) as ToolArgs;
    } catch {
      return { _raw: raw, _error: "invalid JSON" };
    }
  }
}

export function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function num(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function flag(value: unknown): boolean {
  return value === true || value === "true" || value === 1;
}

export function strList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export interface TextEdit {
  old_text: string;
  new_text: string;
}

/** Нормализует `edits` из apply_patch: мусор отбрасывается, форма гарантирована. */
export function textEdits(value: unknown): TextEdit[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry): TextEdit | null => {
      if (typeof entry !== "object" || entry === null) return null;
      const record = entry as { old_text?: unknown; new_text?: unknown };
      if (typeof record.old_text !== "string" || record.old_text === "") return null;
      return {
        old_text: record.old_text,
        new_text: typeof record.new_text === "string" ? record.new_text : "",
      };
    })
    .filter((e): e is TextEdit => e !== null);
}
