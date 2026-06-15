# Презентация: CLI coding-агенты в режиме скрипта

Практическая демонстрация в три уровня:

1. **`1-native/`** — как запускать агентов «голыми руками»: `spawn`, сбор
   аргументов, разбор NDJSON построчно. Без единой библиотеки.
2. **`2-sdk/`** — то же через официальные SDK (Claude Agent SDK, Codex SDK).
3. **`3-library/`** — что даёт общий слой поверх (единые события, recording,
   replay, diff, сессии, worktree) — на примере этого репозитория.

Каждое демо — один маленький файл: показываешь код → рассказываешь → запускаешь.

## Подготовка (за день до)

- [ ] CLI на PATH и аутентифицированы: `opencode`, `claude`, `codex`
      (по одному разовому запуску руками, чтобы прогреть логин).
- [ ] `npm install` (подтянет `@anthropic-ai/claude-agent-sdk` и `@openai/codex-sdk`).
- [ ] Прогнать ВСЕ демо вживую один раз (модели бывают медленные/капризные).
- [ ] Репетиция офлайн (без auth и затрат): `FAKE=1` работает для всех
      `demo:native:*:opencode` и всех `demo:lib:*`.
- [ ] Демо работают в одноразовой temp-песочнице — безопасно.
      `TARGET_DIR=/path` направит агента в реальный проект (он БУДЕТ менять файлы).
- [ ] Шрифт терминала покрупнее; `clear` между демо.

Страховка от живого демо: `3-library` пишет каждый прогон в `.agent-runs/`,
`npm run example:replay -- <dir>` воспроизводит его «как живой».

---

## Сценарий

### 0. Завязка: агент — это просто процесс (2 мин)

Без кода, прямо в терминале:

```bash
claude -p "Say hi" --output-format stream-json --verbose | head -5
```

Тезис: у всех трёх CLI есть headless-режим — задача аргументом, события
NDJSON-потоком в stdout. Значит, их можно программировать. Покажем как —
с нуля, потом через SDK, потом через общий слой.

### 1. Натив: spawn + аргументы + парсинг руками (15 мин)

Прогрессия из пяти приёмов; каждый файл — полностью самодостаточный пример
для одного CLI. Основная линия — **opencode**; файлы claude/codex — те же
приёмы, в шапке каждого комментарии `↔` подсвечивают отличия.

```bash
# приём × CLI (любой можно показать для любого CLI):
npm run demo:native:spawn:opencode      # 1. просто спавн (FAKE=1 — офлайн)
npm run demo:native:collect:opencode    # 2. спавн со сбором данных
npm run demo:native:events:opencode     # 3. спавн с подпиской на события
npm run demo:native:stream:opencode     # 4. спавн со стримом событий
npm run demo:native:resume:opencode     # 5. продолжение сессии
#                  ...:claude | ...:codex — те же приёмы для других CLI
```

**1. `01-spawn-*.ts` — просто спавн.** Собрали args, заспавнили,
`stdout.pipe(process.stdout)` — на экране сырой NDJSON, никакого парсинга.
Печатается построенная команда (`$ opencode run --format json --dir …`).
**Готча №1:** `child.stdin.end()` — без EOF CLI виснет, не выдав ни строки.
Отличия флагов: opencode `run --format json --dir` ↔ claude `-p
--output-format stream-json --verbose` (verbose обязателен; папку берёт из
cwd) ↔ codex `exec --json -C` + сэндбокс-флаг.

**2. `02-collect-*.ts` — спавн со сбором данных.** Живой прогресс не нужен:
копим stdout целиком, по `close` режем на строки и достаём итог. Паттерн
«exec». Отличия: claude добрее всех — финальное событие `result` с чистым
текстом и ценой; у opencode итог собираем сами (последний `part.text` +
сумма `step_finish`); codex отдаёт токены, но НЕ цену.

**3. `03-events-*.ts` — спавн с подпиской на события.** Реагируем по мере
выполнения. **Готча №2:** чанки stdout ≠ строки NDJSON — line-буфер написан
руками, чтобы было видно механику. Один `onEvent(evt)` + switch. Отличия
схем: opencode плоско в `part.*` ↔ claude content-блоками внутри `assistant`
↔ codex item/turn (+фильтрация reconnect-ошибок).

**4. `04-stream-*.ts` — спавн со стримом событий.** Spawn+буферизация
спрятаны в async-generator `runAgent()`: потребитель пишет чистый
`for await` — форма для SSE/WebSocket. По сути уже «мини-адаптер»: ровно
отсюда вырастают SDK и библиотеки.

**5. `05-resume-*.ts` — продолжение сессии.** Session id из событий хода 1 →
в команду хода 2; ход 2 ссылается на «тот файл» без описания. Механизм у
каждого свой: opencode `--session` ↔ claude `--resume` ↔ codex
`exec resume <id>` — подкомандой и **без `-C`** (exit 2).

Кульминация блока: положите рядом три файла одного приёма — код одинаковый
на 80%, но флаги, схемы событий и готчи свои у каждого CLI, и эту разницу
надо знать и поддерживать. Работает, но ad-hoc. Какие альтернативы?

### 2. SDK: официальный способ (7 мин)

```bash
npm run demo:sdk:claude
npm run demo:sdk:codex
```

**`01-claude.ts`** — Claude Agent SDK:
- `query()` → поток типизированных сообщений; SDK **сам спавнит тот же
  бинарник `claude`** — архитектура не изменилась, исчез ручной парсинг;
- `resume` для сессий; `canUseTool` — программный контроль каждого tool call
  (показать закомментированный блок: «вместо разрешить-всё»).

**`02-codex.ts`** — Codex SDK:
- `Thread` = сессия; `runStreamed().events`; `resumeThread(id)`;
- `sandboxMode: 'workspace-write'` вместо длинного dangerously-флага.

Тезис: для ОДНОГО вендора SDK — правильный выбор. Но события и сессии у
SDK всё ещё разные: оркеструешь двух+ агентов — пишешь слой нормализации сам.

### 3. Общий слой: библиотека (10 мин)

```bash
npm run demo:lib:run -- opencode "Create HELLO.md with a one-line greeting"
npm run demo:lib:run -- claude "..."     # тот же код!
npm run demo:lib:run -- codex "..."
npm run demo:lib:events -- claude        # RAW=1 — показать NDJSON под событиями
npm run demo:lib:stream -- codex
npm run demo:lib:chat -- claude
npm run demo:lib:worktree -- claude      # бонус: параллельные агенты
```

- **`01-run.ts`** — один `createAgent({ type })` для трёх CLI; result со
  структурой: ok, output, usage с долларами, changedFiles из git diff, sessionId.
- **`02-events.ts`** — один словарь событий для всех агентов; `RAW=1`
  показывает «правду» — сырой NDJSON, поверх которого best-effort парсинг.
- **`03-stream.ts`** — то же pull-моделью: `for await` → форма для SSE/WebSocket.
- **`04-conversation.ts`** — `Conversation` прячет три разных resume-механизма.
- **`05-worktree.ts`** — два агента параллельно в git worktree: ветка на
  задачу, основное дерево не тронуто.

Тезис-финал: натив показывает, ЧТО происходит; SDK снимает парсинг для
одного вендора; общий слой добавляет то, чего нет нигде — единые события,
recording/replay, diff, параллельность. Выбор зависит от того, сколько
агентов и что вы над ними строите.

---

## Шпаргалка команд

```bash
# 1. натив: приём × CLI (вместо :opencode подставьте :claude / :codex)
npm run demo:native:spawn:opencode   [-- "task"]   # FAKE=1 — офлайн (только opencode)
npm run demo:native:collect:opencode [-- "task"]
npm run demo:native:events:opencode  [-- "task"]
npm run demo:native:stream:opencode  [-- "task"]
npm run demo:native:resume:opencode

# 2. sdk
npm run demo:sdk:claude [-- "task"]
npm run demo:sdk:codex  [-- "task"]

# 3. библиотека (все поддерживают FAKE=1 для репетиции)
npm run demo:lib:run    -- opencode|claude|codex "task"
npm run demo:lib:events -- claude        # +RAW=1
npm run demo:lib:stream -- codex
npm run demo:lib:chat   -- claude
npm run demo:lib:worktree -- claude

# replay записанного прогона (страховка)
npm run example:replay -- <recordingPath>
```
