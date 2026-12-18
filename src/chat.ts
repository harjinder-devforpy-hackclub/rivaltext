import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { stdin as input, stdout as output } from 'node:process';
import { loadConfigOrExit } from './config';
import { Store } from './db';
import { Monid } from './monid';
import { createAgentLoop } from './server';
import { clean } from './prompts';

const c = loadConfigOrExit();
const db = new Store(c.DB_PATH);
const api = new Monid(c.ALLOW_PAID_RUNS, c.ALLOW_MONITORS);
const run = createAgentLoop(c, db, api);
const chat = 'local-terminal';
const interactive = Boolean(input.isTTY);
const rl = createInterface({ input, output, terminal: interactive });
const send = async (message: string) => { output.write(`\nRivalText: ${clean(message, 1199)}\n`); };

if (interactive) {
  output.write('RivalText local chat. Type a message, or “exit” to leave.\n');
  if (c.missingModel) output.write(`AI setup: check ${c.missingModel} in .env.\n`);
  output.write('\nYou: ');
}

try {
  for await (const line of rl) {
    const message = line.trim();
    if (!message) { if (interactive) output.write('\nYou: '); continue; }
    if (/^(?:exit|quit)$/i.test(message)) break;
    try {
      const answer = await run(chat, `local-${randomUUID()}`, message, AbortSignal.timeout(60000));
      if (answer) await send(answer);
    } catch {
      output.write('\nRivalText: I could not verify that request. Check your local settings and try again.\n');
    }
    if (interactive) output.write('\nYou: ');
  }
} finally {
  rl.close();
  db.close();
}
