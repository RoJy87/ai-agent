import { readFileSync, readdirSync } from "fs";
import { spawnSync } from "child_process";
import { join, relative } from "path";
import { getWorkingDir, SKIP_DIRS, SKIP_EXTENSIONS } from "./filesystem.js";
import { errMsg } from "../core/errors.js";

const MAX_RESULTS = 200;

/** ripgrep есть — уважает .gitignore и в разы быстрее ручного обхода. */
function rgAvailable(): boolean {
  return spawnSync("rg", ["--version"], { encoding: "utf-8" }).status === 0;
}

function walkFiles(dir: string, base: string): string[] {
  const results: string[] = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        results.push(...walkFiles(fullPath, base));
      }
    } else if (entry.isFile()) {
      const ext = "." + (entry.name.split(".").pop()?.toLowerCase() || "");
      if (!SKIP_EXTENSIONS.has(ext)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

function matchesGlob(filePath: string, glob: string): boolean {
  // Simple glob: *.py, *.ts, etc.
  if (glob.startsWith("*.")) {
    return filePath.endsWith(glob.slice(1));
  }
  return filePath.includes(glob);
}

export function toolSearchFiles(pattern: string, glob?: string): string {
  const root = getWorkingDir();
  if (!root) return "Ошибка: рабочая директория не установлена";
  if (rgAvailable()) return rgSearchFiles(root, pattern, glob);

  let regex: RegExp;
  try {
    regex = new RegExp(pattern, "i");
  } catch (e) {
    return `Ошибка в regex: ${errMsg(e)}`;
  }

  const allFiles = walkFiles(root, root);
  const matches: string[] = [];
  let filesSearched = 0;

  for (const filePath of allFiles.sort()) {
    const relPath = relative(root, filePath);
    if (glob && !matchesGlob(relPath, glob)) continue;

    filesSearched++;

    let content: string;
    try {
      content = readFileSync(filePath, "utf-8");
    } catch {
      continue;
    }

    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (regex.test(lines[i])) {
        matches.push(`${relPath}:${i + 1}: ${lines[i].trimEnd()}`);
        if (matches.length >= MAX_RESULTS) break;
      }
    }
    if (matches.length >= MAX_RESULTS) break;
  }

  if (matches.length === 0) {
    return `Совпадений не найдено (просмотрено ${filesSearched} файлов)`;
  }

  let result = matches.join("\n");
  if (matches.length >= MAX_RESULTS) {
    result += `\n... (показано первые ${MAX_RESULTS} совпадений)`;
  }
  return result;
}

// ── ripgrep-реализация ─────────────────────────────────────────────────────

function rgSearchFiles(root: string, pattern: string, glob?: string): string {
  const args = ["--line-number", "--no-heading", "--color", "never", "--max-columns", "400"];
  if (glob) args.push("--glob", glob);

  const result = spawnSync("rg", [...args, "--regexp", pattern, "."], {
    cwd: root,
    encoding: "utf-8",
    maxBuffer: 10 * 1024 * 1024,
  });

  if (result.error) return `Ошибка поиска: ${result.error.message}`;
  // 1 = совпадений нет, 2 = ошибка регулярки/пути
  if (result.status === 1) return "Совпадений не найдено";
  if (result.status !== 0) return `Ошибка rg: ${(result.stderr || "").trim().slice(0, 300)}`;

  const lines = result.stdout.split("\n").filter(Boolean);
  const shown = lines.slice(0, MAX_RESULTS).map((line) => line.replace(/^\.\//, ""));
  const tail =
    lines.length > MAX_RESULTS ? `\n... (показано ${MAX_RESULTS} из ${lines.length})` : "";
  return shown.join("\n") + tail;
}

/** Список файлов по glob-шаблону (node_modules/.git — мимо). */
export function toolGlobFiles(pattern: string): string {
  const root = getWorkingDir();
  if (!root) return "Ошибка: рабочая директория не установлена";
  if (!pattern) return "Ошибка: пустой pattern";

  if (rgAvailable()) {
    const result = spawnSync("rg", ["--files", "--glob", pattern], {
      cwd: root,
      encoding: "utf-8",
      maxBuffer: 10 * 1024 * 1024,
    });

    if (result.status === 0) {
      const files = result.stdout.split("\n").filter(Boolean).sort();
      if (files.length === 0) return "Файлов не найдено";
      const shown = files.slice(0, MAX_RESULTS);
      const tail = files.length > MAX_RESULTS ? `\n... (всего ${files.length})` : "";
      return shown.join("\n") + tail;
    }
    if (result.status !== 1) return `Ошибка rg: ${(result.stderr || "").trim().slice(0, 300)}`;
  }

  const matcher = globToRegExp(pattern);
  const files = walkFiles(root, root)
    .map((full) => relative(root, full))
    .filter((rel) => matcher.test(rel))
    .sort();

  if (files.length === 0) return "Файлов не найдено";
  return files.slice(0, MAX_RESULTS).join("\n");
}

/** Символы, которые надо экранировать в регулярке. */
const SPECIAL_CHARS = new Set([".", "+", "^", "$", "{", "}", "(", ")", "|", "[", "]", "\\"]);

/**
 * Простейший glob → RegExp: `*` — в пределах сегмента, `**` — любая глубина.
 * Покрывает `*.ts`, `src/*.md`, вложенные пути через `**`; фолбэк без rg.
 */
export function globToRegExp(glob: string): RegExp {
  const escape = (ch: string): string => (SPECIAL_CHARS.has(ch) ? "\\" + ch : ch);
  let out = "";

  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*" && glob[i + 1] === "*") {
      i++;
      if (glob[i + 1] === "/") {
        i++;
        out += "(?:.*/)?"; // **/ — ноль или больше сегментов
      } else {
        out += ".*";
      }
    } else if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += escape(ch);
    }
  }

  return new RegExp(`^${out}$`);
}
