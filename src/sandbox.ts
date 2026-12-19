import { loadConfigOrExit } from './config';
import { Store } from './db';
import { Monid } from './monid';
import { createAgentLoop } from './server';
import { pingKeiki, pollKeiki } from './keiki-poller';
import { redact } from './utils/logger';

async function main() {
  const c = loadConfigOrExit();
  const key = c.KEIKI_API_KEY;
  if (!key) {
    console.error('Missing KEIKI_API_KEY.\nSet KEIKI_API_KEY in .env to connect to Keiki.');
    process.exit(1);
  }
  try { await pingKeiki(key); }
  catch (error) { console.error(redact(error instanceof Error ? error.message : 'Keiki ping failed')); process.exit(1); }
  const db = new Store(c.DB_PATH);
  const run = createAgentLoop(c, db, new Monid(c.ALLOW_PAID_RUNS, c.ALLOW_MONITORS));
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  try {
    const result = await pollKeiki(key, run, stop.signal);
    if (result === 'auth') process.exitCode = 1;
  } finally {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
    db.close();
  }
}

if (import.meta.main) main().catch(error => {
  console.error(`Keiki connection stopped: ${redact(error instanceof Error ? error.message : 'connection error')}`);
  process.exitCode = 1;
});
