# AI Assistant (TypeScript)

Интерактивный агентный ассистент для программирования, работающий на локальных LLM
(LM Studio, Ollama) и облачных моделях через OpenAI-совместимый API.

## Документация

| Файл | Что внутри |
| --- | --- |
| [`AGENTS.md`](AGENTS.md) | правила для ИИ-агентов и людей: стек, границы, гейт перед коммитом |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | карта проекта: что где лежит, поток хода, как добавить инструмент/провайдера |
| [`docs/STATE.md`](docs/STATE.md) | текущий этап, что готово, ADR, грабли, как продолжить |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | фазы P0–P5 |

Документация — часть работы: после каждого шага обновляются STATE/ARCHITECTURE.

---

## Возможности

- Интерактивный чат с моделью в контексте любого проекта
- 9 встроенных инструментов: чтение/запись/редактирование файлов, терминал, поиск по коду, поиск в интернете
- Стриминг ответов
- 3 профиля моделей (light / medium / heavy)
- MCP-серверы через официальный `@modelcontextprotocol/sdk`
- Обрезка истории под контекстное окно профиля
- Fallback парсинг tool calls из текста для слабых моделей

## Требования

- Node.js 20.11+
- [LM Studio](https://lmstudio.ai/) с загруженной моделью (или Ollama / любой OpenAI-совместимый API)

## Установка

```bash
git clone <repo-url>
cd ai-assistant-ts

npm install
npm run build
```

Разработка: `npm run verify` — сборка, линт и тесты одной командой (`build` + `lint` + `test`).
Отдельно: `npm run lint`, `npm test`, `npm run format`.

### Глобальная команда `ai`

Чтобы запускать ассистента из любой директории одной командой:

```bash
npm link
```

После этого команда `ai` доступна глобально:

```bash
cd ~/projects/my-app
ai                        # работает в текущей папке
ai --profile light        # с профилем
ai --path ~/other/project # в другой папке
```

Чтобы убрать: `npm unlink -g ai-assistant`

## Настройка LM Studio

1. Скачай и запусти [LM Studio](https://lmstudio.ai/)
2. Загрузи модель (рекомендуется **Qwen 2.5 Coder 32B Instruct**)
3. **Local Server** → **Start Server**
4. Проверь соединение:

```bash
npm run test:connection
```

5. Скопируй имя модели в `src/config.ts` (в нужный профиль):

```typescript
MODEL_PROFILES: {
  light: {
    model: "qwen2.5-coder-14b-instruct",  // ← имя из LM Studio
    ...
  },
}
```

6. Пересобери после изменения конфига:

```bash
npm run build
```

## Запуск

```bash
# Если сделал npm link — просто:
ai

# Или через npm/node:
npm start
node dist/main.js

# Флаги работают одинаково:
ai --path ~/projects/my-app       # в контексте проекта
ai --profile light                # для слабых ПК (7-14B)
ai --profile heavy                # для мощных (70B+)
ai --model my-custom-model-name   # кастомная модель

# Сборка + запуск одной командой
npm run dev
```

## Использование

```
╭────────────────── AI Assistant ──────────────────╮
│ Проект:  /home/user/projects/my-app              │
│ Профиль: medium                                  │
╰────── /exit — выход  /clear — очистить историю ──╯

>
```

Примеры запросов:

```
> Создай REST API на Express с TypeScript
> Прочитай index.ts и добавь валидацию
> Найди все TODO в проекте
> Найди в интернете документацию по Prisma
> Сделай отчёт и сохрани в report.md
```

### Команды

| Команда          | Действие                                       |
| ---------------- | ---------------------------------------------- |
| `/exit`, `/quit` | Выход                                          |
| `/clear`         | Очистить историю диалога                       |
| `Ctrl+C`         | Прервать текущий ход модели (повторно — выход) |

## Профили моделей

| Параметр           | light (7-14B) | medium (32B)   | heavy (70B+) |
| ------------------ | ------------- | -------------- | ------------ |
| Контекстное окно   | 8K            | 32K            | 128K         |
| Max токенов ответа | 2048          | 8192           | 16384        |
| Лимит истории      | ~5-8 обменов  | ~20-30 обменов | Очень много  |
| Качество           | Базовое       | Хорошее        | Отличное     |

**Реальный размер контекста задаётся в LM Studio** при загрузке модели.

## Инструменты

| Инструмент      | Описание                                   |
| --------------- | ------------------------------------------ |
| `read_file`     | Чтение файла (с номерами строк)            |
| `write_file`    | Создание / перезапись файла                |
| `replace_lines` | Замена строк по номерам                    |
| `insert_lines`  | Вставка текста после строки                |
| `edit_file`     | Замена текста по exact match               |
| `list_files`    | Список файлов                              |
| `run_command`   | Shell-команда                              |
| `search_files`  | Regex-поиск по файлам                      |
| `web_search`    | Поиск в интернете (DuckDuckGo через fetch) |

Плюс динамические инструменты от MCP-серверов.

## MCP-серверы

Настройка в `src/config.ts`:

```typescript
export const MCP_SERVERS: MCPServerConfig[] = [
  {
    name: "context7",
    command: "npx",
    args: ["-y", "@upstash/context7-mcp@latest"],
  },
];
```

Используется официальный `@modelcontextprotocol/sdk` — надёжнее чем ручной JSON-RPC.

Чтобы отключить: `MCP_SERVERS = []`

## Конфигурация

Все настройки в `src/config.ts`:

| Параметр             | Описание                 | По умолчанию               |
| -------------------- | ------------------------ | -------------------------- |
| `LM_STUDIO_BASE_URL` | Адрес LM Studio API      | `http://localhost:1234/v1` |
| `MODEL_PROFILES`     | Профили моделей          | light / medium / heavy     |
| `DEFAULT_PROFILE`    | Профиль по умолчанию     | `medium`                   |
| `MAX_TOOL_ROUNDS`    | Лимит раундов tool calls | `25`                       |
| `STREAM_RESPONSES`   | Стриминг                 | `true`                     |
| `MCP_SERVERS`        | MCP-серверы              | Context7                   |

После изменения конфига: `npm run build`

## Структура проекта

```
ai-assistant-ts/
  src/
    main.ts              — точка входа, REPL
    config.ts            — конфигурация и профили
    test_connection.ts   — проверка LM Studio
    core/
      client.ts          — singleton OpenAI клиент
      loop.ts            — agentic loop (ядро)
      streaming.ts       — парсер стрим-ответов
      history.ts         — история диалога + compaction
      mcp.ts             — MCP клиент (@modelcontextprotocol/sdk)
    tools/
      definitions.ts     — JSON-схемы инструментов + реестр
      filesystem.ts      — чтение/запись/редактирование файлов
      terminal.ts        — выполнение shell-команд
      search.ts          — regex-поиск по файлам
      web.ts             — поиск в интернете (fetch + DuckDuckGo HTML)
    prompts/
      system.ts          — системный промпт
    ui/
      console.ts         — chalk UI (стриминг, tool calls, ввод)
  dist/                  — скомпилированный JS (после npm run build)
```
