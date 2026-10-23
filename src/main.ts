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
import { ConversationHistory } from "./core/history.js";
import { runAgentTurn, interruptCurrentTurn } from "./core/loop.js";
import { MCPManager } from "./core/mcp.js";
import { buildSystemPrompt } from "./prompts/system.js";
import { setWorkingDir as fsSetWorkingDir } from "./tools/filesystem.js";
import { setWorkingDir as termSetWorkingDir } from "./tools/terminal.js";
import { registerMcpTools } from "./tools/definitions.js";
import { UI } from "./ui/console.js";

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
  .action(async (opts) => {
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
      });
    } catch (e) {
      console.error(`Ошибка конфига: ${(e as Error).message}`);
      process.exit(1);
    }
    setConfig(config);

    // Рабочая директория
    const projectPath = resolve(opts.path || process.cwd());
    if (!existsSync(projectPath)) {
      mkdirSync(projectPath, { recursive: true });
    }

    fsSetWorkingDir(projectPath);
    termSetWorkingDir(projectPath);

    const ui = new UI();
    ui.showWelcome(projectPath, config.profile);
    ui.showEndpoint(config.baseUrl, getProfile().model);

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
        registerMcpTools(mcpSchemas, (name, args) => mcpManager.callTool(name, args));
      }

      ui.showMcpStatus(mcpManager.connectedCount, config.mcpServers.length);
    }

    // Системный промпт и история
    const mcpToolNames = mcpManager.connectedCount > 0 ? mcpManager.getToolNames() : undefined;
    const systemPrompt = buildSystemPrompt(projectPath, mcpToolNames);
    const history = new ConversationHistory(systemPrompt, activeProfile(getConfig()));

    // ── REPL ────────────────────────────────────────────────────────

    const shutdown = async () => {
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
          ui.showCleared();
          continue;
        }

        history.addUserMessage(stripped);

        try {
          ui.setAgentRunning(true);
          await runAgentTurn(history, ui, mcpManager);
        } catch (e: any) {
          if (e.name === "InterruptedError" || e.message === "Interrupted") {
            ui.showInterrupted();
            continue;
          }
          if (e.name === "AbortError" || e.message?.includes("aborted")) {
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
        ` (endpoint не ответил: ${(e as Error).message})`,
    );
    return [];
  }
}

program.parse();
