import { execSync } from "child_process";
import { resolve } from "path";

let _workingDir = "";

export function setWorkingDir(path: string): void {
  _workingDir = resolve(path);
}

// Команды которые запускают долгоживущие процессы — блокируем
const BLOCKED_PATTERNS: RegExp[] = [
  /\bnpm\s+start\b/,
  /\bnpm\s+run\s+dev\b/,
  /\bnpm\s+run\s+serve\b/,
  /\byarn\s+dev\b/,
  /\byarn\s+start\b/,
  /\bvite\b(?!\s+build)/,
  /\bnext\s+dev\b/,
  /\bnuxt\s+dev\b/,
  /\bng\s+serve\b/,
  /\bflask\s+run\b/,
  /\buvicorn\b/,
  /\bgunicorn\b/,
  /\bpython\S*\s+-m\s+http\.server\b/,
  /\bnodemon\b/,
  /\bts-node-dev\b/,
  /\bserve\s+-s\b/,
];

/**
 * Команды, которые могут необратимо сломать машину. Не «опасные в теории», а те,
 * после которых обычно нечего восстанавливать. Возвращает причину или null.
 */
const DESTRUCTIVE: { re: RegExp; reason: string }[] = [
  { re: /\bmkfs(\.\w+)?\b/, reason: "форматирование файловой системы" },
  { re: /\bdd\b[^\n]*\bof=\/dev\/[sh]d/, reason: "запись образа на диск" },
  { re: />\s*\/dev\/[sh]d[a-z]/, reason: "перенаправление в блочное устройство" },
  { re: /\b(shutdown|reboot|poweroff|halt)\b/, reason: "выключение или перезагрузка машины" },
  { re: /:\s*\(\s*\)\s*\{.*\}\s*;\s*:/, reason: "fork-бомба" },
  { re: /\bchmod\s+-R\s+777\s+\/(\s|$)/, reason: "открытие прав на весь корень" },
  {
    re: /\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(sh|bash|zsh)\b/,
    reason: "скачивание скрипта сразу в shell",
  },
  {
    re: /\bgit\s+clean\s+-[a-zA-Z]*x[a-zA-Z]*f|\bgit\s+clean\s+-[a-zA-Z]*f[a-zA-Z]*x/,
    reason: "удаление неотслеживаемых файлов",
  },
];

/** Катастрофический `rm -r`: цель — корень, домашняя директория или системный каталог. */
function isCatastrophicRm(command: string): boolean {
  const ROOT_TARGETS = new Set([
    "/",
    "~",
    "$HOME",
    "/*",
    "~/*",
    "*",
    "/usr",
    "/etc",
    "/var",
    "/boot",
    "/home",
    "/lib",
    "/bin",
    "/opt",
  ]);

  for (const segment of command.split(/[;&|]+/)) {
    const tokens = segment.trim().split(/\s+/).filter(Boolean);
    const rmIndex = tokens.findIndex((t) => t === "rm" || t.endsWith("/rm"));
    if (rmIndex === -1) continue;

    const args = tokens.slice(rmIndex + 1);
    const flags = args.filter((a) => a.startsWith("-")).join("");
    if (!/[rR]/.test(flags)) continue;

    const target = args.find((a) => !a.startsWith("-"));
    if (!target) continue;

    const normalized = target.replace(/\/+$/, "") || "/";
    if (ROOT_TARGETS.has(normalized) || ROOT_TARGETS.has(target)) return true;
  }
  return false;
}

export function findDestructiveCommand(command: string): string | null {
  if (isCatastrophicRm(command)) return "рекурсивное удаление корня или домашней директории";
  for (const { re, reason } of DESTRUCTIVE) {
    if (re.test(command)) return reason;
  }
  return null;
}

export function findLongRunningCommand(command: string): string | null {
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(command)) return "долгоживущий процесс (dev-сервер) вызовет таймаут";
  }
  return null;
}

export function toolRunCommand(command: string, timeout: number = 60): string {
  const longRunning = findLongRunningCommand(command);
  if (longRunning) {
    return (
      `[ЗАБЛОКИРОВАНО] Команда "${command}" не будет выполнена: ${longRunning}.\n` +
      `Ты не можешь запускать серверы. Вместо этого:\n` +
      `- Проверь сборку: npm run build\n` +
      `- Проверь синтаксис: tsc --noEmit\n` +
      `- Скажи пользователю запустить сервер самому в отдельном терминале.`
    );
  }

  const destructive = findDestructiveCommand(command);
  if (destructive) {
    return (
      `[ЗАБЛОКИРОВАНО] Команда "${command}" не будет выполнена: ${destructive}.\n` +
      `Если это действительно нужно — пусть пользователь выполнит её сам в своём терминале.`
    );
  }

  const cwd = _workingDir || process.cwd();
  const timeoutMs = timeout * 1000;

  try {
    const output = execSync(command, {
      cwd,
      timeout: timeoutMs,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
      shell: "/bin/sh",
    });
    return `[OK]\n${output || "(нет вывода)"}`;
  } catch (error) {
    const e = error as {
      killed?: boolean;
      signal?: string;
      stdout?: string;
      stderr?: string;
      status?: number;
    };
    if (e.killed || e.signal === "SIGTERM") {
      return `[ТАЙМАУТ] Команда превысила ${timeout}s: ${command}`;
    }
    const stdout = e.stdout ?? "";
    const stderr = e.stderr ?? "";
    const parts = [`[ОШИБКА] код возврата: ${e.status ?? -1}`];
    if (stdout) parts.push(stdout);
    if (stderr) parts.push(`STDERR:\n${stderr}`);
    if (!stdout && !stderr) parts.push("(нет вывода)");
    return parts.join("\n");
  }
}
