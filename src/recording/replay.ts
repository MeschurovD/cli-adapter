import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import type { RecordedEvent } from '../types.js';

export type TerminalLine = { seq: number; timeOffsetMs: number; data: string };

export type ReplayOptions = {
  /** Playback speed multiplier. 1 = realtime, 2 = 2x, Infinity = instant. */
  speed?: number;
  /** Skip everything before this offset (ms). */
  fromMs?: number;
  /** Called for each raw terminal chunk (from terminal.jsonl). */
  onTerminalChunk?: (chunk: TerminalLine) => void;
  /** Called for each recorded event (from events.jsonl). */
  onEvent?: (event: RecordedEvent) => void;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readJsonl<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        out.push(JSON.parse(trimmed) as T);
      } catch {
        // skip malformed lines
      }
    }
  } catch {
    // file missing → treat as empty stream
  } finally {
    rl.close();
  }
  return out;
}

type TimelineItem =
  | { kind: 'terminal'; seq: number; timeOffsetMs: number; chunk: TerminalLine }
  | { kind: 'event'; seq: number; timeOffsetMs: number; event: RecordedEvent };

/**
 * Replay a recorded run, re-emitting terminal chunks and/or semantic events
 * with their original timing (scaled by `speed`).
 *
 * When both callbacks are provided the two JSONL streams are merged into a
 * single timeline ordered by `seq` (terminal chunks and events share one
 * monotonic sequence counter at record time), so the raw terminal and the
 * semantic timeline play back in the exact order they originally occurred.
 *
 * Replay loads the recording into memory — fine for offline playback; a long
 * run could be large, in which case a streaming k-way merge would be the next
 * step.
 */
export async function replayRun(recordingDir: string, options: ReplayOptions): Promise<void> {
  const speed = options.speed ?? 1;
  const fromMs = options.fromMs ?? 0;

  const timeline: TimelineItem[] = [];

  if (options.onTerminalChunk) {
    const chunks = await readJsonl<TerminalLine>(join(recordingDir, 'terminal.jsonl'));
    for (const chunk of chunks) {
      timeline.push({ kind: 'terminal', seq: chunk.seq, timeOffsetMs: chunk.timeOffsetMs, chunk });
    }
  }

  if (options.onEvent) {
    const events = await readJsonl<RecordedEvent>(join(recordingDir, 'events.jsonl'));
    for (const event of events) {
      timeline.push({ kind: 'event', seq: event.seq, timeOffsetMs: event.timeOffsetMs, event });
    }
  }

  // Order by the shared sequence counter; fall back to time if seq is missing.
  timeline.sort((a, b) => a.seq - b.seq || a.timeOffsetMs - b.timeOffsetMs);

  let lastOffset = fromMs;
  for (const item of timeline) {
    if (item.timeOffsetMs < fromMs) continue;
    if (speed !== Infinity) {
      const wait = (item.timeOffsetMs - lastOffset) / speed;
      if (wait > 0) await sleep(wait);
    }
    lastOffset = item.timeOffsetMs;

    if (item.kind === 'terminal') options.onTerminalChunk!(item.chunk);
    else options.onEvent!(item.event);
  }
}
