/**
 * Библиотека 4 — продолжение сессии: многоходовый диалог с контекстом.
 *
 *   npm run demo:lib:chat -- claude
 *   FAKE=1 npm run demo:lib:chat       # офлайн: стаб честно резюмит сессию
 *
 * Главная мысль: ход 2 ссылается на «тот файл», НЕ описывая его заново —
 * если сессия продолжилась, агент помнит контекст хода 1.
 *
 * Под капотом resume у каждого CLI свой:
 *   opencode run --session <id> | claude --resume <id> | codex exec resume <id>
 * Conversation прячет эту разницу: ловит sessionId из событий первого хода
 * и сам передаёт его в следующий запуск.
 */
import { join } from 'node:path';
import { createAgent } from '../../src/index.js';
import { agentSpec, insecureTls, pickType, sandboxRepo } from './_setup.js';

const type = pickType();
const cwd = sandboxRepo();

const agent = createAgent({
  ...agentSpec(type),
  cwd,
  insecureTls,
  output: 'pretty',
  recording: { enabled: true, dir: join(cwd, '.agent-runs') },
});

const chat = agent.conversation();

console.log('— ход 1 —');
await chat.run('Create notes.md with one line about cats.');
console.log(`(session: ${chat.sessionId})`);

console.log('\n— ход 2: «тот файл», без повторного описания —');
const r2 = await chat.run('Append one more line to that file, this time about dogs.');

console.log('\n=== итог ===');
console.log({
  sessionId: chat.sessionId,
  turns: chat.turns.length,
  totalUsage: chat.totalUsage,          // токены+стоимость, агрегированные по ходам
  lastChangedFiles: r2.git?.changedFiles,
});

// Низкоуровневый эквивалент без Conversation — sessionId руками:
//   const r1 = await agent.run({ task: '...' });
//   await agent.run({ task: '...', sessionId: r1.sessionId });
