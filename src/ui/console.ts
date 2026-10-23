import chalk from "chalk";
import { createInterface } from "readline";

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

  showWarning(message: string): void {
    console.log(chalk.yellow(`  ${message}`));
  }

  getUserInput(): Promise<string> {
    return new Promise((resolve, reject) => {
      this._closeReject = reject;
      console.log();
      this.rl.question(chalk.bold.cyan("> "), (answer) => {
        this._closeReject = null;
        resolve(answer);
      });
    });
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
    } else if (name.startsWith("mcp_")) {
      console.log(chalk.dim(`  MCP: ${name}`));
    } else {
      console.log(chalk.dim(`  ${name}(...)`));
    }
  }

  showToolResult(name: string, result: string): void {
    if (name === "run_command") {
      const preview = result.length > 800 ? result.slice(0, 800) + "..." : result;
      for (const line of preview.split("\n")) {
        console.log(chalk.dim(`  ${line}`));
      }
    } else if (["write_file", "edit_file", "replace_lines", "insert_lines"].includes(name)) {
      console.log(chalk.green("  ✓") + " Готово");
    }
  }

  // ── Служебные ───────────────────────────────────────────────────────

  showInterrupted(): void {
    console.log(chalk.yellow("\nПрервано."));
  }

  showError(e: Error): void {
    console.log(chalk.red(`\nОшибка: ${e.message}`));
  }

  showGoodbye(): void {
    console.log(chalk.dim("\nДо свидания."));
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
