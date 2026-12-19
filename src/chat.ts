import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { stdin as input, stdout as output } from 'node:process';
import { loadConfigOrExit } from './config';
import { Store } from './db';
import { Monid } from './monid';
import { createAgentLoop } from './server';
import { clean } from './prompts';
import { userMessage } from './utils/errors';

const c = loadConfigOrExit();
let db: Store;
try {
  db = new Store(c.DB_PATH);
} catch (error) {
  console.error(userMessage(error, 'Cannot open local database. Check DB_PATH in .env and folder permissions.'));
  process.exit(1);
}
const api = new Monid(c.ALLOW_PAID_RUNS, c.ALLOW_MONITORS);
const run = createAgentLoop(c, db, api);
const chat = 'local-terminal';
const interactive = Boolean(input.isTTY);
const rl = createInterface({ input, output, terminal: interactive });
const send = async (message: string) => { output.write(`\nRivalText: ${clean(message, 6000)}\n`); };

if (interactive) output.write('RivalText local chat. Type a message, or “exit” to leave.\n');
if (c.missingModel) output.write(`AI setup: check ${c.missingModel} in .env.\n`);
if (interactive) output.write('\nYou: ');

try {
  for await (const line of rl) {
    const message = line.trim();
    if (!message) { if (interactive) output.write('\nYou: '); continue; }
    const command = message.trim().toLowerCase();
    if (command === 'exit' || command === 'quit') break;
    try {
      const answer = await run(chat, `local-${randomUUID()}`, message, AbortSignal.timeout(60000));
      if (answer) await send(answer);
    } catch (error) {
      output.write(`\nRivalText: ${clean(userMessage(error, 'I could not verify that request. Check your local settings and try again.'), 300)}\n`);
    }
    if (interactive) output.write('\nYou: ');
  }
} finally {
  rl.close();
  db.close();
}
