import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export type PipeSpec = {
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  /**
   * Keep the child's stdin open for interactive input. Default: false.
   *
   * Non-interactive CLIs often block waiting for input if stdin stays open as a
   * pipe — closing it (sending EOF) signals "no interactive input" so the CLI
   * proceeds. Set true only when you intend to drive the child via write().
   */
  keepStdinOpen?: boolean;
};

export type PipeCallbacks = {
  /** Raw stdout data, exactly as received (faithful for terminal replay). */
  onStdout(data: string): void;
  /** One complete stdout line (newline stripped). Useful for NDJSON parsing. */
  onLine(line: string): void;
  /** Raw stderr data. */
  onStderr(data: string): void;
};

export type PipeHandle = {
  /** Write to the child's stdin (for interactive CLIs). */
  write(data: string): void;
  /** Terminate the child process. */
  cancel(): void;
  /** Resolves when the process exits. */
  done: Promise<{ exitCode: number | null }>;
};

/**
 * Spawn a child process with piped stdio and stream its output.
 *
 * This is the runner used for CLIs that emit machine-readable line output
 * (e.g. `opencode run --format json`). A PTY-based runner can be added later
 * for CLIs whose only output is a human-readable terminal stream.
 */
export function spawnPipe(spec: PipeSpec, cb: PipeCallbacks): PipeHandle {
  const child: ChildProcessWithoutNullStreams = spawn(spec.command, spec.args, {
    cwd: spec.cwd,
    env: { ...process.env, ...spec.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');

  // Send EOF on stdin unless the caller wants interactive input. Without this,
  // a CLI that probes stdin can hang forever waiting for input that never comes.
  if (!spec.keepStdinOpen) {
    child.stdin.end();
  }

  // Buffer partial lines across data events so NDJSON parsing sees whole lines.
  let lineBuffer = '';

  child.stdout.on('data', (chunk: string) => {
    cb.onStdout(chunk);
    lineBuffer += chunk;
    let nl: number;
    while ((nl = lineBuffer.indexOf('\n')) !== -1) {
      const line = lineBuffer.slice(0, nl).replace(/\r$/, '');
      lineBuffer = lineBuffer.slice(nl + 1);
      cb.onLine(line);
    }
  });

  child.stderr.on('data', (chunk: string) => {
    cb.onStderr(chunk);
  });

  const done = new Promise<{ exitCode: number | null }>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      // Flush any trailing line that had no final newline.
      if (lineBuffer.length > 0) {
        cb.onLine(lineBuffer.replace(/\r$/, ''));
        lineBuffer = '';
      }
      resolve({ exitCode: code });
    });
  });

  return {
    write(data: string) {
      // No-op if stdin was closed (non-interactive run).
      if (child.stdin.writable) child.stdin.write(data);
    },
    cancel() {
      child.kill('SIGTERM');
    },
    done,
  };
}
