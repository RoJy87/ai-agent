import { readFileSync, readdirSync, statSync } from "fs";
import { join, relative } from "path";
import { getWorkingDir, SKIP_DIRS, SKIP_EXTENSIONS } from "./filesystem.js";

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
      const relPath = relative(base, fullPath);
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

  let regex: RegExp;
  try {
    regex = new RegExp(pattern, "i");
  } catch (e: any) {
    return `Ошибка в regex: ${e.message}`;
  }

  const allFiles = walkFiles(root, root);
  const matches: string[] = [];
  const maxMatches = 100;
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
        if (matches.length >= maxMatches) break;
      }
    }
    if (matches.length >= maxMatches) break;
  }

  if (matches.length === 0) {
    return `Совпадений не найдено (просмотрено ${filesSearched} файлов)`;
  }

  let result = matches.join("\n");
  if (matches.length >= maxMatches) {
    result += `\n... (показано первые ${maxMatches} совпадений)`;
  }
  return result;
}
