/**
 * Deterministic parser check for the Codex adapter.
 *
 *   npm run verify:codex
 *
 * Feeds a REAL captured `codex exec --json` recording
 * (examples/fixtures/codex-stream-sample.jsonl) through the adapter's
 * parseChunk and prints the semantic events. No auth/tokens needed.
 *
 * The fixture includes the transient `Reconnecting...` error events — this
 * verifies they are filtered out (not surfaced as agent.error).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { codexAdapter } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, 'fixtures', 'codex-stream-sample.jsonl');

const adapter = codexAdapter();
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
