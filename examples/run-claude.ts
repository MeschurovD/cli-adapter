/**
 * Real Claude Code run — basic end-to-end manual test.
 *
 * Drives the REAL `claude` binary on your PATH via non-interactive print mode.
 * It will call a model and may modify files in the target directory.
 *
 * ── Prerequisites ─────────────────────────────────────────────────────────
 *   1. `claude` installed and on PATH (Claude Code).
 *   2. Authenticated (you already use it interactively).
 *
 * ── Usage ─────────────────────────────────────────────────────────────────
 *   # Throwaway temp dir (SAFE — default):
 *   npm run example:claude -- "Create a file HELLO.md with a greeting"
 *
 *   # Against a real project (the agent WILL edit files there):
 *   TARGET_DIR=/path/to/project npm run example:claude -- "Add a CONTRIBUTING.md"
 *
 *   # Pin a model:
 *   MODEL=claude-sonnet-4-6 npm run example:claude -- "..."
 *
 * ── Config via env ─────────────────────────────────────────────────────────
 *   TARGET_DIR    working dir for the agent. Default: a fresh temp git repo.
 *   MODEL         model passed to claude (--model). Optional.
 *   INSECURE_TLS  TLS cert checks are SKIPPED by default (matches the opencode
 *                 example). Set INSECURE_TLS=0 to enforce TLS.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgent, claudeCodeAdapter } from '../src/index.js';

const task = process.argv.slice(2).join(' ').trim()
  || 'Create a file HELLO.md containing a one-line greeting.';

let cwd = process.env.TARGET_DIR;
if (!cwd) {
  cwd = mkdtempSync(join(tmpdir(), 'claude-run-'));
  writeFileSync(join(cwd, 'README.md'), '# sandbox project\n');
  writeFileSync(join(cwd, '.gitignore'), '.agent-runs/\n');
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['add', '.'], { cwd });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd });
  console.log(`No TARGET_DIR set — using throwaway repo: ${cwd}\n`);
}

const agent = createAgent({
  name: 'claude-code',
  adapter: claudeCodeAdapter(),
  cwd,
  // Claude Code is a Node CLI, so NODE_TLS_REJECT_UNAUTHORIZED=0 applies.
  insecureTls: process.env.INSECURE_TLS !== '0',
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
