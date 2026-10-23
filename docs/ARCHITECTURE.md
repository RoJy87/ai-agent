# Архитектура и карта проекта

Карта «что где лежит и как связано». Правила — `AGENTS.md`, статус — `docs/STATE.md`.

## Поток одного хода

```
stdin (readline, ui/console.ts)
  └─ main.ts: REPL, разбор /exit /clear, создание UI + MCPManager + ConversationHistory
       └─ core/loop.ts: runAgentTurn(history, ui, mcpManager)
            ├─ core/client.ts: getClient() → OpenAI SDK на LM_STUDIO_BASE_URL, getProfile()
            ├─ chat.completions.create({ stream: true, tools: TOOL_SCHEMAS })
            ├─ core/streaming.ts: StreamAccumulator собирает текст и tool_calls из чанков
            ├─ tools/definitions.ts: TOOL_REGISTRY → выбранный инструмент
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
| `src/main.ts` | точка входа, флаги commander, REPL-цикл, регистрация MCP | новый флаг/команда REPL |
| `src/config.ts` | все настройки и профили моделей (пока хардкод) | новый параметр, профиль, MCP-сервер |
| `src/core/client.ts` | singleton OpenAI-клиента + активный профиль | смена транспорта/провайдера |
| `src/core/loop.ts` | агентный цикл, стриминг/нестриминг, исполнение тулов, прерывание | логика хода, лимиты, ретраи |
| `src/core/streaming.ts` | аккумулятор чанков, сборка tool_calls, фолбэк-парсер | разбор ответа модели |
| `src/core/history.ts` | история сообщений, обрезка старых обменов, сжатие `write_file` | контекст, компакция |
| `src/core/mcp.ts` | запуск MCP-серверов по stdio, список тулов, вызов | MCP-поведение |
| `src/tools/definitions.ts` | JSON-схемы тулов + реестр имя→функция | новый инструмент |
| `src/tools/*.ts` | реализации инструментов | поведение инструмента |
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

Все они OpenAI-совместимы, поэтому код один — различается только `baseURL`, `apiKey` и имя модели.
Сейчас это константы в `src/config.ts` (менять = править TS и пересобирать).
Целевое состояние (P1): конфиг из env + `~/.config/ai-assistant/config.json`, флаги
`--base-url` / `--model`, проверка доступных моделей при старте.

| Провайдер | baseURL | apiKey |
| --- | --- | --- |
| LM Studio | `http://localhost:1234/v1` | любой (`lm-studio`) |
| Ollama | `http://localhost:11434/v1` | любой (`ollama`) |
| OpenAI-совместимое облако | `https://<host>/v1` | реальный ключ (только из env) |

## Данные на диске

Проект ничего не пишет за пределами рабочей директории (`--path`), которую получают
`tools/filesystem.ts` и `tools/terminal.ts` через `setWorkingDir`. Истории сессий пока нет —
она в памяти процесса и теряется при выходе (P2: автосейв).

## Тесты

`test/` — юнит-тесты Vitest на чистую логику: аккумулятор стрима, парсер аргументов,
история/компакция, файловые инструменты. Сеть, модель и MCP в тестах не участвуют.
E2E-проверка делается вручную на живом endpoint (`npm run test:connection`).
