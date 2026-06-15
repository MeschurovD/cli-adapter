/**
 * Натив 5 — продолжение сессии (Claude Code).
 *
 *   npm run demo:native:resume:claude
 *
 * Рецепт: из событий хода 1 выловить session id → передать его флагом
 * в запуск хода 2. Ход 2 ссылается на «тот файл», не описывая его.
 *
 * ↔ У каждого CLI продолжение своё (ещё одна причина для общего слоя):
 *   claude   …обычные флаги… --resume <session_id>
 *   opencode run --session <sessionID> --dir <cwd> "<task>"
 *   codex    exec resume <thread_id> "<task>"        ← и БЕЗ -C (exit 2)
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-resume-');

/** Один headless-ход claude; возвращает session_id и финальный текст. */
async function runTurn(task: string, resumeId?: string) {
  const args = [
    '-p', task,
    '--output-format', 'stream-json', '--verbose',
    '--dangerously-skip-permissions',
  ];
  if (resumeId) args.push('--resume', resumeId);   // ← вся «механика» resume

  const child = spawn('claude', args, { cwd });
  child.stdin.end();

  let sessionId = '';
  let text = '';
  for await (const line of createInterface({ input: child.stdout })) {
    const evt = JSON.parse(line);
    if (evt.type === 'system' && evt.subtype === 'init') sessionId = evt.session_id;
    if (evt.type === 'result') text = evt.result ?? '';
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
  t1.sessionId,                                    // ← продолжаем ту же сессию
);
console.log(`💬 ${t2.text}`);
console.log(`\nсессия сохранилась: ${t1.sessionId === t2.sessionId ? '✓ (тот же id)' : `ход 2 = ${t2.sessionId}`}`);
