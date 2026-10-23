import { describe, expect, it } from "vitest";
import { globToRegExp } from "../src/tools/search.js";
import { htmlTitle, htmlToText, truncate } from "../src/tools/html.js";

describe("globToRegExp", () => {
  it("*.ts матчит только файлы корня", () => {
    const re = globToRegExp("*.ts");
    expect(re.test("main.ts")).toBe(true);
    expect(re.test("src/main.ts")).toBe(false);
  });

  it("src/*.md матчит один уровень", () => {
    const re = globToRegExp("src/*.md");
    expect(re.test("src/readme.md")).toBe(true);
    expect(re.test("src/a/readme.md")).toBe(false);
  });

  it("**/ матчит любую глубину, включая ноль", () => {
    const re = globToRegExp("**/*.json");
    expect(re.test("package.json")).toBe(true);
    expect(re.test("config/app.json")).toBe(true);
    expect(re.test("a/b/c/app.json")).toBe(true);
  });

  it("? матчит один символ", () => {
    const re = globToRegExp("file?.ts");
    expect(re.test("file1.ts")).toBe(true);
    expect(re.test("file12.ts")).toBe(false);
  });

  it("точки экранируются, а не работают как wildcard", () => {
    const re = globToRegExp("a.b");
    expect(re.test("a.b")).toBe(true);
    expect(re.test("axb")).toBe(false);
  });
});

describe("htmlToText", () => {
  it("выкидывает скрипты и стили, режет теги", () => {
    const html =
      "<html><head><title>Заголовок</title><style>p{color:red}</style></head>" +
      "<body><script>alert(1)</script><h1>Имя</h1><p>Текст &amp; ещё</p></body></html>";

    const text = htmlToText(html);
    expect(text).not.toContain("alert");
    expect(text).not.toContain("color:red");
    expect(text).toContain("Имя");
    expect(text).toContain("Текст & ещё");
    expect(htmlTitle(html)).toBe("Заголовок");
  });

  it("декодирует числовые сущности", () => {
    expect(htmlToText("<p>&#1055;&#1088;&#1080;</p>")).toBe("При");
  });

  it("схлопывает пустые строки", () => {
    expect(htmlToText("<p>a</p><p>b</p><p>c</p>").split("\n").filter(Boolean)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("без title возвращает null", () => {
    expect(htmlTitle("<p>без заголовка</p>")).toBeNull();
  });
});

describe("truncate", () => {
  it("короткий текст не трогает", () => {
    expect(truncate("abc", 10)).toBe("abc");
  });

  it("обрезает по границе слова и помечает", () => {
    const text = "слово ".repeat(20);
    const out = truncate(text, 30);
    const body = out.split("\n")[0];

    expect(body.length).toBeLessThanOrEqual(30);
    expect(body.endsWith("слово")).toBe(true);
    expect(out).toContain("[обрезано");
  });
});
