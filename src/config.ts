/**
 * Значения по умолчанию. Здесь только данные — никакой логики слияния.
 * Разрешение конфига (файл → env → флаги) живёт в `core/config.ts`.
 */

// ── Профили моделей ─────────────────────────────────────────────────────────

export interface ModelProfile {
  model: string;
  context_window: number;
  max_tokens: number;
  max_history_tokens: number;
  temperature: number;
  truncate_tool_result: number;
  truncate_command_output: number;
}

export const DEFAULT_PROFILES: Record<string, ModelProfile> = {
  light: {
    model: "qwen2.5-coder-14b-instruct",
    context_window: 8192,
    max_tokens: 2048,
    max_history_tokens: 6000,
    temperature: 0.1,
    truncate_tool_result: 3000,
    truncate_command_output: 2000,
  },
  medium: {
    model: "qwen2.5-coder-32b-instruct",
    context_window: 32768,
    max_tokens: 8192,
    max_history_tokens: 28000,
    temperature: 0.1,
    truncate_tool_result: 12000,
    truncate_command_output: 8000,
  },
  heavy: {
    model: "qwen3-235b-a22b",
    context_window: 131072,
    max_tokens: 16384,
    max_history_tokens: 120000,
    temperature: 0.2,
    truncate_tool_result: 50000,
    truncate_command_output: 30000,
  },
};

// ── MCP серверы ─────────────────────────────────────────────────────────────

export interface MCPServerConfig {
  name: string;
  command: string;
  args: string[];
}

export const DEFAULT_MCP_SERVERS: MCPServerConfig[] = [
  {
    name: "context7",
    command: "npx",
    args: ["-y", "@upstash/context7-mcp@latest"],
  },
];

// ── Полный конфиг ───────────────────────────────────────────────────────────

export interface AppConfig {
  /** OpenAI-совместимый endpoint: LM Studio, Ollama, vLLM, облако. */
  baseUrl: string;
  /** Для локальных серверов значение не проверяется, для облака — реальный ключ. */
  apiKey: string;
  /** Имя активного профиля из `profiles`. */
  profile: string;
  /** Переопределяет модель активного профиля (флаг --model / AI_ASSISTANT_MODEL). */
  model?: string;
  maxToolRounds: number;
  stream: boolean;
  /** Спрашивать подтверждение перед командами и правками файлов. */
  approvals: boolean;
  /** Показать план инструментов, ничего не выполняя. */
  dryRun: boolean;
  /** Сжимать старую часть истории моделью вместо тихой обрезки. */
  summarize: boolean;
  /** Каталог плагинов; пустая строка — плагины выключены. */
  pluginsDir: string;
  /** Разрешить делегирование задач читающим субагентам. */
  subagents: boolean;
  /** Раундов tool calls на одного субагента. */
  subagentRounds: number;
  /** Таймаут одного субагента, мс. */
  subagentTimeoutMs: number;
  /** Сколько запусков субагентов разрешено за сессию. */
  maxDelegations: number;
  /** Разрешить файловым инструментам выходить за пределы проекта. */
  allowOutside: boolean;
  profiles: Record<string, ModelProfile>;
  mcpServers: MCPServerConfig[];
}

export const DEFAULT_MODEL_PROFILES = DEFAULT_PROFILES;
export const DEFAULT_CONFIG: AppConfig = {
  baseUrl: "http://localhost:1234/v1",
  apiKey: "lm-studio",
  profile: "medium",
  maxToolRounds: 25,
  stream: true,
  approvals: true,
  dryRun: false,
  summarize: false,
  pluginsDir: "",
  subagents: true,
  subagentRounds: 8,
  subagentTimeoutMs: 120_000,
  maxDelegations: 3,
  allowOutside: false,
  profiles: DEFAULT_PROFILES,
  mcpServers: DEFAULT_MCP_SERVERS,
};
