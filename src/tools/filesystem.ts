import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "fs";
import { resolve, relative, join } from "path";
import { readdirSync } from "fs";

let _workingDir = "";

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

function resolvePath(p: string): string {
  if (resolve(p) === p) return p; // absolute
  return join(_workingDir, p);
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

// ── Tool implementations ───────────────────────────────────────────────────

export function toolReadFile(path: string): string {
  const resolved = resolvePath(path);
  if (!existsSync(resolved)) return `Ошибка: файл не найден: ${path}`;
  if (!statSync(resolved).isFile()) return `Ошибка: это не файл: ${path}`;
  try {
    const content = readFileSync(resolved, "utf-8");
    const lines = content.split("\n");
    // Если последний элемент пустой (файл заканчивается на \n), не нумеруем его
    const numbered = lines.map((line, i) => `${i + 1}\t${line}`);
    return numbered.join("\n");
  } catch (e: any) {
    return `Ошибка чтения ${path}: ${e.message}`;
  }
}

export function toolWriteFile(path: string, content: string): string {
  const resolved = resolvePath(path);
  try {
    const dir = resolve(resolved, "..");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolved, content, "utf-8");
  } catch (e: any) {
    return `Ошибка записи ${path}: ${e.message}`;
  }
  return `Файл записан: ${path} (${content.length} символов)`;
}

export function toolEditFile(path: string, oldText: string, newText: string): string {
  const resolved = resolvePath(path);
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
  return `Файл отредактирован: ${path}`;
}

export function toolReplaceLines(
  path: string,
  start: number,
  end: number,
  content: string,
): string {
  const resolved = resolvePath(path);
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
  const replaced = end - start + 1;
  return `Заменено строк ${start}-${end} (${replaced} → ${newLines.length}) в ${path}`;
}

export function toolInsertLines(path: string, afterLine: number, content: string): string {
  const resolved = resolvePath(path);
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
  return `Вставлено ${newLines.length} строк после строки ${afterLine} в ${path}`;
}

export function toolListFiles(path?: string): string {
  const target = path ? resolvePath(path) : _workingDir;
  if (!existsSync(target)) return `Ошибка: директория не найдена: ${path || _workingDir}`;
  if (!statSync(target).isDirectory()) return `Ошибка: это не директория: ${path || _workingDir}`;
  const files = walkDir(target, target).sort();
  if (files.length === 0) return "(пустая директория)";
  return files.join("\n");
}
