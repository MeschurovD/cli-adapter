/**
 * Натив 4 — спавн со стримом событий: async-generator (OpenCode).
 *
 *   npm run demo:native:stream:opencode
 *   FAKE=1 npm run demo:native:stream:opencode
 *
 * Главная мысль: прячем spawn + буферизацию в функцию, которая ОТДАЁТ
 * события итератором. Потребитель пишет чистый `for await` — эту форму
 * удобно класть в SSE/WebSocket. По сути это уже «мини-адаптер»: ровно
 * отсюда вырастают SDK и библиотеки.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-stream-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Create HELLO.md with a one-line greeting.';

// ── вся механика — внутри генератора ──────────────────────────────────────
async function* runAgent(task: string, cwd: string): AsyncGenerator<any> {
  const args = ['run', '--format', 'json', '--dir', cwd, task];
  const binary = process.env.FAKE === '1'
    ? join(dirname(fileURLToPath(import.meta.url)), '../../examples/fake-opencode.mjs')
    : 'opencode';

  const child = spawn(binary, args, { cwd });
  child.stdin.end();

  // readline берёт line-буферизацию на себя (вместо ручной из демо 3)
  for await (const line of createInterface({ input: child.stdout })) {
    if (!line.trim()) continue;
    try { yield JSON.parse(line); } catch { /* мусор пропускаем */ }
  }
  await new Promise((res) => child.on('close', res));
}

// ── потребитель: чистый for await ─────────────────────────────────────────
let tokens = 0;
let costUsd = 0;

for await (const evt of runAgent(task, cwd)) {
  // в реальном приложении: res.write(`data: ${JSON.stringify(evt)}\n\n`)
  if (evt.type === 'text' && evt.part?.text?.trim()) {
    console.log(`💬 ${evt.part.text}`);
  } else if (evt.type === 'tool_use') {
    const p = evt.part ?? evt;
    console.log(`🔧 ${p.tool}`);
  } else if (evt.type === 'step_finish') {
    tokens += evt.part?.tokens?.total ?? 0;
    costUsd += evt.part?.cost ?? 0;
  } else {
    console.log(`•  ${evt.type}`);
  }
}

console.log(`\n=== result === ${tokens} tok, $${costUsd}`);
