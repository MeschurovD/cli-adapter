/**
 * Библиотека 3 — стриминг как async-итератор: agent.stream().
 *
 *   npm run demo:lib:stream -- codex
 *
 * Главная мысль: те же события, но pull-моделью — `for await` вместо
 * подписок. Удобно, когда события надо ПЕРЕДАВАТЬ дальше: SSE-эндпоинт,
 * WebSocket, очередь. Каждое событие несёт seq + timeOffsetMs.
 */
import { createAgent } from '../../src/index.js';
import type { RecordedEvent } from '../../src/index.js';
import { agentSpec, insecureTls, pickType, sandboxRepo, taskArg } from './_setup.js';

const type = pickType();
const cwd = sandboxRepo();

const agent = createAgent({ ...agentSpec(type), cwd, insecureTls });

for await (const raw of agent.stream({
  task: taskArg('Create HELLO.md with a one-line greeting.'),
})) {
  const event = raw as RecordedEvent;

  // в реальном приложении здесь было бы: res.write(`data: ${JSON.stringify(event)}\n\n`)
  switch (event.type) {
    case 'agent.message':
      console.log(`@${event.timeOffsetMs}ms 💬 ${event.text}`);
      break;
    case 'file.changed':
      console.log(`@${event.timeOffsetMs}ms ✏  ${event.path}`);
      break;
    case 'terminal.chunk':
      break; // сырой поток пропускаем — в UI он не нужен
    default:
      console.log(`@${event.timeOffsetMs}ms ${event.type}`);
  }
}
