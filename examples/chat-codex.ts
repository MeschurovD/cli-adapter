/**
 * Real multi-turn conversation with Codex (Approach A — `exec resume <id>`).
 *
 *   npm run example:chat-codex
 *
 * THIS IS THE KEY UNVERIFIED PATH: the codex resume command shape
 * (`exec resume <id>`) was written from the help text, not a live run. Watch
 * turn 2 — if it errors or starts a fresh session, the resume args need fixing.
 * Run with RAW=1 to see the raw NDJSON.
 *
 *   TARGET_DIR=/path/to/project npm run example:chat-codex
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgent, codexAdapter } from '../src/index.js';

let cwd = process.env.TARGET_DIR;
if (!cwd) {
  cwd = mkdtempSync(join(tmpdir(), 'codex-chat-'));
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
  output: 'pretty',
  recording: { enabled: true, dir: join(cwd, '.agent-runs') },
});

const chat = agent.conversation();

console.log('— turn 1 —');
await chat.run('Create notes.md with one line about cats.');
console.log(`(session: ${chat.sessionId})`);

console.log('\n— turn 2 (exec resume; refers back without re-describing) —');
const r2 = await chat.run('Append a second line to that file, this time about dogs.');

console.log('\n=== conversation ===');
console.log({
  conversationId: chat.id,
  sessionId: chat.sessionId,
  turns: chat.turns.length,
  totalUsage: chat.totalUsage,
  lastChangedFiles: r2.git?.changedFiles,
});
