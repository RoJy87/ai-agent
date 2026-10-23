import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resolveConfig, activeProfile, defaultConfigPath } from "../src/core/config.js";
import { DEFAULT_CONFIG } from "../src/config.js";

let dir: string;
/** XDG_CONFIG_HOME во временной папке — иначе тесты подхватят реальный конфиг пользователя. */
let iso: Record<string, string>;
const cfg = (name: string, content: unknown): string => {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(content));
  return path;
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ai-assistant-config-"));
  iso = { XDG_CONFIG_HOME: join(dir, "xdg") };
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("resolveConfig: приоритет источников", () => {
  it("без файла и env отдаёт дефолты", () => {
    const config = resolveConfig({ configPath: join(dir, "нет-такого.json") }, iso);

    expect(config.baseUrl).toBe(DEFAULT_CONFIG.baseUrl);
    expect(config.profile).toBe(DEFAULT_CONFIG.profile);
    expect(config.maxToolRounds).toBe(DEFAULT_CONFIG.maxToolRounds);
    expect(config.model).toBeUndefined();
  });

  it("читает значения из файла", () => {
    const path = cfg("file.json", {
      baseUrl: "http://localhost:11434/v1",
      model: "qwen2.5-coder:14b",
      profile: "light",
      maxToolRounds: 7,
      stream: false,
    });
    const config = resolveConfig({ configPath: path }, iso);

    expect(config.baseUrl).toBe("http://localhost:11434/v1");
    expect(config.model).toBe("qwen2.5-coder:14b");
    expect(config.profile).toBe("light");
    expect(config.maxToolRounds).toBe(7);
    expect(config.stream).toBe(false);
  });

  it("env перекрывает файл", () => {
    const path = cfg("env.json", { baseUrl: "http://file/v1", profile: "light" });
    const config = resolveConfig(
      { configPath: path },
      { ...iso, AI_ASSISTANT_BASE_URL: "http://env/v1", AI_ASSISTANT_PROFILE: "heavy" },
    );

    expect(config.baseUrl).toBe("http://env/v1");
    expect(config.profile).toBe("heavy");
  });

  it("флаги перекрывают env", () => {
    const config = resolveConfig(
      { baseUrl: "http://flag/v1", profile: "medium", model: "flag-model" },
      { ...iso, AI_ASSISTANT_BASE_URL: "http://env/v1", AI_ASSISTANT_PROFILE: "light" },
    );

    expect(config.baseUrl).toBe("http://flag/v1");
    expect(config.profile).toBe("medium");
    expect(config.model).toBe("flag-model");
  });

  it("берёт путь из AI_ASSISTANT_CONFIG, если флаг не задан", () => {
    const path = cfg("fromEnv.json", { baseUrl: "http://from-env-file/v1" });
    const config = resolveConfig({}, { ...iso, AI_ASSISTANT_CONFIG: path });

    expect(config.baseUrl).toBe("http://from-env-file/v1");
  });

  it("числовые env игнорируются, если это не число", () => {
    const config = resolveConfig({}, { ...iso, AI_ASSISTANT_MAX_ROUNDS: "много" });
    expect(config.maxToolRounds).toBe(DEFAULT_CONFIG.maxToolRounds);
  });

  it("stream читается из env в разных формах", () => {
    expect(resolveConfig({}, { ...iso, AI_ASSISTANT_STREAM: "false" }).stream).toBe(false);
    expect(resolveConfig({}, { ...iso, AI_ASSISTANT_STREAM: "1" }).stream).toBe(true);
    expect(resolveConfig({}, { ...iso, AI_ASSISTANT_STREAM: "непонятно" }).stream).toBe(
      DEFAULT_CONFIG.stream,
    );
  });
});

describe("resolveConfig: профили и модели", () => {
  it("профиль из файла сливается с дефолтным, не затирая поля", () => {
    const path = cfg("profiles.json", {
      profiles: { medium: { model: "my-32b", max_tokens: 4096 } },
    });
    const config = resolveConfig({ configPath: path }, iso);

    expect(config.profiles.medium.model).toBe("my-32b");
    expect(config.profiles.medium.max_tokens).toBe(4096);
    // поле, которого не было в файле, осталось дефолтным
    expect(config.profiles.medium.truncate_tool_result).toBe(
      DEFAULT_CONFIG.profiles.medium.truncate_tool_result,
    );
    // остальные профили не тронуты
    expect(config.profiles.light).toEqual(DEFAULT_CONFIG.profiles.light);
  });

  it("неизвестный профиль падает понятной ошибкой", () => {
    expect(() => resolveConfig({ profile: "огромный" }, {})).toThrowError(/Неизвестный профиль/);
    expect(() => resolveConfig({ profile: "огромный" }, {})).toThrowError(/light, medium, heavy/);
  });

  it("--model переопределяет модель профиля, но не его лимиты", () => {
    const config = resolveConfig({ model: "override-model" }, iso);
    const profile = activeProfile(config);

    expect(profile.model).toBe("override-model");
    expect(profile.max_tokens).toBe(DEFAULT_CONFIG.profiles.medium.max_tokens);
  });

  it("без переопределения активный профиль — как в конфиге", () => {
    const config = resolveConfig({ profile: "light" }, iso);
    expect(activeProfile(config).model).toBe(DEFAULT_CONFIG.profiles.light.model);
  });
});

describe("resolveConfig: безопасность", () => {
  it("по умолчанию подтверждения включены, dry-run выключен", () => {
    const config = resolveConfig({}, iso);
    expect(config.approvals).toBe(true);
    expect(config.dryRun).toBe(false);
    expect(config.allowOutside).toBe(false);
  });

  it("--yolo отключает подтверждения", () => {
    expect(resolveConfig({ yolo: true }, {}).approvals).toBe(false);
  });

  it("подтверждения и dry-run читаются из env", () => {
    expect(resolveConfig({}, { ...iso, AI_ASSISTANT_APPROVALS: "false" }).approvals).toBe(false);
    expect(resolveConfig({}, { ...iso, AI_ASSISTANT_DRY_RUN: "true" }).dryRun).toBe(true);
    expect(resolveConfig({}, { ...iso, AI_ASSISTANT_ALLOW_OUTSIDE: "1" }).allowOutside).toBe(true);
  });

  it("флаги перекрывают env", () => {
    expect(resolveConfig({ dryRun: false }, { ...iso, AI_ASSISTANT_DRY_RUN: "true" }).dryRun).toBe(
      false,
    );
    expect(
      resolveConfig({ yolo: true }, { ...iso, AI_ASSISTANT_APPROVALS: "true" }).approvals,
    ).toBe(false);
  });
});

describe("resolveConfig: MCP и ошибки файла", () => {
  it("--no-mcp убирает серверы", () => {
    const config = resolveConfig({ noMcp: true }, iso);
    expect(config.mcpServers).toEqual([]);
  });

  it("по умолчанию MCP-серверы на месте", () => {
    const config = resolveConfig({}, iso);
    expect(config.mcpServers.length).toBeGreaterThan(0);
  });

  it("битый JSON — ошибка с путём к файлу", () => {
    const path = join(dir, "broken.json");
    writeFileSync(path, "{ not json");

    expect(() => resolveConfig({ configPath: path }, {})).toThrowError(/Битый JSON/);
  });

  it("массив вместо объекта — ошибка", () => {
    const path = cfg("array.json", [1, 2, 3]);
    expect(() => resolveConfig({ configPath: path }, {})).toThrowError(/ожидался JSON-объект/);
  });

  it("XDG_CONFIG_HOME меняет путь по умолчанию", () => {
    expect(defaultConfigPath({ XDG_CONFIG_HOME: "/tmp/xdg" })).toBe(
      "/tmp/xdg/ai-assistant/config.json",
    );
  });
});
