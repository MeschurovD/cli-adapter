# CLI Agent Flow

JS/TypeScript библиотека для построения workflow и агентов поверх готовых CLI-инструментов: Codex CLI, Claude Code, OpenCode и других.

Проект не пытается заменить LangChain. Его задача — дать удобный runtime для запуска CLI-агентов как управляемых исполнителей: с потоковым выводом, записью запусков, replay, git diff, flow-шагами, guardrails и интеграцией с UI.

---

## 1. Идея проекта

Сейчас есть два мира:

1. **Framework-агенты**  
   Например LangChain, где агент создаётся внутри приложения и напрямую работает с LLM, tools, memory и chains.

2. **Готовые CLI-агенты**  
   Например Codex CLI, Claude Code, OpenCode. Они уже умеют работать с кодом, читать файлы, менять проект, запускать команды и показывать ход работы в терминале.

`CLI Agent Flow` находится между ними:

```txt
User / App
   ↓
Flow Runtime
   ↓
CLI Agent Adapter
   ↓
Codex / Claude Code / OpenCode
   ↓
Terminal stream / Git diff / Artifacts / Result
```

Главная ценность библиотеки:

> Запускать CLI-агентов не как разовую команду в терминале, а как управляемые шаги внутри приложения или workflow.

---

## 2. Основные цели

Библиотека должна позволять:

- создавать агентов через единый API;
- запускать CLI-агентов из JS/TS;
- получать live-поток вывода CLI;
- сохранять запуск как event log;
- воспроизводить запуск через replay;
- собирать stdout/stderr/terminal output;
- собирать git diff и список изменённых файлов;
- строить последовательные и сложные flow;
- использовать результаты одного шага в следующих шагах;
- подключать разные CLI через adapters;
- показывать выполнение в web UI через SSE/WebSocket;
- добавлять guardrails: запрет изменения файлов, лимиты diff, проверки тестов;
- поддерживать worktree isolation для безопасной работы агентов.

---

## 3. Базовый пример использования

```ts
import { createAgent } from 'cli-agent-flow';

const codex = createAgent({
  name: 'codex',
  adapter: 'codex',
  cwd: './project',
  command: 'codex',
  args: ['exec'],
  terminal: {
    mode: 'pty',
    cols: 120,
    rows: 40,
  },
  recording: {
    enabled: true,
    dir: './.agent-runs',
  },
});

const run = codex.start({
  task: 'Проанализируй проект и предложи улучшения архитектуры',
});

run.on('terminal.chunk', (event) => {
  process.stdout.write(event.data);
});

const result = await run.wait();

console.log(result.output);
console.log(result.git?.changedFiles);
console.log(result.recordingPath);
```

---

## 4. Ключевые абстракции

### 4.1 Agent

`Agent` — настроенный исполнитель, который умеет запускать конкретный CLI.

```ts
const agent = createAgent({
  name: 'codex',
  adapter: 'codex',
  cwd: './project',
  command: 'codex',
  args: ['exec'],
});
```

Методы агента:

```ts
agent.run(input)
agent.start(input)
agent.stream(input)
agent.cancel(runId)
agent.getCapabilities()
```

Разница:

- `run()` — простой запуск, дождаться результата.
- `start()` — запуск с событиями, интерактивным управлением и `wait()`.
- `stream()` — async iterator для live-обработки событий.

---

### 4.2 Adapter

`Adapter` знает, как работать с конкретным CLI.

```ts
type CliAdapter = {
  name: string;

  buildCommand(input: AgentRunInput): {
    command: string;
    args: string[];
    env?: Record<string, string>;
  };

  parseChunk?(
    chunk: string,
    context: ParseContext
  ): AgentSemanticEvent[];
};
```

Примеры adapters:

```ts
codexAdapter()
claudeCodeAdapter()
openCodeAdapter()
customAdapter()
```

Adapter отвечает за:

- сбор команды запуска;
- подготовку prompt;
- особенности аргументов конкретного CLI;
- best-effort парсинг вывода;
- нормализацию результата.

---

### 4.3 Run

`Run` — конкретный запуск агента.

```ts
const run = agent.start({
  task: 'Добавь Page Object для компонента Button',
});

run.on('terminal.chunk', handler);
run.on('agent.finished', handler);

const result = await run.wait();
```

Run должен поддерживать:

```ts
run.id
run.status
run.write(input)
run.cancel()
run.wait()
run.events
```

`write()` нужен для интерактивных CLI, которые могут запросить ввод.

---

### 4.4 Flow

`Flow` — последовательность шагов, где каждый шаг может быть агентом, shell-командой, функцией или approval step.

```ts
const flow = createFlow({
  name: 'feature-flow',
})
  .step('plan', async (ctx) => {
    return planner.run({
      task: `Составь план реализации: ${ctx.input.task}`,
    });
  })
  .step('implement', async (ctx) => {
    return implementer.run({
      task: `
        Реализуй задачу.

        Задача:
        ${ctx.input.task}

        План:
        ${ctx.steps.plan.output}
      `,
    });
  })
  .step('review', async (ctx) => {
    return reviewer.run({
      task: `
        Проверь изменения.

        Diff:
        ${ctx.git.diff()}
      `,
    });
  });

await flow.run({
  task: 'Добавь e2e harness для shared/ui компонентов',
});
```

---

## 5. Поток вывода CLI

Одна из ключевых функций проекта — перехват вывода CLI в реальном времени.

Есть три уровня вывода:

```txt
1. Raw terminal stream
2. Stored event log
3. Semantic events
```

### 5.1 Raw terminal stream

Это поток байтов/строк, который CLI выводит в терминал.

Для максимальной совместимости лучше использовать PTY:

```ts
terminal: {
  mode: 'pty',
  cols: 120,
  rows: 40,
  env: {
    TERM: 'xterm-256color',
  },
}
```

Почему PTY важен:

- CLI думает, что работает в настоящем терминале;
- сохраняются цвета;
- работают progress/spinner элементы;
- сохраняется поведение интерактивных CLI;
- вывод ближе к обычному запуску в терминале.

---

### 5.2 Terminal events

Минимальное событие:

```ts
type TerminalChunkEvent = {
  type: 'terminal.chunk';
  runId: string;
  agentName: string;
  seq: number;
  timeOffsetMs: number;
  data: string;
};
```

Пример:

```json
{
  "type": "terminal.chunk",
  "runId": "run_abc123",
  "agentName": "codex",
  "seq": 42,
  "timeOffsetMs": 5310,
  "data": "Reading src/App.tsx\r\n"
}
```

---

### 5.3 Semantic events

Semantic events — это события более высокого уровня.

Примеры:

```ts
type AgentSemanticEvent =
  | { type: 'tool.called'; toolName: string; input?: unknown }
  | { type: 'file.changed'; path: string }
  | { type: 'command.started'; command: string }
  | { type: 'command.finished'; command: string; exitCode: number }
  | { type: 'agent.message'; text: string };
```

Важно:

> Semantic parsing не должен быть обязательным ядром. Он должен быть best-effort слоем внутри adapter.

Причина: разные CLI имеют разный формат вывода, и он может меняться.

Надёжное ядро — это raw stream и replay. Semantic events — полезное улучшение, но не гарантия.

---

## 6. Recording

Каждый запуск можно сохранять на диск.

Пример структуры:

```txt
.agent-runs/
  run_abc123/
    run.json
    terminal.jsonl
    events.jsonl
    stdout.log
    stderr.log
    diff.patch
    result.json
```

### 6.1 run.json

```json
{
  "id": "run_abc123",
  "agent": "codex",
  "adapter": "codex",
  "cwd": "/Users/user/project",
  "command": "codex",
  "args": ["exec"],
  "startedAt": "2026-06-02T08:00:00.000Z",
  "finishedAt": "2026-06-02T08:05:20.000Z",
  "exitCode": 0
}
```

### 6.2 terminal.jsonl

```json
{"seq":1,"timeOffsetMs":0,"data":"Starting...\r\n"}
{"seq":2,"timeOffsetMs":420,"data":"Reading package.json\r\n"}
{"seq":3,"timeOffsetMs":1700,"data":"Editing src/App.tsx\r\n"}
```

### 6.3 events.jsonl

```json
{"type":"agent.started","timeOffsetMs":0}
{"type":"terminal.chunk","seq":1,"timeOffsetMs":0,"data":"Starting...\r\n"}
{"type":"file.changed","timeOffsetMs":2200,"path":"src/App.tsx"}
{"type":"agent.finished","timeOffsetMs":320000,"exitCode":0}
```

Почему JSONL:

- можно писать события построчно;
- не нужно держать весь лог в памяти;
- удобно читать потоково;
- удобно восстанавливать replay;
- удобно индексировать в будущем.

---

## 7. Replay

Replay позволяет воспроизвести старый запуск.

```ts
import { replayRun } from 'cli-agent-flow';

await replayRun('./.agent-runs/run_abc123', {
  speed: 1,
  onTerminalChunk(chunk) {
    terminal.write(chunk.data);
  },
  onEvent(event) {
    timeline.add(event);
  },
});
```

Режимы replay:

```ts
replay({ speed: 1 })        // как было в реальности
replay({ speed: 2 })        // в 2 раза быстрее
replay({ speed: Infinity }) // сразу весь вывод
replay({ fromMs: 30_000 })  // с 30-й секунды
```

Replay нужен для:

- истории запусков;
- отладки поведения агента;
- отображения старого запуска в UI;
- сравнения разных агентов;
- воспроизведения flow;
- обучения/демонстрации.

---

## 8. Result model

Результат агента должен быть структурированным.

```ts
type AgentResult = {
  ok: boolean;
  runId: string;
  agentName: string;

  output: string;
  stdout?: string;
  stderr?: string;

  exitCode: number | null;
  durationMs: number;

  git?: {
    branch: string;
    changedFiles: string[];
    diff: string;
    commits?: string[];
  };

  artifacts?: Artifact[];

  recordingPath?: string;
  error?: string;
};
```

Artifact:

```ts
type Artifact = {
  path: string;
  type: 'file' | 'log' | 'report' | 'json' | 'patch';
  title?: string;
};
```

---

## 9. Git integration

Для coding agents важно собирать изменения не из текста CLI, а напрямую из git.

Базовые функции:

```ts
ctx.git.diff()
ctx.git.changedFiles()
ctx.git.status()
ctx.git.currentBranch()
```

После запуска агента библиотека должна уметь вернуть:

```ts
result.git.changedFiles
result.git.diff
result.git.branch
```

Дополнительно можно делать live polling:

```ts
gitWatcher.start({
  intervalMs: 1000,
  onChange(files) {
    emit({
      type: 'git.diff.updated',
      changedFiles: files,
    });
  },
});
```

Это позволит UI показывать изменённые файлы прямо во время работы агента.

---

## 10. Worktree isolation

Для безопасной работы желательно запускать агентов в отдельных worktree.

```ts
const agent = createAgent({
  name: 'codex',
  adapter: 'codex',
  workspace: {
    strategy: 'worktree',
    baseBranch: 'develop',
    branchPrefix: 'agent/',
    cleanup: false,
  },
});
```

Возможный flow:

```txt
1. Создать git worktree
2. Создать branch agent/<task-id>
3. Запустить CLI-агента внутри worktree
4. Собрать diff
5. Запустить проверки
6. Вернуть result
7. Оставить worktree для ручной проверки или удалить
```

Плюсы:

- агент не ломает основной рабочий каталог;
- можно параллельно запускать несколько агентов;
- проще сравнивать результаты;
- проще делать rollback;
- удобно подключать human review.

---

## 11. Guardrails

Guardrails — проверки и ограничения вокруг работы агента.

Примеры:

```ts
const agent = createAgent({
  name: 'safe-codex',
  adapter: 'codex',
  guards: [
    maxChangedFiles(10),
    maxDiffLines(500),
    forbidPaths(['.env', '.npmrc']),
    requireTestsPassed(),
  ],
});
```

Виды guardrails:

### File guards

- запрет изменения `.env`;
- запрет изменения lock-файлов;
- разрешённые директории;
- запрет удаления файлов;
- лимит количества изменённых файлов.

### Diff guards

- максимум строк diff;
- запрет больших рефакторингов;
- запрет изменения public API;
- запрет форматирования всего проекта.

### Command guards

- запрет опасных команд;
- запрет network-команд;
- запрет удаления директорий;
- ручное подтверждение install-команд.

### Validation guards

- тесты должны проходить;
- lint должен проходить;
- typecheck должен проходить;
- сборка должна проходить.

---

## 12. Flow events

Flow должен иметь свой event stream.

```ts
type FlowEvent =
  | { type: 'flow.started'; flowId: string }
  | { type: 'step.started'; flowId: string; stepId: string }
  | { type: 'agent.terminal.chunk'; flowId: string; stepId: string; data: string }
  | { type: 'step.finished'; flowId: string; stepId: string }
  | { type: 'step.failed'; flowId: string; stepId: string; error: string }
  | { type: 'flow.finished'; flowId: string };
```

Это позволит UI не знать детали конкретного агента. UI просто слушает единый поток событий.

```txt
Flow
  ↓
Step
  ↓
Agent
  ↓
Terminal events
  ↓
SSE/WebSocket
  ↓
Web UI
```

---

## 13. Web UI integration

Для live UI можно использовать SSE или WebSocket.

### Server-side

```ts
const run = agent.start({
  task: input.task,
});

run.on('terminal.chunk', (event) => {
  sse.send(event);
});

run.on('agent.finished', (event) => {
  sse.send(event);
});
```

### Client-side

```ts
const source = new EventSource('/api/runs/run_abc123/events');

source.onmessage = (message) => {
  const event = JSON.parse(message.data);

  if (event.type === 'terminal.chunk') {
    terminal.write(event.data);
  }

  if (event.type === 'file.changed') {
    filesPanel.markChanged(event.path);
  }
};
```

Для отображения терминала можно использовать `xterm.js`.

Возможный UI:

```txt
┌──────────────────────────────┬──────────────────────────────┐
│ Terminal                     │ Timeline                     │
│                              │                              │
│ $ codex exec ...             │ ✓ Agent started              │
│ Reading files...             │ ✓ Read package.json          │
│ Editing App.tsx...           │ ✓ Changed src/App.tsx        │
│ Running tests...             │ ✗ Tests failed               │
│ Fixed test...                │ ✓ Done                       │
└──────────────────────────────┴──────────────────────────────┘
```

---

## 14. Input policy

CLI может запросить интерактивный ввод:

```txt
Do you want to continue? (y/n)
```

Нужно поддержать политики ввода:

```ts
inputPolicy: 'disabled' | 'manual' | 'auto-approve'
```

### disabled

Процесс не получает ввод от пользователя. Подходит для автоматических запусков.

### manual

Пользователь может вводить данные через UI/terminal.

```ts
terminal.onInput((data) => {
  run.write(data);
});
```

### auto-approve

Библиотека автоматически отвечает на известные prompts.

Этот режим опасный и должен появиться позже. Для MVP достаточно `disabled` и `manual`.

---

## 15. Structured output

Для некоторых задач полезно требовать JSON.

```ts
const result = await agent.run({
  task: 'Проанализируй проект и верни список рисков',
  outputSchema: z.object({
    summary: z.string(),
    risks: z.array(z.string()),
    suggestedTasks: z.array(z.object({
      title: z.string(),
      priority: z.enum(['low', 'medium', 'high']),
    })),
  }),
});
```

Библиотека может:

1. добавить в prompt требование вернуть JSON;
2. найти JSON в выводе;
3. провалидировать через Zod;
4. при ошибке запустить repair step;
5. вернуть `result.structured`.

---

## 16. MVP

Первую версию лучше сделать небольшой, но архитектурно правильной.

### MVP scope

```txt
1. createAgent()
2. agent.run()
3. agent.start()
4. PTY runner
5. terminal.chunk events
6. recording в JSONL
7. replayRun()
8. basic result model
9. git diff после запуска
10. простой createFlow()
```

### Не включать в первый MVP

```txt
- сложный semantic parser
- memory
- web UI
- distributed runners
- auto-approve prompts
- полноценный visual workflow editor
- сложный scheduler
- marketplace adapters
```

---

## 17. Пример MVP API

```ts
const codex = createAgent({
  name: 'codex',
  adapter: 'codex',
  process: {
    mode: 'pty',
    command: 'codex',
    args: ['exec'],
    cwd: './project',
  },
  recording: {
    enabled: true,
    dir: './.agent-runs',
  },
});

const run = codex.start({
  task: 'Найди причину белого экрана при локальном запуске',
});

run.on('terminal.chunk', (event) => {
  process.stdout.write(event.data);
});

const result = await run.wait();

console.log({
  ok: result.ok,
  changedFiles: result.git?.changedFiles,
  recordingPath: result.recordingPath,
});
```

Replay:

```ts
await replayRun(result.recordingPath, {
  speed: 1,
  onTerminalChunk(event) {
    process.stdout.write(event.data);
  },
});
```

Flow:

```ts
const flow = createFlow()
  .step('plan', async (ctx) => {
    return planner.run({
      task: `Составь план: ${ctx.input.task}`,
    });
  })
  .step('implement', async (ctx) => {
    return implementer.run({
      task: `
        Реализуй задачу:
        ${ctx.input.task}

        План:
        ${ctx.steps.plan.output}
      `,
    });
  });

await flow.run({
  task: 'Добавь генерацию Page Object для shared/ui компонентов',
});
```

---

## 18. Roadmap

### v0.1 — Core runner

- `createAgent`
- `agent.run`
- `agent.start`
- spawn runner
- PTY runner
- terminal events
- result model

### v0.2 — Recording & replay

- `.agent-runs`
- `run.json`
- `terminal.jsonl`
- `events.jsonl`
- `replayRun`
- replay speed controls

### v0.3 — Git integration

- changed files
- diff collection
- git status
- branch info
- diff artifact

### v0.4 — Flow runtime

- `createFlow`
- sequential steps
- step context
- flow events
- step results

### v0.5 — Adapters

- Codex adapter
- Claude Code adapter
- OpenCode adapter
- custom adapter API

### v0.6 — Guards

- file guards
- diff guards
- command guards
- validation guards

### v0.7 — Worktree support

- create worktree
- run in isolated workspace
- cleanup policy
- branch naming

### v0.8 — UI integration

- SSE helper
- WebSocket helper
- xterm.js example
- run history viewer

### v0.9 — Semantic events

- adapter-specific parsers
- tool call events
- command events
- file change events
- timeline view

### v1.0 — Stable API

- documented public API
- stable adapters
- examples
- CLI helper
- production-ready recording format

---

## 19. Возможные пакеты

```txt
@cli-agent-flow/core
@cli-agent-flow/adapters
@cli-agent-flow/git
@cli-agent-flow/guards
@cli-agent-flow/replay
@cli-agent-flow/ui
```

Или монолитно на старте:

```txt
cli-agent-flow
```

На первом этапе лучше монолит. Разделение на пакеты можно сделать позже, когда API стабилизируется.

---

## 20. Возможные названия

```txt
cli-agent-flow
agent-flow-kit
agent-runner
code-agent-flow
agent-orchestrator-js
cli-agent-runtime
```

Самое понятное название:

```txt
cli-agent-flow
```

Оно сразу объясняет суть проекта: flow поверх CLI-агентов.

---

## 21. Главный принцип архитектуры

Не стоит строить систему вокруг конкретного CLI.

Правильный центр системы:

```txt
Workflow Runtime
```

CLI-агенты — это исполнители внутри runtime.

```txt
Input
  ↓
Plan
  ↓
Implement
  ↓
Validate
  ↓
Review
  ↓
Fix
  ↓
Report
```

Codex, Claude Code и OpenCode могут быть разными исполнителями на разных шагах.

---

## 22. Главный риск

Не стоит обещать идеальное понимание внутренних tool calls каждого CLI.

Форматы вывода CLI могут:

- отличаться;
- меняться между версиями;
- зависеть от TTY/non-TTY режима;
- быть не предназначены для машинного парсинга.

Поэтому правильная гарантия библиотеки:

> Библиотека точно сохраняет и воспроизводит терминальный поток запуска.

А semantic events:

> Библиотека может извлекать события высокого уровня, если adapter умеет это делать.

---

## 23. Итоговая формулировка

`CLI Agent Flow` — это TypeScript runtime для запуска CLI-агентов как управляемых исполнителей внутри workflow.

Он умеет:

- запускать Codex, Claude Code, OpenCode и другие CLI;
- работать через PTY;
- стримить вывод в реальном времени;
- сохранять запуск в JSONL;
- воспроизводить запуск через replay;
- собирать git diff и изменённые файлы;
- строить flow из нескольких шагов;
- подключать UI через event stream;
- ограничивать поведение агентов через guardrails;
- изолировать работу через git worktree.

Главный MVP:

> `createAgent` + `agent.start` + `terminal.chunk` + `recording` + `replay` + `git diff`.

Это даст крепкий фундамент, на который потом можно добавлять flow runtime, adapters, guards, worktree и UI.
