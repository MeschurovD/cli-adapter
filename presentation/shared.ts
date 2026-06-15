/**
 * Обвязка демо (НЕ библиотека): одноразовая git-песочница, чтобы агенту было
 * где работать. TARGET_DIR=/path — работать в реальном проекте.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function sandboxRepo(prefix = 'demo-'): string {
  if (process.env.TARGET_DIR) return process.env.TARGET_DIR;
  const dir = mkdtempSync(join(tmpdir(), prefix));
  writeFileSync(join(dir, 'README.md'), '# sandbox\n');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.email=demo@demo', '-c', 'user.name=demo', 'commit', '-qm', 'init');
  console.log(`sandbox: ${dir}\n`);
  return dir;
}
