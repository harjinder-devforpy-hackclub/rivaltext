import { loadConfigOrExit } from './config';
import { Store } from './db';
import { Monid } from './monid';
import { monitor } from './tools/monitor';
import { userMessage } from './utils/errors';

const action = process.argv[2] === 'pause' ? 'pause' : 'release';
const c = loadConfigOrExit();
let db: Store;
try {
  db = new Store(c.DB_PATH);
} catch (error) {
  console.error(userMessage(error, 'Cannot open local database. Check DB_PATH in .env and folder permissions.'));
  process.exit(1);
}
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
        console.error(`Could not ${action} ${watch.domain}: ${userMessage(error, 'Request failed. Try again.')}`);
        process.exitCode = 1;
      }
    }
  }
} finally {
  db.close();
}
