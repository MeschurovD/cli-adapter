import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentResult, RecordedEvent, TerminalChunkEvent } from '../types.js';

export type RunManifest = {
  id: string;
  agent: string;
  adapter: string;
  cwd: string;
  command: string;
  args: string[];
  startedAt: string;
  finishedAt?: string;
  exitCode?: number | null;
  sessionId?: string;
};

/**
 * Streams a run to disk in the layout described in the design doc:
 *
 *   .agent-runs/<runId>/
 *     run.json        — manifest
 *     terminal.jsonl  — raw terminal chunks (for replay)
 *     events.jsonl    — all events incl. semantic (for timeline / replay)
 *     stdout.log      — raw stdout
 *     stderr.log      — raw stderr
 *     diff.patch      — git diff
 *     result.json     — final structured result
 *
 * Events are appended line-by-line so we never hold the whole log in memory.
 */
export class Recorder {
  readonly dir: string;
  private terminalStream!: WriteStream;
  private eventStream!: WriteStream;
  private stdoutStream!: WriteStream;
  private stderrStream!: WriteStream;

  private constructor(dir: string) {
    this.dir = dir;
  }

  static async create(baseDir: string, manifest: RunManifest): Promise<Recorder> {
    const dir = join(baseDir, manifest.id);
    await mkdir(dir, { recursive: true });
    const rec = new Recorder(dir);
    rec.terminalStream = createWriteStream(join(dir, 'terminal.jsonl'));
    rec.eventStream = createWriteStream(join(dir, 'events.jsonl'));
    rec.stdoutStream = createWriteStream(join(dir, 'stdout.log'));
    rec.stderrStream = createWriteStream(join(dir, 'stderr.log'));
    await rec.writeManifest(manifest);
    return rec;
  }

  private async writeManifest(manifest: RunManifest): Promise<void> {
    await writeFile(join(this.dir, 'run.json'), JSON.stringify(manifest, null, 2));
  }

  recordTerminal(event: TerminalChunkEvent): void {
    this.terminalStream.write(
      JSON.stringify({ seq: event.seq, timeOffsetMs: event.timeOffsetMs, data: event.data }) + '\n',
    );
    this.stdoutStream.write(event.data);
  }

  recordStderr(data: string): void {
    this.stderrStream.write(data);
  }

  recordEvent(event: RecordedEvent): void {
    this.eventStream.write(JSON.stringify(event) + '\n');
  }

  async finalize(
    manifest: RunManifest,
    result: AgentResult,
    diff: string | undefined,
  ): Promise<void> {
    await Promise.all([
      this.closeStream(this.terminalStream),
      this.closeStream(this.eventStream),
      this.closeStream(this.stdoutStream),
      this.closeStream(this.stderrStream),
    ]);
    await this.writeManifest(manifest);
    if (diff) await writeFile(join(this.dir, 'diff.patch'), diff);
    await writeFile(join(this.dir, 'result.json'), JSON.stringify(result, null, 2));
  }

  private closeStream(stream: WriteStream): Promise<void> {
    return new Promise((resolve) => stream.end(resolve));
  }
}
