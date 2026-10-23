import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import {
  DEFAULT_CONFIG,
  type AppConfig,
  type MCPServerConfig,
  type ModelProfile,
} from "../config.js";
import { errMsg } from "./errors.js";
import { pluginsDir as defaultPluginsDir } from "./plugins.js";

/** Что пришло из CLI-флагов. Всё опционально — отсутствующее не переопределяет. */
export interface ConfigOverrides {
  baseUrl?: string;
  apiKey?: string;
  profile?: string;
  model?: string;
  configPath?: string;
  maxToolRounds?: number;
  /** `--no-mcp` — поднимать MCP-серверы не нужно. */
  noMcp?: boolean;
  /** `--yolo` — не спрашивать подтверждений. */
  yolo?: boolean;
  /** `--dry-run` — только показать план. */
  dryRun?: boolean;
  /** `--allow-outside` — разрешить файловые операции вне проекта. */
  allowOutside?: boolean;
  /** `--summarize` — сжимать историю моделью вместо обрезки. */
  summarize?: boolean;
  /** `--no-plugins` — не грузить внешние плагины. */
  noPlugins?: boolean;
  /** `--no-subagents` — запретить делегирование. */
  noSubagents?: boolean;
}

export type Env = Record<string, string | undefined>;

/** `~/.config/ai-assistant/config.json` (или `$XDG_CONFIG_HOME/...`). */
export function defaultConfigPath(env: Env = process.env): string {
  const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "ai-assistant", "config.json");
}

/** Частичный конфиг из файла: любые поля AppConfig, кроме служебных. */
type PartialConfig = Partial<Omit<AppConfig, "profiles" | "mcpServers">> & {
  profiles?: Record<string, Partial<ModelProfile>>;
  mcpServers?: MCPServerConfig[];
};

function readConfigFile(path: string): PartialConfig {
  if (!existsSync(path)) return {};
  let raw: string;
  try {
    raw = readFileSync(path, "utf-8");
  } catch (e) {
    throw new Error(`Не читается конфиг ${path}: ${errMsg(e)}`, { cause: e });
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("ожидался JSON-объект");
    }
    return parsed;
  } catch (e) {
    throw new Error(`Битый JSON в конфиге ${path}: ${errMsg(e)}`, { cause: e });
  }
}

function num(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function bool(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  const v = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(v)) return true;
  if (["0", "false", "no", "off"].includes(v)) return false;
  return undefined;
}

function mergeProfiles(
  base: Record<string, ModelProfile>,
  extra?: Record<string, Partial<ModelProfile>>,
): Record<string, ModelProfile> {
  if (!extra) return { ...base };
  const merged: Record<string, ModelProfile> = { ...base };
  for (const [name, profile] of Object.entries(extra)) {
    const fallback = base[name] ?? base[DEFAULT_CONFIG.profile];
    merged[name] = { ...fallback, ...profile };
  }
  return merged;
}

/**
 * Приоритет: дефолты < файл конфига < переменные окружения < CLI-флаги.
 * Ошибки — исключением с человеческим текстом: конфиг должен падать громко и понятно.
 */
export function resolveConfig(overrides: ConfigOverrides = {}, env: Env = process.env): AppConfig {
  const configPath = overrides.configPath || env.AI_ASSISTANT_CONFIG || defaultConfigPath(env);
  const file = readConfigFile(configPath);

  const config: AppConfig = {
    baseUrl:
      overrides.baseUrl || env.AI_ASSISTANT_BASE_URL || file.baseUrl || DEFAULT_CONFIG.baseUrl,
    apiKey: overrides.apiKey || env.AI_ASSISTANT_API_KEY || file.apiKey || DEFAULT_CONFIG.apiKey,
    profile:
      overrides.profile || env.AI_ASSISTANT_PROFILE || file.profile || DEFAULT_CONFIG.profile,
    model: overrides.model || env.AI_ASSISTANT_MODEL || file.model || undefined,
    maxToolRounds:
      overrides.maxToolRounds ??
      num(env.AI_ASSISTANT_MAX_ROUNDS) ??
      file.maxToolRounds ??
      DEFAULT_CONFIG.maxToolRounds,
    stream: bool(env.AI_ASSISTANT_STREAM) ?? file.stream ?? DEFAULT_CONFIG.stream,
    profiles: mergeProfiles(DEFAULT_CONFIG.profiles, file.profiles),
    mcpServers: overrides.noMcp ? [] : (file.mcpServers ?? DEFAULT_CONFIG.mcpServers),
    approvals: overrides.yolo
      ? false
      : (bool(env.AI_ASSISTANT_APPROVALS) ?? file.approvals ?? DEFAULT_CONFIG.approvals),
    dryRun:
      overrides.dryRun ?? bool(env.AI_ASSISTANT_DRY_RUN) ?? file.dryRun ?? DEFAULT_CONFIG.dryRun,
    summarize: overrides.summarize
      ? true
      : (bool(env.AI_ASSISTANT_SUMMARIZE) ?? file.summarize ?? DEFAULT_CONFIG.summarize),
    pluginsDir: overrides.noPlugins
      ? ""
      : (env.AI_ASSISTANT_PLUGINS_DIR ?? file.pluginsDir ?? defaultPluginsDir(env)),
    subagents: overrides.noSubagents
      ? false
      : (bool(env.AI_ASSISTANT_SUBAGENTS) ?? file.subagents ?? DEFAULT_CONFIG.subagents),
    subagentRounds:
      num(env.AI_ASSISTANT_SUBAGENT_ROUNDS) ?? file.subagentRounds ?? DEFAULT_CONFIG.subagentRounds,
    subagentTimeoutMs:
      num(env.AI_ASSISTANT_SUBAGENT_TIMEOUT_MS) ??
      file.subagentTimeoutMs ??
      DEFAULT_CONFIG.subagentTimeoutMs,
    maxDelegations:
      num(env.AI_ASSISTANT_MAX_DELEGATIONS) ?? file.maxDelegations ?? DEFAULT_CONFIG.maxDelegations,
    allowOutside:
      overrides.allowOutside ??
      bool(env.AI_ASSISTANT_ALLOW_OUTSIDE) ??
      file.allowOutside ??
      DEFAULT_CONFIG.allowOutside,
  };

  if (!(config.profile in config.profiles)) {
    const known = Object.keys(config.profiles).join(", ");
    throw new Error(`Неизвестный профиль '${config.profile}'. Доступны: ${known}`);
  }

  return config;
}

/** Активный профиль с учётом переопределения модели. */
export function activeProfile(config: AppConfig): ModelProfile {
  const base = config.profiles[config.profile];
  return config.model ? { ...base, model: config.model } : base;
}

// ── Синглтон: конфиг разрешается один раз при старте ────────────────────────

let _config: AppConfig | null = null;

export function setConfig(config: AppConfig): void {
  _config = config;
}

export function getConfig(): AppConfig {
  if (!_config) throw new Error("Конфиг не инициализирован: вызови setConfig() при старте");
  return _config;
}
