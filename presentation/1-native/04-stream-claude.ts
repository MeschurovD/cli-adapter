/**
 * Натив 4 — спавн со стримом событий: async-generator (Claude Code).
 *
 *   npm run demo:native:stream:claude
 *
 * Тот же приём, что в 04-stream-opencode.ts: spawn + буферизация спрятаны
 * в генератор, потребитель пишет чистый `for await`. Меняются только флаги
 * команды и ветки switch у потребителя — сам приём универсален.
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
    '-p', task,
    '--output-format', 'stream-json', '--verbose',
    '--dangerously-skip-permissions',
  ];
  const child = spawn('claude', args, { cwd });
  child.stdin.end();

  // readline берёт line-буферизацию на себя (вместо ручной из демо 3)
  for await (const line of createInterface({ input: child.stdout })) {
    if (!line.trim()) continue;
    try { yield JSON.parse(line); } catch { /* мусор пропускаем */ }
  }
  await new Promise((res) => child.on('close', res));
}

// ── потребитель: чистый for await ─────────────────────────────────────────
for await (const evt of runAgent(task, cwd)) {
  // в реальном приложении: res.write(`data: ${JSON.stringify(evt)}\n\n`)
  if (evt.type === 'assistant') {
    for (const block of evt.message?.content ?? []) {
      if (block.type === 'text') console.log(`💬 ${block.text}`);
      else if (block.type === 'tool_use') console.log(`🔧 ${block.name}`);
    }
  } else if (evt.type === 'result') {
    console.log(`\n=== result === ok=${evt.subtype === 'success'} $${evt.total_cost_usd}`);
  } else {
    console.log(`•  ${evt.type}${evt.subtype ? '/' + evt.subtype : ''}`);
  }
}
