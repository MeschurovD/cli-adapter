import { basename } from 'node:path';
import type { Run } from './run.js';

export type ReporterOptions = {
  /** Short label shown in the header, e.g. the agent name. */
  label?: string;
  /** The task, shown in the header. */
  task?: string;
  /** Working dir, used to show file paths relative to it. */
  cwd?: string;
  /** Force color on/off. Defaults to auto (TTY && !NO_COLOR). */
  color?: boolean;
  /** Where to write. Default: process.stdout. */
  out?: NodeJS.WriteStream;
};

const FILE_WRITE_TOOLS = new Set([
  'Write', 'Edit', 'MultiEdit', 'NotebookEdit', // Claude Code
  'write', 'edit', 'patch', 'apply_patch', // OpenCode
]);

/**
 * Render a run's semantic events as a compact, human-friendly timeline — one
 * uniform look across every adapter (OpenCode / Claude Code / Codex), built
 * from the structured events rather than each CLI's own terminal rendering.
 *
 * Attach BEFORE awaiting run.wait():
 *   const run = agent.start({ task });
 *   attachReporter(run, { label: 'codex', task, cwd });
 *   await run.wait();
 */
export function attachReporter(run: Run, options: ReporterOptions = {}): void {
  const out = options.out ?? process.stdout;
  const useColor =
    options.color ?? (Boolean(out.isTTY) && !process.env.NO_COLOR);

  const paint = (code: string, s: string) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
  const dim = (s: string) => paint('2', s);
  const green = (s: string) => paint('32', s);
  const red = (s: string) => paint('31', s);
  const cyan = (s: string) => paint('36', s);
  const bold = (s: string) => paint('1', s);

  const bar = dim('│');
  const startedAt = Date.now();
  const changedFiles = new Set<string>();
  const startedCommands = new Set<string>();
  let usage: { totalTokens?: number; costUsd?: number } | undefined;
  let errors = 0;

  const line = (s: string) => out.write(`${bar} ${s}\n`);

  /** Print possibly multi-line text with the gutter prefix on every line. */
  const block = (icon: string, text: string, color: (s: string) => string = (x) => x) => {
    const lines = text.replace(/\s+$/, '').split('\n');
    lines.forEach((l, i) => line(`${i === 0 ? icon : ' '} ${color(l)}`));
  };

  const relPath = (p: string): string => {
    if (options.cwd && p.startsWith(options.cwd)) {
      return p.slice(options.cwd.length).replace(/^[/\\]/, '');
    }
    return basename(p);
  };

  // Header
  const header = options.label ? `◇ ${bold(options.label)}` : '◇ run';
  out.write(`${header}${options.task ? dim(` · ${options.task}`) : ''}\n${bar}\n`);

  run.on('agent.thinking', (e) => block('💭', e.text, dim));
  run.on('agent.message', (e) => block('💬', e.text));

  run.on('tool.called', (e) => {
    if (FILE_WRITE_TOOLS.has(e.toolName)) return; // file.changed covers these
    const hint = hintFor(e.input);
    line(`${cyan('🔧')} ${e.toolName}${hint ? dim(`  ${hint}`) : ''}`);
  });

  run.on('command.started', (e) => {
    startedCommands.add(e.command);
    line(`⚙  ${e.command}`);
  });
  run.on('command.finished', (e) => {
    const note = e.exitCode === 0 ? '' : red(`  exit ${e.exitCode}`);
    if (startedCommands.has(e.command)) {
      if (note) line(`   ${note.trim()}`); // started already shown; add exit note
    } else {
      line(`⚙  ${e.command}${e.exitCode === 0 ? dim('  (exit 0)') : note}`);
    }
  });

  run.on('file.changed', (e) => {
    changedFiles.add(e.path);
    line(`✏  ${dim('write')} ${relPath(e.path)}`);
  });

  run.on('agent.usage', (e) => {
    usage = { totalTokens: e.totalTokens, costUsd: e.costUsd };
  });

  run.on('agent.error', (e) => {
    errors++;
    block('✗', `${e.name ? e.name + ': ' : ''}${e.message}`, red);
  });

  run.on('agent.finished', (e) => {
    const durMs = Date.now() - startedAt;
    const ok = e.exitCode === 0 && errors === 0;
    const parts: string[] = [`${(durMs / 1000).toFixed(1)}s`];
    if (usage?.totalTokens !== undefined) parts.push(`${usage.totalTokens} tok`);
    if (usage?.costUsd) parts.push(`$${usage.costUsd.toFixed(4)}`);
    if (changedFiles.size > 0) parts.push(`${changedFiles.size} file${changedFiles.size > 1 ? 's' : ''}`);
    const mark = ok ? green('✓') : red('✗');
    out.write(`${dim('╰─')} ${mark} ${dim(parts.join(' · '))}\n`);
  });
}

/** Best-effort short hint from a tool's input (file path, pattern, command, …). */
function hintFor(input: unknown): string {
  const rec = input && typeof input === 'object' ? (input as Record<string, unknown>) : undefined;
  if (!rec) return '';
  for (const key of ['file_path', 'filePath', 'path', 'pattern', 'command', 'query', 'url']) {
    const v = rec[key];
    if (typeof v === 'string' && v) return v.length > 60 ? v.slice(0, 57) + '…' : v;
  }
  return '';
}
