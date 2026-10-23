import { describe, expect, it } from "vitest";
import { diffStat, diffSummary } from "../src/tools/diff.js";

describe("diffSummary", () => {
  it("для нового файла сообщает число строк", () => {
    expect(diffSummary(null, "a\nb\nc")).toBe("новый файл, 3 строк");
  });

  it("без изменений молчит", () => {
    expect(diffSummary("a\nb", "a\nb")).toBe("");
  });

  it("показывает удалённую и добавленную строку", () => {
    const diff = diffSummary("one\ntwo\nthree", "one\nTWO\nthree");

    expect(diff).toContain("@@ строки 2–2 @@");
    expect(diff).toContain("- two");
    expect(diff).toContain("+ TWO");
  });

  it("обрезает длинные куски", () => {
    const before = Array.from({ length: 40 }, (_, i) => `old${i}`).join("\n");
    const after = Array.from({ length: 40 }, (_, i) => `new${i}`).join("\n");
    const diff = diffSummary(before, after);

    expect(diff).toContain("... ещё 20 строк");
  });
});

describe("diffStat", () => {
  it("новый файл — только добавления", () => {
    expect(diffStat(null, "a\nb")).toBe("+2 -0");
  });

  it("замена одной строки — +1 -1", () => {
    expect(diffStat("a\nb\nc", "a\nB\nc")).toBe("+1 -1");
  });

  it("без изменений — нули", () => {
    expect(diffStat("a", "a")).toBe("+0 -0");
  });

  it("добавление строки в конец — +1 -0", () => {
    expect(diffStat("a\n", "a\nb\n")).toBe("+1 -0");
  });
});
