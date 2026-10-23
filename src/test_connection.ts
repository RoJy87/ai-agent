/**
 * Проверка соединения с LM Studio и поддержки function calling.
 *
 *   npm run test:connection
 */

import { LM_STUDIO_BASE_URL } from "./config.js";

async function checkServer(): Promise<string[]> {
  console.log("1. Проверяю соединение с LM Studio...");
  try {
    const resp = await fetch(`${LM_STUDIO_BASE_URL}/models`);
    const data = (await resp.json()) as any;
    const models: string[] = (data.data || []).map((m: any) => m.id);
    if (models.length > 0) {
      console.log("   ✓ Сервер работает");
      console.log("   Доступные модели:");
      for (const m of models) {
        console.log(`     → ${m}`);
      }
      return models;
    } else {
      console.log("   ✗ Сервер запущен но модели не загружены");
      return [];
    }
  } catch (e: any) {
    console.log(`   ✗ Сервер недоступен: ${e.message}`);
    console.log("     → Запусти LM Studio → Local Server → Start Server");
    return [];
  }
}

async function checkModel(modelId: string): Promise<boolean> {
  console.log(`\n2. Проверяю ответ модели '${modelId}'...`);
  try {
    const resp = await fetch(`${LM_STUDIO_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: "user", content: "Ответь одним словом: работает" }],
        max_tokens: 20,
        temperature: 0,
      }),
    });
    const data = (await resp.json()) as any;
    const answer = data.choices[0].message.content;
    console.log(`   ✓ Модель отвечает: '${answer.trim()}'`);
    return true;
  } catch (e: any) {
    console.log(`   ✗ Ошибка: ${e.message}`);
    return false;
  }
}

async function checkFunctionCalling(modelId: string): Promise<boolean> {
  console.log("\n3. Проверяю поддержку function calling...");
  try {
    const resp = await fetch(`${LM_STUDIO_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
    });
    const data = (await resp.json()) as any;
    const message = data.choices[0].message;
    const toolCalls = message.tool_calls || [];

    if (toolCalls.length > 0) {
      const name = toolCalls[0].function?.name || "?";
      console.log(`   ✓ Function calling работает! Модель вызвала: ${name}`);
      return true;
    }

    const content = message.content || "";
    if (content) {
      console.log("   ⚠ Модель ответила текстом вместо tool_call:");
      console.log(`     ${content.slice(0, 100)}`);
      console.log("     → Function calling может не поддерживаться этой моделью");
    }
    return false;
  } catch (e: any) {
    console.log(`   ✗ Ошибка: ${e.message}`);
    return false;
  }
}

async function main() {
  console.log("=".repeat(50));
  console.log("  AI Assistant (TS) — проверка соединения");
  console.log("=".repeat(50));
  console.log();

  const models = await checkServer();
  if (models.length === 0) process.exit(1);

  if (!(await checkModel(models[0]))) process.exit(1);

  await checkFunctionCalling(models[0]);

  console.log();
  console.log("=".repeat(50));
  console.log(`Скопируй имя модели в config.ts (в нужный профиль):`);
  console.log(`  model: "${models[0]}"`);
  console.log("=".repeat(50));
}

main();
