/**
 * SDK 2 — альтернатива: официальный Codex SDK напрямую.
 *
 *   npm run demo:sdk:codex
 *   npm run demo:sdk:codex -- "Create TODO.md with three items"
 *
 * Главная мысль: та же архитектура — SDK спавнит бинарник `codex` и
 * обменивается JSONL-событиями через stdio. Thread = сессия:
 * thread.id → codex.resumeThread(id) для продолжения.
 */
import { Codex } from '@openai/codex-sdk';
import { sandboxRepo } from '../shared.js';

const cwd = sandboxRepo('sdk-codex-');
const task = process.argv.slice(2).join(' ').trim()
  || 'Create HELLO.md with a one-line greeting.';

const codex = new Codex();
const thread = codex.startThread({
  workingDirectory: cwd,
  sandboxMode: 'workspace-write',   // по умолчанию codex осторожнее
  // skipGitRepoCheck: true,        // если рабочая папка — не git-репозиторий
});

// runStreamed → { events: AsyncGenerator } ; run() — то же, но буферизует до конца
const { events } = await thread.runStreamed(task);

for await (const event of events as AsyncIterable<any>) {
  if (event.type === 'item.completed') {
    const item = event.item;
    if (item?.type === 'agent_message') console.log(`💬 ${item.text}`);
    else if (item?.type === 'reasoning') console.log(`💭 ${String(item.text ?? '').split('\n')[0]}`);
    else if (item?.type === 'file_change') console.log(`✏  ${JSON.stringify(item.changes ?? item)}`);
    else if (item?.type === 'command_execution') console.log(`⚙  $ ${item.command}`);
    else console.log(`•  ${item?.type}`);
  } else if (event.type === 'turn.completed') {
    console.log('\n=== result ===');
    console.log({ usage: event.usage });
  }
}

console.log(`threadId: ${thread.id}`);
// продолжение в другом процессе/запуске:
//   const thread2 = codex.resumeThread('<threadId>');
//   await thread2.run('Pick up where you left off');
