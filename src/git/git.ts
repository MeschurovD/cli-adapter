import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GitResult } from '../types.js';

const exec = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await exec('git', args, { cwd, maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } catch (err) {
    // Some git commands (notably `diff --no-index`) exit non-zero on success —
    // e.g. exit code 1 simply means "files differ". The output we want is still
    // on stdout, so return it. A truly failed command (not a repo, etc.) has no
    // stdout and callers treat empty as "no git".
    const stdout = (err as { stdout?: string }).stdout;
    return typeof stdout === 'string' ? stdout : '';
  }
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  const out = await git(cwd, ['rev-parse', '--is-inside-work-tree']);
  return out.trim() === 'true';
}

export async function currentBranch(cwd: string): Promise<string> {
  return (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
}

/**
 * List files changed in the working tree relative to HEAD, including
 * untracked files. Uses `git status --porcelain` for a single robust call.
 */
export async function changedFiles(cwd: string): Promise<string[]> {
  const out = await git(cwd, ['status', '--porcelain']);
  return out
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      // Format: "XY <path>" or "XY <old> -> <new>" for renames.
      const path = line.slice(2).trim();
      const arrow = path.indexOf(' -> ');
      return arrow === -1 ? path : path.slice(arrow + 4);
    });
}

/**
 * Full diff of working-tree changes against HEAD, INCLUDING untracked files
 * (new files are the common case for coding agents). Untracked files are
 * diffed against /dev/null without touching the index.
 */
export async function diff(cwd: string): Promise<string> {
  const tracked = await git(cwd, ['diff', 'HEAD']);

  const untrackedList = await git(cwd, ['ls-files', '--others', '--exclude-standard']);
  const untracked = untrackedList.split('\n').map((l) => l.trim()).filter(Boolean);

  let extra = '';
  for (const file of untracked) {
    // `git diff --no-index` exits non-zero when files differ; our git() helper
    // swallows that and returns the diff on stdout regardless.
    extra += await git(cwd, ['diff', '--no-index', '--', '/dev/null', file]);
  }

  return tracked + extra;
}

/** Snapshot the git state of a working tree. Returns undefined if not a repo. */
export async function collectGit(cwd: string): Promise<GitResult | undefined> {
  if (!(await isGitRepo(cwd))) return undefined;
  const [branch, files, d] = await Promise.all([
    currentBranch(cwd),
    changedFiles(cwd),
    diff(cwd),
  ]);
  return { branch, changedFiles: files, diff: d };
}
