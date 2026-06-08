/**
 * Core type definitions for cli-agent-flow.
 *
 * The architecture has two output layers:
 *   1. Raw terminal stream  — the faithful child-process stdout (terminal.chunk).
 *   2. Semantic events       — best-effort high-level events produced by an adapter.
 *
 * The raw stream + recording are the reliable core. Semantic events are a bonus
 * that depends on what a given CLI exposes (OpenCode gives us clean NDJSON, so
 * its semantic events are reliable; text-only CLIs will be best-effort).
 */

/**
 * How a run presents itself on stdout:
 *   - 'events' (default): the library prints nothing; you consume events
 *     yourself via run.on(...) / agent.stream() — for custom UIs, SSE, raw JSON.
 *   - 'pretty': the library auto-attaches the built-in reporter and renders a
 *     uniform colored timeline to stdout.
 * 'events' and 'pretty' are not exclusive of run.on(...): you can always also
 * subscribe to events regardless of mode.
 */
export type OutputMode = 'events' | 'pretty';

/** What the caller asks an agent to do. */
export type AgentRunInput = {
  /** The task / prompt handed to the CLI agent. */
  task: string;
  /** Override the model for this run, e.g. "anthropic/claude-sonnet-4-6". */
  model?: string;
  /** Continue an existing CLI session instead of starting fresh. */
  sessionId?: string;
  /** Extra arguments appended verbatim to the built command. */
  extraArgs?: string[];
  /** Override the agent's output mode for this run. */
  output?: OutputMode;
};

/** A single raw chunk of terminal output, exactly as the child wrote it. */
export type TerminalChunkEvent = {
  type: 'terminal.chunk';
  runId: string;
  agentName: string;
  seq: number;
  timeOffsetMs: number;
  /** Raw stdout bytes as a string (may contain partial lines / control codes). */
  data: string;
};

/** High-level events extracted from CLI output by an adapter. */
export type AgentSemanticEvent =
  | { type: 'tool.called'; toolName: string; input?: unknown }
  | { type: 'tool.finished'; toolName: string; output?: unknown; exitCode?: number }
  | { type: 'file.changed'; path: string }
  | { type: 'command.started'; command: string }
  | { type: 'command.finished'; command: string; exitCode: number }
  | { type: 'agent.session'; sessionId: string }
  | { type: 'agent.message'; text: string }
  | { type: 'agent.thinking'; text: string }
  | { type: 'agent.usage'; totalTokens?: number; inputTokens?: number; outputTokens?: number; costUsd?: number }
  | { type: 'agent.error'; name?: string; message: string };

/** Lifecycle events the runtime emits around every run. */
export type LifecycleEvent =
  | { type: 'agent.started'; runId: string; agentName: string }
  | { type: 'agent.finished'; runId: string; agentName: string; exitCode: number | null };

/** The union of everything that can be emitted on a Run. */
export type AnyRunEvent = TerminalChunkEvent | AgentSemanticEvent | LifecycleEvent;

/** Every recorded event is wrapped with a timestamp + sequence for replay. */
export type RecordedEvent = AnyRunEvent & {
  seq: number;
  timeOffsetMs: number;
};

/** Context passed to an adapter's parser so it can be stateful if needed. */
export type ParseContext = {
  runId: string;
  cwd: string;
};

/** Context available when an adapter builds its command. */
export type BuildContext = {
  /** Resolved working directory for the run. */
  cwd: string;
};

/** An adapter teaches the runtime how to drive one specific CLI. */
export type CliAdapter = {
  name: string;

  /**
   * Build the spawn command for a given task.
   *
   * `context.cwd` is provided because some CLIs do NOT honor the spawned
   * process's working directory and must be told the project dir explicitly
   * (e.g. OpenCode needs `--dir <cwd>`, otherwise it writes to the wrong place).
   */
  buildCommand(input: AgentRunInput, context: BuildContext): {
    command: string;
    args: string[];
    env?: Record<string, string>;
  };

  /**
   * Best-effort parse of one unit of output into semantic events.
   * For NDJSON adapters (OpenCode) this is called once per complete line.
   * Returns [] for lines it does not understand — never throws.
   */
  parseChunk?(line: string, context: ParseContext): AgentSemanticEvent[];

  /**
   * Extract the assistant's final textual output from collected messages.
   * Defaults to joining all `agent.message` texts if not provided.
   */
  finalizeOutput?(messages: string[]): string;
};

export type Artifact = {
  path: string;
  type: 'file' | 'log' | 'report' | 'json' | 'patch';
  title?: string;
};

export type GitResult = {
  branch: string;
  changedFiles: string[];
  diff: string;
};

export type RunStatus = 'pending' | 'running' | 'finished' | 'failed' | 'cancelled';

/** The structured result of a completed run. */
export type AgentResult = {
  ok: boolean;
  runId: string;
  agentName: string;

  /** Assistant's final text output (clean, no terminal control codes). */
  output: string;
  stdout: string;
  stderr: string;

  exitCode: number | null;
  durationMs: number;

  /** The CLI's session/thread id, when surfaced — pass it back to resume. */
  sessionId?: string;

  /** Aggregated token usage + cost across all steps (when the adapter reports it). */
  usage?: {
    totalTokens?: number;
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
  };

  git?: GitResult;
  artifacts?: Artifact[];

  recordingPath?: string;
  error?: string;
};

/** Proxy configuration for the spawned CLI process. */
export type ProxyConfig = {
  /** Proxy URL for HTTP traffic (may embed credentials: http://user:pass@host:port). */
  http?: string;
  /** Proxy URL for HTTPS traffic. */
  https?: string;
  /** Comma-separated hosts to bypass — sets NO_PROXY / no_proxy. */
  noProxy?: string;
};

/** Built-in CLI adapter selected by the createAgent() shorthand. */
export type BuiltInAgentType = 'opencode' | 'claude' | 'codex';

/** Configuration shared by built-in and custom adapters. */
export type AgentConfigBase = {
  /** Display label. Defaults to the selected adapter's name. */
  name?: string;
  cwd?: string;
  /** Override the command from the adapter (rarely needed). */
  command?: string;
  /** Extra environment variables for the spawned CLI process. */
  env?: Record<string, string>;
  /**
   * Route the CLI's traffic through a proxy. A string sets both HTTP_PROXY and
   * HTTPS_PROXY (and lowercase variants); the object form sets them separately
   * plus NO_PROXY. Credentials may be embedded in the URL
   * (http://user:pass@host:port). Scoped to this agent's child process —
   * equivalent to exporting the proxy env vars before running.
   * (Explicit `env` entries override these.)
   */
  proxy?: string | ProxyConfig;
  /**
   * Default output mode for runs of this agent. Default: 'events' (print
   * nothing; you consume events yourself). Set 'pretty' to auto-render the
   * built-in timeline. Overridable per run via AgentRunInput.output.
   */
  output?: OutputMode;
  /**
   * Disable TLS certificate verification for the spawned CLI by setting
   * NODE_TLS_REJECT_UNAUTHORIZED=0 in its environment. Useful behind a
   * corporate proxy / self-signed cert. Default: false.
   *
   * SECURITY: turns off TLS validation for the whole child process (provider
   * API calls included) — only enable it when you trust the network.
   */
  insecureTls?: boolean;
  recording?: {
    enabled: boolean;
    /** Directory to store run recordings. Default: ./.agent-runs */
    dir?: string;
  };
  git?: {
    /** Collect git diff + changed files after the run. Default: true. */
    enabled?: boolean;
  };
};

/**
 * Agent configuration handed to createAgent().
 *
 * Use `type` for a built-in adapter, or pass `adapter` for custom/advanced
 * configuration. The two options are intentionally mutually exclusive.
 */
export type AgentConfig = AgentConfigBase & (
  | {
      type: BuiltInAgentType;
      adapter?: never;
    }
  | {
      type?: never;
      adapter: CliAdapter;
    }
);

/** Fully resolved configuration used internally by the runtime. */
export type ResolvedAgentConfig = Omit<AgentConfigBase, 'name'> & {
  name: string;
  adapter: CliAdapter;
};
