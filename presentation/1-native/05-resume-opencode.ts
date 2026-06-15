/**
 * Натив 5 — продолжение сессии (OpenCode).
 *
 *   npm run demo:native:resume:opencode
 *   FAKE=1 npm run demo:native:resume:opencode   # стаб честно резюмит сессию
 *
 * Рецепт: из событий хода 1 выловить session id → передать его флагом
 * в запуск хода 2. Ход 2 ссылается на «тот файл», не описывая его.
 *
 * ↔ У каждого CLI флаг свой: opencode `--session <id>` | claude `--resume <id>`
 *   | codex `exec resume <id>` (и БЕЗ -C — см. 05-resume-codex.ts).
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-resume-');
const binary = process.env.FAKE === '1'
  ? join(dirname(fileURLToPath(import.meta.url)), '../../examples/fake-opencode.mjs')
  : 'opencode';

/** Один headless-ход opencode; возвращает session id и последний текст. */
async function runTurn(task: string, resumeId?: string) {
  const args = ['run', '--format', 'json', '--dir', cwd];
  if (resumeId) args.push('--session', resumeId);   // ← вся «механика» resume
  args.push(task);

  const child = spawn(binary, args, { cwd });
  child.stdin.end();

  let sessionId = '';
  let text = '';
  for await (const line of createInterface({ input: child.stdout })) {
    if (!line.trim()) continue;
    const evt = JSON.parse(line);
    if (evt.sessionID) sessionId = evt.sessionID;
    if (evt.type === 'text' && evt.part?.text?.trim()) text = evt.part.text.trim();
  }
  await new Promise((res) => child.on('close', res));
  return { sessionId, text };
}

console.log('— ход 1 —');
const t1 = await runTurn('Create notes.md with one line about cats.');
console.log(`session: ${t1.sessionId}`);
console.log(`💬 ${t1.text}`);

console.log('\n— ход 2: «тот файл», без повторного описания —');
const t2 = await runTurn(
  'Append one more line to that file, this time about dogs.',
  t1.sessionId,                                     // ← продолжаем ту же сессию
);
console.log(`💬 ${t2.text}`);
console.log(`\nсессия сохранилась: ${t1.sessionId === t2.sessionId ? '✓ (тот же id)' : `ход 2 = ${t2.sessionId}`}`);
