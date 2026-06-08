# AGENTS.md — using cli-agent-flow (for AI assistants)

Concise, authoritative reference for generating correct code that uses this
library. Names here are exact. Prefer these patterns; don't invent APIs.

## What it is

A TypeScript runtime that drives CLI coding agents (OpenCode / Claude Code /
Codex) in non-interactive JSON mode and normalizes their output into one event
model. It does NOT call LLM APIs itself — the CLIs do.

## Imports (all from the package root)

```ts
import {
  createAgent, Agent, Run, Conversation,
  openCodeAdapter, claudeCodeAdapter, codexAdapter,
  attachReporter, replayRun,
  // types:
  type AgentConfig, type AgentRunInput, type AgentResult,
  type AgentSemanticEvent, type CliAdapter, type OutputMode,
} from 'cli-agent-flow';
```

## The 4 ways to run

```ts
const agent = createAgent({ type: 'claude', cwd: '.' });

await agent.run(input);          // → Promise<AgentResult>  (one-shot)
const run = agent.start(input);  // → Run (live events); then await run.wait()
for await (const e of agent.stream(input)) { /* RecordedEvent */ }
const chat = agent.conversation(); // multi-turn (see below)
```

`input: AgentRunInput = { task: string; model?: string; sessionId?: string; output?: 'events'|'pretty'; extraArgs?: string[] }`

## createAgent config (AgentConfig)

```ts
createAgent({
  type: 'opencode' | 'claude' | 'codex', // built-in adapter
  name?: string,                // label; defaults to adapter name
  cwd?: string,                 // working dir (default process.cwd())
  output?: 'events' | 'pretty', // default 'events' (prints nothing)
  insecureTls?: boolean,        // NODE_TLS_REJECT_UNAUTHORIZED=0 (Node CLIs only)
  proxy?: string | { http?, https?, noProxy? },  // sets HTTP(S)_PROXY for the child
  env?: Record<string,string>,
  recording?: { enabled: boolean, dir?: string },  // dir default ./.agent-runs
  git?: { enabled?: boolean },  // collect diff after run, default true
})
```

For adapter-specific options or a custom CLI, replace `type` with
`adapter: CliAdapter`. Pass exactly one of `type` or `adapter`.

## AgentResult (what run()/wait() resolve to)

```ts
{ ok, runId, agentName, output, stdout, stderr, exitCode, durationMs,
  sessionId?, usage?: {totalTokens?,inputTokens?,outputTokens?,costUsd?},
  git?: {branch, changedFiles: string[], diff}, recordingPath?, error? }
```
- `output` = assistant's final text (clean). `ok` = exit 0 && no error.
- `git.diff` includes untracked/new files. `git.changedFiles` via porcelain.

## Events (run.on(type, cb)) — exact type strings

`terminal.chunk` `agent.started` `agent.session` `agent.message` `agent.thinking`
`tool.called` `tool.finished` `file.changed` `command.started` `command.finished`
`agent.usage` `agent.error` `agent.finished`

Plus catch-all `run.on('event', cb)` — fires for all of the above; payload is a
`RecordedEvent` (the event + `seq` + `timeOffsetMs`). Use the catch-all to
forward everything to SSE/WebSocket.

Payload shapes: `agent.message {text}`, `agent.thinking {text}`,
`file.changed {path}`, `tool.called {toolName, input}`,
`command.finished {command, exitCode}`, `agent.usage {totalTokens?, costUsd?, …}`,
`agent.session {sessionId}`, `terminal.chunk {data, seq, timeOffsetMs}`.

## Output modes (do NOT confuse with events existing)

- Events are ALWAYS emitted regardless of mode. `output` only controls whether
  the library auto-prints a timeline.
- `'events'` (default): nothing printed; you handle output.
- `'pretty'`: auto-renders via the built-in reporter.
- Manual: `attachReporter(run, { label?, task?, cwd?, out?, color? })`.

## Multi-turn (Conversation)

```ts
const chat = agent.conversation();
await chat.run('first task');     // captures chat.sessionId
await chat.run('follow-up');      // resumes same CLI session (context kept)
chat.start('task');               // → Run for live events
chat.sessionId; chat.turns;       // turns: {index,input,result}[]
chat.totalUsage;                  // aggregated {totalTokens,...,costUsd}
```
Sequential only: calling start/run while a turn is in progress throws. cwd is
fixed for the whole conversation. To resume manually without Conversation, pass
`result.sessionId` back as `input.sessionId`.

## Recording & replay

`recording.enabled` writes `.agent-runs/<runId>/` (run.json, terminal.jsonl,
events.jsonl, stdout.log, stderr.log, diff.patch, result.json).

```ts
await replayRun(result.recordingPath!, {
  speed: 1,                 // 1 | 2 | Infinity | with fromMs
  onTerminalChunk: (c) => process.stdout.write(c.data),
  onEvent: (e) => {},
});
```

## Gotchas (these are real, encode them)

- **Always pass `cwd`** for real work; the agent edits files there. Default
  examples use a throwaway temp git repo for safety.
- **Gitignore the recording dir** if it's inside the working tree, else it
  pollutes `result.git.changedFiles`.
- **Codex `usage.costUsd` is absent** (tokens only). OpenCode/Claude have cost.
- **Codex ignores `insecureTls`** (Rust binary). OpenCode/Claude honor it.
- **OpenCode reasoning** needs `openCodeAdapter({ showThinking: true })` (opt-in,
  unverified) — off by default.
- **Proxy**: prefer `proxy: 'http://user:pass@host:port'` over manual env. It's
  per-agent and credentials aren't written to recordings. A MISconfigured proxy
  stalls the CLI (hang, zero output) — that's env, not a library bug. Expired CLI
  auth also hangs.
- Semantic events are best-effort; for guaranteed truth use `result.git` (files)
  and `result.exitCode`/`ok` (success).
- The runtime never calls an LLM API; configure/auth the CLI itself.

## Do / Don't

- DO use `result.git.changedFiles` / `result.ok` for control flow, not text
  parsing of `output`.
- DO use the `'event'` catch-all to forward to a UI; DO use `output:'pretty'`
  for a CLI tool.
- DON'T assume native CLI TTY rendering — we run JSON mode; pretty output is our
  reporter built from events.
- DON'T expect cost from Codex. DON'T rely on `agent.thinking` being present.
- DON'T call `attachReporter` AND set `output:'pretty'` (double render).

## Minimal recipes

Run and check success:
```ts
const r = await agent.run({ task });
if (!r.ok) throw new Error(r.error ?? r.stderr);
```

Stream to a web client:
```ts
const run = agent.start({ task });
run.on('event', (e) => sse.send(JSON.stringify(e)));
await run.wait();
```

Compare two agents on one task (each in its own cwd):
```ts
const [a, b] = await Promise.all([
  createAgent({ type:'opencode', cwd: dirA }).run({ task }),
  createAgent({ type:'claude', cwd: dirB }).run({ task }),
]);
```
