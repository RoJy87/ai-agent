#!/usr/bin/env node

/**
 * AI Assistant — интерактивный агентный ассистент для программирования.
 *
 * Запуск:
 *   npx ts-node src/main.ts
 *   node dist/main.js
 *   node dist/main.js --path ~/projects/myapp
 *   node dist/main.js --profile light
 */

import { resolve } from "path";
import { existsSync, mkdirSync } from "fs";
import { Command } from "commander";

import { DEFAULT_PROFILE, MCP_SERVERS } from "./config.js";
import { setProfile, getProfile } from "./core/client.js";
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
  .description("Интерактивный ассистент-программист на локальных LLM")
  .option("-p, --path <path>", "Директория проекта")
  .option("--profile <name>", "Профиль модели: light / medium / heavy")
  .option("-m, --model <name>", "Имя модели (переопределяет профиль)")
  .action(async (opts) => {
    // Рабочая директория
    const projectPath = resolve(opts.path || process.cwd());
    if (!existsSync(projectPath)) {
      mkdirSync(projectPath, { recursive: true });
    }

    // Профиль модели
    const profileName = opts.profile || DEFAULT_PROFILE;
    setProfile(profileName, opts.model);
    const activeProfile = getProfile();

    // Устанавливаем рабочую директорию для инструментов
    fsSetWorkingDir(projectPath);
    termSetWorkingDir(projectPath);

    const ui = new UI();
    ui.showWelcome(projectPath, profileName);

    // MCP серверы
    const mcpManager = new MCPManager();
    if (MCP_SERVERS.length > 0) {
      console.log();
      await mcpManager.startServers(MCP_SERVERS);

      const mcpSchemas = await mcpManager.getToolSchemas();
      if (mcpSchemas.length > 0) {
        registerMcpTools(mcpSchemas, (name, args) => mcpManager.callTool(name, args));
      }

      ui.showMcpStatus(mcpManager.connectedCount, MCP_SERVERS.length);
    }

    // Системный промпт и история
    const mcpToolNames = mcpManager.connectedCount > 0 ? mcpManager.getToolNames() : undefined;
    const systemPrompt = buildSystemPrompt(projectPath, mcpToolNames);
    const history = new ConversationHistory(systemPrompt, activeProfile);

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

program.parse();
