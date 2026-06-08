/**
 * Replay a recorded run — works for both fake and real opencode recordings.
 *
 * Replay reads the JSONL files written during a run (terminal.jsonl +
 * events.jsonl) and re-emits them with their original timing. No opencode,
 * model, or network involved — it's pure playback from disk.
 *
 * ── Usage ─────────────────────────────────────────────────────────────────
 *   # Replay a specific recording (path is printed at the end of a run):
 *   npm run example:replay -- /tmp/opencode-run-XXXX/.agent-runs/run_abc123
 *
 *   # Or auto-pick the newest run under a directory's .agent-runs:
 *   RUNS_DIR=/path/to/project/.agent-runs npm run example:replay
 *
 * ── Speed control (env SPEED) ──────────────────────────────────────────────
 *   SPEED=1     realtime (default)
 *   SPEED=2     2x faster
 *   SPEED=inf   instant (dump everything immediately)
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { replayRun } from '../src/index.js';

function newestRunDir(runsDir: string): string {
  // Each run is a subdir named run_xxxx; pick the most recently modified one.
  const entries = readdirSync(runsDir)
    .filter((n) => n.startsWith('run_'))
    .map((n) => join(runsDir, n))
    .filter((p) => statSync(p).isDirectory())
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (entries.length === 0) throw new Error(`No run_* recordings found in ${runsDir}`);
  return entries[0]!;
}

// Resolve which recording to replay: explicit path arg > RUNS_DIR > ./.agent-runs
let recordingDir = process.argv[2];
if (!recordingDir) {
  const runsDir = process.env.RUNS_DIR ?? join(process.cwd(), '.agent-runs');
  recordingDir = newestRunDir(runsDir);
}

const speedEnv = (process.env.SPEED ?? '1').toLowerCase();
const speed = speedEnv === 'inf' || speedEnv === 'infinity' ? Infinity : Number(speedEnv);

console.log(`Replaying: ${recordingDir}  (speed: ${speed})\n`);

await replayRun(recordingDir, {
  speed,
  // Re-emit the raw terminal stream exactly as it was captured. For a real UI
  // you'd pipe chunk.data into an xterm.js instance here.
  onTerminalChunk: (chunk) => process.stdout.write(chunk.data),
  // The semantic timeline. Note: when onTerminalChunk is also provided, timing
  // is driven by the terminal stream and events fire interleaved without their
  // own extra delay (so the two streams stay in sync).
  onEvent: (event) => {
    if (event.type !== 'terminal.chunk') {
      console.log(`  >> @${event.timeOffsetMs}ms ${event.type}`);
    }
  },
});

console.log('\n=== replay finished ===');
