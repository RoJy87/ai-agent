import { execFileSync } from "child_process";
import { getWorkingDir } from "./filesystem.js";
import { errMsg } from "../core/errors.js";

const MAX_LINES = 200;

/** Только чтение: ни add, ни commit, ни push — коммиты делает человек. */
function git(args: string[]): string {
  const cwd = getWorkingDir() || process.cwd();
  try {
    const out = execFileSync("git", args, {
      cwd,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 10 * 1024 * 1024,
    });
    return out.trim();
  } catch (error) {
    const e = error as { stderr?: unknown };
    const stderr = typeof e.stderr === "string" ? e.stderr.trim() : "";
    return `Ошибка git ${args.join(" ")}: ${stderr || errMsg(error)}`;
  }
}

function clip(text: string): string {
  const lines = text.split("\n");
  if (lines.length <= MAX_LINES) return text;
  return `${lines.slice(0, MAX_LINES).join("\n")}\n... (показано ${MAX_LINES} из ${lines.length} строк)`;
}

export function toolGitStatus(): string {
  const status = git(["status", "--short", "--branch"]);
  if (!status) return "Рабочее дерево чистое";
  return clip(status);
}

export function toolGitDiff(
  opts: { staged?: boolean; path?: string; stat?: boolean } = {},
): string {
  const args = ["diff", "--no-color"];
  if (opts.staged) args.push("--staged");
  if (opts.stat) args.push("--stat");
  if (opts.path) args.push("--", opts.path);

  const out = git(args);
  if (!out) return opts.staged ? "В индексе нет изменений" : "Нет незакоммиченных изменений";
  return clip(out);
}

export function toolGitLog(limit = 10): string {
  const n = Number.isFinite(limit) && limit > 0 ? Math.min(Math.floor(limit), 50) : 10;
  const out = git(["log", `-${n}`, "--oneline", "--decorate"]);
  return out || "История пуста";
}
