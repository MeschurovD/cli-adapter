/**
 * End-to-end smoke test of the runtime against the fake opencode stub.
 *
 *   npm run example:fake
 *
 * It runs an agent in a throwaway git repo, prints live events, then prints the
 * structured result (output, changed files, recording path) and finally replays
 * the recording instantly.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createAgent, openCodeAdapter, replayRun, attachReporter } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const stub = join(here, 'fake-opencode.mjs');

// Throwaway git repo so collectGit() has a real working tree.
const workdir = mkdtempSync(join(tmpdir(), 'cli-agent-flow-'));
writeFileSync(join(workdir, 'README.md'), '# project\n');
// Keep the recording dir out of the agent's own git diff.
writeFileSync(join(workdir, '.gitignore'), '.agent-runs/\n');
execFileSync('git', ['init', '-q'], { cwd: workdir });
execFileSync('git', ['add', '.'], { cwd: workdir });
execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: workdir });

const agent = createAgent({
  name: 'opencode',
  // Point the adapter at our executable stub instead of the real binary.
  // The stub has a `#!/usr/bin/env node` shebang and is chmod +x, so it runs
  // exactly like the real `opencode` would: `<binary> run --format json ... task`.
  adapter: openCodeAdapter({ binary: stub }),
  cwd: workdir,
  recording: { enabled: true, dir: join(workdir, '.agent-runs') },
});

const task = 'Create a hello file';
const run = agent.start({ task });

// Pretty timeline via the shared reporter (RAW=1 to also dump raw NDJSON).
if (process.env.RAW === '1') {
  run.on('terminal.chunk', (e) => process.stderr.write(`  [term] ${e.data}`));
}
attachReporter(run, { label: 'opencode (fake)', task, cwd: workdir });

const result = await run.wait();

console.log('\n=== result ===');
console.log({
  ok: result.ok,
  exitCode: result.exitCode,
  durationMs: result.durationMs,
  output: result.output,
  changedFiles: result.git?.changedFiles,
  branch: result.git?.branch,
  recordingPath: result.recordingPath,
});

console.log('\n=== replay (instant) ===');
await replayRun(result.recordingPath!, {
  speed: Infinity,
  onEvent: (ev) => console.log(`  @${ev.timeOffsetMs}ms ${ev.type}`),
});
