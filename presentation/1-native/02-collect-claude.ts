/**
 * Натив 2 — спавн со сбором данных (Claude Code).
 *
 *   npm run demo:native:collect:claude
 *
 * Тот же приём, что в 02-collect-opencode.ts. Разница — claude ДОБРЕЕ:
 *   ↔ есть финальное событие `result` с чистым текстом, итоговой ценой и
 *     токенами — ничего не суммируем сами (у opencode итог собирается по
 *     кусочкам из text/step_finish)
 *   ↔ session id — в событии system/init (у opencode — на каждом событии)
 */
import { spawn } from 'node:child_process';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-collect-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Create HELLO.md with a one-line greeting.';

const args = [
  '-p', task,
  '--output-format', 'stream-json', '--verbose',
  '--dangerously-skip-permissions',
];

const child = spawn('claude', args, { cwd });
child.stdin.end();

// ── копим весь вывод, на поток не смотрим ─────────────────────────────────
let buf = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => { buf += chunk; });

let stderr = '';

child.stderr.setEncoding('utf8');
child.stderr.on('data', (chunk) => {
  stderr += chunk;
});

if (stderr.trim()) {
  console.error('\n=== stderr ===');
  console.error(stderr.trim());
}

const exitCode = await new Promise((res) => child.on('close', res));

// ── теперь разбираем целиком: NDJSON → массив событий ─────────────────────
const events = buf
  .split('\n')
  .filter((line) => line.trim())
  .flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }  // мусор пропускаем
  });

const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
const result = events.find((e) => e.type === 'result');

console.log('=== result ===');
console.log({
  ok: exitCode === 0 && result?.subtype === 'success',
  text: result?.result,                    // чистый финальный текст
  costUsd: result?.total_cost_usd,
  tokens: { in: result?.usage?.input_tokens, out: result?.usage?.output_tokens },
  sessionId: init?.session_id,             // пригодится для resume
  eventsTotal: events.length,
});
