import { claudeCodeAdapter } from './adapters/claude-code.js';
import { codexAdapter } from './adapters/codex.js';
import { openCodeAdapter } from './adapters/opencode.js';
import type {
  AgentConfig,
  AgentConfigBase,
  BuiltInAgentType,
  CliAdapter,
  ResolvedAgentConfig,
} from './types.js';

function builtInAdapter(type: BuiltInAgentType): CliAdapter {
  switch (type) {
    case 'opencode':
      return openCodeAdapter();
    case 'claude':
      return claudeCodeAdapter();
    case 'codex':
      return codexAdapter();
  }
}

/** Resolve the public shorthand/custom config into the runtime's full config. */
export function resolveAgentConfig(config: AgentConfig): ResolvedAgentConfig {
  const raw = config as AgentConfigBase & {
    type?: BuiltInAgentType;
    adapter?: CliAdapter;
  };
  const hasType = raw.type !== undefined;
  const hasAdapter = raw.adapter !== undefined;

  if (hasType === hasAdapter) {
    throw new Error('createAgent: provide exactly one of "type" or "adapter".');
  }

  const adapter = raw.adapter ?? builtInAdapter(raw.type!);
  const { type: _type, adapter: _adapter, ...base } = raw;

  return {
    ...base,
    name: base.name ?? adapter.name,
    adapter,
  };
}

