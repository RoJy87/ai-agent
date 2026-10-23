/**
 * Планировщик задач агента: модель ведёт список шагов, человек видит его через `/todos`.
 * Семантика как у todo-инструмента Claude Code: вызов присылает ПОЛНЫЙ список заново,
 * а не отдельные патчи — так модель не рассинхронизирует состояние.
 */

export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled";

export interface TodoItem {
  id: string;
  text: string;
  status: TodoStatus;
}

const MARKS: Record<TodoStatus, string> = {
  pending: "[ ]",
  in_progress: "[~]",
  completed: "[x]",
  cancelled: "[-]",
};

const STATUSES = new Set<string>(Object.keys(MARKS));

export class TodoList {
  items: TodoItem[] = [];

  /** Полная замена списка. Неизвестный статус трактуем как pending, а не падаем. */
  replace(raw: unknown): void {
    if (!Array.isArray(raw)) {
      this.items = [];
      return;
    }

    this.items = raw.map((entry, index) => {
      const item = (entry ?? {}) as { text?: unknown; status?: unknown };
      const status = typeof item.status === "string" ? item.status : "pending";
      return {
        id: String(index + 1),
        text: typeof item.text === "string" ? item.text.trim() : "",
        status: (STATUSES.has(status) ? status : "pending") as TodoStatus,
      };
    });
  }

  add(texts: string[]): void {
    for (const text of texts) {
      const trimmed = text.trim();
      if (!trimmed) continue;
      this.items.push({ id: String(this.items.length + 1), text: trimmed, status: "pending" });
    }
  }

  setStatus(id: string, status: TodoStatus): string {
    const item = this.items.find((i) => i.id === id);
    if (!item) return `Нет задачи с id=${id}`;
    item.status = STATUSES.has(status) ? status : "pending";
    return `Задача ${id}: ${item.status}`;
  }

  get stats(): { total: number; done: number; active: number } {
    return {
      total: this.items.length,
      done: this.items.filter((i) => i.status === "completed").length,
      active: this.items.filter((i) => i.status === "in_progress").length,
    };
  }

  render(): string {
    if (this.items.length === 0) return "Список задач пуст";
    const lines = this.items.map((i) => `${MARKS[i.status]} ${i.id}. ${i.text}`);
    const { total, done } = this.stats;
    return `${lines.join("\n")}\n\nВыполнено ${done} из ${total}`;
  }

  toJSON(): TodoItem[] {
    return this.items;
  }

  load(items: TodoItem[] | undefined): void {
    this.items = Array.isArray(items) ? items.filter((i) => i?.text) : [];
  }
}

// Список один на процесс: инструмент и `/todos` должны видеть одно и то же.
const _todos = new TodoList();

export function getTodoList(): TodoList {
  return _todos;
}

export function toolTodo(raw: unknown): string {
  const list = getTodoList();

  if (Array.isArray(raw)) {
    list.replace(raw);
    return `Список задач обновлён\n${list.render()}`;
  }

  return list.render();
}
