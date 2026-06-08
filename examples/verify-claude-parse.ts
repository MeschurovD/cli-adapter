/**
 * Deterministic parser check for the Claude Code adapter.
 *
 *   npm run verify:claude
 *
 * Feeds a REAL captured `claude --output-format stream-json` recording
 * (examples/fixtures/claude-stream-sample.jsonl) through the adapter's
 * parseChunk and prints the semantic events it produces. No auth / tokens
 * needed — it's pure parsing of saved output, so it doubles as a regression
 * test for the event schema.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { claudeCodeAdapter } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, 'fixtures', 'claude-stream-sample.jsonl');

const adapter = claudeCodeAdapter();
const lines = readFileSync(fixture, 'utf8').split('\n').filter((l) => l.trim());

console.log(`Parsing ${lines.length} captured events from the fixture:\n`);

const collected: string[] = [];
for (const line of lines) {
  const events = adapter.parseChunk!(line, { runId: 'verify', cwd: process.cwd() });
  for (const e of events) {
    console.log(' ', JSON.stringify(e));
    if (e.type === 'agent.message') collected.push(e.text);
  }
}

console.log('\nfinalizeOutput =>', JSON.stringify(adapter.finalizeOutput!(collected)));
