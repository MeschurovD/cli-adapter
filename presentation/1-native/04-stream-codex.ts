/**
 * Натив 4 — спавн со стримом событий: async-generator (Codex).
 *
 *   npm run demo:native:stream:codex
 *
 * Тот же приём, что в 04-stream-opencode.ts: spawn + буферизация спрятаны
 * в генератор, потребитель пишет чистый `for await`. Меняются только
 * флаги команды и ветки switch у потребителя — сам приём универсален.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-stream-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Create HELLO.md with a one-line greeting.';

// ── вся механика — внутри генератора ──────────────────────────────────────
async function* runAgent(task: string, cwd: string): AsyncGenerator<any> {
  const args = [
    'exec', '--json', '-C', cwd,
    '--dangerously-bypass-approvals-and-sandbox',
    task,
  ];
  const child = spawn('codex', args, { cwd });
  child.stdin.end();

  for await (const line of createInterface({ input: child.stdout })) {
    if (!line.trim()) continue;
    try { yield JSON.parse(line); } catch { /* мусор пропускаем */ }
  }
  await new Promise((res) => child.on('close', res));
}

// ── потребитель: чистый for await ─────────────────────────────────────────
for await (const evt of runAgent(task, cwd)) {
  // в реальном приложении: res.write(`data: ${JSON.stringify(evt)}\n\n`)
  if (evt.type === 'item.completed' && evt.item?.type === 'agent_message') {
    console.log(`💬 ${evt.item.text}`);
  } else if (evt.type === 'item.completed' && evt.item?.type === 'file_change') {
    console.log(`✏  ${(evt.item.changes ?? []).map((c: any) => c.path).join(', ')}`);
  } else if (evt.type === 'turn.completed') {
    console.log(`\n=== result === ${(evt.usage?.input_tokens ?? 0) + (evt.usage?.output_tokens ?? 0)} tok`);
  } else if (evt.type === 'error' && !/reconnect/i.test(evt.message ?? '')) {
    console.error(`❌ ${evt.message}`);
  } else {
    console.log(`•  ${evt.type}`);
  }
}
