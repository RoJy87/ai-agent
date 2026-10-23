import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  setWorkingDir,
  undoLastFileEdit,
  toolEditFile,
  toolInsertLines,
  toolListFiles,
  toolReadFile,
  toolReplaceLines,
  toolWriteFile,
} from "../src/tools/filesystem.js";

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ai-assistant-test-"));
  setWorkingDir(dir);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("filesystem: чтение и запись", () => {
  it("пишет файл и создаёт вложенные директории", () => {
    const result = toolWriteFile("nested/deep/file.ts", "const a = 1;\n");
    expect(result).toContain("Файл записан");

    const read = toolReadFile("nested/deep/file.ts");
    expect(read).toBe("1\tconst a = 1;\n2\t");
  });

  it("возвращает ошибку на отсутствующий файл", () => {
    expect(toolReadFile("nope.ts")).toContain("Ошибка: файл не найден");
  });

  it("не даёт читать директорию как файл", () => {
    expect(toolReadFile("nested")).toContain("Ошибка: это не файл");
  });
});

describe("filesystem: правки", () => {
  it("replace_lines заменяет диапазон строк", () => {
    toolWriteFile("edit.ts", "a\nb\nc\nd\n");
    const result = toolReplaceLines("edit.ts", 2, 3, "B\nC");

    expect(result).toContain("Заменено строк 2-3");
    expect(toolReadFile("edit.ts")).toBe("1\ta\n2\tB\n3\tC\n4\td\n5\t");
  });

  it("replace_lines отказывается выходить за границы файла", () => {
    toolWriteFile("short.ts", "a\n");
    expect(toolReplaceLines("short.ts", 5, 6, "x")).toContain("вне диапазона");
  });

  it("insert_lines вставляет после указанной строки и в начало файла", () => {
    toolWriteFile("ins.ts", "a\nb\n");

    toolInsertLines("ins.ts", 1, "middle");
    expect(toolReadFile("ins.ts")).toBe("1\ta\n2\tmiddle\n3\tb\n4\t");

    toolInsertLines("ins.ts", 0, "top");
    expect(toolReadFile("ins.ts")).toBe("1\ttop\n2\ta\n3\tmiddle\n4\tb\n5\t");
  });

  it("insert_lines отказывается при отрицательном after_line", () => {
    toolWriteFile("ins2.ts", "a\n");
    expect(toolInsertLines("ins2.ts", -1, "x")).toContain("вне диапазона");
  });

  it("edit_file меняет только первое вхождение и ругается, если текста нет", () => {
    toolWriteFile("e.ts", "let a = 1;\nlet a = 1;\n");

    toolEditFile("e.ts", "let a = 1;", "let a = 2;");
    expect(toolReadFile("e.ts")).toBe("1\tlet a = 2;\n2\tlet a = 1;\n3\t");

    expect(toolEditFile("e.ts", "не такого текста", "x")).toContain("текст для замены не найден");
  });
});

describe("filesystem: обход директорий", () => {
  it("list_files показывает файлы и пропускает мусорные директории", () => {
    mkdirSync(join(dir, "node_modules/pkg"), { recursive: true });
    writeFileSync(join(dir, "node_modules/pkg/index.js"), "module.exports = {};\n");

    const listing = toolListFiles("");
    expect(listing).toContain("nested/deep/file.ts");
    expect(listing).not.toContain("node_modules");
  });

  it("list_files возвращает ошибку на несуществующую директорию", () => {
    expect(toolListFiles("нет-такой")).toContain("Ошибка: директория не найдена");
  });
});

describe("filesystem: откат правок", () => {
  it("undo удаляет созданный файл", () => {
    toolWriteFile("undo-new.ts", "const a = 1;\n");
    expect(toolReadFile("undo-new.ts")).toContain("const a = 1;");

    expect(undoLastFileEdit()).toContain("удалён созданный файл");
    expect(toolReadFile("undo-new.ts")).toContain("Ошибка: файл не найден");
  });

  it("undo возвращает прежнее содержимое", () => {
    toolWriteFile("undo-edit.ts", "before\n");
    toolWriteFile("undo-edit.ts", "after\n");

    expect(undoLastFileEdit()).toContain("восстановлено");
    expect(toolReadFile("undo-edit.ts")).toBe("1\tbefore\n2\t");
  });

  it("undo по edit_file тоже работает", () => {
    toolWriteFile("undo-match.ts", "let x = 1;\n");
    toolEditFile("undo-match.ts", "let x = 1;", "let x = 2;");
    undoLastFileEdit();

    expect(toolReadFile("undo-match.ts")).toContain("let x = 1;");
  });

  it("откатывать нечего — понятное сообщение", () => {
    for (let i = 0; i < 40; i++) undoLastFileEdit(); // вычерпываем стек до конца
    expect(undoLastFileEdit()).toContain("Откатывать нечего");
  });

  it("результат write_file содержит diff-статистику", () => {
    const result = toolWriteFile("stat.ts", "a\nb\n");
    expect(result).toContain("+3 -0");
  });
});
