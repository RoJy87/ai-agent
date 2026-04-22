import { execSync } from "child_process";
import { resolve } from "path";

let _workingDir = "";

export function setWorkingDir(path: string): void {
  _workingDir = resolve(path);
}

// Команды которые запускают долгоживущие процессы — блокируем
const BLOCKED_PATTERNS = [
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

export function toolRunCommand(command: string, timeout: number = 60): string {
  // Проверяем на запрещённые long-running команды
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(command)) {
      return (
        `[ЗАБЛОКИРОВАНО] Команда "${command}" запускает долгоживущий процесс (dev-сервер) и вызовет таймаут.\n` +
        `Ты не можешь запускать серверы. Вместо этого:\n` +
        `- Проверь сборку: npm run build\n` +
        `- Проверь синтаксис: tsc --noEmit\n` +
        `- Скажи пользователю запустить сервер самому в отдельном терминале.`
      );
    }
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
  } catch (e: any) {
    if (e.killed || e.signal === "SIGTERM") {
      return `[ТАЙМАУТ] Команда превысила ${timeout}s: ${command}`;
    }
    const stdout = e.stdout || "";
    const stderr = e.stderr || "";
    const parts = [`[ОШИБКА] код возврата: ${e.status ?? -1}`];
    if (stdout) parts.push(stdout);
    if (stderr) parts.push(`STDERR:\n${stderr}`);
    if (!stdout && !stderr) parts.push("(нет вывода)");
    return parts.join("\n");
  }
}
