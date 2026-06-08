import type { AgentRunInput, AgentSemanticEvent, CliAdapter } from '../types.js';
import { asRecord, num, parseJsonObject, pick } from './json-util.js';

export type ClaudeCodeAdapterOptions = {
  /** Path to the claude binary. Default: "claude". */
  binary?: string;
  /**
   * Auto-approve permission prompts so the run does not hang. Maps to
   * --dangerously-skip-permissions. Default: true.
   */
  autoApprove?: boolean;
};

/** Claude Code tool names that mean a file was written/modified. */
const FILE_WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/**
 * Adapter for Claude Code (`claude -p --output-format stream-json --verbose`).
 *
 * Claude Code emits NDJSON in the Anthropic Messages shape (verified against
 * live output, v2.1.161):
 *   {type:"system",subtype:"init",cwd,session_id,model,tools}
 *   {type:"assistant",message:{content:[{type:"text",text}|{type:"tool_use",name,input}],usage}}
 *   {type:"user",message:{content:[{type:"tool_result",...}]}}
 *   {type:"result",subtype:"success",result:"<final text>",total_cost_usd,usage}
 *
 * Unlike OpenCode, Claude Code HONORS the spawned process cwd (the init event's
 * cwd matched our spawn cwd), so no explicit working-dir flag is needed.
 */
export function claudeCodeAdapter(options: ClaudeCodeAdapterOptions = {}): CliAdapter {
  const binary = options.binary ?? 'claude';
  const autoApprove = options.autoApprove ?? true;

  return {
    name: 'claude-code',

    buildCommand(input: AgentRunInput) {
      // -p enables non-interactive print mode; stream-json + --verbose gives the
      // NDJSON event stream. The prompt is a positional arg right after -p.
      const args = ['-p', input.task, '--output-format', 'stream-json', '--verbose'];
      if (input.model) args.push('--model', input.model);
      if (input.sessionId) args.push('--resume', input.sessionId);
      if (autoApprove) args.push('--dangerously-skip-permissions');
      // NOTE: do not append variadic options like --add-dir here — they would
      // swallow following args. The prompt stays positional above and Claude
      // operates in the spawned process cwd, which it honors.
      return { command: binary, args };
    },

    parseChunk(line: string): AgentSemanticEvent[] {
      const evt = parseJsonObject(line);
      if (!evt) return [];

      switch (evt.type) {
        case 'system': {
          // The init event announces the session id.
          const sessionId = pick(evt, 'session_id');
          return sessionId ? [{ type: 'agent.session', sessionId }] : [];
        }

        case 'assistant': {
          // Assistant turns carry an array of content blocks: text + tool_use.
          const message = asRecord(evt.message);
          const content = Array.isArray(message?.content) ? message!.content : [];
          const events: AgentSemanticEvent[] = [];

          for (const raw of content) {
            const block = asRecord(raw);
            if (!block) continue;

            if (block.type === 'text') {
              const text = pick(block, 'text');
              if (text) events.push({ type: 'agent.message', text });
            } else if (block.type === 'thinking') {
              // Extended-thinking blocks carry the reasoning in `thinking`.
              const text = pick(block, 'thinking', 'text');
              if (text) events.push({ type: 'agent.thinking', text });
            } else if (block.type === 'tool_use') {
              const name = pick(block, 'name') ?? 'unknown';
              const toolInput = asRecord(block.input);

              if (name === 'Bash') {
                const command = pick(toolInput, 'command') ?? '';
                events.push({ type: 'command.started', command });
              } else {
                events.push({ type: 'tool.called', toolName: name, input: toolInput });
              }

              if (FILE_WRITE_TOOLS.has(name)) {
                const path = pick(toolInput, 'file_path', 'notebook_path', 'path');
                if (path) events.push({ type: 'file.changed', path });
              }
            }
          }
          return events;
        }

        case 'result': {
          // Final event: usage + cost, and an error flag if the run failed.
          const usage = asRecord(evt.usage);
          const inputTokens = num(usage, 'input_tokens');
          const outputTokens = num(usage, 'output_tokens');
          const costUsd = num(evt, 'total_cost_usd');

          const events: AgentSemanticEvent[] = [
            {
              type: 'agent.usage',
              totalTokens:
                inputTokens !== undefined || outputTokens !== undefined
                  ? (inputTokens ?? 0) + (outputTokens ?? 0)
                  : undefined,
              inputTokens,
              outputTokens,
              costUsd,
            },
          ];

          const isError =
            evt.is_error === true ||
            (typeof evt.subtype === 'string' && evt.subtype !== 'success');
          if (isError) {
            const message = pick(evt, 'result', 'error') ?? 'run failed';
            events.push({ type: 'agent.error', message });
          }
          return events;
        }

        // system/init, rate_limit_event, user/tool_result — no semantic mapping
        // needed for v1 (file changes are caught at tool_use time; git diff is
        // the source of truth for actual file edits).
        default:
          return [];
      }
    },

    finalizeOutput(messages: string[]): string {
      // Assistant `text` blocks across turns; keep non-empty parts joined. This
      // mirrors the clean `result.result` for single-turn answers.
      const parts = messages.map((m) => m.trim()).filter((m) => m.length > 0);
      return parts.join('\n\n');
    },
  };
}
