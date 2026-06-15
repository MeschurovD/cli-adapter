/**
 * Библиотека 1 — запустить агента одной функцией.
 *
 *   npm run demo:lib:run -- opencode "Create HELLO.md with a one-line greeting"
 *   npm run demo:lib:run -- claude   "..."
 *   npm run demo:lib:run -- codex    "..."
 *   FAKE=1 npm run demo:lib:run                # офлайн-репетиция (стаб вместо CLI)
 *
 * Главная мысль: код ОДИН для трёх разных CLI. Под капотом строятся команды:
 *   opencode run --format json --dir <cwd> "<task>"
 *   claude -p "<task>" --output-format stream-json --verbose --dangerously-skip-permissions
 *   codex exec --json "<task>"
 */
import { join } from 'node:path';
import { createAgent } from '../../src/index.js';
import { agentSpec, insecureTls, pickType, printResult, sandboxRepo, taskArg } from './_setup.js';

const type = pickType();          // 'opencode' | 'claude' | 'codex' — из argv
const cwd = sandboxRepo();        // рабочая папка агента (песочница или TARGET_DIR)

const agent = createAgent({
  ...agentSpec(type),             // какой CLI запускаем
  cwd,                            // где агент работает
  output: 'pretty',               // живой таймлайн в консоль (по умолчанию — молчит)
  recording: { enabled: true, dir: join(cwd, '.agent-runs') }, // запись прогона на диск
  insecureTls,                    // NODE_TLS_REJECT_UNAUTHORIZED=0 для корп-прокси
});

const result = await agent.run({
  task: taskArg('Create HELLO.md with a one-line greeting.'),
  model: process.env.MODEL,       // опционально: пин модели (--model / -m)
});

printResult(result);              // ok, output, usage, changedFiles, sessionId…
