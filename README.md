# cli-agent-flow

TypeScript runtime for driving CLI coding agents — **OpenCode**, **Claude
Code**, **Codex** — as managed, programmable executors instead of one-off
terminal commands.

You give it a task, it spawns the CLI in non-interactive JSON mode, streams
**structured events** (messages, tool calls, file changes, token/cost usage),
records the run to disk for **replay**, collects the **git diff**, and lets you
continue the **same session across turns** — all behind one uniform API,
whichever CLI you point it at.

> Status: working prototype. All three adapters are validated end-to-end against
> the live CLIs, including tool calls, file writes, and multi-turn resume.
> See [`docs/status.md`](docs/status.md).

---

## Why

The coding CLIs are already full agents (their own LLM loop, tools, repo
navigation). This library doesn't replace them — it makes them **orchestratable
from code**: stream their progress, capture results structurally, compare them,
chain them, and show them in a UI. One `CliAdapter` interface normalizes three
very different output formats into the same events.

## Install

```bash
npm install
# run examples / tests with tsx (no build step yet)
```

Requires Node 20+ and whichever target CLI you use on your `PATH`
(`opencode`, `claude`, `codex`), authenticated.

## Quick start

```ts
import { createAgent } from 'cli-agent-flow';

const agent = createAgent({
  type: 'claude',                   // 'opencode' | 'claude' | 'codex'
  cwd: './my-project',              // the agent works here
  output: 'pretty',                 // render a live timeline (optional)
  recording: { enabled: true },     // persist to ./.agent-runs (optional)
});

const result = await agent.run({ task: 'Add a CONTRIBUTING.md' });

console.log(result.ok);             // true on exit 0
console.log(result.output);         // assistant's final text
console.log(result.git?.changedFiles); // ['CONTRIBUTING.md']
console.log(result.usage);          // { totalTokens, costUsd, ... }
```

## Core concepts

```txt
createAgent(config) → Agent
  Agent.run(input)     → Promise<AgentResult>   one-shot, await the result
  Agent.start(input)   → Run                     live events + control
  Agent.stream(input)  → AsyncGenerator<event>   pull-based events
  Agent.conversation() → Conversation            multi-turn (resume)
```

Output is **layered** — pick how much the library does for you:

1. **events** (default) — the library prints nothing; you consume events
   yourself (`run.on(...)`, `agent.stream()`), for a custom UI / SSE / raw JSON.
2. **pretty** — set `output: 'pretty'` to auto-render the built-in timeline.
3. **manual** — call `attachReporter(run, { out })` yourself.

These are not exclusive — you can subscribe to events even in `pretty` mode.

## Events

Attach with `run.on(<type>, handler)`. There is also a catch-all `'event'`
channel that fires for every event below (each carries `seq` + `timeOffsetMs`).

| Event | Payload | Meaning |
|---|---|---|
| `terminal.chunk` | `{ data, seq, timeOffsetMs, … }` | raw CLI stdout (the NDJSON) |
| `agent.started` | `{ runId, agentName }` | run began |
| `agent.session` | `{ sessionId }` | CLI session/thread id (for resume) |
| `agent.message` | `{ text }` | assistant text |
| `agent.thinking` | `{ text }` | reasoning (when the CLI emits it) |
| `tool.called` | `{ toolName, input }` | a tool was invoked |
| `tool.finished` | `{ toolName, output, exitCode? }` | a tool returned |
| `file.changed` | `{ path }` | a file was written/edited |
| `command.started` | `{ command }` | a shell command started |
| `command.finished` | `{ command, exitCode }` | a shell command finished |
| `agent.usage` | `{ totalTokens, inputTokens, outputTokens, costUsd }` | token/cost usage |
| `agent.error` | `{ name?, message }` | the CLI reported an error |
| `agent.finished` | `{ runId, exitCode }` | run ended |

Semantic events are **best-effort** per adapter; the **reliable core** is
`terminal.chunk` (raw stream) + recording. Parsers never throw.

## AgentResult

```ts
type AgentResult = {
  ok: boolean;             // exitCode === 0 && no error
  runId: string;
  agentName: string;
  output: string;          // assistant final text (clean, no control codes)
  stdout: string; stderr: string;
  exitCode: number | null;
  durationMs: number;
  sessionId?: string;      // pass back via input.sessionId to resume
  usage?: { totalTokens?; inputTokens?; outputTokens?; costUsd? };
  git?: { branch; changedFiles: string[]; diff };   // diff includes new files
  recordingPath?: string;
  error?: string;
};
```

## Live events (Run)

```ts
const run = agent.start({ task: 'Refactor the auth module' });

run.on('file.changed', (e) => console.log('changed:', e.path));
run.on('agent.message', (e) => console.log(e.text));
run.on('agent.usage', (e) => meter.add(e.costUsd ?? 0));

run.write('y\n');   // send stdin (interactive CLIs)
run.cancel();       // terminate
const result = await run.wait();
```

## Conversations (multi-turn)

Continue the same CLI session across turns — context and workspace persist.
Each turn is a one-shot run; turn 2+ resumes the captured session id.

```ts
const chat = agent.conversation();
await chat.run('Create an auth module');     // turn 0 → captures sessionId
await chat.run('Now add tests for it');       // turn 1 → resumes the session
chat.sessionId;     // CLI session/thread id
chat.turns;         // [{ index, input, result }, …]
chat.totalUsage;    // aggregated tokens + cost

const run = chat.start('Refactor it');        // low-level: Run for live events
await run.wait();
```

Turns are sequential (starting one while another runs throws).

## Recording & replay

With `recording: { enabled: true }`, each run is written to
`.agent-runs/<runId>/`: `run.json`, `terminal.jsonl`, `events.jsonl`,
`stdout.log`, `stderr.log`, `diff.patch`, `result.json`.

```ts
import { replayRun } from 'cli-agent-flow';

await replayRun(recordingPath, {
  speed: 1,                 // 1 | 2 | Infinity (instant) | fromMs
  onTerminalChunk: (c) => process.stdout.write(c.data),
  onEvent: (e) => timeline.add(e),
});
```

> Gitignore `.agent-runs/` if it lives inside the agent's working tree, or it
> shows up in the agent's own git diff.

## Built-in types and adapters

For the built-in CLIs, select the implementation by name:

```ts
createAgent({ type: 'opencode', cwd });
createAgent({ type: 'claude', cwd });
createAgent({ type: 'codex', cwd });
```

The display `name` defaults to the selected adapter's name and can still be
overridden.

Use an explicit adapter when you need adapter-specific options, a custom binary,
or support for another CLI:

```ts
createAgent({
  name: 'custom-opencode',
  adapter: openCodeAdapter({ binary, autoApprove, showThinking }),
  cwd,
});
```

`autoApprove` (default `true`) passes the CLI's skip-permissions flag so
non-interactive runs don't block. Differences worth knowing:

| | command | working dir | cost | TLS skip via `insecureTls` |
|---|---|---|---|---|
| OpenCode | `run --format json` | `--dir` (required) | yes | yes (Node) |
| Claude Code | `-p --output-format stream-json --verbose` | process cwd | yes | yes (Node) |
| Codex | `exec --json` / `exec resume <id>` | `-C` (single run only) | no | no (Rust binary) |

Custom CLIs: implement the `CliAdapter` interface (`buildCommand` + optional
`parseChunk`/`finalizeOutput`).

## Proxy

Route an agent's traffic through a proxy without exporting env vars globally:

```ts
// shorthand — sets HTTP_PROXY + HTTPS_PROXY (and lowercase) for the child:
createAgent({ type: 'opencode', proxy: 'http://user:pass@host:3128' });

// granular:
createAgent({ type: 'opencode', proxy: {
  http:  'http://user:pass@host:3128',
  https: 'http://user:pass@host:3128',
  noProxy: 'localhost,127.0.0.1',
}});
```

Scoped to the agent's child process; credentials may be embedded in the URL and
are **not** written to recordings. Works for all three CLIs. Explicit `env`
entries override the `proxy` shorthand.

## TLS

`insecureTls: true` sets `NODE_TLS_REJECT_UNAUTHORIZED=0` for the child — useful
behind a corporate proxy with a self-signed cert. It only affects Node-based
CLIs (OpenCode, Claude Code); **Codex is a Rust binary and ignores it** (trust
its CA at the OS level instead). Note: a misconfigured proxy can stall a CLI
entirely (hang with no output) — check `proxy`/env if a run hangs.

## Examples & checks

```bash
npm run example:fake          # offline demo (no auth) — fake opencode stub
npm run example:opencode -- "Create notes.md"   # live (also :claude, :codex)
npm run example:chat-claude   # live multi-turn (also :chat-codex, :chat-opencode)
npm run example:replay -- <recording-dir>

npm run smoke                 # offline self-check: 12 asserts, prints ✓/✗
npm run smoke:claude          # live self-check (also :opencode, :codex)
npm run verify:claude         # parse a captured fixture (also :codex)
npm run typecheck
```

Live examples default to a throwaway temp git repo; pass `TARGET_DIR=/path` to
run against a real project (**the agent will edit files there**). `RAW=1` on any
example switches to `events` mode and dumps the underlying NDJSON.

## Docs

- [`docs/status.md`](docs/status.md) — what's implemented + validation status
- [`AGENTS.md`](AGENTS.md) — concise guide for AI assistants using this library
- [`docs/cli-agent-flow-project.md`](docs/cli-agent-flow-project.md) — original design
- [`docs/future-directions.md`](docs/future-directions.md) — possible next features
- [`docs/session-design.md`](docs/session-design.md) — multi-turn design
- [`docs/manual-tests.md`](docs/manual-tests.md) — manual test checklist

## Not in this prototype

Flow runtime (`createFlow`), guardrails, worktree isolation, web UI / SSE, a
PTY runner, structured (Zod) output, conversation recording grouping.
