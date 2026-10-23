import chalk from "chalk";
import { createInterface } from "readline";
import { errMsg } from "../core/errors.js";

export class UI {
  private _streaming = false;
  private _agentRunning = false;
  private _lastSigint = 0;
  private _closeReject: ((e: Error) => void) | null = null;
  private rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  // Callback для прерывания текущего хода модели
  onInterrupt: (() => void) | null = null;

  constructor() {
    // Один обработчик на весь процесс: вешать once("close") на каждый ввод нельзя,
    // иначе через десяток сообщений readline сыплет MaxListenersExceededWarning.
    this.rl.on("close", () => {
      this._closeReject?.(new Error("EOF"));
      this._closeReject = null;
    });

    // Перехватываем Ctrl+C на уровне readline — не даём ему закрыть процесс
    this.rl.on("SIGINT", () => {
      const now = Date.now();

      if (this._agentRunning) {
        // Во время работы агента — первый Ctrl+C прерывает ход
        if (this.onInterrupt) {
          this.onInterrupt();
        }
        this._lastSigint = now;
        return;
      }

      // Вне работы агента — двойной Ctrl+C за 2 секунды = выход
      if (now - this._lastSigint < 2000) {
        this.showGoodbye();
        process.exit(0);
      }
      this._lastSigint = now;
      // Первый Ctrl+C вне агента — показываем подсказку
      console.log(chalk.dim("\n  (Ctrl+C ещё раз для выхода)"));
      this.rl.prompt();
    });
  }

  setAgentRunning(running: boolean): void {
    this._agentRunning = running;
  }

  showWelcome(projectPath: string, profileName: string): void {
    console.log();
    console.log(
      chalk.cyan(
        "╭──────────────────────────────────── AI Assistant ────────────────────────────────────╮",
      ),
    );
    console.log(chalk.cyan("│") + ` Проект:  ${projectPath}`);
    console.log(chalk.cyan("│") + ` Профиль: ${profileName}`);
    console.log(
      chalk.cyan("╰──────────────────") +
        chalk.dim(" /exit — выход  /clear — очистить историю ") +
        chalk.cyan("─────────────────╯"),
    );
  }

  /** Куда и к какой модели идём — первое, что нужно видеть при проблемах с провайдером. */
  showEndpoint(baseUrl: string, model: string): void {
    console.log(chalk.cyan("│") + chalk.dim(` Endpoint: ${baseUrl}`));
    console.log(chalk.cyan("│") + chalk.dim(` Модель:   ${model}`));
  }

  showInfo(message: string): void {
    console.log(chalk.dim(`  ${message}`));
  }

  /** Подтверждение перед рискованным действием. `always` запоминается вызывающим кодом. */
  async confirm(action: string, detail: string): Promise<"yes" | "no" | "always"> {
    console.log(chalk.yellow(`  ? ${action}: ${detail}`));
    const answer = (await this.ask(chalk.bold("  Разрешить? [y]es / [n]o / [a]lways: ")))
      .trim()
      .toLowerCase();

    if (["a", "always", "всегда"].includes(answer)) return "always";
    return ["y", "yes", "да", "д", ""].includes(answer) ? "yes" : "no";
  }

  showRetry(attempt: number, delayMs: number, reason: string): void {
    console.log(
      chalk.yellow(`  ⟳ повтор ${attempt} через ${delayMs / 1000}s: ${reason.slice(0, 120)}`),
    );
  }

  showWarning(message: string): void {
    console.log(chalk.yellow(`  ${message}`));
  }

  /** Один вопрос readline. Отдельно от getUserInput, чтобы не плодить обработчики close. */
  private ask(prompt: string): Promise<string> {
    return new Promise((resolve, reject) => {
      this._closeReject = reject;
      this.rl.question(prompt, (answer) => {
        this._closeReject = null;
        resolve(answer);
      });
    });
  }

  /**
   * Строка, оканчивающаяся на `\`, продолжается на следующей — так вставляются
   * многострочные куски кода без heredoc-магии.
   */
  async getUserInput(): Promise<string> {
    console.log();
    let line = await this.ask(chalk.bold.cyan("> "));
    if (!line.trimEnd().endsWith("\\")) return line;

    let acc = line.replace(/\\\s*$/, "") + "\n";
    while (true) {
      line = await this.ask(chalk.bold.cyan("… "));
      if (line.trimEnd().endsWith("\\")) {
        acc += line.replace(/\\\s*$/, "") + "\n";
        continue;
      }
      return acc + line;
    }
  }

  // ── Стриминг ────────────────────────────────────────────────────────

  startAssistantResponse(): void {
    this._streaming = true;
    console.log();
  }

  streamText(delta: string): void {
    process.stdout.write(delta);
  }

  endAssistantResponse(): void {
    if (this._streaming) {
      console.log();
      this._streaming = false;
    }
  }

  printText(text: string): void {
    console.log();
    console.log(text);
    console.log();
  }

  // ── Tool calls ──────────────────────────────────────────────────────

  showToolCall(name: string, args: Record<string, any>): void {
    if (name === "run_command") {
      console.log(chalk.dim(`  $ ${args.command || ""}`));
    } else if (name === "write_file") {
      console.log(chalk.dim(`  Записываю ${args.path || ""}`));
    } else if (name === "read_file") {
      console.log(chalk.dim(`  Читаю ${args.path || ""}`));
    } else if (name === "edit_file") {
      console.log(chalk.dim(`  Редактирую ${args.path || ""}`));
    } else if (name === "replace_lines") {
      console.log(
        chalk.dim(`  Заменяю строки ${args.start ?? "?"}-${args.end ?? "?"} в ${args.path || ""}`),
      );
    } else if (name === "insert_lines") {
      console.log(
        chalk.dim(`  Вставляю после строки ${args.after_line ?? "?"} в ${args.path || ""}`),
      );
    } else if (name === "search_files") {
      console.log(chalk.dim(`  Ищу: ${args.pattern || ""}`));
    } else if (name === "list_files") {
      console.log(chalk.dim("  Список файлов..."));
    } else if (name === "web_search") {
      console.log(chalk.dim(`  Ищу в интернете: ${args.query || ""}`));
    } else if (name === "delegate_tasks") {
      const count = Array.isArray(args.tasks) ? args.tasks.length : 1;
      console.log(chalk.dim(`  ⇢ запускаю субагентов: ${count} (только чтение)`));
    } else if (name.startsWith("mcp_")) {
      console.log(chalk.dim(`  MCP: ${name}`));
    } else {
      console.log(chalk.dim(`  ${name}(...)`));
    }
  }

  showToolResult(name: string, result: string): void {
    if (name === "delegate_tasks") {
      for (const line of result.split("\n")) console.log(chalk.dim(`  ${line}`));
    } else if (name === "run_command") {
      const preview = result.length > 800 ? result.slice(0, 800) + "..." : result;
      for (const line of preview.split("\n")) {
        console.log(chalk.dim(`  ${line}`));
      }
    } else if (["write_file", "edit_file", "replace_lines", "insert_lines"].includes(name)) {
      const [head, ...rest] = result.split("\n");
      console.log(chalk.green("  ✓") + " " + head);
      for (const line of rest) {
        if (line.startsWith("@@")) console.log(chalk.dim(`  ${line}`));
        else if (line.startsWith("+")) console.log(chalk.green(`  ${line}`));
        else if (line.startsWith("-")) console.log(chalk.red(`  ${line}`));
        else if (line.trim()) console.log(chalk.dim(`  ${line}`));
      }
    }
  }

  // ── Служебные ───────────────────────────────────────────────────────

  showInterrupted(): void {
    console.log(chalk.yellow("\nПрервано."));
  }

  showError(error: unknown): void {
    console.log(chalk.red(`\nОшибка: ${errMsg(error)}`));
  }

  showGoodbye(): void {
    console.log(chalk.dim("\nДо свидания."));
  }

  showUsage(usage: { prompt: number; completion: number }): void {
    if (!usage.prompt && !usage.completion) return;
    const total = usage.prompt + usage.completion;
    console.log(
      chalk.dim(`  токены: вход ${usage.prompt} / выход ${usage.completion} / всего ${total}`),
    );
  }

  showHelp(): void {
    const rows: [string, string][] = [
      ["/help", "эта справка"],
      ["/model [имя]", "показать или сменить модель"],
      ["/profile [имя]", "показать или сменить профиль (light/medium/heavy)"],
      ["/todos", "чек-лист текущей задачи"],
      ["/sessions", "последние сохранённые сессии"],
      ["/resume [id]", "продолжить сессию (без id — последнюю)"],
      ["/undo", "откатить последнюю правку файла"],
      ["/usage, /cost", "токены за сессию"],
      ["/clear", "очистить историю"],
      ["/exit, /quit", "выход"],
    ];
    console.log();
    console.log(chalk.bold("  Команды:"));
    for (const [cmd, desc] of rows) {
      console.log(`    ${chalk.cyan(cmd.padEnd(16))} ${chalk.dim(desc)}`);
    }
    console.log(chalk.dim("  Многострочный ввод: строка, оканчивающаяся на \\"));
    console.log(chalk.dim("  Ctrl+C — прервать ход модели, дважды вне хода — выход"));
  }

  showTodos(text: string): void {
    console.log();
    for (const line of text.split("\n")) console.log(`  ${line}`);
  }

  showSessions(sessions: { id: string; updatedAt: number; turns: number }[]): void {
    if (sessions.length === 0) {
      console.log(chalk.dim("  Сохранённых сессий нет"));
      return;
    }
    console.log();
    console.log(chalk.bold("  Сессии (свежие сверху):"));
    for (const s of sessions) {
      const when = new Date(s.updatedAt).toLocaleString("ru-RU");
      console.log(`    ${chalk.cyan(s.id)}  ${chalk.dim(`${when}, ходов: ${s.turns}`)}`);
    }
  }

  showCleared(): void {
    console.log(chalk.dim("История очищена."));
  }

  showToolRoundsLimit(): void {
    console.log(
      chalk.yellow("\nДостигнут лимит раундов tool calls. Отправь сообщение чтобы продолжить."),
    );
  }

  showMcpStatus(connected: number, total: number): void {
    if (total > 0) {
      console.log(chalk.dim(`  MCP серверы: ${connected}/${total} подключено`));
    }
  }

  close(): void {
    this.rl.close();
  }
}
