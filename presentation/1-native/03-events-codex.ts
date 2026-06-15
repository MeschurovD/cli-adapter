/**
 * Натив 3 — спавн с подпиской на события (Codex).
 *
 *   npm run demo:native:events:codex
 *
 * Тот же приём (ручной line-буфер + switch), что в 03-events-opencode.ts.
 * Разница — схема item/turn и две готчи кодекса:
 *   ↔ полезное лежит внутри item (item.type: agent_message | file_change | …)
 *   ↔ transient reconnect-ошибки за корп-прокси приходят событием `error` —
 *     их надо ФИЛЬТРОВАТЬ, иначе примете рабочий прогон за упавший
 */
import { spawn } from 'node:child_process';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-events-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Create HELLO.md with a one-line greeting.';

const args = [
  'exec', '--json', '-C', cwd,
  '--dangerously-bypass-approvals-and-sandbox',
  task,
];

const child = spawn('codex', args, { cwd });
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
   * Codex events:
   * - `thread.started` — старт thread/session, здесь лежит thread_id.
   * - `turn.started` — Codex начал выполнение одного turn.
   * - `item.completed` — завершился item: сообщение, команда, file_change, error и т.д.
   * - `item.completed:agent_message` — текстовое сообщение ассистента.
   * - `item.completed:file_change` — информация об изменениях файлов.
   * - `item.completed:command_execution` — выполненная shell-команда и её результат.
   * - `item.completed:error` — ошибка внутри item; не всегда фатальная.
   * - `turn.completed` — turn завершён; здесь обычно usage/tokens.
   * - `error` — верхнеуровневая ошибка runtime/API/stream.
   */

  switch (evt.type) {
    case 'thread.started':   // «session id» кодекса
      console.log(`#  thread ${evt.thread_id}`);
      break;

    case 'item.completed': { // полезное — внутри item
      const item = evt.item ?? {};
      if (item.type === 'agent_message') console.log(`💬 ${item.text}`);
      else if (item.type === 'file_change')
        console.log(`✏  ${(item.changes ?? []).map((c: any) => `${c.kind} ${c.path}`).join(', ')}`);
      else if (item.type === 'command_execution') console.log(`⚙  $ ${item.command}`);
      else console.log(`•  ${item.type}`);
      break;
    }

    case 'turn.completed':   // токены есть, цены нет
      console.log(`Σ  ${(evt.usage?.input_tokens ?? 0) + (evt.usage?.output_tokens ?? 0)} tok`);
      break;

    case 'error':            // ГОТЧА: reconnect-шум фильтруем
      if (!/reconnect/i.test(evt.message ?? '')) console.error(`❌ ${evt.message}`);
      break;
  }
}

const exitCode = await new Promise((res) => child.on('close', res));
console.log(`\nexit ${exitCode}`);
