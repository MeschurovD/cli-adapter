#!/usr/bin/env node
/**
 * Fake `opencode run --format json` for testing the runtime without a configured
 * provider. It emits NDJSON events shaped like real opencode output, sleeps a
 * little between them so replay timing is observable, and actually writes a file
 * so the git-diff collection has something to report.
 *
 * Usage (mirrors opencode): fake-opencode.mjs run --format json [flags] "<task>"
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const task = argv[argv.length - 1] ?? '(no task)';
const flag = (name) => {
  const i = argv.indexOf(name);
  return i !== -1 ? argv[i + 1] : undefined;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const emit = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');

// Resume support: reuse the session id passed via --session (so a Conversation
// can verify it threads the id), otherwise start a fresh one.
const resumed = flag('--session');
const sessionID = resumed ?? 'ses_' + Math.random().toString(36).slice(2, 8);
const dir = flag('--dir') ?? process.cwd();

async function main() {
  emit({ type: 'step_start', timestamp: Date.now(), sessionID, part: { type: 'step-start', snapshot: 'abc123' } });
  await sleep(150);

  emit({ type: 'tool_use', tool: 'read', status: 'completed', input: { filePath: 'README.md' }, output: '# project' });
  await sleep(200);

  // Write on the first turn, append on a resumed turn — proves continuity.
  const target = join(dir, 'hello-from-agent.txt');
  if (resumed) {
    appendFileSync(target, `follow-up: ${task}\n`);
    emit({ type: 'tool_use', tool: 'edit', status: 'completed', input: { filePath: 'hello-from-agent.txt', content: `follow-up: ${task}` }, output: 'appended' });
  } else {
    writeFileSync(target, `task was: ${task}\n`);
    emit({ type: 'tool_use', tool: 'write', status: 'completed', input: { filePath: 'hello-from-agent.txt', content: `task was: ${task}` }, output: 'written' });
  }
  await sleep(200);

  emit({ type: 'tool_use', tool: 'bash', status: 'completed', input: { command: 'ls -la' }, output: 'hello-from-agent.txt', metadata: { exit: 0 } });
  await sleep(150);

  const msg = resumed
    ? `Continued (session ${sessionID}). Appended for: "${task}".`
    : `Done. I created hello-from-agent.txt for: "${task}".`;
  emit({ type: 'text', part: { type: 'text', text: msg } });
  await sleep(100);

  // Shape mirrors real opencode: tokens + cost live under `part`.
  emit({
    type: 'step_finish',
    sessionID,
    part: {
      type: 'step-finish',
      reason: 'stop',
      snapshot: 'def456',
      tokens: { total: 1280, input: 1200, output: 80, reasoning: 0, cache: { write: 0, read: 0 } },
      cost: 0.0012,
    },
  });
}

main();
