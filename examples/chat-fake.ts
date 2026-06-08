/**
 * Offline smoke test of multi-turn Conversation (Approach A) against the fake
 * opencode stub. No auth needed.
 *
 *   npm run example:chat-fake
 *
 * Turn 0 creates a file and yields a session id. Turn 1 resumes that session
 * (the stub honors --session and appends), proving the Conversation threads the
 * id and keeps the same workspace across turns.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createAgent, openCodeAdapter } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const stub = join(here, 'fake-opencode.mjs');

const workdir = mkdtempSync(join(tmpdir(), 'cli-agent-flow-chat-'));
writeFileSync(join(workdir, 'README.md'), '# project\n');
writeFileSync(join(workdir, '.gitignore'), '.agent-runs/\n');
execFileSync('git', ['init', '-q'], { cwd: workdir });
execFileSync('git', ['add', '.'], { cwd: workdir });
execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd: workdir });

const agent = createAgent({
  name: 'opencode (fake)',
  adapter: openCodeAdapter({ binary: stub }),
  cwd: workdir,
  output: 'pretty', // each turn auto-renders its own timeline
  recording: { enabled: true, dir: join(workdir, '.agent-runs') },
});

const chat = agent.conversation();

console.log('— turn 0 —');
await chat.run('Create a hello file');
const sessionAfterTurn0 = chat.sessionId;

console.log('\n— turn 1 (resumes session) —');
await chat.run('Add a follow-up line');

console.log('\n=== conversation ===');
console.log({
  conversationId: chat.id,
  sessionId: chat.sessionId,
  sessionStableAcrossTurns: sessionAfterTurn0 === chat.sessionId,
  turns: chat.turns.length,
  totalUsage: chat.totalUsage,
});

console.log('\nfile contents (should have both turns):');
console.log(readFileSync(join(workdir, 'hello-from-agent.txt'), 'utf8'));
