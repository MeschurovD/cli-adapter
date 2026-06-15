/**
 * Натив 1 — просто спавн процесса (Claude Code).
 *
 *   npm run demo:native:spawn:claude
 *
 * Тот же приём, что в 01-spawn-opencode.ts. Разница — только в флагах:
 *   ↔ headless-режим: `-p` + `--output-format stream-json` (opencode: `run --format json`)
 *   ↔ `--verbose` ОБЯЗАТЕЛЕН — без него stream-json не включится
 *   ↔ рабочая папка: claude уважает cwd процесса — флага НЕТ (opencode: --dir; codex: -C)
 */
import { spawn } from 'node:child_process';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-spawn-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Скажи Привет. Не трогай файлы.';

// ── 1. Собираем командную строку ──────────────────────────────────────────
const args = [
  '-p', task,                          // print-режим: задача аргументом, без TUI
  '--output-format', 'stream-json',    // события NDJSON-потоком в stdout
  '--verbose',                         // обязателен, иначе stream-json не включится
  '--dangerously-skip-permissions',    // авто-approve, иначе повиснет на вопросе
];

console.log(`$ claude ${args.join(' ')}\n`);

// ── 2. Спавним и просто перенаправляем вывод ──────────────────────────────
const child = spawn('claude', args, { cwd }); // cwd процесса — claude его уважает
child.stdin.end();  // ГОТЧА: закрыть stdin (EOF) — иначе CLI может ждать ввод вечно

child.stdout.pipe(process.stdout);   // сырой NDJSON как есть
child.stderr.pipe(process.stderr);

const exitCode = await new Promise((res) => child.on('close', res));
console.log(`\nexit ${exitCode}`);
