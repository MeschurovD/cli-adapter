import type { AgentRunInput, AgentSemanticEvent, BuildContext, CliAdapter } from '../types.js';
import { asRecord, num, parseJsonObject, pick } from './json-util.js';

export type CodexAdapterOptions = {
  /** Path to the codex binary. Default: "codex". */
  binary?: string;
  /**
   * Skip approval prompts and the sandbox so the run executes non-interactively.
   * Maps to --dangerously-bypass-approvals-and-sandbox. Default: true.
   */
  autoApprove?: boolean;
};

/**
 * Adapter for Codex CLI (`codex exec --json`).
 *
 * Codex emits NDJSON with an item/turn model (verified against live output,
 * codex-cli 0.135.0):
 *   {type:"thread.started",thread_id}
 *   {type:"turn.started"}
 *   {type:"error",message:"Reconnecting... N/5 (...)"}   ← transient, NON-fatal
 *   {type:"item.completed",item:{type:"agent_message",text}}
 *   {type:"turn.completed",usage:{input_tokens,output_tokens,reasoning_output_tokens}}
 *
 * Notes:
 * - Codex is a Rust binary; `insecureTls` (NODE_TLS_REJECT_UNAUTHORIZED) does
 *   NOT affect it. Behind a corporate proxy it logs `Reconnecting...` cert
 *   errors but recovers — those are filtered out, not surfaced as failures.
 * - `turn.completed.usage` has tokens but NO cost.
 * - `command_execution` / `file_change` item shapes are best-effort (not yet
 *   seen in a live run with tools) — git diff remains the source of truth.
 */
export function codexAdapter(options: CodexAdapterOptions = {}): CliAdapter {
  const binary = options.binary ?? 'codex';
  const autoApprove = options.autoApprove ?? true;

  return {
    name: 'codex',

    buildCommand(input: AgentRunInput, context: BuildContext) {
      // Common flags shared by `exec` and `exec resume`.
      const common: string[] = [];
      if (input.model) common.push('--model', input.model);
      if (autoApprove) common.push('--dangerously-bypass-approvals-and-sandbox');

      // Resuming is a SUBCOMMAND (`exec resume <id> [PROMPT]`), verified live.
      // IMPORTANT: `resume` does NOT accept -C/--cd — it reuses the session's
      // recorded working dir (and we also spawn the process in that cwd). Adding
      // -C to resume makes codex exit 2 (unknown arg).
      const args = input.sessionId
        ? ['exec', 'resume', input.sessionId, '--json', ...common, input.task]
        : ['exec', '--json', ...common, '-C', context.cwd, input.task];

      return { command: binary, args };
    },

    parseChunk(line: string): AgentSemanticEvent[] {
      const evt = parseJsonObject(line);
      if (!evt) return [];

      switch (evt.type) {
        case 'thread.started': {
          // Codex's "session" is the thread id.
          const sessionId = pick(evt, 'thread_id');
          return sessionId ? [{ type: 'agent.session', sessionId }] : [];
        }

        case 'item.started':
        case 'item.completed': {
          const item = asRecord(evt.item);
          const itemType = pick(item, 'type');
          const completed = evt.type === 'item.completed';

          switch (itemType) {
            case 'agent_message': {
              const text = pick(item, 'text');
              return text ? [{ type: 'agent.message', text }] : [];
            }
            case 'reasoning': {
              // Show reasoning only once (on completion) to avoid duplicates.
              if (!completed) return [];
              const text = pick(item, 'text') ?? pick(item, 'summary');
              return text ? [{ type: 'agent.thinking', text }] : [];
            }
            case 'command_execution': {
              const command = pick(item, 'command') ?? '';
              if (completed) {
                const exitCode = num(item, 'exit_code') ?? 0;
                return [{ type: 'command.finished', command, exitCode }];
              }
              return [{ type: 'command.started', command }];
            }
            case 'file_change':
            case 'patch': {
              // Both item.started and item.completed carry the same `changes`
              // array — emit only once (on completion) to avoid duplicates.
              if (!completed) return [];
              const changes = Array.isArray(item?.changes) ? item!.changes : [];
              const events: AgentSemanticEvent[] = [];
              for (const c of changes) {
                const path = pick(asRecord(c), 'path', 'file', 'filePath');
                if (path) events.push({ type: 'file.changed', path });
              }
              return events;
            }
            default:
              return [];
          }
        }

        case 'turn.completed': {
          const usage = asRecord(evt.usage);
          const inputTokens = num(usage, 'input_tokens');
          const outputTokens = num(usage, 'output_tokens');
          // Codex reports tokens but no cost.
          return [
            {
              type: 'agent.usage',
              totalTokens:
                inputTokens !== undefined || outputTokens !== undefined
                  ? (inputTokens ?? 0) + (outputTokens ?? 0)
                  : undefined,
              inputTokens,
              outputTokens,
            },
          ];
        }

        case 'error': {
          const message = pick(evt, 'message') ?? 'error';
          // Transient reconnect errors are NOT fatal — the run still completes.
          // Real failure is reflected by the process exit code instead.
          if (/reconnect/i.test(message)) return [];
          return [{ type: 'agent.error', message }];
        }

        default:
          return [];
      }
    },

    finalizeOutput(messages: string[]): string {
      const parts = messages.map((m) => m.trim()).filter((m) => m.length > 0);
      return parts.join('\n\n');
    },
  };
}
