/**
 * SDK 1 — альтернатива: официальный Claude Agent SDK напрямую.
 *
 *   npm run demo:sdk:claude
 *   npm run demo:sdk:claude -- "Create TODO.md with three items"
 *
 * Главная мысль: SDK делает ТО ЖЕ, что наш claude-адаптер — сам спавнит
 * бинарник `claude` и отдаёт поток сообщений. Но: типизированный контракт,
 * resume и canUseTool (контроль КАЖДОГО tool call — вместо «разрешить всё»).
 * Чего в SDK нет: единых событий для разных агентов, recording/replay,
 * git diff — это слой библиотеки.
 */
import { query } from '@anthropic-ai/claude-agent-sdk';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('sdk-claude-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Create HELLO.md with a one-line greeting.';

const messages = query({
  prompt: task,
  options: {
    cwd,
    permissionMode: 'bypassPermissions',  // аналог --dangerously-skip-permissions
    // resume: '<sessionId>',             // продолжение сессии
    // canUseTool: async (tool, input) =>  // ← киллер-фича: программные разрешения
    //   tool === 'Bash'
    //     ? { behavior: 'deny', message: 'no shell commands in this demo' }
    //     : { behavior: 'allow', updatedInput: input },
  },
});

// формат сообщений — тот же stream-json, что наш адаптер парсит из stdout
for await (const msg of messages as AsyncIterable<any>) {
  if (msg.type === 'system' && msg.subtype === 'init') {
    console.log(`#  session ${msg.session_id} (model: ${msg.model})`);
  } else if (msg.type === 'assistant') {
    for (const block of msg.message?.content ?? []) {
      if (block.type === 'text') console.log(`💬 ${block.text}`);
      else if (block.type === 'tool_use') console.log(`🔧 ${block.name}`);
    }
  } else if (msg.type === 'result') {
    console.log('\n=== result ===');
    console.log({
      ok: msg.subtype === 'success',
      costUsd: msg.total_cost_usd,
      usage: { in: msg.usage?.input_tokens, out: msg.usage?.output_tokens },
      sessionId: msg.session_id,          // → options.resume в следующем запуске
    });
  }
}
