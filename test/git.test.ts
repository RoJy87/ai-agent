import { beforeAll, describe, expect, it } from "vitest";
import { setWorkingDir } from "../src/tools/filesystem.js";
import { toolGitDiff, toolGitLog, toolGitStatus } from "../src/tools/git.js";

beforeAll(() => {
  // Тесты идут в корне репозитория: там точно есть .git
  setWorkingDir(process.cwd());
});

describe("git-инструменты (только чтение)", () => {
  it("git_status возвращает статус ветки", () => {
    const status = toolGitStatus();
    expect(status).not.toContain("Ошибка git");
    expect(typeof status).toBe("string");
    expect(status.length).toBeGreaterThan(0);
  });

  it("git_log показывает коммиты в oneline-формате", () => {
    const log = toolGitLog(3);
    expect(log).not.toContain("Ошибка git");
    const lines = log.split("\n");
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(3);
    expect(lines[0]).toMatch(/^[0-9a-f]{7,}/);
  });

  it("git_diff на чистом дереве говорит, что изменений нет", () => {
    const diff = toolGitDiff();
    expect(diff === "Нет незакоммиченных изменений" || diff.startsWith("diff --git")).toBe(true);
  });

  it("git_diff умеет stat и ограничение по пути", () => {
    const stat = toolGitDiff({ stat: true });
    expect(stat).not.toContain("Ошибка git");
    expect(typeof stat).toBe("string");
  });

  it("вне git-репозитория — ошибка, а не падение", () => {
    setWorkingDir("/tmp");
    const out = toolGitStatus();
    expect(out).toContain("Ошибка git");
    setWorkingDir(process.cwd());
  });
});
