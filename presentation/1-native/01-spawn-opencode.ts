/**
 * Натив 1 — просто спавн процесса (OpenCode).
 *
 *   npm run demo:native:spawn:opencode
 *   FAKE=1 npm run demo:native:spawn:opencode    # офлайн-стаб, без auth
 *
 * Главная мысль: headless-агент — это обычный child-процесс. Запускаем CLI
 * с правильными флагами и просто смотрим stdout: сырой NDJSON, по событию
 * на строку. Никакого парсинга.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-spawn-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Скажи Привет. Не трогай файлы.';

// ── 1. Собираем командную строку ──────────────────────────────────────────
const args = [
  'run',                 // headless-режим opencode
  '--format', 'json',    // события NDJSON-потоком в stdout
  '--dir', cwd,          // opencode ИГНОРИРУЕТ cwd процесса — без --dir запишет файлы в чужую папку!
  task,                  // задача — позиционным аргументом
];

// FAKE=1 → исполняемый стаб вместо реального CLI
const binary = process.env.FAKE === '1'
  ? join(dirname(fileURLToPath(import.meta.url)), '../../examples/fake-opencode.mjs')
  : 'opencode';

console.log(`$ ${binary} ${args.join(' ')}\n`);

// ── 2. Спавним и просто перенаправляем вывод ──────────────────────────────
const child = spawn(binary, args, { cwd });
child.stdin.end();  // закрыть stdin (EOF) — иначе opencode виснет,
                    // не выдав ни одной строки

child.stdout.pipe(process.stdout);   // сырой NDJSON как есть
child.stderr.pipe(process.stderr);

const exitCode = await new Promise((res) => child.on('close', res));
console.log(`\nexit ${exitCode}`);
