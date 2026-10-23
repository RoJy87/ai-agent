import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  fileHash,
  loadPlugins,
  pluginRegistry,
  pluginsDir,
  readApprovals,
  validatePlugin,
  writeApproval,
} from "../src/core/plugins.js";

let dir: string;
let plugins: string;
let env: Record<string, string>;

const GOOD_PLUGIN = `
export default {
  name: "calc",
  description: "Калькулятор",
  tools: [
    {
      name: "plugin_echo",
      description: "Возвращает текст",
      parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
      run: (args) => "echo: " + args.text,
    },
    {
      name: "plugin_boom",
      run: () => { throw new Error("сломалось"); },
    },
  ],
};
`;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ai-assistant-plugins-"));
  plugins = join(dir, "plugins");
  mkdirSync(plugins, { recursive: true });
  env = { XDG_CONFIG_HOME: dir };
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("pluginsDir / approvals", () => {
  it("каталог плагинов лежит в конфиге пользователя", () => {
    expect(pluginsDir({ XDG_CONFIG_HOME: "/tmp/xdg" })).toBe("/tmp/xdg/ai-assistant/plugins");
  });

  it("одобрение сохраняется и читается по хешу файла", () => {
    const path = join(plugins, "x.mjs");
    writeFileSync(path, GOOD_PLUGIN);

    const hash = fileHash(path);
    writeApproval(path, hash, env);

    expect(readApprovals(env)[path]).toBe(hash);
    expect(fileHash(path)).toBe(hash);
  });
});

describe("validatePlugin", () => {
  it("принимает корректный модуль", () => {
    const plugin = validatePlugin({ name: "p", tools: [{ name: "t", run: () => "x" }] }, "p.mjs");
    expect(plugin.name).toBe("p");
    expect(plugin.tools).toHaveLength(1);
  });

  it("ругается на отсутствие name / tools / run", () => {
    expect(() => validatePlugin({ tools: [] }, "a.mjs")).toThrowError(/name/);
    expect(() => validatePlugin({ name: "p" }, "b.mjs")).toThrowError(/tools/);
    expect(() => validatePlugin({ name: "p", tools: [{ name: "t" }] }, "c.mjs")).toThrowError(
      /run/,
    );
    expect(() => validatePlugin(null, "d.mjs")).toThrowError(/объект/);
  });
});

describe("loadPlugins", () => {
  it("без каталога — пустой результат", async () => {
    const result = await loadPlugins({ dir: join(dir, "нет-такого"), env });
    expect(result.plugins).toEqual([]);
    expect(result.errors).toEqual([]);
  });

  it("загружает одобренный плагин и отдаёт инструменты", async () => {
    const path = join(plugins, "calc.mjs");
    writeFileSync(path, GOOD_PLUGIN);
    writeApproval(path, fileHash(path), env);

    const result = await loadPlugins({ dir: plugins, env });
    expect(result.errors).toEqual([]);
    expect(result.plugins.map((p) => p.name)).toContain("calc");

    const registry = pluginRegistry(result.plugins);
    expect(registry.has("plugin_echo")).toBe(true);
    expect(await registry.run("plugin_echo", { text: "привет" })).toBe("echo: привет");
    // ошибка инструмента возвращается строкой, а не падением
    expect(await registry.run("plugin_boom", {})).toContain("Ошибка плагина plugin_boom");
    expect(await registry.run("нет_такого", {})).toContain("неизвестный инструмент");
  });

  it("отказ на подтверждении — плагин пропущен", async () => {
    const path = join(plugins, "calc2.mjs");
    writeFileSync(path, GOOD_PLUGIN.replace('"calc"', '"calc2"'));

    const result = await loadPlugins({
      dir: plugins,
      env,
      approve: async () => "no",
    });
    expect(result.skipped).toContain("calc2.mjs");
    expect(result.plugins.map((p) => p.name)).not.toContain("calc2");
  });

  it("«always» запоминает хеш и второй раз не спрашивает", async () => {
    const path = join(plugins, "calc3.mjs");
    writeFileSync(path, GOOD_PLUGIN.replace('"calc"', '"calc3"'));
    let asked = 0;

    await loadPlugins({
      dir: plugins,
      env,
      approve: async () => {
        asked++;
        return "always";
      },
    });

    await loadPlugins({
      dir: plugins,
      env,
      approve: async () => {
        asked++;
        return "always";
      },
    });

    // спросили только про calc3 (calc и calc3 уже одобрены), второй проход — без вопросов
    const askedFirst = asked;
    expect(askedFirst).toBeLessThanOrEqual(2);
    expect(readApprovals(env)[path]).toBe(fileHash(path));
  });

  it("битый плагин попадает в errors, а не роняет загрузку", async () => {
    const path = join(plugins, "broken.mjs");
    writeFileSync(path, "export default { name: 'broken' };");
    writeApproval(path, fileHash(path), env);

    const result = await loadPlugins({ dir: plugins, env });
    expect(result.errors.join(" ")).toMatch(/broken\.mjs/);
  });
});
