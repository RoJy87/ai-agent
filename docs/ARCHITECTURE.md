# Архитектура и карта проекта

Карта «что где лежит и как связано». Правила — `AGENTS.md`, статус — `docs/STATE.md`.

## Поток одного хода

```
main.ts: resolveConfig(флаги) → setConfig() → probe /models → MCPManager → buildSystemPrompt
stdin (readline, ui/console.ts)
  └─ main.ts: REPL, разбор /exit /clear
       └─ core/loop.ts: runAgentTurn(history, ui, mcpManager)
            ├─ core/client.ts: getClient() → OpenAI SDK на config.baseUrl, getProfile() → активный профиль
            ├─ chat.completions.create({ stream: true, tools: TOOL_SCHEMAS })
            ├─ core/streaming.ts: StreamAccumulator собирает текст и tool_calls из чанков
            ├─ проверка: dry-run / подтверждение (ui.confirm) для изменяющих инструментов
            ├─ tools/definitions.ts: TOOL_REGISTRY → выбранный инструмент
            │    └─ delegate_tasks → core/subagent.ts: N дочерних циклов (только чтение,
            │       свой контекст, свой таймаут), в родителя возвращается только отчёт
            │    ├─ tools/filesystem.ts   read/write/replace/insert/edit/list
            │    ├─ tools/terminal.ts     run_command (execSync, блоклист долгоживущих)
            │    ├─ tools/search.ts       regex-обход файлов
            │    ├─ tools/web.ts          DuckDuckGo HTML
            │    └─ MCP (core/mcp.ts)     mcp_<server>_<tool>
            ├─ core/history.ts: addAssistantMessage / addToolResult (+ обрезка истории)
            └─ цикл до MAX_TOOL_ROUNDS (25), затем финальный текстовый ответ
```

Системный промпт (`prompts/system.ts`) собирается один раз при старте: описание инструментов,
список файлов проекта (первые 50), перечень MCP-тулов, правила поведения. Он лежит в
`history.messages[0]` и переживает `/clear`.

## Файлы

| Файл | Ответственность | Когда трогать |
| --- | --- | --- |
| `src/main.ts` | точка входа, флаги commander, REPL-цикл, регистрация MCP, проверка модели на endpoint | новый флаг/команда REPL |
| `src/config.ts` | дефолты и типы: профили, MCP-серверы, `AppConfig` | новый параметр по умолчанию |
| `src/core/config.ts` | разрешение конфига (файл → env → флаги), валидация, синглтон `getConfig()` | новый источник настроек |
| `src/core/client.ts` | OpenAI-клиент из конфига, `listModels()` | смена транспорта/провайдера |
| `src/core/loop.ts` | агентный цикл, стриминг/нестриминг, исполнение тулов, прерывание | логика хода, лимиты, ретраи |
| `src/core/args.ts` | разбор/починка JSON-аргументов + сужение типов (`str/num/flag/textEdits`) | разбор аргументов |
| `src/core/errors.ts` | `errMsg(error)` и `httpStatus(error)` для `unknown` из catch | обработка ошибок |
| `src/core/streaming.ts` | аккумулятор чанков, сборка tool_calls, фолбэк-парсер | разбор ответа модели |
| `src/core/history.ts` | история сообщений, обрезка старых обменов, сжатие `write_file` | контекст, компакция |
| `src/core/mcp.ts` | запуск MCP-серверов по stdio, список тулов, вызов | MCP-поведение |
| `src/core/session.ts` | сохранение/загрузка сессий (`~/.local/share/ai-assistant/sessions`) | формат сессии, `/resume` |
| `src/core/todo.ts` | чек-лист задачи: тул `todo`, `/todos`, хранение в сессии | планировщик |
| `src/core/plugins.ts` | загрузка внешних `.mjs`, подтверждение по sha256, регистрация тулов | контракт плагинов |
| `src/core/subagent.ts` | дочерние прогоны модели: свой контекст, только чтение, таймаут, бюджет на сессию | поведение субагентов |
| `src/core/abort.ts` | сигнал отмены текущего хода (общий для родителя и детей) | прерывание |
| `src/tools/delegate.ts` | тул `delegate_tasks`: проверка бюджета и сборка отчётов | политика делегирования |
| `src/tools/git.ts` | `git_status`, `git_diff`, `git_log` — только чтение | git-интеграция |
| `src/tools/definitions.ts` | JSON-схемы тулов + реестр имя→функция | новый инструмент |
| `src/tools/*.ts` | реализации инструментов | поведение инструмента |
| `src/tools/diff.ts` | компактная разница «до/после» для правок файлов | формат diff-вывода |
| `src/tools/html.ts` | HTML → текст для `web_fetch` | разбор страниц |
| `src/prompts/system.ts` | системный промпт | правила для модели |
| `src/ui/console.ts` | весь ввод/вывод, стриминг, Ctrl+C, статусы | UX терминала |
| `src/test_connection.ts` | проверка endpoint: модели, ответ, function calling | диагностика провайдера |

## Как добавить инструмент

1. Реализация в `src/tools/<группа>.ts` — функция `toolX(args): string | Promise<string>`,
   ошибки возвращаются строкой `Ошибка ...`.
2. Схема в `TOOL_SCHEMAS` (`tools/definitions.ts`) — имя, описание для модели, JSON Schema
   параметров, `required`.
3. Строка в `TOOL_REGISTRY` — имя → вызов реализации.
4. Строка в системный промпт (`prompts/system.ts`), если инструмент требует особого стиля
   использования.
5. Юнит-тест на реализацию (файловые — в tmpdir).
6. `npm run verify`.

## Как подключить провайдера (LM Studio / Ollama / облако)

Все они OpenAI-совместимы, поэтому код один — различается только `baseUrl`, `apiKey` и модель.
Настройки разрешаются в `src/core/config.ts` с приоритетом
**флаги CLI → env → `~/.config/ai-assistant/config.json` → дефолты** и кладутся в синглтон
`getConfig()`, откуда их читают клиент, цикл и main.

| Провайдер | baseUrl | apiKey |
| --- | --- | --- |
| LM Studio | `http://localhost:1234/v1` | любой (`lm-studio`) |
| Ollama | `http://localhost:11434/v1` | любой (`ollama`) |
| OpenAI-совместимое облако | `https://<host>/v1` | реальный ключ (только из env/файла) |

При старте `main.ts` делает best-effort `GET /models`: если модели из конфига нет в списке —
предупреждает и показывает доступные; если модель не задана и endpoint что-то вернул — берёт первую.
Недоступный endpoint не роняет процесс: агент просто идёт с конфигом и падает уже на первом ходе
с понятной ошибкой соединения.

## Безопасность (где что проверяется)

| Проверка | Где | Поведение |
| --- | --- | --- |
| Подтверждение `y/n/a` | `core/loop.ts` (`executeTool`) перед вызовом | отказ → инструмент не вызывается, модель получает «Отклонено» |
| `--dry-run` | там же | возвращается `[dry-run] <инструмент>: … — не выполнено` |
| Песочница путей | `tools/filesystem.ts` (`resolvePath`) | `null` → «Ошибка: путь вне проекта» |
| Блоклист команд | `tools/terminal.ts` (`findDestructiveCommand`, `findLongRunningCommand`) | строка `[ЗАБЛОКИРОВАНО] …` вместо выполнения |
| Плагины | `core/plugins.ts` + `ui.confirm` при старте | загрузка только после `y`; `a` запоминает sha256 файла в `plugins-approved.json` |
| Субагенты | `core/subagent.ts` | белый список инструментов проверяется ПРИ ИСПОЛНЕНИИ, не только в схемах; правки и команды недоступны |

Проверки живут в цикле и инструментах, а не в UI: инструменты остаются чистыми функциями,
их можно тестировать без интерактива.

## Данные на диске

| Что | Где |
| --- | --- |
| Конфиг | `~/.config/ai-assistant/config.json` (или `--config` / `AI_ASSISTANT_CONFIG`) |
| Сессии | `~/.local/share/ai-assistant/sessions/<id>.json` (автосейв после каждого хода) |
| Правки файлов проекта | только в рабочей директории `--path` |

Рабочую директорию получают `tools/filesystem.ts` и `tools/terminal.ts` через `setWorkingDir`.
Стек отката (`/undo`) живёт в памяти процесса; сессии хранят сообщения, метаданные, число ходов
и суммарные токены. При `XDG_CONFIG_HOME`/`XDG_DATA_HOME` пути сдвигаются соответственно.

## Типы и сборка

- `tsconfig.json` — dev/lint: `src` + `test`, `noEmit`. Его читает ESLint (`projectService`) и `npm run typecheck`.
- `tsconfig.build.json` — только `src`, кладёт JS в `dist`. Его запускает `npm run build`.
- Аргументы инструментов снаружи — `unknown` (`ToolArgs`); приведение к настоящим типам делает реестр
  в `tools/definitions.ts` через `str/num/flag/textEdits`. Внутри инструментов `any` нет.

## Тесты

`test/` — юнит-тесты Vitest на чистую логику: аккумулятор стрима, парсер аргументов,
история/компакция, файловые инструменты. Сеть, модель и MCP в тестах не участвуют.
E2E-проверка делается вручную на живом endpoint (`npm run test:connection`).
