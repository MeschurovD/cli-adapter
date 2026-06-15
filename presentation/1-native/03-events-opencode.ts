/**
 * Натив 3 — спавн с подпиской на события (OpenCode).
 *
 *   npm run demo:native:events:opencode
 *   FAKE=1 npm run demo:native:events:opencode
 *
 * Главная мысль: реагируем на события ПО МЕРЕ выполнения. ГОТЧА: чанки
 * stdout ≠ строки NDJSON — событие может прийти разрезанным на два чанка.
 * Line-буфер написан руками, чтобы была видна механика.
 *
 * ↔ Отличие от claude: схема событий совсем другая — полезное лежит в
 * `part.*` (текст в part.text, имя тула в part.tool), а не в message.content.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-events-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Create HELLO.md with a one-line greeting.';

const args = ['run', '--format', 'json', '--dir', cwd, task];
const binary = process.env.FAKE === '1'
  ? join(dirname(fileURLToPath(import.meta.url)), '../../examples/fake-opencode.mjs')
  : 'opencode';

const child = spawn(binary, args, { cwd });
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
let sessionShown = false;
let tokens = 0;
let costUsd = 0;

function onEvent(evt: any): void {
  if (evt.sessionID && !sessionShown) {            // session id — на каждом событии
    sessionShown = true;
    console.log(`#  session ${evt.sessionID}`);
  }

  /**
   * OpenCode events:
   * - `step_start` — агент начал новый шаг выполнения.
   * - `text` — текстовый вывод ассистента, обычно часть ответа пользователю.
   * - `tool_use` — агент вызвал инструмент: чтение/запись файла, команда и т.д.
   * - `step_finish` — шаг завершён; здесь обычно лежат reason, tokens, cost.
   * - `error` — ошибка агента, tool, модели или runtime.
   */

  switch (evt.type) {
    case 'text':          // текст ассистента — в part.text (↔ claude: message.content)
      if (evt.part?.text?.trim()) console.log(`💬 ${evt.part.text}`);
      break;

    case 'tool_use': {    // имя — part.tool, ввод — part.state.input
      const p = evt.part ?? evt;                   // (fake-стаб даёт плоскую форму)
      const input = p.state?.input ?? p.input ?? {};
      console.log(`🔧 ${p.tool} ${input.filePath ?? input.command ?? ''}`);
      break;
    }

    case 'step_finish':   // цена/токены — по шагам, суммируем (↔ claude: одним result)
      tokens += evt.part?.tokens?.total ?? 0;
      costUsd += evt.part?.cost ?? 0;
      break;
  }
}

const exitCode = await new Promise((res) => child.on('close', res));
console.log('\n=== result ===');
console.log({ ok: exitCode === 0, tokens, costUsd });
