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
- 12 встроенных инструментов: файлы, терминал, поиск по коду (ripgrep), веб-поиск и чтение URL, атомарные патчи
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

## Провайдеры и конфиг

Работает с любым OpenAI-совместимым endpoint: LM Studio, Ollama, vLLM, облачные API.

| Провайдер | baseUrl | apiKey |
| --- | --- | --- |
| LM Studio | `http://localhost:1234/v1` | любой (`lm-studio`) |
| Ollama | `http://localhost:11434/v1` | любой (`ollama`) |
| Облако | `https://<host>/v1` | реальный ключ (только из env/файла) |

Приоритет настроек: **флаги CLI → переменные окружения → файл конфига → дефолты**.

### Файл конфига

`~/.config/ai-assistant/config.json` (или путь из `--config` / `AI_ASSISTANT_CONFIG`).
Все поля необязательные — чего нет, берётся из дефолтов:

```json
{
  "baseUrl": "http://localhost:11434/v1",
  "apiKey": "ollama",
  "profile": "medium",
  "model": "qwen2.5-coder:14b",
  "maxToolRounds": 25,
  "stream": true,
  "profiles": {
    "medium": { "model": "qwen2.5-coder:14b", "max_tokens": 4096 }
  },
  "mcpServers": [
    { "name": "context7", "command": "npx", "args": ["-y", "@upstash/context7-mcp@latest"] }
  ]
}
```

### Переменные окружения

`AI_ASSISTANT_BASE_URL`, `AI_ASSISTANT_API_KEY`, `AI_ASSISTANT_PROFILE`, `AI_ASSISTANT_MODEL`,
`AI_ASSISTANT_MAX_ROUNDS`, `AI_ASSISTANT_STREAM`, `AI_ASSISTANT_CONFIG` (путь к файлу).

### Флаги

`--base-url <url>`, `--profile <name>`, `--model <name>`, `--config <path>`,
`--max-rounds <n>`, `--no-mcp`. `--model` переопределяет модель профиля, его лимиты остаются.

### Быстрый старт с LM Studio

1. Скачай и запусти [LM Studio](https://lmstudio.ai/), загрузи модель, **Local Server → Start Server**.
2. Проверь соединение: `npm run test:connection`.
3. Имя модели из вывода положи в конфиг: `{ "model": "..." }` — пересборка не нужна.

### Быстрый старт с Ollama

```bash
ollama serve
ollama pull qwen2.5-coder:14b
ai --base-url http://localhost:11434/v1 --model qwen2.5-coder:14b
```

Если модель из конфига не найдена на endpoint, агент покажет список доступных и возьмёт первую.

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

| Команда           | Действие                                              |
| ----------------- | ----------------------------------------------------- |
| `/help`           | Справка по командам                                    |
| `/model [имя]`    | Показать доступные модели / сменить модель на ходу     |
| `/profile [имя]`  | Показать/сменить профиль (light / medium / heavy)      |
| `/sessions`       | Последние сохранённые сессии                           |
| `/resume [id]`    | Продолжить сессию (без id — последнюю)                 |
| `/undo`           | Откатить последнюю правку файла                        |
| `/usage`, `/cost` | Токены за сессию                                       |
| `/clear`          | Очистить историю диалога                               |
| `/exit`, `/quit`  | Выход                                                  |
| `Ctrl+C`          | Прервать текущий ход модели (повторно — выход)         |

Многострочный ввод: строка, оканчивающаяся на `\`, продолжается на следующей (`… `).
Сессии сохраняются автоматически в `~/.local/share/ai-assistant/sessions/`.
Правки файлов печатаются с diff-сводкой (`+`/`-`), `/undo` откатывает последнюю.

## Безопасность

По умолчанию агент **спрашивает разрешение** на каждое действие, которое меняет состояние:

```
  ? write_file: /your/project/src/app.ts
  Разрешить? [y]es / [n]o / [a]lways:
```

- `n` — действие не выполняется, модель получает «Отклонено пользователем» и меняет подход;
- `a` — разрешить этот инструмент до конца сессии;
- подтверждения касаются `run_command` и любых правок файлов, чтение не спрашивает.

Флаги:

| Флаг | Что делает |
| --- | --- |
| `--yolo` | не спрашивать подтверждений (только для доверенных задач) |
| `--dry-run` | показать план вызовов инструментов, ничего не выполняя |
| `--allow-outside` | разрешить файловые операции вне директории проекта |

Что ещё защищено:

- **Песочница путей** — файловые инструменты не выходят за `--path` (ни `../`, ни абсолютные пути).
- **Блоклист команд** — рекурсивное удаление корня и домашней директории, `mkfs*`,
  `dd of=/dev/sd*`, `shutdown`/`reboot`, fork-бомба, `curl … | sh`, `git clean -fdx`
  не выполняются никогда.
- **Блоклист долгоживущих процессов** — dev-серверы не запускаются (они вешают агент).

## Профили моделей

| Параметр           | light (7-14B) | medium (32B)   | heavy (70B+) |
| ------------------ | ------------- | -------------- | ------------ |
| Контекстное окно   | 8K            | 32K            | 128K         |
| Max токенов ответа | 2048          | 8192           | 16384        |
| Лимит истории      | ~5-8 обменов  | ~20-30 обменов | Очень много  |
| Качество           | Базовое       | Хорошее        | Отличное     |

**Реальный размер контекста задаётся в LM Studio** при загрузке модели.

## Инструменты

| Инструмент      | Описание                                              |
| --------------- | ----------------------------------------------------- |
| `read_file`     | Чтение файла с номерами строк, `offset`/`limit` для срезов |
| `write_file`    | Создание / перезапись файла                           |
| `apply_patch`   | Несколько точных замен в файле атомарно (основной способ правки) |
| `edit_file`     | Одна замена по точному тексту                         |
| `replace_lines` | Замена строк по номерам                               |
| `insert_lines`  | Вставка текста после строки                           |
| `list_files`    | Список файлов в директории                            |
| `glob_files`    | Поиск файлов по glob-шаблону (через ripgrep)          |
| `search_files`  | Regex-поиск по содержимому (ripgrep, уважает .gitignore) |
| `run_command`   | Shell-команда                                         |
| `web_search`    | Поиск в интернете (DuckDuckGo через fetch)            |
| `web_fetch`     | Чтение URL, HTML → текст                              |

Плюс динамические инструменты от MCP-серверов.

## MCP-серверы

Список серверов — в конфиге (`mcpServers`), по умолчанию Context7:

```json
{
  "mcpServers": [
    { "name": "context7", "command": "npx", "args": ["-y", "@upstash/context7-mcp@latest"] }
  ]
}
```

Используется официальный `@modelcontextprotocol/sdk` — надёжнее чем ручной JSON-RPC.

Отключить разово: флаг `--no-mcp`. Отключить насовсем: `"mcpServers": []` в конфиге.

## Конфигурация

Все настройки — в конфиге (файл / env / флаги, см. «Провайдеры и конфиг»).
Дефолты собраны в `src/config.ts`:

| Параметр        | Описание                 | По умолчанию               |
| --------------- | ------------------------ | -------------------------- |
| `baseUrl`       | Адрес OpenAI-совместимого API | `http://localhost:1234/v1` |
| `apiKey`        | Ключ (для локальных любой) | `lm-studio`              |
| `profiles`      | Профили моделей          | light / medium / heavy     |
| `profile`       | Профиль по умолчанию     | `medium`                   |
| `maxToolRounds` | Лимит раундов tool calls | `25`                       |
| `stream`        | Стриминг                 | `true`                     |
| `mcpServers`    | MCP-серверы              | Context7                   |

Менять конфиг можно без пересборки — пересборка нужна только для изменений кода.

## Структура проекта

```
ai-assistant-ts/
  src/
    main.ts              — точка входа, REPL, флаги
    config.ts            — дефолты и типы конфига
    test_connection.ts   — проверка endpoint (модели, ответ, function calling)
    core/
      config.ts          — разрешение конфига (файл → env → флаги), синглтон
      client.ts          — OpenAI клиент, список моделей endpoint-а
      loop.ts            — agentic loop (ядро)
      streaming.ts       — парсер стрим-ответов
      history.ts         — история диалога + обрезка
      mcp.ts             — MCP клиент (@modelcontextprotocol/sdk)
      args.ts            — разбор/починка JSON-аргументов tool_call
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
  test/                  — юнит-тесты Vitest
  docs/                  — архитектура, состояние, роадмап
  dist/                  — скомпилированный JS (после npm run build)
```

