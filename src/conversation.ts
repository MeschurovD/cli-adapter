import { Run } from './run.js';
import { resolveAgentConfig } from './config.js';
import type {
  AgentConfig,
  AgentResult,
  AgentRunInput,
  ResolvedAgentConfig,
} from './types.js';

/** A single prompt in a conversation. sessionId is managed by the Conversation. */
export type ConversationInput = string | Omit<AgentRunInput, 'sessionId'>;

export type ConversationTurn = {
  index: number;
  input: AgentRunInput;
  result: AgentResult;
};

function generateConversationId(): string {
  return 'conv_' + Math.random().toString(36).slice(2, 10);
}

/**
 * A multi-turn conversation with an agent (Approach A — resume by session id).
 *
 * Each turn is a normal one-shot `Run`; the second turn onward passes the
 * session id captured from the previous turn, so the CLI reloads the prior
 * context from disk and continues. See docs/session-design.md.
 *
 *   const chat = agent.conversation();
 *   await chat.run('Create an auth module');   // turn 0 → captures sessionId
 *   await chat.run('Now add tests for it');     // turn 1 → resumes the session
 *   chat.sessionId; chat.turns;
 *
 * Turns are sequential: starting a turn while one is in progress throws.
 */
export class Conversation {
  readonly id = generateConversationId();
  /** The CLI session/thread id, captured after the first turn. */
  sessionId?: string;
  readonly turns: ConversationTurn[] = [];

  private busy = false;

  private readonly config: ResolvedAgentConfig;

  constructor(config: AgentConfig) {
    this.config = resolveAgentConfig(config);
  }

  /**
   * Start a turn and return the Run for live events / reporter / wait().
   * The conversation captures the session id and records the turn on completion.
   */
  start(task: ConversationInput): Run {
    if (this.busy) {
      throw new Error(
        'Conversation: a turn is already in progress — await it before starting another.',
      );
    }
    this.busy = true;

    const input = this.buildInput(task);
    const index = this.turns.length;
    const run = new Run(this.config, input).start();

    // Capture the session id as soon as it appears (before the turn finishes).
    run.on('agent.session', (e) => {
      this.sessionId = e.sessionId;
    });

    // Record the turn on completion. Run.wait() always resolves (even on
    // failure), so the turn is recorded regardless of ok/error.
    void run.wait().then(
      (result) => {
        this.sessionId = result.sessionId ?? this.sessionId;
        this.turns.push({ index, input, result });
        this.busy = false;
      },
      () => {
        this.busy = false;
      },
    );

    return run;
  }

  /** Convenience: start a turn and resolve with its result. */
  run(task: ConversationInput): Promise<AgentResult> {
    return this.start(task).wait();
  }

  /** Aggregated token usage + cost across all completed turns. */
  get totalUsage(): { totalTokens: number; inputTokens: number; outputTokens: number; costUsd: number } {
    const acc = { totalTokens: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
    for (const t of this.turns) {
      const u = t.result.usage;
      if (!u) continue;
      acc.totalTokens += u.totalTokens ?? 0;
      acc.inputTokens += u.inputTokens ?? 0;
      acc.outputTokens += u.outputTokens ?? 0;
      acc.costUsd += u.costUsd ?? 0;
    }
    return acc;
  }

  private buildInput(task: ConversationInput): AgentRunInput {
    const base = typeof task === 'string' ? { task } : task;
    // The conversation owns the session id — it always wins.
    return { ...base, sessionId: this.sessionId };
  }
}
