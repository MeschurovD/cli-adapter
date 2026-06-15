/**
 * Библиотека 2 — перехват событий: строим СВОЙ вывод/UI вместо встроенного.
 *
 *   npm run demo:lib:events -- claude
 *   RAW=1 npm run demo:lib:events      # + сырой NDJSON, из которого всё парсится
 *
 * Главная мысль: библиотека по умолчанию молчит (output: 'events') и отдаёт
 * семантические события — одинаковые для всех трёх CLI. Это то, что вы
 * подключите к своему UI / логам / SSE.
 */
import { createAgent } from '../../src/index.js';
import { agentSpec, insecureTls, pickType, sandboxRepo, taskArg } from './_setup.js';

const type = pickType();
const cwd = sandboxRepo();

const agent = createAgent({ ...agentSpec(type), cwd, insecureTls });

const run = agent.start({
  task: taskArg('Create HELLO.md with a one-line greeting.'),
});

// один словарь событий для opencode / claude / codex:
run.on('agent.session', (e) => console.log(`#  session ${e.sessionId}`));
run.on('agent.thinking', (e) => console.log(`💭 ${e.text.split('\n')[0]}`));
run.on('agent.message', (e) => console.log(`💬 ${e.text}`));
run.on('tool.called', (e) => console.log(`🔧 ${e.toolName}`));
run.on('command.started', (e) => console.log(`⚙  $ ${e.command}`));        // claude
run.on('command.finished', (e) => console.log(`⚙  $ ${e.command} → ${e.exitCode}`)); // opencode
run.on('file.changed', (e) => console.log(`✏  ${e.path}`));
run.on('agent.usage', (e) => console.log(`Σ  ${e.totalTokens ?? '?'} tok, $${e.costUsd ?? '—'}`));

// надёжное ядро под семантикой — сырой поток stdout (NDJSON конкретного CLI):
if (process.env.RAW === '1') {
  run.on('terminal.chunk', (e) => process.stderr.write(`  [raw] ${e.data}`));
}

const result = await run.wait();
console.log(result.ok ? '\n✅ done' : `\n❌ failed: ${result.error ?? result.exitCode}`);
