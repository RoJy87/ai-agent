# Состояние проекта (живой документ)

Обновляется в каждом шаге. Читать перед любой задачей. Правила — `AGENTS.md`,
карта кода — `docs/ARCHITECTURE.md`, план — `docs/ROADMAP.md`.

**Дата последнего обновления:** 2026-10-23
**Этап:** P0 и P1 закрыты, следующий — P2 (ежедневный UX).

## Что это

CLI-агент-программист на TypeScript: интерактивный REPL, агентный цикл с инструментами,
MCP-серверы, любой OpenAI-совместимый endpoint (LM Studio, Ollama, облако).
Цель — инструмент уровня Hermes / Codex CLI / Claude Code.

## Готово

| Что | Артефакт / доказательство |
| --- | --- |
| Базовый агентный цикл (стриминг + фолбэк-парсер тулколов) | `src/core/loop.ts`, `src/core/streaming.ts` |
| 9 инструментов + MCP | `src/tools/*`, `src/core/mcp.ts`; E2E-смоук: context7 подключился, модель вызвала `read_file` + `search_files` |
| История с обрезкой по бюджету профиля | `src/core/history.ts` |
| P0.1 Утечка листенеров в UI | `src/ui/console.ts`: один `close`-обработчик; проверено 15 циклов ввода → 1 листенер, warning не появляется (до фикса падало на 11-м) |
| P0.2 Ctrl+C прерывает сам HTTP-запрос | `src/core/loop.ts`: `signal` передаётся вторым аргументом `create()`; проверено на фейковом SSE-endpoint — сервер видит ABORT через 2.5 с, в консоли «Прервано.» |
| P0.3 `npm audit` чистый | было 10 (1 critical), стало 0 после бампа `@modelcontextprotocol/sdk` 1.29 → 1.32.1 + `npm audit fix` |
| P0.4 ESLint 10 + Prettier | `eslint.config.mjs`, `.prettierrc.json`; линт нашёл мёртвый код в `src/tools/search.ts` — удалён |
| P0.5 Vitest, 33 теста | `test/*.test.ts` (`args`, `streaming`, `history`, `filesystem`) |
| P0.6 CI | `.github/workflows/ci.yml` — Node 22, `npm ci` → build → lint → test |
| P0.7 Метаданные пакета | `package.json`: license MIT, repository, keywords, `engines.node >= 20.11`; `LICENSE` |
| P0.8 Чистая сборка | `npm run build` = `rimraf dist && tsc` |
| P1.1 Конфиг без пересборки | `src/core/config.ts`: файл → env → флаги, синглтон `getConfig()`; дефолты в `src/config.ts` |
| P1.2 Флаги | `--base-url`, `--config`, `--max-rounds`, `--no-mcp` (+ прежние `--path/--profile/--model`) |
| P1.3 `--model` больше не игнорируется | `activeProfile()` накладывает модель поверх профиля; проверено тестом и вживую |
| P1.4 Автоподхват моделей | `listModels()` + предупреждение со списком; E2E на Ollama (`:11434`) — конфиг из файла, ответ модели без пересборки |
| P1.5 `test_connection` на конфиге | принимает `--base-url/--model/--config`, работает с любым endpoint |
| Документация | `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/STATE.md`, README |

Гейт: `npm run verify` (build + lint + test) — зелёный на коммитах P0 и P1.

## Решения (ADR)

| # | Решение | Почему |
| --- | --- | --- |
| 1 | Стек: tsc без бандлера, ESM, npm | меньше слоёв — быстрее цикл разработки; «не раздувать стек» |
| 2 | Vitest, а не Jest | нативный ESM/TS, без babel/ts-jest конфигов |
| 3 | ESLint 10 без type-checked правил на этом этапе | `any` живёт на границе с моделью (JSON аргументов); включим в P3 после типизации |
| 4 | Prettier отдельной командой, не в `verify` | форматирование не должно ронять CI из-за чужого файла |
| 5 | Планы агента в `.hermes/` (gitignored) | репо не засоряется, план всё равно локальный |
| 6 | AbortSignal передаётся вторым аргументом `create()`, не в body | в openai SDK `signal` — часть `RequestOptions`; в body `tsc` ругается TS2769 |
| 7 | Прерывание подтверждается `checkInterrupted()` после цикла стрима | итератор после abort может завершиться молча — иначе нет «Прервано.» |
| 8 | Конфиг: файл → env → флаги, всё в одном `AppConfig` | один тип на все источники; никакой магии с частичными объектами |
| 9 | API-ключ только из env/файла, не из флага | флаг попадёт в историю shell; в конфиг-файле права 600 |
| 10 | Профиль задаёт и модель, и лимиты; `--model` меняет только модель | лимиты контекста/усечения привязаны к размеру модели |
| 11 | Проверка `/models` — best-effort, не блокирует старт | некоторые прокси не реализуют `/models`, падать из-за этого нельзя |

## Грабли (проверено на этой машине)

- Локально Node 26, в CI Node 22 — собирать и тестировать надо так, чтобы работало на обоих
  (`engines >= 20.11`).
- Vitest резолвит `./x.js` → `./x.ts`, поэтому импорты в тестах пишутся как в `src` (с `.js`).
- LM Studio на этой машине не запущен, зато есть Ollama с cloud-моделями: `--base-url
  http://localhost:11434/v1 --model glm-5.3-flash:cloud` работает без пересборки.
- Проверка «живого» endpoint без модели: фейковый SSE-сервер на `:1234` (см. историю сессии);
  годится для проверки стриминга, abort и парсинга чанков.
- ESLint 10 добавил `preserve-caught-error`: `throw new Error(msg)` внутри `catch` требует
  `{ cause: e }`, иначе линт красный.

## Как продолжить

```bash
npm install
npm run verify            # build + lint + test — должен быть зелёный
npm run test:connection -- --base-url http://localhost:11434/v1
node dist/main.js -c ~/.config/ai-assistant/config.json --path ~/projects/<проект>
```

Дальше по плану — **P2**: `/help`, `/model` (смена модели на ходу), автосейв сессий +
`/sessions` `/resume`, `/undo` последней правки, счётчик токенов, многострочный ввод,
diff-превью перед записью. Детали — `docs/ROADMAP.md`.

## Открытые вопросы

- P4 (подтверждения перед `run_command`/записью, песочница путей) — делаем после P2;
  до этого агент исполняет всё без спроса, что нормально только для доверенной локальной машины.
- Нужен ли публичный `npm publish` или достаточно `npm link` — решить к концу P2.
