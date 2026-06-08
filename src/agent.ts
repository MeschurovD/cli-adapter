import { Run } from './run.js';
import { Conversation } from './conversation.js';
import { resolveAgentConfig } from './config.js';
import type {
  AgentConfig,
  AgentResult,
  AgentRunInput,
  ResolvedAgentConfig,
} from './types.js';

export class Agent {
  private readonly config: ResolvedAgentConfig;

  constructor(config: AgentConfig) {
    this.config = resolveAgentConfig(config);
  }

  /** Simple fire-and-await: start a run and resolve with the result. */
  run(input: AgentRunInput): Promise<AgentResult> {
    return new Run(this.config, input).start().wait();
  }

  /** Start a run and return the Run for event handling + interactive control. */
  start(input: AgentRunInput): Run {
    return new Run(this.config, input).start();
  }

  /** Begin a multi-turn conversation that resumes the CLI session across turns. */
  conversation(): Conversation {
    return new Conversation(this.config);
  }

  /** Async iterator over the run's events for live processing. */
  async *stream(input: AgentRunInput): AsyncGenerator<unknown> {
    const run = new Run(this.config, input);
    const queue: unknown[] = [];
    let notify: (() => void) | null = null;
    let done = false;

    run.on('event', (e) => {
      queue.push(e);
      notify?.();
    });
    run.on('agent.finished', () => {
      done = true;
      notify?.();
    });

    run.start();

    while (!done || queue.length > 0) {
      if (queue.length === 0) {
        await new Promise<void>((resolve) => {
          notify = () => {
            notify = null;
            resolve();
          };
        });
        continue;
      }
      yield queue.shift();
    }
  }
}

export function createAgent(config: AgentConfig): Agent {
  return new Agent(config);
}
