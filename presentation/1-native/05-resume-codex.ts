/**
 * Натив 5 — продолжение сессии (Codex).
 *
 *   npm run demo:native:resume:codex
 *
 * Тот же рецепт, что в 05-resume-opencode.ts: id из событий хода 1 →
 * в команду хода 2. Но у кодекса ДВЕ готчи:
 *   ↔ resume — это ПОДКОМАНДА: `codex exec resume <thread_id> "<task>"`
 *   ↔ `exec resume` НЕ принимает `-C` (передашь — exit 2): рабочая папка
 *     берётся из сессии + cwd процесса
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-resume-');

/** Один headless-ход codex; возвращает thread id и текст ответа. */
async function runTurn(task: string, resumeId?: string) {
  const args = resumeId
    ? ['exec', 'resume', resumeId]   // ← БЕЗ -C! (только базовый exec его принимает)
    : ['exec', '-C', cwd];
  args.push('--json', '--dangerously-bypass-approvals-and-sandbox', task);

  const child = spawn('codex', args, { cwd });   // cwd процесса страхует resume-ветку
  child.stdin.end();

  let threadId = '';
  const texts: string[] = [];
  for await (const line of createInterface({ input: child.stdout })) {
    if (!line.trim()) continue;
    const evt = JSON.parse(line);
    if (evt.type === 'thread.started') threadId = evt.thread_id;
    if (evt.type === 'item.completed' && evt.item?.type === 'agent_message') texts.push(evt.item.text);
  }
  await new Promise((res) => child.on('close', res));
  return { threadId, text: texts.join('\n') };
}

console.log('— ход 1 —');
const t1 = await runTurn('Create notes.md with one line about cats.');
console.log(`thread: ${t1.threadId}`);
console.log(`💬 ${t1.text}`);

console.log('\n— ход 2: «тот файл», без повторного описания —');
const t2 = await runTurn(
  'Append one more line to that file, this time about dogs.',
  t1.threadId,                                    // ← продолжаем тот же thread
);
console.log(`💬 ${t2.text}`);
console.log(`\nсессия сохранилась: ${t1.threadId === t2.threadId ? '✓ (тот же id)' : `ход 2 = ${t2.threadId}`}`);
