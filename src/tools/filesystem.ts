import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, rmSync } from "fs";
import { isAbsolute, resolve, relative, join } from "path";
import { readdirSync } from "fs";
import { diffStat, diffSummary } from "./diff.js";

let _workingDir = "";
let _allowOutside = false;

/** Снять песочницу (--allow-outside). По умолчанию файловые инструменты работают только в проекте. */
export function setAllowOutside(value: boolean): void {
  _allowOutside = value;
}

export const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "__pycache__",
  ".venv",
  "venv",
  ".nuxt",
  "coverage",
  ".turbo",
  ".cache",
]);

export const SKIP_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".ico",
  ".webp",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".otf",
  ".zip",
  ".tar",
  ".gz",
  ".lock",
  ".map",
  ".pyc",
  ".pyo",
  ".so",
  ".dylib",
  ".dll",
  ".exe",
]);

export function setWorkingDir(path: string): void {
  _workingDir = resolve(path);
}

export function getWorkingDir(): string {
  return _workingDir;
}

/**
 * Приводит путь к абсолютному внутри рабочей директории.
 * null = путь выходит за проект и песочница включена.
 */
function resolvePath(p: string): string | null {
  const absolute = resolve(p) === p ? p : join(_workingDir || process.cwd(), p);
  if (_allowOutside) return absolute;

  const base = resolve(_workingDir || process.cwd());
  const rel = relative(base, resolve(absolute));
  if (rel.startsWith("..") || isAbsolute(rel)) return null;
  return absolute;
}

const OUTSIDE_ERROR = "Ошибка: путь вне проекта (разрешено только внутри рабочей директории)";

/** Содержимое файла или null, если файла нет. */
function readIfFile(path: string): string | null {
  try {
    return statSync(path).isFile() ? readFileSync(path, "utf-8") : null;
  } catch {
    return null;
  }
}

function shouldSkip(filePath: string): boolean {
  const parts = filePath.split("/");
  for (const part of parts) {
    if (SKIP_DIRS.has(part)) return true;
  }
  const ext = "." + filePath.split(".").pop()?.toLowerCase();
  return SKIP_EXTENSIONS.has(ext);
}

function walkDir(dir: string, base: string): string[] {
  const results: string[] = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    const relPath = relative(base, fullPath);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        results.push(...walkDir(fullPath, base));
      }
    } else if (entry.isFile()) {
      if (!shouldSkip(relPath)) {
        results.push(relPath);
      }
    }
  }
  return results;
}

// ── Откат правок (/undo) ──────────────────────────────────────────────────

interface UndoEntry {
  /** Абсолютный путь. */
  path: string;
  /** Содержимое до правки; null = файла не было. */
  prev: string | null;
}

const UNDO_LIMIT = 20;
const _undoStack: UndoEntry[] = [];

function rememberForUndo(path: string, prev: string | null): void {
  _undoStack.push({ path, prev });
  if (_undoStack.length > UNDO_LIMIT) _undoStack.shift();
}

/** Откатывает последнюю правку файла (создание = удаление файла). */
export function undoLastFileEdit(): string {
  const entry = _undoStack.pop();
  if (!entry) return "Откатывать нечего: в этой сессии файлы не менялись";

  try {
    if (entry.prev === null) {
      rmSync(entry.path, { force: true });
      return `Откат: удалён созданный файл ${entry.path}`;
    }
    writeFileSync(entry.path, entry.prev, "utf-8");
    return `Откат: восстановлено прежнее содержимое ${entry.path}`;
  } catch (e: any) {
    return `Ошибка отката ${entry.path}: ${e.message}`;
  }
}

export function undoDepth(): number {
  return _undoStack.length;
}

// ── Tool implementations ───────────────────────────────────────────────────

export function toolReadFile(path: string, offset?: number, limit?: number): string {
  const resolved = resolvePath(path);
  if (!resolved) return OUTSIDE_ERROR;
  if (!existsSync(resolved)) return `Ошибка: файл не найден: ${path}`;
  if (!statSync(resolved).isFile()) return `Ошибка: это не файл: ${path}`;

  let content: string;
  try {
    content = readFileSync(resolved, "utf-8");
  } catch (e: any) {
    return `Ошибка чтения ${path}: ${e.message}`;
  }

  const lines = content.split("\n");
  const total = lines.length;
  const start = Math.max(1, Math.floor(offset ?? 1));
  if (start > total) return `Ошибка: offset=${start} больше, чем строк в файле (${total})`;
  const end = limit && limit > 0 ? Math.min(total, start + Math.floor(limit) - 1) : total;

  // Нумеруем абсолютными номерами — модель должна видеть реальные строки файла
  const numbered = lines.slice(start - 1, end).map((line, i) => `${start + i}\t${line}`);
  const body = numbered.join("\n");

  if (start === 1 && end === total) return body;
  return `${body}\n... [строки ${start}-${end} из ${total}]`;
}

export function toolWriteFile(path: string, content: string): string {
  const resolved = resolvePath(path);
  if (!resolved) return OUTSIDE_ERROR;
  const prev = readIfFile(resolved);
  try {
    const dir = resolve(resolved, "..");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolved, content, "utf-8");
  } catch (e: any) {
    return `Ошибка записи ${path}: ${e.message}`;
  }
  rememberForUndo(resolved, prev);

  const diff = diffSummary(prev, content);
  const head = `Файл записан: ${path} (${content.length} символов, ${diffStat(prev, content)})`;
  return diff ? `${head}\n${diff}` : head;
}

export function toolEditFile(path: string, oldText: string, newText: string): string {
  const resolved = resolvePath(path);
  if (!resolved) return OUTSIDE_ERROR;
  if (!existsSync(resolved)) return `Ошибка: файл не найден: ${path}`;
  let content: string;
  try {
    content = readFileSync(resolved, "utf-8");
  } catch (e: any) {
    return `Ошибка чтения ${path}: ${e.message}`;
  }
  if (!content.includes(oldText)) return `Ошибка: текст для замены не найден в ${path}`;
  const newContent = content.replace(oldText, newText);
  try {
    writeFileSync(resolved, newContent, "utf-8");
  } catch (e: any) {
    return `Ошибка записи ${path}: ${e.message}`;
  }
  rememberForUndo(resolved, content);
  const diff = diffSummary(content, newContent);
  return diff
    ? `Файл отредактирован: ${path}\n${diff}`
    : `Файл отредактирован: ${path} (без изменений)`;
}

export function toolReplaceLines(
  path: string,
  start: number,
  end: number,
  content: string,
): string {
  const resolved = resolvePath(path);
  if (!resolved) return OUTSIDE_ERROR;
  if (!existsSync(resolved)) return `Ошибка: файл не найден: ${path}`;
  let fileContent: string;
  try {
    fileContent = readFileSync(resolved, "utf-8");
  } catch (e: any) {
    return `Ошибка чтения ${path}: ${e.message}`;
  }
  const lines = fileContent.split("\n");
  const total = lines.length;

  if (start < 1 || start > total)
    return `Ошибка: start=${start} вне диапазона (файл содержит ${total} строк)`;
  if (end < start || end > total)
    return `Ошибка: end=${end} вне диапазона (start=${start}, всего ${total} строк)`;

  const newLines = content.split("\n");
  const result = [...lines.slice(0, start - 1), ...newLines, ...lines.slice(end)];
  try {
    writeFileSync(resolved, result.join("\n"), "utf-8");
  } catch (e: any) {
    return `Ошибка записи ${path}: ${e.message}`;
  }
  rememberForUndo(resolved, fileContent);
  const replaced = end - start + 1;
  const diff = diffSummary(fileContent, result.join("\n"));
  return diff
    ? `Заменено строк ${start}-${end} (${replaced} → ${newLines.length}) в ${path}\n${diff}`
    : `Заменено строк ${start}-${end} (${replaced} → ${newLines.length}) в ${path}`;
}

export function toolInsertLines(path: string, afterLine: number, content: string): string {
  const resolved = resolvePath(path);
  if (!resolved) return OUTSIDE_ERROR;
  if (!existsSync(resolved)) return `Ошибка: файл не найден: ${path}`;
  let fileContent: string;
  try {
    fileContent = readFileSync(resolved, "utf-8");
  } catch (e: any) {
    return `Ошибка чтения ${path}: ${e.message}`;
  }
  const lines = fileContent.split("\n");
  const total = lines.length;

  if (afterLine < 0 || afterLine > total)
    return `Ошибка: after_line=${afterLine} вне диапазона (файл содержит ${total} строк, 0 = начало)`;

  const newLines = content.split("\n");
  const result = [...lines.slice(0, afterLine), ...newLines, ...lines.slice(afterLine)];
  try {
    writeFileSync(resolved, result.join("\n"), "utf-8");
  } catch (e: any) {
    return `Ошибка записи ${path}: ${e.message}`;
  }
  rememberForUndo(resolved, fileContent);
  const diff = diffSummary(fileContent, result.join("\n"));
  return diff
    ? `Вставлено ${newLines.length} строк после строки ${afterLine} в ${path}\n${diff}`
    : `Вставлено ${newLines.length} строк после строки ${afterLine} в ${path}`;
}

/**
 * Мультиханковая правка по точному тексту: все фрагменты проверяются до записи.
 * Любой промах — файл не меняется вовсе (атомарность важнее «половины применилось»).
 */
export function toolApplyPatch(
  path: string,
  edits: { old_text: string; new_text: string }[],
): string {
  const resolved = resolvePath(path);
  if (!resolved) return OUTSIDE_ERROR;
  if (!existsSync(resolved)) return `Ошибка: файл не найден: ${path}`;
  if (!Array.isArray(edits) || edits.length === 0) {
    return "Ошибка: edits должен быть непустым массивом {old_text, new_text}";
  }

  let content: string;
  try {
    content = readFileSync(resolved, "utf-8");
  } catch (e: any) {
    return `Ошибка чтения ${path}: ${e.message}`;
  }

  const before = content;
  const problems: string[] = [];

  edits.forEach((edit, i) => {
    if (typeof edit?.old_text !== "string" || edit.old_text === "") {
      problems.push(`edits[${i}]: пустой old_text`);
      return;
    }
    const occurrences = content.split(edit.old_text).length - 1;
    if (occurrences === 0) problems.push(`edits[${i}]: текст не найден`);
    else if (occurrences > 1)
      problems.push(`edits[${i}]: найден ${occurrences} раз, нужен уникальный`);
  });

  if (problems.length > 0) {
    return `Ошибка: правка не применена (файл не изменён)\n- ${problems.join("\n- ")}`;
  }

  for (const edit of edits) {
    content = content.replace(edit.old_text, edit.new_text ?? "");
  }

  try {
    writeFileSync(resolved, content, "utf-8");
  } catch (e: any) {
    return `Ошибка записи ${path}: ${e.message}`;
  }

  rememberForUndo(resolved, before);
  const diff = diffSummary(before, content);
  const head = `Применено правок: ${edits.length} в ${path} (${diffStat(before, content)})`;
  return diff ? `${head}\n${diff}` : head;
}

export function toolListFiles(path?: string): string {
  const target = path ? resolvePath(path) : resolve(_workingDir || process.cwd());
  if (!target) return OUTSIDE_ERROR;
  if (!existsSync(target)) return `Ошибка: директория не найдена: ${path || _workingDir}`;
  if (!statSync(target).isDirectory()) return `Ошибка: это не директория: ${path || _workingDir}`;
  const files = walkDir(target, target).sort();
  if (files.length === 0) return "(пустая директория)";
  return files.join("\n");
}
