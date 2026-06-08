import { EventEmitter } from 'node:events';
import { resolveAgentConfig } from './config.js';
import { collectGit } from './git/git.js';
import { spawnPipe, type PipeHandle } from './runner/pipe.js';
import { Recorder, type RunManifest } from './recording/recorder.js';
import { attachReporter } from './reporter.js';
import type {
  AgentConfig,
  AgentResult,
  AgentRunInput,
  AgentSemanticEvent,
  ProxyConfig,
  ResolvedAgentConfig,
  RunStatus,
  TerminalChunkEvent,
} from './types.js';

function generateRunId(): string {
  return 'run_' + Math.random().toString(36).slice(2, 10);
}

/** Expand a proxy config into the standard env vars (upper + lower case). */
function proxyEnv(proxy: string | ProxyConfig | undefined): Record<string, string> {
  if (!proxy) return {};
  const http = typeof proxy === 'string' ? proxy : proxy.http;
  const https = typeof proxy === 'string' ? proxy : proxy.https;
  const noProxy = typeof proxy === 'string' ? undefined : proxy.noProxy;
  const env: Record<string, string> = {};
  if (http) { env.HTTP_PROXY = http; env.http_proxy = http; }
  if (https) { env.HTTPS_PROXY = https; env.https_proxy = https; }
  if (noProxy) { env.NO_PROXY = noProxy; env.no_proxy = noProxy; }
  return env;
}

/**
 * A single execution of an agent.
 *
 * Emits (via Node EventEmitter):
 *   - 'terminal.chunk'  (TerminalChunkEvent)
 *   - every semantic event by its own type ('tool.called', 'file.changed', ...)
 *   - 'agent.started', 'agent.finished'
 *   - 'event'           (catch-all: fires for every event above)
 */
export class Run extends EventEmitter {
  readonly id = generateRunId();
  status: RunStatus = 'pending';

  private readonly config: ResolvedAgentConfig;
  private readonly input: AgentRunInput;
  private readonly cwd: string;

  private handle?: PipeHandle;
  private recorder?: Recorder;
  private manifest!: RunManifest;

  private seq = 0;
  private startedAt = 0;
  private readonly messages: string[] = [];
  private stdoutBuf = '';
  private stderrBuf = '';
  private readonly usage = { totalTokens: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  private sawUsage = false;
  private sessionId?: string;

  private resultPromise: Promise<AgentResult>;
  private resolveResult!: (r: AgentResult) => void;

  constructor(config: AgentConfig, input: AgentRunInput) {
    super();
    this.config = resolveAgentConfig(config);
    this.input = input;
    this.cwd = config.cwd ?? process.cwd();
    this.resultPromise = new Promise((resolve) => {
      this.resolveResult = resolve;
    });
  }

  /** Start the run. Returns `this` so callers can attach listeners + await wait(). */
  start(): this {
    void this.execute();
    return this;
  }

  /** Write to the agent's stdin (for interactive CLIs requesting input). */
  write(data: string): void {
    this.handle?.write(data);
  }

  /** Cancel the run. */
  cancel(): void {
    this.status = 'cancelled';
    this.handle?.cancel();
  }

  /** Resolve when the run has finished and the result is built. */
  wait(): Promise<AgentResult> {
    return this.resultPromise;
  }

  private nextSeq(): number {
    return ++this.seq;
  }

  private timeOffset(): number {
    return Date.now() - this.startedAt;
  }

  private emitSemantic(event: AgentSemanticEvent): void {
    if (event.type === 'agent.session') {
      // Adapters may emit this on many lines (the id repeats in the stream) —
      // surface it only once, on first sighting or change.
      if (this.sessionId === event.sessionId) return;
      this.sessionId = event.sessionId;
    }
    if (event.type === 'agent.message') this.messages.push(event.text);
    if (event.type === 'agent.usage') {
      // Sum across steps — a multi-step run emits one usage event per step.
      this.sawUsage = true;
      this.usage.totalTokens += event.totalTokens ?? 0;
      this.usage.inputTokens += event.inputTokens ?? 0;
      this.usage.outputTokens += event.outputTokens ?? 0;
      this.usage.costUsd += event.costUsd ?? 0;
    }
    const recorded = { ...event, seq: this.nextSeq(), timeOffsetMs: this.timeOffset() };
    this.recorder?.recordEvent(recorded);
    this.emit(event.type, event);
    this.emit('event', recorded);
  }

  private async execute(): Promise<void> {
    const { adapter } = this.config;

    // Sugar: in 'pretty' mode auto-attach the built-in reporter. This is purely
    // additive — it subscribes to the same public events, so callers can still
    // attach their own run.on(...) listeners regardless of mode.
    const outputMode = this.input.output ?? this.config.output ?? 'events';
    if (outputMode === 'pretty') {
      attachReporter(this, { label: this.config.name, task: this.input.task, cwd: this.cwd });
    }

    const built = adapter.buildCommand(this.input, { cwd: this.cwd });
    const command = this.config.command ?? built.command;
    const args = [...built.args, ...(this.input.extraArgs ?? [])];

    this.startedAt = Date.now();
    this.status = 'running';

    this.manifest = {
      id: this.id,
      agent: this.config.name,
      adapter: adapter.name,
      cwd: this.cwd,
      command,
      args,
      startedAt: new Date(this.startedAt).toISOString(),
    };

    if (this.config.recording?.enabled) {
      const dir = this.config.recording.dir ?? './.agent-runs';
      this.recorder = await Recorder.create(dir, this.manifest);
    }

    // Lifecycle: started
    const startedEvent = { type: 'agent.started' as const, runId: this.id, agentName: this.config.name };
    this.recorder?.recordEvent({ ...startedEvent, seq: this.nextSeq(), timeOffsetMs: 0 });
    this.emit('agent.started', startedEvent);
    this.emit('event', { ...startedEvent, seq: this.seq, timeOffsetMs: 0 });

    // env precedence: process env < proxy < config.env < adapter env < insecureTls.
    const env: Record<string, string> = {
      ...proxyEnv(this.config.proxy),
      ...this.config.env,
      ...built.env,
    };
    if (this.config.insecureTls) env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

    this.handle = spawnPipe(
      { command, args, cwd: this.cwd, env },
      {
        onStdout: (data) => {
          this.stdoutBuf += data;
          const event: TerminalChunkEvent = {
            type: 'terminal.chunk',
            runId: this.id,
            agentName: this.config.name,
            seq: this.nextSeq(),
            timeOffsetMs: this.timeOffset(),
            data,
          };
          this.recorder?.recordTerminal(event);
          this.emit('terminal.chunk', event);
          this.emit('event', event);
        },
        onLine: (line) => {
          if (!adapter.parseChunk) return;
          let events: AgentSemanticEvent[] = [];
          try {
            events = adapter.parseChunk(line, { runId: this.id, cwd: this.cwd });
          } catch {
            // Parsing is best-effort and must never break a run.
            events = [];
          }
          for (const e of events) this.emitSemantic(e);
        },
        onStderr: (data) => {
          this.stderrBuf += data;
          this.recorder?.recordStderr(data);
          // Emit live so callers can surface failures as they happen instead of
          // only seeing stderr in the final result (a hanging/erroring run
          // otherwise looks like silence).
          this.emit('stderr', data);
        },
      },
    );

    let exitCode: number | null = null;
    let runError: string | undefined;
    try {
      ({ exitCode } = await this.handle.done);
    } catch (err) {
      runError = err instanceof Error ? err.message : String(err);
    }

    await this.finish(exitCode, runError);
  }

  private async finish(exitCode: number | null, runError: string | undefined): Promise<void> {
    const durationMs = this.timeOffset();
    const gitEnabled = this.config.git?.enabled ?? true;
    const git = gitEnabled ? await collectGit(this.cwd) : undefined;

    if (this.status !== 'cancelled') {
      this.status = exitCode === 0 && !runError ? 'finished' : 'failed';
    }

    const output = this.config.adapter.finalizeOutput
      ? this.config.adapter.finalizeOutput(this.messages)
      : this.messages.join('\n');

    const result: AgentResult = {
      ok: this.status === 'finished',
      runId: this.id,
      agentName: this.config.name,
      output,
      stdout: this.stdoutBuf,
      stderr: this.stderrBuf,
      exitCode,
      durationMs,
      sessionId: this.sessionId,
      usage: this.sawUsage ? { ...this.usage } : undefined,
      git,
      recordingPath: this.recorder?.dir,
      error: runError,
    };

    const finishedEvent = {
      type: 'agent.finished' as const,
      runId: this.id,
      agentName: this.config.name,
      exitCode,
    };
    this.recorder?.recordEvent({ ...finishedEvent, seq: this.nextSeq(), timeOffsetMs: durationMs });
    this.emit('agent.finished', finishedEvent);
    this.emit('event', { ...finishedEvent, seq: this.seq, timeOffsetMs: durationMs });

    const finishedManifest: RunManifest = {
      ...this.manifest,
      finishedAt: new Date().toISOString(),
      exitCode,
      sessionId: this.sessionId,
    };
    await this.recorder?.finalize(finishedManifest, result, git?.diff);

    this.resolveResult(result);
  }
}
