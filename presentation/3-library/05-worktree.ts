/**
 * Библиотека 5 (бонус) — два агента ПАРАЛЛЕЛЬНО в одном репозитории без конфликтов:
 * каждому — свой git worktree и своя ветка.
 *
 *   npm run demo:lib:worktree -- claude
 *   FAKE=1 npm run demo:lib:worktree      # офлайн-репетиция
 *
 * Главная мысль: worktree = дешёвая копия рабочего дерева от того же HEAD.
 * Агенты не видят друг друга; результат каждого — отдельная ветка,
 * мерджить решает ваше приложение. (Пока руками; в планах библиотеки —
 * isolation: 'worktree' одной опцией.)
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgent } from '../../src/index.js';
import { agentSpec, insecureTls, pickType, sandboxRepo } from './_setup.js';

const type = pickType();
const repo = sandboxRepo('demo-wt-');
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8' });

// два изолированных дерева от одного HEAD — по ветке на задачу
const base = mkdtempSync(join(tmpdir(), 'worktrees-'));
const wtA = join(base, 'task-a');
const wtB = join(base, 'task-b');
git('worktree', 'add', '-q', '-b', 'demo/task-a', wtA);
git('worktree', 'add', '-q', '-b', 'demo/task-b', wtB);

function runTagged(tag: string, cwd: string, task: string) {
  const run = createAgent({ ...agentSpec(type), cwd, insecureTls }).start({ task });
  run.on('agent.message', (e) => console.log(`[${tag}] 💬 ${e.text.split('\n')[0]}`));
  run.on('file.changed', (e) => console.log(`[${tag}] ✏  ${e.path}`));
  return run.wait();
}

const [a, b] = await Promise.all([
  runTagged('A', wtA, 'Create sea.md with a haiku about the sea.'),
  runTagged('B', wtB, 'Create mountains.md with a haiku about mountains.'),
]);

console.log('\n=== итог ===');
console.log('A:', { ok: a.ok, branch: a.git?.branch, files: a.git?.changedFiles });
console.log('B:', { ok: b.ok, branch: b.git?.branch, files: b.git?.changedFiles });

const mainStatus = git('status', '--short');
console.log(`основное дерево не тронуто: ${mainStatus.trim() === '' ? '✓' : '✗\n' + mainStatus}`);
console.log('\nдальше — дело приложения: git merge demo/task-a demo/task-b, ревью, и т.д.');
