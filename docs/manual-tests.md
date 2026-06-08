# Чеклист ручного тестирования (реальные запуски)

Что проверено только офлайн/на фикстурах и требует подтверждения на живых CLI.
Отсортировано по приоритету (сверху — самое неподтверждённое/рискованное).

Общее: `RAW=1` у любого примера выключает красивый рендер и печатает сырой
NDJSON + stderr — используй, когда форма события не совпала и надо свериться.

---

## P0 — Multi-turn непрерывность (Фазы 2–3, проверен только плумбинг)

Офлайн доказано, что session id захватывается и прокидывается. НЕ доказано, что
CLI реально продолжает контекст на живой модели.

### 1. Codex resume — САМОЕ рискованное

Форма `codex exec resume <id>` написана по help, не по живому запуску.

```bash
RAW=1 npm run example:chat-codex
```
Проверить:
- [ ] turn 2 **не падает** (нет ошибки про неизвестный аргумент/сессию);
- [ ] turn 2 знает про `notes.md` из turn 1 (не переспрашивает, какой файл);
- [ ] `notes.md` содержит **обе** строки (cats + dogs);
- [ ] `chat.sessionId` непустой и стабилен между turn'ами;
- [ ] `lastChangedFiles: ['notes.md']`.

Если turn 2 стартует новую сессию или падает → смотреть `[raw]`/`[stderr]` и
править ветку resume в `src/adapters/codex.ts` (`buildCommand`).

### 2. Claude multi-turn

```bash
npm run example:chat-claude
```
- [ ] turn 2 помнит файл из turn 1;
- [ ] обе строки в файле; `turns: 2`; `sessionId` стабилен.

### 3. OpenCode multi-turn

```bash
npm run example:chat-opencode
```
- [ ] то же, что у claude;
- [ ] `--session` действительно возобновляет (а не `--continue`-семантика).

---

## P1 — `result.sessionId` на живых запусках

Захват id проверен на фикстурах; на живом результате — нет.

```bash
npm run example:opencode -- "привет"
npm run example:claude   -- "привет"
npm run example:codex    -- "привет"
```
- [ ] в выводе `=== result ===` поле `sessionId` непустое у всех трёх
  (opencode `ses_…`, claude uuid, codex thread uuid);
- [ ] то же значение лежит в `.agent-runs/run_*/run.json` и `result.json`.

---

## P2 — Reasoning («модель думает», best-effort, не видено вживую)

Парсинг reasoning писался по догадке о полях для opencode и codex.

### opencode (`--thinking` уже добавлен)
```bash
RAW=1 npm run example:opencode -- "Подумай пошагово и реши: сколько будет 17*23, объясни рассуждение"
```
- [ ] появляются строки `💭` (наш `agent.thinking`);
- [ ] если нет — в `[raw]` найти событие с reasoning и сверить форму поля
  (правится в `src/adapters/opencode.ts`).

### codex
```bash
RAW=1 npm run example:codex -- "Подумай пошагово и реши: сколько будет 17*23"
```
- [ ] есть `item` с `type:"reasoning"` → строки `💭`; иначе сверить поля.

### claude
- [ ] thinking-блоки появляются только при включённом extended thinking — может
  не быть в `-p`. Если в `[raw]` нет блоков `type:"thinking"` — это ожидаемо,
  не баг.

---

## P3 — Codex `command_execution` (не видено вживую)

Маппинг команд у codex (`⚙` / `command.finished` / exit code) — best-effort.

```bash
RAW=1 npm run example:codex -- "Запусти 'ls -la' и покажи список файлов"
```
- [ ] в `[raw]` есть `item` с `type:"command_execution"`;
- [ ] в красивом выводе строка `⚙ <cmd>` и корректный exit code;
- [ ] сверить имена полей (`command`, `exit_code`) с `src/adapters/codex.ts`.

---

## P4 — Reporter и режимы вывода (визуальная проверка)

- [ ] цвета реально рендерятся в твоём терминале (TTY); `NO_COLOR=1` их убирает;
- [ ] футер корректен: время · токены · стоимость · число файлов;
- [ ] многострочный текст ассистента переносится с гаттером `│`;
- [ ] пути файлов показываются относительно cwd, не абсолютные;
- [ ] `RAW=1 npm run example:opencode -- "..."` → нет красивого вывода, есть
  `[raw]` JSON (режим `output:'events'`);
- [ ] параллельно с `output:'pretty'` свои `run.on(...)` тоже срабатывают
  (можно временно добавить слушатель в пример).

---

## P5 — TLS / окружение

- [ ] opencode/claude работают с дефолтным `insecureTls:true`;
  `INSECURE_TLS=0 npm run example:opencode -- "..."` → если сертификаты валидны,
  тоже работает; если нет — видно TLS-ошибку в `[stderr]` (с `RAW=1`);
- [ ] codex: reconnect-ретраи (`Reconnecting…`) **не** ломают ран и **не**
  всплывают как `[error]` в красивом выводе; ран завершается `✓`.

---

## P6 — Крайние случаи Conversation (опционально)

- [ ] последовательность: вызвать `chat.start(a)` и сразу `chat.start(b)` без
  await первого → второй бросает «a turn is already in progress»;
- [ ] `chat.totalUsage` суммирует токены/стоимость по всем turn'ам;
- [ ] cwd одинаков для всех turn'ов (файлы накапливаются в одном репо).

---

## Что делать с расхождениями

Поля событий у CLI могут меняться между версиями. Если что-то не совпало:
1. перезапусти с `RAW=1`, найди реальное событие в `[raw]`;
2. поправь соответствующий `parseChunk` в `src/adapters/<cli>.ts`
   (парсеры намеренно толерантны и не бросают исключений);
3. по возможности обнови фикстуру `examples/fixtures/<cli>-stream-sample.jsonl`
   и прогони `npm run verify:<cli>`.
