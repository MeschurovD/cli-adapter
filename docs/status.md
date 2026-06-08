# Status — what's implemented

Snapshot of the prototype. Updated 2026-06-06.

## Implemented & validated

### Core runtime
- `createAgent()` → `Agent` with `run()` / `start()` / `stream()` / `conversation()`.
- `Run`: EventEmitter with lifecycle + semantic + raw events, `write()`, `cancel()`,
  `wait()`, `status`, `id`.
- Pipe runner (`spawn` + line-buffered NDJSON). **stdin closed (EOF)** by default
  so non-interactive CLIs don't hang.
- Structured `AgentResult` (output, stdout/stderr, exitCode, durationMs,
  sessionId, usage, git, recordingPath, error).

### Adapters (one `CliAdapter` interface, three CLIs)
| Adapter | command | live-validated |
|---|---|---|
| `openCodeAdapter` | `opencode run --format json --dir <cwd>` | ✓ incl. tools/file write/multi-turn |
| `claudeCodeAdapter` | `claude -p --output-format stream-json --verbose` | ✓ incl. tools/file write/multi-turn |
| `codexAdapter` | `codex exec --json` / `exec resume <id>` | ✓ incl. file write/multi-turn |

All three confirmed against the live CLIs (not just docs): event schemas, tool
calls, file writes land in the right cwd, token/cost usage, and multi-turn
resume keeping context.

### Events & output
- Semantic events: `agent.message`, `agent.thinking`, `tool.called`,
  `tool.finished`, `file.changed`, `command.started/finished`, `agent.session`,
  `agent.usage`, `agent.error`; lifecycle `agent.started/finished`; raw
  `terminal.chunk`; catch-all `event`.
- Output modes: `events` (default, silent) / `pretty` (auto reporter). Sugar over
  `attachReporter`. Both coexist with `run.on(...)`.
- `attachReporter` — uniform colored timeline from events (💭 thinking, 💬 msg,
  🔧 tool, ✏ file, ⚙ command, footer with time·tokens·cost·files).

### Recording, replay, git
- Recording to `.agent-runs/<runId>/` (run.json, terminal.jsonl, events.jsonl,
  stdout.log, stderr.log, diff.patch, result.json), JSONL streamed.
- `replayRun()` with `speed` (1 / 2 / Infinity) and `fromMs`; merges terminal +
  event streams by `seq` for a synced timeline.
- Git: `result.git` = branch + changedFiles (porcelain) + diff; **diff includes
  untracked/new files**.

### Sessions / multi-turn (Approach A)
- `agent.session` event + `result.sessionId` + run.json manifest.
- Resume: opencode `--session`, claude `--resume`, codex `exec resume <id>`.
- `Conversation` (`agent.conversation()`): `run()`/`start()`, `turns`,
  `sessionId`, `totalUsage`; sequential; cwd fixed across turns.

### TLS / env / proxy
- `insecureTls` (AgentConfig) → `NODE_TLS_REJECT_UNAUTHORIZED=0` for the child
  (Node CLIs only; Codex is Rust and ignores it).
- `proxy` (AgentConfig): `string | {http?,https?,noProxy?}` → expands to
  HTTP_PROXY/HTTPS_PROXY (+lowercase)/NO_PROXY for the child. Credentials not
  written to recordings. `env` overrides it.

### Tests / checks
- `npm run smoke` — offline self-check (12 asserts: parsers on real fixtures +
  fake-stub conversation). Prints ✓/✗, non-zero exit on fail.
- `npm run smoke:opencode|claude|codex` — live self-check (single + multi-turn)
  with heartbeat + timeout.
- `npm run verify:claude|codex` — parse captured fixtures deterministically.
- `npm run typecheck` — clean.

## Bugs found & fixed during validation
- Non-interactive hang → close child stdin (EOF).
- OpenCode ignored spawn cwd → pass `--dir <cwd>` explicitly.
- `git diff` missed new files → include untracked via `diff --no-index`.
- `git()` helper swallowed stdout on non-zero exit (broke `--no-index`).
- Codex `file_change` emitted file.changed twice → emit on completed only.
- Codex `exec resume` rejects `-C` (exit 2) → omit `-C` in resume branch.
- OpenCode `--thinking` made opt-in (`showThinking`).

## Known-unverified / limitations
- OpenCode reasoning (`--thinking` / `agent.thinking`) — opt-in, not seen live.
- Codex `command_execution` item mapping — best-effort (not seen live; codex
  used `file_change` for writes).
- Codex `agent.usage` has no cost (tokens only).
- Semantic parsers are best-effort and tolerant; CLI output may drift between
  versions → re-verify with `RAW=1` and update `examples/fixtures/*`.

## Source map
```
src/
  index.ts                 public exports
  types.ts                 all shared types
  agent.ts                 createAgent / Agent
  run.ts                   Run (events, recording, git, result)
  conversation.ts          Conversation (multi-turn)
  reporter.ts              attachReporter (pretty timeline)
  runner/pipe.ts           spawn + NDJSON line buffering
  git/git.ts               diff / changedFiles / branch
  recording/recorder.ts    write run to .agent-runs
  recording/replay.ts      replayRun
  adapters/json-util.ts    tolerant JSON helpers
  adapters/opencode.ts     OpenCode adapter
  adapters/claude-code.ts  Claude Code adapter
  adapters/codex.ts        Codex adapter
```

## Not implemented (see docs/future-directions.md)
Flow runtime (combinators), retry-until-green loop, multi-agent compare harness,
guardrails, worktree isolation, web UI / SSE helpers, PTY runner, structured
(Zod) output, conversation recording grouping (sessions Phase 4).
