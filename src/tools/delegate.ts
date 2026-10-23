import { getConfig } from "../core/config.js";
import { consumeDelegation, runSubagents } from "../core/subagent.js";
import { turnSignal } from "../core/abort.js";

/** Тул родителя: запустить субагентов (только чтение) и вернуть их отчёты. */
export async function toolDelegateTasks(tasks: string[]): Promise<string> {
  const config = getConfig();

  if (!config.subagents) return "Субагенты отключены (--no-subagents)";

  const batch = Array.isArray(tasks) ? tasks.filter((t) => typeof t === "string" && t.trim()) : [];
  if (batch.length === 0) return "Ошибка: нужен непустой массив tasks";
  if (consumeDelegation(config.maxDelegations)) {
    return `Лимит субагентов исчерпан: ${config.maxDelegations} запусков за сессию`;
  }

  const results = await runSubagents(batch, {
    maxRounds: config.subagentRounds,
    timeoutMs: config.subagentTimeoutMs,
    signal: turnSignal(),
  });

  return results
    .map((r, i) => {
      const head = `### Задача ${i + 1}: ${r.task}`;
      const tail = r.ok ? r.output : `НЕ ВЫПОЛНЕНО: ${r.output}`;
      return `${head}\n${tail}\n(раундов: ${r.rounds}, токенов: ${r.usage.prompt + r.usage.completion})`;
    })
    .join("\n\n");
}
