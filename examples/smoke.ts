/**
 * Self-checking smoke tests — output makes it obvious (✓/✗) whether things work,
 * and is compact enough to paste back.
 *
 *   npm run smoke            # offline: parsers (fixtures) + fake conversation — no auth
 *   npm run smoke:opencode   # live: real opencode, single run + multi-turn
 *   npm run smoke:claude     # live: real claude
 *   npm run smoke:codex      # live: real codex (the riskiest — resume path)
 *
 * Exit code is non-zero if any check fails. Live modes call real models (small
 * prompts). opencode/claude default to insecureTls; codex is unaffected by it.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createAgent, openCodeAdapter, claudeCodeAdapter, codexAdapter,
  type CliAdapter, type AgentSemanticEvent, type AgentResult, type Run,
} from '../src/index.js';

const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT ?? 180) * 1000;

const here = dirname(fileURLToPath(import.meta.url));
const mode = (process.argv[2] ?? 'offline').toLowerCase();

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  (ok ? passed++ : failed++);
  console.log(`  ${ok ? '✓' : '✗'} ${name}${info ? `   ${info}` : ''}`);
}
function section(title: string): void {
  console.log(`\n${title}`);
}

function freshRepo(prefix: string): string {
  const cwd = mkdtempSync(join(tmpdir(), prefix));
  writeFileSync(join(cwd, 'README.md'), '# sandbox\n');
  writeFileSync(join(cwd, '.gitignore'), '.agent-runs/\n');
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['add', '.'], { cwd });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init'], { cwd });
  return cwd;
}

function parseFixture(adapter: CliAdapter, file: string): AgentSemanticEvent[] {
  const lines = readFileSync(join(here, 'fixtures', file), 'utf8').split('\n').filter((l) => l.trim());
  const events: AgentSemanticEvent[] = [];
  for (const l of lines) events.push(...(adapter.parseChunk?.(l, { runId: 't', cwd: process.cwd() }) ?? []));
  return events;
}
const count = (evs: AgentSemanticEvent[], t: string) => evs.filter((e) => e.type === t).length;

// ─────────────────────────────────────────────────────────── OFFLINE ────────
async function runOffline(): Promise<void> {
  section('Parsers vs captured real recordings (fixtures)');

  const cl = parseFixture(claudeCodeAdapter(), 'claude-stream-sample.jsonl');
  check('claude: session captured', cl.some((e) => e.type === 'agent.session'));
  check('claude: final message "pong"', cl.some((e) => e.type === 'agent.message' && e.text === 'pong'));
  check('claude: usage has cost', cl.some((e) => e.type === 'agent.usage' && (e.costUsd ?? 0) > 0));

  const cx = parseFixture(codexAdapter(), 'codex-stream-sample.jsonl');
  check('codex: session captured', cx.some((e) => e.type === 'agent.session'));
  check('codex: file.changed emitted once (dedup)', count(cx, 'file.changed') === 1);
  check('codex: two assistant messages', count(cx, 'agent.message') === 2);
  check('codex: reconnect errors filtered (no agent.error)', count(cx, 'agent.error') === 0);

  section('Built-in type shorthand against the fake stub');
  const binDir = mkdtempSync(join(tmpdir(), 'smoke-bin-'));
  symlinkSync(join(here, 'fake-opencode.mjs'), join(binDir, 'opencode'));
  const shorthand = createAgent({
    type: 'opencode',
    cwd: freshRepo('smoke-shorthand-'),
    env: { PATH: `${binDir}:${process.env.PATH ?? ''}` },
  });
  const shorthandResult = await shorthand.run({ task: 'shorthand run' });
  check('type shorthand: run ok', shorthandResult.ok, `exit=${shorthandResult.exitCode}`);
  check('type shorthand: default name from adapter', shorthandResult.agentName === 'opencode', shorthandResult.agentName);

  section('Multi-turn Conversation against the fake stub');
  const cwd = freshRepo('smoke-offline-');
  const agent = createAgent({
    name: 'opencode (fake)',
    adapter: openCodeAdapter({ binary: join(here, 'fake-opencode.mjs') }),
    cwd,
  });
  const chat = agent.conversation();
  await chat.run('turn one');
  const s0 = chat.sessionId;
  await chat.run('turn two');
  check('conversation: 2 turns recorded', chat.turns.length === 2, `turns=${chat.turns.length}`);
  check('conversation: sessionId captured', !!s0, String(s0));
  check('conversation: sessionId stable across turns', !!s0 && s0 === chat.sessionId);
  const file = join(cwd, 'hello-from-agent.txt');
  const lineCount = existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  check('conversation: same workspace (file has both turns)', lineCount === 2, `${lineCount} lines`);
  check('conversation: totalUsage aggregated', chat.totalUsage.totalTokens > 0, `${chat.totalUsage.totalTokens} tok`);
}

// ──────────────────────────────────────────────────────────────── LIVE ──────
function installed(bin: string): boolean {
  try { execFileSync('which', [bin], { stdio: 'ignore' }); return true; } catch { return false; }
}

/**
 * Await a Run with a live heartbeat (so silence ≠ "hung") and a timeout (so a
 * real hang fails fast). Returns null on timeout. Dots/stderr go to stderr.
 */
async function drive(run: Run, timeoutMs: number): Promise<AgentResult | null> {
  process.stderr.write('    running');
  run.on('terminal.chunk', () => process.stderr.write('.'));
  run.on('stderr', (d: string) => process.stderr.write(`\n    [stderr] ${d.trim()}\n   `));
  let timer: NodeJS.Timeout;
  const result = await Promise.race<AgentResult | null>([
    run.wait(),
    new Promise<null>((res) => { timer = setTimeout(() => { run.cancel(); res(null); }, timeoutMs); }),
  ]);
  clearTimeout(timer!);
  process.stderr.write('\n');
  return result;
}

async function runLive(label: string, adapter: CliAdapter, bin: string, insecureTls: boolean): Promise<void> {
  if (!installed(bin)) { check(`${label}: binary on PATH`, false, `'${bin}' not found`); return; }
  console.log(`(timeout per run: ${TIMEOUT_MS / 1000}s — override with SMOKE_TIMEOUT=<seconds>)`);

  section(`${label} — single run`);
  const cwd1 = freshRepo(`smoke-${label}-`);
  const agent = createAgent({ name: label, adapter, cwd: cwd1, insecureTls });
  const r = await drive(agent.start({ task: 'Create a file hello.md containing the single word: hi' }), TIMEOUT_MS);
  if (!r) {
    check(`${label}: run completed`, false, 'TIMEOUT — see [stderr] above');
  } else {
    check(`${label}: run ok`, r.ok, `exit=${r.exitCode}`);
    check(`${label}: output non-empty`, r.output.trim().length > 0, JSON.stringify(r.output.slice(0, 50)));
    check(`${label}: result.sessionId present`, !!r.sessionId, String(r.sessionId));
    const made = (r.git?.changedFiles ?? []).some((f) => f.includes('hello.md'));
    check(`${label}: hello.md created in cwd`, made, JSON.stringify(r.git?.changedFiles));
  }

  section(`${label} — multi-turn (resume)`);
  const cwd2 = freshRepo(`smoke-${label}-chat-`);
  const chat = createAgent({ name: label, adapter, cwd: cwd2, insecureTls }).conversation();
  const t1 = await drive(chat.start('Create notes.md with one line about cats.'), TIMEOUT_MS);
  const s0 = chat.sessionId;
  if (!t1) {
    check(`${label} chat: turn 1 completed`, false, 'TIMEOUT');
  } else {
    const r2 = await drive(chat.start('Append a second line about dogs to that same file.'), TIMEOUT_MS);
    if (!r2) {
      check(`${label} chat: turn 2 completed`, false, 'TIMEOUT');
    } else {
      check(`${label} chat: turn 2 ok`, r2.ok, `exit=${r2.exitCode}`);
      check(`${label} chat: sessionId stable`, !!s0 && s0 === chat.sessionId, `${s0} -> ${chat.sessionId}`);
      const notes = join(cwd2, 'notes.md');
      const n = existsSync(notes) ? readFileSync(notes, 'utf8').trim().split('\n').filter(Boolean).length : 0;
      check(`${label} chat: notes.md has 2+ lines (context kept)`, n >= 2, `${n} lines`);
    }
  }
}

// ─────────────────────────────────────────────────────────────── MAIN ───────
console.log(`smoke: mode="${mode}"`);
switch (mode) {
  case 'offline': await runOffline(); break;
  case 'opencode': await runLive('opencode', openCodeAdapter(), 'opencode', process.env.INSECURE_TLS !== '0'); break;
  case 'claude': await runLive('claude', claudeCodeAdapter(), 'claude', process.env.INSECURE_TLS !== '0'); break;
  case 'codex': await runLive('codex', codexAdapter(), 'codex', false); break;
  default:
    console.log(`unknown mode "${mode}" — use: offline | opencode | claude | codex`);
    process.exit(2);
}

console.log(`\n${failed === 0 ? '✅ PASS' : '❌ FAIL'} — ${passed}/${passed + failed} checks passed`);
process.exit(failed === 0 ? 0 : 1);
