/**
 * Натив 2 — спавн со сбором данных (Codex).
 *
 *   npm run demo:native:collect:codex
 *
 * Тот же приём, что в 02-collect-opencode.ts. Разница — схема событий:
 *   ↔ item/turn: `thread.started` → `item.completed` → `turn.completed`
 *   ↔ текст: item.completed, item.type === 'agent_message' (может быть несколько)
 *   ↔ токены: turn.completed.usage; ЦЕНЫ НЕТ ВООБЩЕ (claude/opencode её отдают)
 *   ↔ «session id» называется thread_id
 */
import { spawn } from 'node:child_process';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-collect-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Create HELLO.md with a one-line greeting.';

const args = [
  'exec', '--json', '-C', cwd,
  '--dangerously-bypass-approvals-and-sandbox',
  task,
];

const child = spawn('codex', args, { cwd });
child.stdin.end();

// ── копим весь вывод, на поток не смотрим ─────────────────────────────────
let buf = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => { buf += chunk; });

const exitCode = await new Promise((res) => child.on('close', res));

// ── разбираем целиком ─────────────────────────────────────────────────────
const events = buf
  .split('\n')
  .filter((line) => line.trim())
  .flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });

const threadId = events.find((e) => e.type === 'thread.started')?.thread_id;
const texts = events
  .filter((e) => e.type === 'item.completed' && e.item?.type === 'agent_message')
  .map((e) => e.item.text);
const usage = events.find((e) => e.type === 'turn.completed')?.usage;

console.log('=== result ===');
console.log({
  ok: exitCode === 0,
  text: texts.join('\n\n'),
  tokens: (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0),
  costUsd: undefined,        // ↔ codex цену не отдаёт — только токены
  threadId,                  // пригодится для resume (exec resume <id>)
  eventsTotal: events.length,
});
