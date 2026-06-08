import type { AgentRunInput, AgentSemanticEvent, BuildContext, CliAdapter } from '../types.js';
import { asRecord, num, parseJsonObject, pick } from './json-util.js';

export type OpenCodeAdapterOptions = {
  /** Path to the opencode binary. Default: "opencode". */
  binary?: string;
  /**
   * Auto-approve permission prompts so the run does not hang in non-interactive
   * mode. Maps to --dangerously-skip-permissions. Default: true.
   */
  autoApprove?: boolean;
  /**
   * Add --thinking to surface reasoning blocks as agent.thinking events.
   * Default: false — the flag appears to make `opencode run` hang in non-TTY
   * JSON mode, so it is opt-in until verified on your setup.
   */
  showThinking?: boolean;
};

/** Tools whose invocation means a file was written/modified. */
const FILE_WRITE_TOOLS = new Set(['write', 'edit', 'patch', 'apply_patch']);

/**
 * Adapter for the OpenCode CLI (`opencode run --format json`).
 *
 * OpenCode emits NDJSON — one JSON object per stdout line — with a stable
 * `type` discriminator (step_start / tool_use / text / step_finish / error).
 * That makes its semantic events reliable rather than best-effort: we map the
 * structured events directly instead of scraping human-readable terminal text.
 *
 * NOTE: the exact nested field shape was derived from docs, not a live run
 * (no provider was configured at build time). The parser is intentionally
 * tolerant — it checks several candidate field paths and never throws.
 */
export function openCodeAdapter(options: OpenCodeAdapterOptions = {}): CliAdapter {
  const binary = options.binary ?? 'opencode';
  const autoApprove = options.autoApprove ?? true;
  const showThinking = options.showThinking ?? false;

  return {
    name: 'opencode',

    buildCommand(input: AgentRunInput, context: BuildContext) {
      // --dir is REQUIRED: opencode resolves its project root independently of
      // the spawned process cwd, so without this it writes files to the wrong
      // directory (verified — it ignored spawn cwd and wrote into the parent
      // project). Pass the run's working dir explicitly.
      const args = ['run', '--format', 'json', '--dir', context.cwd];
      if (showThinking) args.push('--thinking');
      if (input.model) args.push('--model', input.model);
      if (input.sessionId) args.push('--session', input.sessionId);
      if (autoApprove) args.push('--dangerously-skip-permissions');
      // The task/prompt is the trailing positional message.
      args.push(input.task);

      return { command: binary, args };
    },

    parseChunk(line: string): AgentSemanticEvent[] {
      const evt = parseJsonObject(line);
      if (!evt) return []; // Not a JSON object (e.g. a stray log line) — ignore.

      const part = asRecord(evt.part);
      const type = (evt.type ?? part?.type) as string | undefined;
      const partType = pick(part, 'type');

      switch (type) {
        case 'step_start':
        case 'step-start': {
          // First event of each step carries the session id. Run dedups it.
          const sessionId = pick(evt, 'sessionID') ?? pick(part, 'sessionID');
          return sessionId ? [{ type: 'agent.session', sessionId }] : [];
        }

        case 'reasoning': {
          const text = pick(part, 'text') ?? pick(evt, 'text');
          return text ? [{ type: 'agent.thinking', text }] : [];
        }

        case 'text':
        case 'message.part.updated': {
          const text = pick(part, 'text') ?? pick(evt, 'text');
          if (!text) return [];
          // With --thinking, reasoning may arrive as a text part flagged
          // reasoning (best-effort; verify against live output).
          if (partType === 'reasoning') return [{ type: 'agent.thinking', text }];
          return [{ type: 'agent.message', text }];
        }

        case 'tool_use':
        case 'tool': {
          const tool =
            pick(evt, 'tool', 'name') ?? pick(part, 'tool', 'name') ?? 'unknown';
          const state = asRecord(part?.state) ?? part ?? evt;
          const input = asRecord(evt.input) ?? asRecord(state?.input);
          const metadata = asRecord(evt.metadata) ?? asRecord(state?.metadata);
          const output = evt.output ?? state?.output;

          const events: AgentSemanticEvent[] = [];

          if (tool === 'bash') {
            const command = pick(input, 'command') ?? '';
            const exitRaw = metadata?.exit ?? metadata?.exitCode;
            const exitCode = typeof exitRaw === 'number' ? exitRaw : 0;
            events.push({ type: 'command.finished', command, exitCode });
          } else {
            events.push({ type: 'tool.called', toolName: tool, input });
            events.push({ type: 'tool.finished', toolName: tool, output });
          }

          if (FILE_WRITE_TOOLS.has(tool)) {
            const path = pick(input, 'filePath', 'path', 'file');
            if (path) events.push({ type: 'file.changed', path });
          }

          return events;
        }

        case 'step_finish':
        case 'step-finish': {
          // Real shape (verified against live opencode):
          //   part.tokens = { total, input, output, reasoning, cache:{write,read} }
          //   part.cost   = number (USD)
          const tokens = asRecord(part?.tokens) ?? asRecord(evt.tokens);
          const costUsd = num(part, 'cost') ?? num(evt, 'cost');
          const usage = {
            type: 'agent.usage' as const,
            totalTokens: num(tokens, 'total'),
            inputTokens: num(tokens, 'input'),
            outputTokens: num(tokens, 'output'),
            costUsd,
          };
          // Skip empty usage events (some step_finish variants carry no tokens).
          const hasData =
            usage.totalTokens !== undefined ||
            usage.inputTokens !== undefined ||
            usage.costUsd !== undefined;
          return hasData ? [usage] : [];
        }

        case 'error': {
          const err = asRecord(evt.error);
          const message = pick(evt, 'message') ?? pick(err, 'message') ?? 'unknown error';
          const name = pick(evt, 'name') ?? pick(err, 'name');
          return [{ type: 'agent.error', name, message }];
        }

        default:
          return [];
      }
    },

    finalizeOutput(messages: string[]): string {
      // A multi-step run emits one `text` part per step; many are empty (the
      // model "thinks" then calls a tool). Keep only the non-empty parts and
      // join them so the final output reads as the assistant's full narrative.
      const parts = messages.map((m) => m.trim()).filter((m) => m.length > 0);
      return parts.join('\n\n');
    },
  };
}
