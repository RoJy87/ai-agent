import { homedir } from "os";
import { join } from "path";

// LM Studio API
export const LM_STUDIO_BASE_URL = "http://localhost:1234/v1";
export const LM_STUDIO_API_KEY = "lm-studio";

// Папка куда будут создаваться проекты
export const PROJECTS_ROOT = join(homedir(), "projects");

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

export const MODEL_PROFILES: Record<string, ModelProfile> = {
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

export const DEFAULT_PROFILE = "medium";

// ── Параметры agentic loop ─────────────────────────────────────────────────

export const MAX_TOOL_ROUNDS = 25;
export const STREAM_RESPONSES = true;

// ── MCP серверы ─────────────────────────────────────────────────────────────

export interface MCPServerConfig {
  name: string;
  command: string;
  args: string[];
}

export const MCP_SERVERS: MCPServerConfig[] = [
  {
    name: "context7",
    command: "npx",
    args: ["-y", "@upstash/context7-mcp@latest"],
  },
];
