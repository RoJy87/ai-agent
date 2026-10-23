#!/usr/bin/env node

/**
 * AI Assistant — интерактивный агентный ассистент для программирования.
 *
 * Запуск:
 *   ai                                  # в текущей папке, дефолтный конфиг
 *   ai --path ~/projects/app            # в контексте проекта
 *   ai --profile light                  # профиль модели
 *   ai --model qwen2.5-coder-32b        # модель поверх профиля
 *   ai --base-url http://localhost:11434/v1   # Ollama вместо LM Studio
 */

import { resolve } from "path";
import { existsSync, mkdirSync } from "fs";
import { Command } from "commander";

import { getClient, getProfile, listModels } from "./core/client.js";
import { resolveConfig, activeProfile, setConfig, getConfig } from "./core/config.js";
import { errMsg } from "./core/errors.js";
import { ConversationHistory } from "./core/history.js";
import { runAgentTurn, interruptCurrentTurn } from "./core/loop.js";
import { MCPManager } from "./core/mcp.js";
import {
  latestSession,
  listSessions,
  loadSession,
  newSessionId,
  saveSession,
  type SessionFile,
} from "./core/session.js";
import { loadPlugins, pluginRegistry } from "./core/plugins.js";
import { resetDelegations } from "./core/subagent.js";
import { getTodoList } from "./core/todo.js";
import { buildSystemPrompt } from "./prompts/system.js";
import {
  setAllowOutside,
  setWorkingDir as fsSetWorkingDir,
  undoLastFileEdit,
} from "./tools/filesystem.js";
import { setWorkingDir as termSetWorkingDir } from "./tools/terminal.js";
import { registerTools } from "./tools/definitions.js";
import { UI } from "./ui/console.js";

interface CliOptions {
  path?: string;
  profile?: string;
  model?: string;
  baseUrl?: string;
  config?: string;
  maxRounds?: number;
  /** commander выставляет false для --no-mcp / --no-plugins */
  mcp?: boolean;
  plugins?: boolean;
  yolo?: boolean;
  dryRun?: boolean;
  allowOutside?: boolean;
  summarize?: boolean;
  subagents?: boolean;
}

const program = new Command();

program
  .name("ai-assistant")
  .description("Интерактивный ассистент-программист на локальных и облачных LLM")
  .option("-p, --path <path>", "Директория проекта")
  .option("--profile <name>", "Профиль модели: light / medium / heavy")
  .option("-m, --model <name>", "Имя модели (переопределяет профиль)")
  .option("-u, --base-url <url>", "OpenAI-совместимый endpoint (LM Studio, Ollama, облако)")
  .option("-c, --config <path>", "Путь к файлу конфига")
  .option("--max-rounds <n>", "Лимит раундов tool calls", (v) => Number.parseInt(v, 10))
  .option("--no-mcp", "Не поднимать MCP-серверы")
  .option("--no-plugins", "Не загружать внешние плагины")
  .option("--no-subagents", "Запретить делегирование задач субагентам")
  .option("--yolo", "Не спрашивать подтверждений перед командами и правками")
  .option("--dry-run", "Показать план инструментов, ничего не выполняя")
  .option("--allow-outside", "Разрешить файловые операции вне директории проекта")
  .option("--summarize", "Сжимать старую часть истории моделью вместо обрезки")
  .action(async (opts: CliOptions) => {
    // ── Конфиг: дефолты < файл < env < флаги ──────────────────────────
    let config;
    try {
      config = resolveConfig({
        baseUrl: opts.baseUrl,
        profile: opts.profile,
        model: opts.model,
        configPath: opts.config,
        maxToolRounds: opts.maxRounds,
        noMcp: opts.mcp === false,
        noPlugins: opts.plugins === false,
        noSubagents: opts.subagents === false,
        yolo: opts.yolo === true,
        dryRun: opts.dryRun === true,
        allowOutside: opts.allowOutside === true,
        summarize: opts.summarize === true,
      });
    } catch (e) {
      console.error(`Ошибка конфига: ${errMsg(e)}`);
      process.exit(1);
    }
    setConfig(config);

    // Рабочая директория
    const projectPath = resolve(opts.path || process.cwd());
    if (!existsSync(projectPath)) {
      mkdirSync(projectPath, { recursive: true });
    }

    fsSetWorkingDir(projectPath);
    setAllowOutside(config.allowOutside);
    termSetWorkingDir(projectPath);

    const ui = new UI();
    ui.showWelcome(projectPath, config.profile);
    ui.showEndpoint(config.baseUrl, getProfile().model);
    if (config.dryRun) ui.showWarning("Режим --dry-run: инструменты не выполняются");
    if (!config.approvals) ui.showWarning("Режим --yolo: подтверждения отключены");

    // Модель: сверяем с тем, что реально отдаёт endpoint (best-effort)
    const available = await probeModels(config.model);
    if (available.length > 0) {
      const current = getProfile().model;
      if (!config.model && !available.includes(current)) {
        config.model = available[0];
        ui.showInfo(
          `Модель профиля '${current}' не найдена, беру первую доступную: ${available[0]}`,
        );
      } else if (config.model && !available.includes(config.model)) {
        ui.showWarning(
          `Модели '${config.model}' нет на endpoint. Доступны: ${available.join(", ")}`,
        );
      }
    }

    // MCP серверы
    const mcpManager = new MCPManager();
    if (config.mcpServers.length > 0) {
      console.log();
      await mcpManager.startServers(config.mcpServers);

      const mcpSchemas = await mcpManager.getToolSchemas();
      if (mcpSchemas.length > 0) {
        registerTools(mcpSchemas, (name, args) => mcpManager.callTool(name, args));
      }

      ui.showMcpStatus(mcpManager.connectedCount, config.mcpServers.length);
    }

    const externalToolNames: string[] =
      mcpManager.connectedCount > 0 ? mcpManager.getToolNames() : [];

    // Плагины: код чужой, поэтому спрашиваем разрешение один раз на файл
    if (config.pluginsDir) {
      const loaded = await loadPlugins({
        dir: config.pluginsDir,
        approve: async (file, path) => {
          ui.showInfo(`Плагин: ${file} → ${path}`);
          return ui.confirm("plugin", `${file} (код будет исполняться в процессе агента)`);
        },
      });

      if (loaded.plugins.length > 0) {
        const registry = pluginRegistry(loaded.plugins);
        registerTools(registry.schemas, registry.run);
        externalToolNames.push(...registry.schemas.map((s) => s.function.name));
        ui.showInfo(
          `Плагины: ${loaded.plugins.map((p) => `${p.name} (${p.tools.length} тулов)`).join(", ")}`,
        );
      }
      for (const skipped of loaded.skipped) ui.showInfo(`Плагин пропущен: ${skipped}`);
      for (const error of loaded.errors) ui.showWarning(`Плагин не загружен — ${error}`);
    }

    // Системный промпт и история
    const systemPrompt = buildSystemPrompt(
      projectPath,
      externalToolNames.length > 0 ? externalToolNames : undefined,
    );
    const history = new ConversationHistory(systemPrompt, activeProfile(getConfig()));

    // ── Сессия: автосейв и /resume ────────────────────────────────────
    const session: SessionFile = {
      meta: {
        id: newSessionId(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        projectPath,
        profile: config.profile,
        model: getProfile().model,
        turns: 0,
        usage: { prompt: 0, completion: 0 },
      },
      messages: [],
    };

    const persist = () => {
      session.messages = history.getMessages();
      session.todos = getTodoList().toJSON();
      session.meta.profile = getConfig().profile;
      session.meta.model = getProfile().model;
      try {
        saveSession(session);
      } catch (e) {
        ui.showWarning(`Не удалось сохранить сессию: ${errMsg(e)}`);
      }
    };

    const previous = latestSession();
    if (previous) ui.showInfo(`Продолжить прошлую: /resume   (${previous.id})`);

    // ── Команды REPL ──────────────────────────────────────────────────

    /** Возвращает true, если ввод был командой и ход модели запускать не нужно. */
    const handleCommand = async (input: string): Promise<boolean> => {
      const [cmd, ...rest] = input.split(/\s+/);
      const arg = rest.join(" ").trim();

      switch (cmd) {
        case "/help":
          ui.showHelp();
          return true;

        case "/usage":
        case "/cost":
          ui.showUsage(session.meta.usage);
          return true;

        case "/undo":
          ui.showInfo(undoLastFileEdit());
          return true;

        case "/todos":
          ui.showTodos(getTodoList().render());
          return true;

        case "/sessions":
          ui.showSessions(listSessions());
          return true;

        case "/model": {
          const current = getProfile().model;
          if (!arg) {
            ui.showInfo(`Текущая модель: ${current}`);
            const models = await probeModels();
            if (models.length > 0) ui.showInfo(`Доступны: ${models.join(", ")}`);
            return true;
          }
          getConfig().model = arg;
          session.meta.model = arg;
          ui.showInfo(`Модель: ${arg}`);
          persist();
          return true;
        }

        case "/profile": {
          const { profiles } = getConfig();
          if (!arg) {
            ui.showInfo(
              `Текущий профиль: ${getConfig().profile} (модель ${getProfile().model})` +
                `; доступны: ${Object.keys(profiles).join(", ")}`,
            );
            return true;
          }
          if (!(arg in profiles)) {
            ui.showWarning(`Нет профиля '${arg}'. Доступны: ${Object.keys(profiles).join(", ")}`);
            return true;
          }
          getConfig().profile = arg;
          getConfig().model = undefined;
          history.setProfile(activeProfile(getConfig()));
          ui.showInfo(`Профиль: ${arg}, модель: ${getProfile().model}`);
          persist();
          return true;
        }

        case "/resume": {
          const metas = listSessions(50);
          if (metas.length === 0) {
            ui.showInfo("Сохранённых сессий нет");
            return true;
          }
          const target = arg ? metas.find((m) => m.id === arg || m.id.startsWith(arg)) : metas[0];
          if (!target) {
            ui.showWarning(`Сессия '${arg}' не найдена. /sessions — список`);
            return true;
          }
          try {
            const loaded = loadSession(target.id);
            session.meta = loaded.meta;
            session.messages = loaded.messages;
            history.replaceMessages(loaded.messages);
            getTodoList().load(loaded.todos as never);
            if (loaded.meta.profile in getConfig().profiles)
              getConfig().profile = loaded.meta.profile;
            getConfig().model = loaded.meta.model;
            history.setProfile(activeProfile(getConfig()));
            ui.showInfo(
              `Продолжаю ${target.id}: сообщений ${loaded.messages.length}, ходов ${target.turns}`,
            );
          } catch (e) {
            ui.showWarning(errMsg(e));
          }
          return true;
        }

        default:
          return false;
      }
    };

    // ── REPL ────────────────────────────────────────────────────────

    const shutdown = async () => {
      persist();
      ui.close();
      await mcpManager.shutdown();
    };

    // Ctrl+C: UI перехватывает через readline SIGINT handler
    // Во время работы агента — прерывает ход
    // Вне агента — двойной Ctrl+C за 2 сек = выход
    ui.onInterrupt = () => {
      interruptCurrentTurn();
    };

    try {
      while (true) {
        let userInput: string;
        try {
          ui.setAgentRunning(false);
          userInput = await ui.getUserInput();
        } catch {
          ui.showGoodbye();
          break;
        }

        const stripped = userInput.trim();
        if (!stripped) continue;

        if (["/exit", "/quit", "exit", "quit"].includes(stripped.toLowerCase())) {
          ui.showGoodbye();
          break;
        }

        if (stripped === "/clear") {
          history.clear();
          getTodoList().replace([]);
          resetDelegations();
          ui.showCleared();
          persist();
          continue;
        }

        if (stripped.startsWith("/") && (await handleCommand(stripped))) continue;

        history.addUserMessage(stripped);
        session.meta.turns++;

        try {
          ui.setAgentRunning(true);
          const usage = await runAgentTurn(history, ui, mcpManager);
          session.meta.usage.prompt += usage.prompt;
          session.meta.usage.completion += usage.completion;
          persist();
        } catch (e) {
          const name = e instanceof Error ? e.name : "";
          const message = errMsg(e);
          if (name === "InterruptedError" || message === "Interrupted") {
            ui.showInterrupted();
            continue;
          }
          if (name === "AbortError" || message.includes("aborted")) {
            ui.showInterrupted();
            continue;
          }
          ui.showError(e);
          continue;
        } finally {
          ui.setAgentRunning(false);
        }
      }
    } finally {
      await shutdown();
    }
  });

/** Список моделей endpoint-а. Недоступный endpoint — не повод падать: скажем и пойдём дальше. */
async function probeModels(requested?: string): Promise<string[]> {
  try {
    getClient(); // прогреваем клиент, чтобы ошибки конфига всплыли раньше
    return await listModels();
  } catch (e) {
    console.log(
      `  ${requested ? `Модель: ${requested}` : "Список моделей недоступен"}` +
        ` (endpoint не ответил: ${errMsg(e)})`,
    );
    return [];
  }
}

program.parse();
