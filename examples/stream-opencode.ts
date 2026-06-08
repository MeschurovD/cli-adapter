/**
 * Real OpenCode run via the async-iterator API (`agent.stream()`).
 *
 * Same prerequisites as run-opencode.ts (opencode installed + `opencode auth
 * login` + a model). This variant shows the pull-based style: instead of
 * attaching `.on(...)` listeners, you `for await` over every event.
 *
 * This is the shape you'd use to forward events to a web client over SSE /
 * WebSocket — each yielded event is already a plain serializable object.
 *
 * ── Usage ─────────────────────────────────────────────────────────────────
 *   npm run example:stream -- "List the files and summarize the project"
 *   TARGET_DIR=/path/to/project npm run example:stream -- "..."
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgent, openCodeAdapter } from '../src/index.js';

const task = process.argv.slice(2).join(' ').trim()
  || 'Read the README and tell me what this project does.';

let cwd = process.env.TARGET_DIR;
if (!cwd) {
  cwd = mkdtempSync(join(tmpdir(), 'opencode-stream-'));
  writeFileSync(join(cwd, 'README.md'), '# sandbox project\n\nA tiny demo repo.\n');
  writeFileSync(join(cwd, '.gitignore'), '.agent-runs/\n');
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['add', '.'], { cwd });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd });
  console.log(`No TARGET_DIR set — using throwaway repo: ${cwd}\n`);
}

const agent = createAgent({
  name: 'opencode',
  adapter: openCodeAdapter(),
  cwd,
  // TLS verification disabled by default (this setup needs it). INSECURE_TLS=0 to enforce.
  insecureTls: process.env.INSECURE_TLS !== '0',
  recording: { enabled: true, dir: join(cwd, '.agent-runs') },
});

console.log(`Task: ${task}\n`);
console.log('=== event stream ===');

// agent.stream() returns an async generator over the run's recorded events
// (the catch-all 'event' channel: lifecycle + terminal.chunk + semantic).
// Each event carries seq + timeOffsetMs so you can render a live timeline.
for await (const event of agent.stream({ task, model: process.env.MODEL })) {
  const e = event as { type: string; timeOffsetMs: number; data?: string; text?: string; path?: string };

  // Keep raw terminal chunks compact in this view; show semantic events fully.
  if (e.type === 'terminal.chunk') {
    process.stdout.write('.');
  } else {
    const detail = e.text ?? e.path ?? '';
    console.log(`\n  @${e.timeOffsetMs}ms ${e.type} ${detail}`.trimEnd());
  }
}

console.log('\n\nDone. Replay with: npm run example:replay');
