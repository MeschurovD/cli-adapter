# Дизайн: многоходовые сессии (Подход A — resume по session id)

Цель: дать chat-подобный multi-turn — «написал промпт → агент ответил → пишешь
ещё в тот же контекст», — переиспользуя механизм возобновления сессий самих CLI.

Это **Подход A** из обсуждения: каждый turn остаётся отдельным one-shot
запуском (`Run`), но 2-й и далее передают session id предыдущего, и CLI
подгружает контекст с диска. Без долгоживущего процесса.

Принцип: **не менять модель исполнения** (`Run` как был), добавить тонкий слой
`Conversation` сверху + один enabling-кусок (вытащить session id).

---

## 1. Что уже есть и на что опираемся

- `Run` инкапсулирует один запуск: события, recording, git, reporter.
- `AgentRunInput.sessionId` уже передаётся адаптерам и маппится в resume-флаг:
  - opencode: `--session <id>`
  - claude: `--resume <id>`
  - codex: **подкоманда** `exec resume <id>` (не флаг) — требует доработки.
- session id виден в событиях каждого CLI:
  - opencode: поле `sessionID` в событиях
  - claude: `session_id` в `system/init`
  - codex: `thread_id` в `thread.started`

Не хватает одного: **вытащить этот id наружу**, чтобы передать в следующий turn.

---

## 2. Enabling-кусок: захват session id

### 2.1 Новое semantic-событие

```ts
// types.ts → AgentSemanticEvent
| { type: 'agent.session'; sessionId: string }
```

Каждый адаптер эмитит его **один раз**, когда впервые видит id в потоке:
- opencode: при первом событии с `sessionID`
- claude: из `system/init.session_id`
- codex: из `thread.started.thread_id`

Дедуп — внутри адаптера (флаг «уже отдал») либо в `Run` (берём первый/последний).
Reporter это событие игнорирует (служебное).

### 2.2 Проброс в результат

```ts
// types.ts → AgentResult
sessionId?: string;
```

`Run` слушает `agent.session`, кладёт в `this.sessionId`, добавляет в
`result.sessionId` и в `run.json` (manifest). Это и есть «ключ» для resume.

> Почему через событие, а не парсинг в Run: адаптер знает формат своего CLI,
> Run остаётся CLI-агностичным. Консистентно с остальной архитектурой.

---

## 3. Доработка codex-адаптера (resume — подкоманда)

`codex exec resume <id>` вместо `codex exec`. `buildCommand` ветвится:

```ts
buildCommand(input, ctx) {
  const base = input.sessionId
    ? ['exec', 'resume', input.sessionId, '--json']
    : ['exec', '--json'];
  // … далее общие флаги: --model, --dangerously-bypass…, -C ctx.cwd, prompt
}
```

opencode/claude уже работают через флаги — менять не нужно.

> NOTE: точную форму `exec resume` (позиция id, совместимость с `-C`/prompt)
> надо сверить на живом запуске — как делали с tool_use.

---

## 4. Абстракция `Conversation`

Тонкая обёртка над агентом, которая хранит session id и нанизывает turn'ы.
API зеркалит `Agent` (`run`/`start`) для единообразия.

```ts
type ConversationTurn = {
  index: number;
  input: AgentRunInput;
  result: AgentResult;
};

class Conversation {
  readonly id: string;            // conv_xxx (для группировки/истории)
  sessionId?: string;             // захватывается после 1-го turn
  readonly turns: ConversationTurn[];

  /** Низкоуровневый: вернуть Run для live-событий/reporter. */
  start(task: string | Omit<AgentRunInput, 'sessionId'>): Run;

  /** Удобный: start(task).wait(), вернуть результат. */
  run(task: string | Omit<AgentRunInput, 'sessionId'>): Promise<AgentResult>;
}

// Agent:
agent.conversation(): Conversation
```

### 4.1 Поведение

```ts
const chat = agent.conversation();

await chat.run('Создай модуль auth');     // turn 0: обычный запуск
// внутри: input.sessionId = undefined → новая сессия;
// ловим result.sessionId → chat.sessionId

await chat.run('Добавь тесты к нему');     // turn 1: input.sessionId = chat.sessionId
// CLI делает resume → контекст и файлы те же

chat.sessionId;   // ses_/thread id
chat.turns;       // история с результатами
```

### 4.2 Захват id внутри `start()`

`start(task)`:
1. Собирает `input = { ...task, sessionId: this.sessionId }`.
2. Создаёт `Run`, **подписывается** на `agent.session` → обновляет `this.sessionId`
   (чтобы id был доступен сразу, ещё до завершения).
3. По завершении (через `result`) фиксирует turn в `this.turns` и
   подтверждает `this.sessionId = result.sessionId ?? this.sessionId`.
4. Возвращает `Run` (для reporter/`run.on`/`wait`).

`run(task)` = `start(task).wait()`.

### 4.3 Последовательность (sequential-only в v1)

Conversation — последовательная: нельзя начать turn, пока предыдущий не
завершился. Гард: `start()` бросает, если есть незавершённый turn. (Параллельные
ветки разговора — отдельная история, не в v1.)

---

## 5. Recording для разговора

Решение для v1: **каждый turn — отдельная папка `run_*`** (как сейчас), без
вложенности. Группировка — через метаданные, а не структуру каталогов:

```ts
// RunManifest (run.json) → опциональные поля
conversationId?: string;
turnIndex?: number;
```

`Conversation` прокидывает их в каждый `Run`. Этого достаточно, чтобы тулинг
сгруппировал turn'ы одного разговора и нашёл общий `sessionId`.

Опционально (позже): `conversation.json` — индекс с порядком turn'ов и общим
session id; replay всего разговора подряд.

> Как именно прокинуть `conversationId/turnIndex` в Run — детали реализации
> (доп. поле в input типа `meta`, либо отдельный internal-конструктор Run).
> На уровне дизайна важно лишь: turn'ы плоские, связаны метаданными.

---

## 6. Инварианты и крайние случаи

- **cwd фиксирован** на весь разговор (= cwd агента). Все turn'ы работают над
  одним рабочим каталогом — файлы и git-состояние накапливаются между turn'ами.
  Это и нужно для coding-флоу.
- **session id не пришёл** (промах парсинга/CLI не отдал): следующий turn
  стартует новую сессию. Mitigation: если `this.sessionId` ожидался, но
  `result.sessionId` пуст — лог-warning «контекст не продолжен».
- **Стоимость**: каждый turn = старт процесса + перезагрузка контекста.
  Смягчается prompt-кешем CLI (видели `cache_read`/`cached_input_tokens`).
  Это осознанный trade-off Подхода A против живого процесса (Подход B).
- **Смена модели по turn'ам**: разрешена (`model` в input); resume сохраняет
  историю. Смена cwd по turn'ам — запрещена (фиксирована конструктором).
- **reporter**: в v1 рисуется per-turn (свой заголовок на каждый turn). Один
  заголовок на весь разговор — возможное улучшение.
- **usage/стоимость разговора**: можно агрегировать по `turns[].result.usage`
  (Conversation может отдавать суммарный `chat.totalUsage`).

---

## 7. Объём изменений (фазами)

**Фаза 1 — захват session id (минимум, полезен сам по себе):**
1. `agent.session` event + `result.sessionId` + manifest.
2. Эмит во всех трёх адаптерах (opencode/claude/codex).
3. Проверка: `result.sessionId` появляется (live + фикстуры verify:*).

**Фаза 2 — resume:**
4. codex `buildCommand`: ветка `exec resume <id>`.
5. Живой тест: turn 2 действительно помнит контекст (по всем трём CLI).

**Фаза 3 — `Conversation`:**
6. Класс `Conversation` + `agent.conversation()`.
7. `start()`/`run()`, история turn'ов, гард последовательности.
8. Пример `examples/chat-*.ts` (2–3 turn'а, reporter per turn).

**Фаза 4 (опционально):** группировка recording (`conversationId/turnIndex`,
`conversation.json`), агрегаты usage, replay всего разговора.

---

## 8. Что НЕ делаем (граница Подхода A)

- Не держим процесс живым, не стримим промпты в stdin — это Подход B
  (claude `--input-format stream-json` / opencode `serve`+ACP / codex
  `app-server`), разнородный и дорогой. Откладываем до явной потребности в
  real-time интерактивности (прерывание turn'а, суб-секундная латентность).
- Не делаем параллельные ветки разговора в v1 (только sequential).

---

## 9. Итоговая поверхность API (после фаз 1–3)

```ts
// новое событие и поле
type AgentSemanticEvent = … | { type: 'agent.session'; sessionId: string };
type AgentResult = { …; sessionId?: string };

// новый слой
agent.conversation(): Conversation
class Conversation {
  id: string;
  sessionId?: string;
  turns: ConversationTurn[];
  start(task): Run;
  run(task): Promise<AgentResult>;
}
```

Всё существующее (`agent.run/start/stream`, `run.on`, `attachReporter`,
`output`, recording, git, replay) — **без изменений**; `Conversation` строится
поверх них.
