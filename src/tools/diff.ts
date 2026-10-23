/**
 * Компактная построчная разница «до/после» для правок файлов.
 *
 * Полноценный unified diff тут не нужен: цель — чтобы человек и модель видели,
 * что реально изменилось, не читая файл целиком. Считаем общий префикс и суффикс,
 * середину показываем как удалённые/добавленные строки.
 */

const MAX_LINES = 20;

export function diffSummary(oldText: string | null, newText: string): string {
  if (oldText === null) {
    const added = newText.split("\n").length;
    return `новый файл, ${added} строк`;
  }
  if (oldText === newText) return "";

  const before = oldText.split("\n");
  const after = newText.split("\n");

  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;

  let endBefore = before.length - 1;
  let endAfter = after.length - 1;
  while (endBefore >= start && endAfter >= start && before[endBefore] === after[endAfter]) {
    endBefore--;
    endAfter--;
  }

  const removed = before.slice(start, endBefore + 1);
  const added = after.slice(start, endAfter + 1);

  // Обрезка по MAX_LINES на каждую сторону — большие перезаписи не должны топить консоль.
  const clip = (lines: string[]): string[] => {
    if (lines.length <= MAX_LINES) return lines;
    return [...lines.slice(0, MAX_LINES), `... ещё ${lines.length - MAX_LINES} строк`];
  };

  const body = [
    ...clip(removed).map((line) => `- ${line}`),
    ...clip(added).map((line) => `+ ${line}`),
  ];

  if (body.length === 0) return "";
  return [`@@ строки ${start + 1}–${Math.max(start + 1, endBefore + 1)} @@`, ...body].join("\n");
}

/** Короткая сводка для строки результата инструмента: «+3 -1». */
export function diffStat(oldText: string | null, newText: string): string {
  if (oldText === null) return `+${newText.split("\n").length} -0`;
  if (oldText === newText) return "+0 -0";

  const before = oldText.split("\n");
  const after = newText.split("\n");
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endBefore = before.length - 1;
  let endAfter = after.length - 1;
  while (endBefore >= start && endAfter >= start && before[endBefore] === after[endAfter]) {
    endBefore--;
    endAfter--;
  }

  return `+${Math.max(0, endAfter - start + 1)} -${Math.max(0, endBefore - start + 1)}`;
}
