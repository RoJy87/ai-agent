import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ChatCompletionTool } from "openai/resources/chat/completions.js";

/**
 * Плагины — внешние `.mjs` файлы с инструментами. Код исполняется в нашем процессе,
 * поэтому каждый плагин подтверждается один раз: одобрение запоминается по sha256 файла,
 * и при изменении содержимого спрашиваем заново.
 */

export interface PluginTool {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
  run: (args: Record<string, any>) => string | Promise<string>;
}

export interface PluginModule {
  name: string;
  description?: string;
  tools: PluginTool[];
}

export interface LoadedPlugin {
  name: string;
  path: string;
  tools: PluginTool[];
}

type ApprovalCache = Record<string, string>;

export function pluginsDir(env: Record<string, string | undefined> = process.env): string {
  const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "ai-assistant", "plugins");
}

function approvalsFile(env: Record<string, string | undefined> = process.env): string {
  const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "ai-assistant", "plugins-approved.json");
}

export function fileHash(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function readApprovals(env?: Record<string, string | undefined>): ApprovalCache {
  try {
    const parsed = JSON.parse(readFileSync(approvalsFile(env), "utf-8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as ApprovalCache) : {};
  } catch {
    return {};
  }
}

export function writeApproval(
  path: string,
  hash: string,
  env?: Record<string, string | undefined>,
): void {
  const file = approvalsFile(env);
  const cache = readApprovals(env);
  cache[path] = hash;
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(cache, null, 2), "utf-8");
}

/** Проверка формы модуля: мусорный плагин не должен ломать старт агента. */
export function validatePlugin(mod: unknown, source: string): PluginModule {
  const candidate = mod as Partial<PluginModule> | undefined;
  if (!candidate || typeof candidate !== "object") {
    throw new Error(`${source}: плагин должен экспортировать объект по умолчанию`);
  }
  if (!candidate.name || typeof candidate.name !== "string") {
    throw new Error(`${source}: нет поля name`);
  }
  if (!Array.isArray(candidate.tools) || candidate.tools.length === 0) {
    throw new Error(`${source}: нет массива tools`);
  }

  for (const tool of candidate.tools) {
    if (!tool?.name || typeof tool.name !== "string") {
      throw new Error(`${source}: у инструмента нет name`);
    }
    if (typeof tool.run !== "function") {
      throw new Error(`${source}: у инструмента '${tool.name}' нет функции run`);
    }
  }

  return candidate as PluginModule;
}

export interface LoadPluginsOptions {
  dir?: string;
  env?: Record<string, string | undefined>;
  /**
   * Спрашивает разрешение на загрузку. Возвращает "yes" (только сейчас),
   * "always" (запомнить хеш) или "no".
   */
  approve?: (name: string, path: string) => Promise<"yes" | "no" | "always">;
  /** Куда писать одобрения; по умолчанию ~/.config/ai-assistant. */
  remember?: boolean;
}

export interface LoadPluginsResult {
  plugins: LoadedPlugin[];
  skipped: string[];
  errors: string[];
}

export async function loadPlugins(options: LoadPluginsOptions = {}): Promise<LoadPluginsResult> {
  const dir = options.dir ?? pluginsDir(options.env);
  const result: LoadPluginsResult = { plugins: [], skipped: [], errors: [] };

  if (!dir || !existsSync(dir)) return result;

  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".mjs") || f.endsWith(".js"))
    .sort();
  const approvals = readApprovals(options.env);

  for (const file of files) {
    const path = join(dir, file);
    let hash: string;
    try {
      hash = fileHash(path);
    } catch (e) {
      result.errors.push(`${file}: ${(e as Error).message}`);
      continue;
    }

    const remembered = approvals[path] === hash;
    if (!remembered && options.approve) {
      const decision = await options.approve(file, path);
      if (decision === "no") {
        result.skipped.push(file);
        continue;
      }
      if (decision === "always" && options.remember !== false) {
        writeApproval(path, hash, options.env);
      }
    }

    try {
      const mod = await import(pathToFileURL(path).href);
      const plugin = validatePlugin(mod.default, file);
      result.plugins.push({ name: plugin.name, path, tools: plugin.tools });
    } catch (e) {
      result.errors.push(`${file}: ${(e as Error).message}`);
    }
  }

  return result;
}

/** Схемы для модели + единый обработчик по имени инструмента. */
export function pluginRegistry(plugins: LoadedPlugin[]): {
  schemas: ChatCompletionTool[];
  run: (name: string, args: Record<string, any>) => Promise<string>;
  has: (name: string) => boolean;
} {
  const byName = new Map<string, PluginTool>();

  for (const plugin of plugins) {
    for (const tool of plugin.tools) {
      if (!byName.has(tool.name)) byName.set(tool.name, tool);
    }
  }

  const schemas: ChatCompletionTool[] = [...byName.values()].map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description ?? `Инструмент плагина ${tool.name}`,
      parameters: (tool.parameters ?? {
        type: "object",
        properties: {},
        required: [],
      }) as ChatCompletionTool["function"]["parameters"],
    },
  }));

  return {
    schemas,
    has: (name) => byName.has(name),
    run: async (name, args) => {
      const tool = byName.get(name);
      if (!tool) return `Ошибка: неизвестный инструмент плагина '${name}'`;
      try {
        return String(await tool.run(args));
      } catch (e) {
        return `Ошибка плагина ${name}: ${(e as Error).message}`;
      }
    },
  };
}
