/**
 * Real Codex run — basic end-to-end manual test.
 *
 * Drives the REAL `codex` binary via `codex exec --json`. It will call a model
 * and may modify files in the target directory.
 *
 * ── Prerequisites ─────────────────────────────────────────────────────────
 *   1. `codex` installed and on PATH (codex-cli).
 *   2. Authenticated (`codex login`).
 *
 * ── Usage ─────────────────────────────────────────────────────────────────
 *   # Throwaway temp git repo (SAFE — default):
 *   npm run example:codex -- "Create a file HELLO.md with a greeting"
 *
 *   # Against a real project (the agent WILL edit files there):
 *   TARGET_DIR=/path/to/project npm run example:codex -- "Add a CONTRIBUTING.md"
 *
 *   # Pin a model:
 *   MODEL=gpt-5-codex npm run example:codex -- "..."
 *
 * ── Note on TLS ─────────────────────────────────────────────────────────────
 *   Codex is a Rust binary, so `insecureTls` / NODE_TLS_REJECT_UNAUTHORIZED do
 *   NOT apply. Behind a corporate proxy you may see `Reconnecting...` cert
 *   errors first; the run still completes (those events are filtered by the
 *   adapter). To silence them, trust your corporate CA system-wide.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgent, codexAdapter } from '../src/index.js';

const task = process.argv.slice(2).join(' ').trim()
  || 'Create a file HELLO.md containing a one-line greeting.';

// Codex prefers running inside a git repo; the sandbox default is one.
let cwd = process.env.TARGET_DIR;
if (!cwd) {
  cwd = mkdtempSync(join(tmpdir(), 'codex-run-'));
  writeFileSync(join(cwd, 'README.md'), '# sandbox project\n');
  writeFileSync(join(cwd, '.gitignore'), '.agent-runs/\n');
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['add', '.'], { cwd });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd });
  console.log(`No TARGET_DIR set — using throwaway repo: ${cwd}\n`);
}

const agent = createAgent({
  name: 'codex',
  adapter: codexAdapter(),
  cwd,
  recording: { enabled: true, dir: join(cwd, '.agent-runs') },
  output: process.env.RAW === '1' ? 'events' : 'pretty',
});

const run = agent.start({
  task,
  model: process.env.MODEL,
});

if (process.env.RAW === '1') {
  run.on('terminal.chunk', (e) => process.stderr.write(`  [raw] ${e.data}`));
  run.on('stderr', (data: string) => process.stderr.write(`  [stderr] ${data}`));
}

const result = await run.wait();

console.log('\n=== result ===');
console.log({
  ok: result.ok,
  exitCode: result.exitCode,
  durationMs: result.durationMs,
  output: result.output,
  sessionId: result.sessionId,
  usage: result.usage,
  changedFiles: result.git?.changedFiles,
  branch: result.git?.branch,
  recordingPath: result.recordingPath,
});

if (result.stderr.trim()) {
  console.log('\n=== stderr (first 1k) ===');
  console.log(result.stderr.slice(0, 1000));
}

console.log(`\nFull recording: ${result.recordingPath}`);
console.log(`Replay it with:  npm run example:replay`);

if (!result.ok) process.exitCode = 1;
