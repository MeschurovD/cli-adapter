/**
 * Общий бойлерплейт демо. Спрятан сюда, чтобы каждый демо-файл
 * оставался на один экран и показывал только суть.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openCodeAdapter } from '../../src/index.js';
import type { AgentResult, BuiltInAgentType, CliAdapter } from '../../src/index.js';

const TYPES = ['opencode', 'claude', 'codex'] as const;

/** Тип агента из argv: `npm run demo:lib:run -- claude "task"`. По умолчанию opencode. */
export function pickType(): BuiltInAgentType {
  const arg = process.argv[2];
  if (arg && (TYPES as readonly string[]).includes(arg)) return arg as BuiltInAgentType;
  return 'opencode';
}

/** Текст задачи из argv (всё после типа агента). */
export function taskArg(fallback: string): string {
  const rest = process.argv.slice(3).join(' ').trim();
  return rest || fallback;
}

/**
 * Часть конфига, выбирающая реализацию агента.
 * FAKE=1 → офлайн-стаб вместо реального CLI (репетиция без auth и затрат).
 */
export function agentSpec(
  type: BuiltInAgentType,
): { type: BuiltInAgentType } | { name: string; adapter: CliAdapter } {
  if (process.env.FAKE === '1') {
    const stub = join(dirname(fileURLToPath(import.meta.url)), '../../examples/fake-opencode.mjs');
    return { name: `${type} (fake)`, adapter: openCodeAdapter({ binary: stub }) };
  }
  return { type };
}

/** TLS-проверки выключены по умолчанию (корп-прокси); INSECURE_TLS=0 — включить. */
export const insecureTls = process.env.INSECURE_TLS !== '0';

/**
 * Одноразовый git-репозиторий во временной папке — безопасная песочница.
 * TARGET_DIR=/path — работать в реальном проекте (агент БУДЕТ менять файлы).
 */
export function sandboxRepo(prefix = 'demo-'): string {
  if (process.env.TARGET_DIR) return process.env.TARGET_DIR;
  const dir = mkdtempSync(join(tmpdir(), prefix));
  writeFileSync(join(dir, 'README.md'), '# sandbox\n');
  writeFileSync(join(dir, '.gitignore'), '.agent-runs/\n');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.email=demo@demo', '-c', 'user.name=demo', 'commit', '-qm', 'init');
  console.log(`sandbox: ${dir}\n`);
  return dir;
}

/** Компактная печать AgentResult — то, что вернулось вызывающему коду. */
export function printResult(r: AgentResult): void {
  console.log('\n=== result ===');
  console.log({
    ok: r.ok,
    output: r.output.length > 200 ? r.output.slice(0, 200) + '…' : r.output,
    sessionId: r.sessionId,
    usage: r.usage,
    changedFiles: r.git?.changedFiles,
    durationMs: r.durationMs,
    recordingPath: r.recordingPath,
  });
}
