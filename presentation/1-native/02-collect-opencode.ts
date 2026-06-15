/**
 * Натив 2 — спавн со сбором данных (OpenCode).
 *
 *   npm run demo:native:collect:opencode
 *   FAKE=1 npm run demo:native:collect:opencode
 *
 * Главная мысль: если живой прогресс не нужен — копим stdout целиком,
 * по завершении разбираем строки и достаём итог. Паттерн «exec».
 *
 * ↔ Отличие от claude: у opencode НЕТ финального result-события с чистым
 * текстом и итоговой ценой. Итог собираем сами: текст — последний непустой
 * `part.text`, цена/токены — СУММА по событиям `step_finish` (шагов много).
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-collect-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Create HELLO.md with a one-line greeting.';

const args = ['run', '--format', 'json', '--dir', cwd, task];
const binary = process.env.FAKE === '1'
  ? join(dirname(fileURLToPath(import.meta.url)), '../../examples/fake-opencode.mjs')
  : 'opencode';

const child = spawn(binary, args, { cwd });
child.stdin.end();

// ── копим весь вывод, на поток не смотрим ─────────────────────────────────
let buf = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => { buf += chunk; });

const exitCode = await new Promise((res) => child.on('close', res));

// ── разбираем целиком: NDJSON → массив событий ────────────────────────────
const events = buf
  .split('\n')
  .filter((line) => line.trim())
  .flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }  // мусор пропускаем
  });

// итог приходится собирать по кусочкам (↔ у claude всё лежит в `result`)
let text = '';
let tokens = 0;
let costUsd = 0;
for (const evt of events) {
  if (evt.type === 'text' && evt.part?.text?.trim()) text = evt.part.text.trim();
  if (evt.type === 'step_finish') {
    tokens += evt.part?.tokens?.total ?? 0;
    costUsd += evt.part?.cost ?? 0;
  }
}
const sessionId = events.find((e) => e.sessionID)?.sessionID; // лежит на каждом событии

console.log('=== result ===');
console.log({
  ok: exitCode === 0,
  text,
  tokens,
  costUsd,
  sessionId,            // пригодится для resume (--session)
  eventsTotal: events.length,
});
