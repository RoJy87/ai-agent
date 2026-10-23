# Дорожная карта

Порядок фаз и что считается «сделано». Закрытые пункты переезжают в `docs/STATE.md`,
из роадмапа не удаляются. Правила работы — `AGENTS.md`.

Цель: инструмент уровня Hermes / Codex CLI / Claude Code, работающий и с локальными
моделями (LM Studio, Ollama), и с облачными через OpenAI-совместимый API.

## P0 — Стабилизация и гейты  (сделано, см. STATE)

- [x] Утечка close-листенеров в `UI.getUserInput`
- [x] Ctrl+C реально прерывает запрос к модели (`signal`)
- [x] `npm audit` чистый (бамп MCP SDK)
- [x] ESLint 10 flat config + Prettier, скрипты `lint` / `format`
- [x] Vitest + юнит-тесты на чистую логику
- [x] GitHub Actions CI: build + lint + test на Node 22
- [x] Метаданные пакета: license, repository, description, keywords, engines
- [x] Чистая сборка (`clean` перед `tsc`)

## P1 — Конфиг без пересборки  (сделано, см. STATE)

- [x] Конфиг из env + `~/.config/ai-assistant/config.json`; приоритет: CLI-флаг > env > файл > дефолт
- [x] Флаги `--base-url`, `--config`, `--max-rounds`, `--no-mcp`
- [x] `--profile X --model Y` — модель больше не игнорируется
- [x] Автоподхват моделей с endpoint (`GET /models`) и предупреждение, если модели нет
- [x] `engines`/README: любой OpenAI-совместимый провайдер (LM Studio, Ollama, облако)

## P2 — Ежедневный UX  (сделано, см. STATE)

- [x] `/help` — команды и инструменты
- [x] `/model`, `/profile` — смена модели/профиля без рестарта
- [x] Автосейв сессий в `~/.local/share/ai-assistant/sessions/`, `/sessions`, `/resume [id]`
- [x] `/undo` — откат последней правки файла (стек на 20 шагов)
- [x] Учёт токенов (`usage`) после хода + `/usage` / `/cost`
- [x] Многострочный ввод: строка, оканчивающаяся на `\`
- [x] Diff-сводка (`+`/`-`) в результате правки файла

## P3 — Качество инструментов  (сделано, см. STATE)

- [x] `read_file` с `offset`/`limit`
- [x] `glob_files` + `search_files` на `ripgrep` (уважение к .gitignore, фолбэк без rg)
- [x] `web_fetch` — чтение URL (HTML → текст, без зависимостей)
- [x] `apply_patch` — мультиханковый exact match, атомарный
- [x] Ретраи с backoff на 429/5xx/сетевые сбои (3 попытки, прерываются Ctrl+C)
- [x] `recommendedTypeChecked` в ESLint: граница модели типизирована (`ToolArgs` + `str/num/flag/textEdits`,
      `errMsg`/`httpStatus`), 0 ошибок; `test/` линтуется без type-aware правил (типы проверяет `tsc`)
- [x] Разделены `tsconfig.json` (dev/lint: src+test, noEmit) и `tsconfig.build.json` (build: только src)

## P4 — Безопасность  (сделано, см. STATE)

- [x] Подтверждения `y / n / a` для `run_command` и записи файлов, флаг `--yolo`
- [x] Песочница путей: запрет выхода за `--path` (кроме `--allow-outside`)
- [x] Блоклист деструктивных команд (+ отдельно долгоживущие процессы)
- [x] `--dry-run` — показать план инструментов без исполнения

## P5 — Экстра

- [x] Todo-планировщик: тул `todo` + `/todos`, чек-лист живёт в сессии
- [x] Git-интеграция: `git_status` / `git_diff` / `git_log` — только чтение, коммитит человек
- [x] Плагины: внешние `.mjs` из `~/.config/ai-assistant/plugins`, подтверждение при загрузке,
      одобрение запоминается по sha256 файла
- [x] Суммаризация истории за флагом `--summarize` (обрезка → резюме моделью)
- [x] Субагенты: `delegate_tasks` (до 3 параллельно), свой контекст, только чтение,
      таймаут 120 с и 8 раундов на ребёнка, бюджет 3 запуска за сессию, `--no-subagents`

## P6 — Субагенты  (сделано, см. STATE)

- [x] `delegate_tasks`: до 3 детей параллельно, свой контекст, только чтение
- [x] Белый список тулов проверяется при исполнении; правки и команды детям недоступны
- [x] Таймаут 120 с, 8 раундов, бюджет 3 запуска за сессию, `--no-subagents`
- [x] Общий Ctrl+C: прерывание родителя останавливает детей (`core/abort.ts`)

## Не делаем (осознанно)

- TUI на React/Ink — пока хватает readline + chalk
- Собственный протокол вместо MCP
- Векторная память/RAG — сначала базовая надёжность
