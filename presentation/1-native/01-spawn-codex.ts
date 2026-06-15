/**
 * Натив 1 — просто спавн процесса (Codex).
 *
 *   npm run demo:native:spawn:codex
 *
 * Тот же приём, что в 01-spawn-opencode.ts. Разница — только в флагах:
 *   ↔ headless-режим: `exec --json`        (opencode: `run --format json`)
 *   ↔ рабочая папка:  `-C <cwd>`           (opencode: `--dir`; claude: cwd процесса)
 *   ↔ авто-approve:   `--dangerously-bypass-approvals-and-sandbox`
 *                     (codex по умолчанию работает в СЭНДБОКСЕ)
 */
import { spawn } from 'node:child_process';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('native-spawn-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Скажи Привет. Не трогай файлы.';

// ── 1. Собираем командную строку ──────────────────────────────────────────
const args = [
  'exec', '--json',                               // headless + NDJSON
  '-C', cwd,                                      // рабочая папка — флагом
  '--dangerously-bypass-approvals-and-sandbox',   // иначе упрётся в сэндбокс/approve
  task,
];

console.log(`$ codex ${args.join(' ')}\n`);

// ── 2. Спавним и просто перенаправляем вывод ──────────────────────────────
const child = spawn('codex', args, { cwd });
child.stdin.end();  // codex без задачи читает prompt из stdin — EOF обязателен

child.stdout.pipe(process.stdout);   // сырой NDJSON как есть
child.stderr.pipe(process.stderr);   // сюда падают transient reconnect-логи за прокси

const exitCode = await new Promise((res) => child.on('close', res));
console.log(`\nexit ${exitCode}`);
