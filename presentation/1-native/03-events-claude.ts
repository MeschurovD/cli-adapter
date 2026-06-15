/**
 * Натив 3 — спавн с подпиской на события (Claude Code).
 *
 *   npm run demo:native:events:claude
 *
 * Тот же приём (ручной line-буфер + switch), что в 03-events-opencode.ts.
 * Разница — схема событий (Anthropic Messages, вложенная):
 *   ↔ текст и tool calls — content-БЛОКАМИ внутри события `assistant`
 *     (у opencode — плоско в part.*); одно событие может дать несколько записей
 *   ↔ итог — отдельным событием `result`
 */
import { spawn } from 'node:child_process';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-events-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Create HELLO.md with a one-line greeting.';

const args = [
  '-p', task,
  '--output-format', 'stream-json', '--verbose',
  '--dangerously-skip-permissions',
];

const child = spawn('claude', args, { cwd });
child.stdin.end();
child.stdout.setEncoding('utf8');

// ── line-буфер: склеиваем чанки, отдаём только целые строки ───────────────
let lineBuf = '';
child.stdout.on('data', (chunk: string) => {
  lineBuf += chunk;
  let nl: number;
  while ((nl = lineBuf.indexOf('\n')) !== -1) {
    const line = lineBuf.slice(0, nl);
    lineBuf = lineBuf.slice(nl + 1);
    if (line.trim()) onEvent(JSON.parse(line));
  }
});

// ── «подписка»: один обработчик, switch по типу события ───────────────────


function onEvent(evt: any): void {
  /**
  * Claude Code events:
  * - `system/init` — старт сессии: session_id, model, tools.
  * - `system/api_retry` — Claude ретраит API-запрос после временной ошибки.
  * - `assistant` — сообщение ассистента; текст и tool_use лежат в content-блоках.
  * - `user` — user/tool_result-сообщение, часто результат вызванного инструмента.
  * - `result` — финальный результат: чистый текст, usage, cost, статус.
  */
  switch (evt.type) {
    case 'system':       // init: session_id, model, список tools
      if (evt.subtype === 'init') console.log(`#  session ${evt.session_id} (model: ${evt.model})`);
      break;

    case 'assistant':    // ход ассистента: content-блоки text | tool_use
      for (const block of evt.message?.content ?? []) {
        if (block.type === 'text') console.log(`💬 ${block.text}`);
        else if (block.type === 'tool_use') console.log(`🔧 ${block.name} ${JSON.stringify(block.input).slice(0, 80)}`);
      }
      break;

    case 'result':       // финал: чистый текст + цена
      console.log('\n=== result ===');
      console.log({ ok: evt.subtype === 'success', text: evt.result, costUsd: evt.total_cost_usd });
      break;
  }
}

const exitCode = await new Promise((res) => child.on('close', res));
console.log(`\nexit ${exitCode}`);
