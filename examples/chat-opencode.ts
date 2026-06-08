/**
 * Real multi-turn conversation with OpenCode (Approach A — `--session <id>`).
 *
 *   npm run example:chat-opencode
 *
 * Turn 2 refers back to the file from turn 1 without re-describing it. Run with
 * RAW=1 to see the raw NDJSON.
 *
 *   TARGET_DIR=/path/to/project npm run example:chat-opencode
 *   INSECURE_TLS=0 npm run example:chat-opencode   # enforce TLS
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgent, openCodeAdapter } from '../src/index.js';

let cwd = process.env.TARGET_DIR;
if (!cwd) {
  cwd = mkdtempSync(join(tmpdir(), 'opencode-chat-'));
  writeFileSync(join(cwd, 'README.md'), '# sandbox project\n');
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
  insecureTls: process.env.INSECURE_TLS !== '0',
  output: 'pretty',
  recording: { enabled: true, dir: join(cwd, '.agent-runs') },
});

const chat = agent.conversation();

console.log('— turn 1 —');
await chat.run('Create notes.md with one line about cats.');
console.log(`(session: ${chat.sessionId})`);

console.log('\n— turn 2 (--session; refers back without re-describing) —');
const r2 = await chat.run('Append a second line to that file, this time about dogs.');

console.log('\n=== conversation ===');
console.log({
  conversationId: chat.id,
  sessionId: chat.sessionId,
  turns: chat.turns.length,
  totalUsage: chat.totalUsage,
  lastChangedFiles: r2.git?.changedFiles,
});
