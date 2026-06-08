/**
 * Real OpenCode run — basic end-to-end manual test.
 *
 * Unlike examples/run-fake.ts (which uses a stub), this drives the REAL
 * `opencode` binary on your PATH. It will actually call a model and may modify
 * files in the target directory.
 *
 * ── Prerequisites ─────────────────────────────────────────────────────────
 *   1. `opencode` installed and on PATH.
 *   2. A provider configured:  opencode auth login
 *      (check with: opencode auth list — needs at least 1 credential)
 *   3. A model available (opencode picks a default if configured, or set MODEL).
 *
 * ── Usage ─────────────────────────────────────────────────────────────────
 *   # Run against a throwaway temp dir (SAFE — default):
 *   npm run example:opencode -- "Create a file notes.md with a haiku about CLIs"
 *
 *   # Run against a real project (the agent WILL edit files there):
 *   TARGET_DIR=/path/to/project npm run example:opencode -- "Add a CONTRIBUTING.md"
 *
 *   # Pin a model / set reasoning, etc:
 *   MODEL=anthropic/claude-sonnet-4-6 npm run example:opencode -- "..."
 *
 * ── Config via env ─────────────────────────────────────────────────────────
 *   TARGET_DIR    working dir for the agent. Default: a fresh temp git repo.
 *   MODEL         provider/model passed to opencode (-m). Optional.
 *   INSECURE_TLS  TLS cert checks are SKIPPED by default (this setup needs it).
 *                 Set INSECURE_TLS=0 to enforce TLS if your certs are valid.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgent, openCodeAdapter } from '../src/index.js';

// The task is everything after `--` on the command line.
const task = process.argv.slice(2).join(' ').trim()
  || 'Create a file HELLO.md containing a one-line greeting.';

// Resolve a working directory. By default we create a throwaway git repo in
// the OS temp dir so a real run can't damage anything you care about. Point
// TARGET_DIR at a real project when you want to test against actual code.
let cwd = process.env.TARGET_DIR;
if (!cwd) {
  cwd = mkdtempSync(join(tmpdir(), 'opencode-run-'));
  writeFileSync(join(cwd, 'README.md'), '# sandbox project\n');
  writeFileSync(join(cwd, '.gitignore'), '.agent-runs/\n');
  // A git repo gives us a clean baseline so result.git.diff shows exactly what
  // the agent changed (including new files).
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['add', '.'], { cwd });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd });
  console.log(`No TARGET_DIR set — using throwaway repo: ${cwd}\n`);
}

const agent = createAgent({
  name: 'opencode',
  // openCodeAdapter() with no args uses the real `opencode` on PATH and runs
  //   opencode run --format json --dangerously-skip-permissions "<task>"
  // --dangerously-skip-permissions is on by default so the run doesn't hang
  // waiting for an interactive y/n. Pass { autoApprove: false } to require
  // manual approval (you'd then wire run.write() to answer prompts).
  adapter: openCodeAdapter(),
  cwd,
  // TLS verification is disabled by default here (this setup needs it) — sets
  // NODE_TLS_REJECT_UNAUTHORIZED=0 for the CLI. Opt out with INSECURE_TLS=0.
  insecureTls: process.env.INSECURE_TLS !== '0',
  // Persist the run so you can replay it later (see examples/replay-last.ts).
  recording: { enabled: true, dir: join(cwd, '.agent-runs') },
  // Sugar: 'pretty' auto-renders the built-in timeline. RAW=1 → 'events' mode
  // (library prints nothing) and we dump the underlying NDJSON ourselves below.
  output: process.env.RAW === '1' ? 'events' : 'pretty',
});

const run = agent.start({
  task,
  model: process.env.MODEL, // undefined → opencode uses its configured default
});

if (process.env.RAW === '1') {
  run.on('terminal.chunk', (e) => process.stderr.write(`  [raw] ${e.data}`));
  run.on('stderr', (data: string) => process.stderr.write(`  [stderr] ${data}`));
}

// wait() resolves once the process exits and the result (incl. git diff) is built.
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

// Non-zero exit so CI / shells can detect a failed agent run.
if (!result.ok) process.exitCode = 1;
