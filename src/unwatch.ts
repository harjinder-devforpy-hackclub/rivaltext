import { loadConfigOrExit } from './config';
import { Store } from './db';
import { Monid } from './monid';
import { monitor } from './tools/monitor';

const action = process.argv[2] === 'pause' ? 'pause' : 'release';
const c = loadConfigOrExit();
const db = new Store(c.DB_PATH);
const api = new Monid(false, true);
try {
  const watches = db.allWatches();
  if (!watches.length) {
    console.log('No watches to pause or release.');
  } else {
    for (const watch of watches) {
      try {
        console.log(await monitor(api, db, watch.chat, watch.domain, action, c.PUBLIC_URL, AbortSignal.timeout(20000)));
      } catch (error) {
        console.error(`Could not ${action} ${watch.domain}: ${error instanceof Error ? error.message : 'request failed'}`);
        process.exitCode = 1;
      }
    }
  }
} finally {
  db.close();
}
