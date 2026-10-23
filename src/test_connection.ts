/**
 * Проверка endpoint-а: список моделей, ответ модели, поддержка function calling.
 *
 *   npm run test:connection
 *   npm run test:connection -- --base-url http://localhost:11434/v1
 *
 * Конфиг берётся оттуда же, откуда у агента: файл → env → флаги.
 */

import { Command } from "commander";
import { resolveConfig, activeProfile, setConfig } from "./core/config.js";
import { errMsg } from "./core/errors.js";

interface ModelsResponse {
  data?: { id?: string }[];
}

interface ChatResponse {
  choices?: {
    message?: {
      content?: string | null;
      tool_calls?: { function?: { name?: string } }[];
    };
  }[];
}

const program = new Command()
  .option("-u, --base-url <url>", "OpenAI-совместимый endpoint")
  .option("-m, --model <name>", "Имя модели")
  .option("-c, --config <path>", "Путь к файлу конфига")
  .parse();

const opts = program.opts<{ baseUrl?: string; model?: string; config?: string }>();

async function checkServer(baseUrl: string, apiKey: string): Promise<string[]> {
  console.log("1. Проверяю соединение с endpoint...");
  try {
    const resp = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) {
      console.log(`   ✗ Endpoint ответил HTTP ${resp.status}`);
      return [];
    }
    const data = (await resp.json()) as ModelsResponse;
    const models = (data.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));

    if (models.length === 0) {
      console.log("   ✗ Сервер запущен, но модели не загружены");
      return [];
    }
    console.log("   ✓ Сервер работает");
    console.log("   Доступные модели:");
    for (const m of models) console.log(`     → ${m}`);
    return models;
  } catch (e) {
    console.log(`   ✗ Сервер недоступен: ${errMsg(e)}`);
    console.log("     → LM Studio: Local Server → Start Server");
    console.log("     → Ollama: ollama serve");
    return [];
  }
}

async function checkModel(baseUrl: string, apiKey: string, modelId: string): Promise<boolean> {
  console.log(`\n2. Проверяю ответ модели '${modelId}'...`);
  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: "user", content: "Ответь одним словом: работает" }],
        // reasoning-модели тратят токены на размышления: 20 не хватает, ответ приходит пустым
        max_tokens: 64,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(60000),
    });
    const data = (await resp.json()) as ChatResponse;
    const answer = data.choices?.[0]?.message?.content;
    if (!answer) {
      if (data.choices?.length) {
        console.log("   ⚠ Модель ответила, но content пустой (reasoning-модель?) — это нормально");
        return true;
      }
      console.log(`   ✗ Пустой ответ: ${JSON.stringify(data).slice(0, 200)}`);
      return false;
    }
    console.log(`   ✓ Модель отвечает: '${answer.trim()}'`);
    return true;
  } catch (e) {
    console.log(`   ✗ Ошибка: ${errMsg(e)}`);
    return false;
  }
}

async function checkFunctionCalling(
  baseUrl: string,
  apiKey: string,
  modelId: string,
): Promise<boolean> {
  console.log("\n3. Проверяю поддержку function calling...");
  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: "user", content: "Покажи файлы в текущей директории" }],
        tools: [
          {
            type: "function",
            function: {
              name: "list_files",
              description: "List files in a directory",
              parameters: {
                type: "object",
                properties: { path: { type: "string" } },
                required: [],
              },
            },
          },
        ],
        max_tokens: 200,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(120000),
    });
    const data = (await resp.json()) as ChatResponse;
    const message = data.choices?.[0]?.message ?? {};
    const toolCalls = message.tool_calls ?? [];

    if (toolCalls.length > 0) {
      console.log(`   ✓ Function calling работает! Модель вызвала: ${toolCalls[0].function?.name}`);
      return true;
    }

    const content = message.content ?? "";
    if (content) {
      console.log("   ⚠ Модель ответила текстом вместо tool_call:");
      console.log(`     ${content.slice(0, 100)}`);
      console.log("     → Function calling может не поддерживаться этой моделью");
    }
    return false;
  } catch (e) {
    console.log(`   ✗ Ошибка: ${errMsg(e)}`);
    return false;
  }
}

async function main(): Promise<void> {
  console.log("=".repeat(50));
  console.log("  AI Assistant (TS) — проверка соединения");
  console.log("=".repeat(50));
  console.log();

  const config = resolveConfig({
    baseUrl: opts.baseUrl,
    model: opts.model,
    configPath: opts.config,
  });
  setConfig(config);
  const profile = activeProfile(config);
  console.log(`   Endpoint: ${config.baseUrl}`);
  console.log(`   Профиль:  ${config.profile} (модель ${profile.model})`);
  console.log();

  const models = await checkServer(config.baseUrl, config.apiKey);
  if (models.length === 0) process.exit(1);

  const model = config.model && models.includes(config.model) ? config.model : models[0];
  if (config.model && model !== config.model) {
    console.log(`   ⚠ Модели '${config.model}' нет на endpoint, проверяю '${model}'`);
  }

  if (!(await checkModel(config.baseUrl, config.apiKey, model))) process.exit(1);

  await checkFunctionCalling(config.baseUrl, config.apiKey, model);

  console.log();
  console.log("=".repeat(50));
  console.log("Чтобы закрепить модель, положи в конфиг:");
  console.log("  ~/.config/ai-assistant/config.json");
  console.log(`  { "model": "${model}" }`);
  console.log("=".repeat(50));
}

// Явный отказ процесса вместо «плавающего» промиса: скрипт диагностический.
main().catch((e: unknown) => {
  console.error(`Ошибка проверки: ${errMsg(e)}`);
  process.exit(1);
});
