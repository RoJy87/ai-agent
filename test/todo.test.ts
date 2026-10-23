import { beforeEach, describe, expect, it } from "vitest";
import { TodoList, getTodoList, toolTodo } from "../src/core/todo.js";

describe("TodoList", () => {
  let list: TodoList;

  beforeEach(() => {
    list = new TodoList();
  });

  it("заменяет список целиком и нумерует по порядку", () => {
    list.replace([{ text: "первый шаг" }, { text: "второй", status: "in_progress" }]);

    expect(list.items).toHaveLength(2);
    expect(list.items[0]).toMatchObject({ id: "1", status: "pending" });
    expect(list.items[1]).toMatchObject({ id: "2", status: "in_progress" });
  });

  it("неизвестный статус не ломает список", () => {
    list.replace([{ text: "шаг", status: "в процессе" }]);
    expect(list.items[0].status).toBe("pending");
  });

  it("считает выполненные и рисует маркеры", () => {
    list.replace([
      { text: "a", status: "completed" },
      { text: "b", status: "in_progress" },
      { text: "c" },
      { text: "d", status: "cancelled" },
    ]);

    const text = list.render();
    expect(text).toContain("[x] 1. a");
    expect(text).toContain("[~] 2. b");
    expect(text).toContain("[ ] 3. c");
    expect(text).toContain("[-] 4. d");
    expect(text).toContain("Выполнено 1 из 4");
  });

  it("add добавляет в конец и не плодит пустые", () => {
    list.add(["первый", "   ", "второй"]);
    expect(list.items.map((i) => i.text)).toEqual(["первый", "второй"]);
    expect(list.items[1].id).toBe("2");
  });

  it("setStatus меняет статус и ругается на неизвестный id", () => {
    list.replace([{ text: "шаг" }]);
    expect(list.setStatus("1", "completed")).toContain("completed");
    expect(list.items[0].status).toBe("completed");
    expect(list.setStatus("9", "completed")).toContain("Нет задачи");
  });

  it("пустой список — понятный рендер", () => {
    expect(list.render()).toBe("Список задач пуст");
  });

  it("load/toJSON переживают сохранение сессии", () => {
    list.replace([{ text: "a", status: "completed" }]);
    const saved = JSON.parse(JSON.stringify(list.toJSON()));

    const restored = new TodoList();
    restored.load(saved);
    expect(restored.items).toEqual(list.items);
  });

  it("битый вход трактуется как пустой список", () => {
    list.load(undefined);
    expect(list.items).toEqual([]);
    list.replace("не массив");
    expect(list.items).toEqual([]);
  });
});

describe("toolTodo", () => {
  it("с массивом обновляет общий список и возвращает рендер", () => {
    const result = toolTodo([{ text: "сделать X", status: "in_progress" }]);

    expect(result).toContain("Список задач обновлён");
    expect(result).toContain("[~] 1. сделать X");
    expect(getTodoList().items).toHaveLength(1);
  });

  it("без аргумента просто показывает текущий список", () => {
    expect(toolTodo(undefined)).toContain("Выполнено");
  });

  it("пустой массив очищает список", () => {
    toolTodo([]);
    expect(getTodoList().items).toEqual([]);
  });
});
