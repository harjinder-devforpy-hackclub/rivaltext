import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Watch = {
  id: string;
  chat: string;
  domain: string;
  goal: string;
  status: 'active' | 'paused' | 'released';
  last_check_id: string | null;
  alert_error: string | null;
};
export type Snapshot = { domain: string; card: string; cost_micro_usd: number | null; created: string; facts: string | null };
export type TelemetryRow = {
  id: number;
  chat: string;
  turn_id: string | null;
  kind: 'turn' | 'tool';
  tool: string;
  domain: string | null;
  latency_ms: number;
  cost_micro_usd: number;
  status: string;
  platform: string | null;
  endpoint: string | null;
  message: string | null;
  http_status: number | null;
  created: string;
};

export class Store {
  private readonly db: Database;

  constructor(path: string) {
    let db: Database | undefined;
    try {
      const dir = dirname(path);
      if (path !== ':memory:' && dir && dir !== '.' && dir !== '') mkdirSync(dir, { recursive: true });
      db = new Database(path, { create: true, strict: true });
      db.exec(`
        PRAGMA busy_timeout=5000;
        PRAGMA journal_mode=WAL;
        PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS users(
          chat TEXT PRIMARY KEY, focus TEXT, alerts INTEGER NOT NULL DEFAULT 0,
          stopped INTEGER NOT NULL DEFAULT 0, opt_time INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES users(chat));
        CREATE TABLE IF NOT EXISTS snapshots(
          id INTEGER PRIMARY KEY, chat TEXT NOT NULL REFERENCES users(chat), domain TEXT NOT NULL,
          card TEXT NOT NULL, cost_micro_usd INTEGER, receipts TEXT NOT NULL, facts TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS recent ON snapshots(chat,id DESC);
        CREATE TABLE IF NOT EXISTS monitors(
          id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES users(chat), domain TEXT NOT NULL,
          goal TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', last_check_id TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS watch_once ON monitors(chat,domain) WHERE status='active';
        CREATE TABLE IF NOT EXISTS deliveries(
          monitor TEXT NOT NULL REFERENCES monitors(id), check_id TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(monitor,check_id)
        );
        CREATE TABLE IF NOT EXISTS history(
          id INTEGER PRIMARY KEY, chat TEXT NOT NULL REFERENCES users(chat), role TEXT NOT NULL,
          content TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS history_chat ON history(chat,id DESC);
        CREATE TABLE IF NOT EXISTS artifacts(
          id INTEGER PRIMARY KEY, chat TEXT NOT NULL REFERENCES users(chat), domain TEXT NOT NULL,
          kind TEXT NOT NULL, payload TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS artifact_domain ON artifacts(domain,kind,id DESC);
        CREATE TABLE IF NOT EXISTS changes(
          id INTEGER PRIMARY KEY, domain TEXT NOT NULL, monitor_id TEXT, check_id TEXT,
          reason TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(monitor_id,check_id)
        );
        CREATE INDEX IF NOT EXISTS changes_domain ON changes(domain,id DESC);
        CREATE TABLE IF NOT EXISTS telemetry(
          id INTEGER PRIMARY KEY, chat TEXT NOT NULL, turn_id TEXT, kind TEXT NOT NULL DEFAULT 'tool',
          tool TEXT NOT NULL, domain TEXT, latency_ms INTEGER NOT NULL DEFAULT 0,
          cost_micro_usd INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'ok',
          platform TEXT, endpoint TEXT, message TEXT, http_status INTEGER,
          created TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS telemetry_recent ON telemetry(id DESC);
      `);
      const columns = db.query<{ name: string }, []>('PRAGMA table_info(snapshots)').all();
      if (!columns.some(column => column.name === 'facts')) db.run('ALTER TABLE snapshots ADD COLUMN facts TEXT');
      const telemetryColumns = db.query<{ name: string }, []>('PRAGMA table_info(telemetry)').all();
      if (!telemetryColumns.some(column => column.name === 'platform')) db.run('ALTER TABLE telemetry ADD COLUMN platform TEXT');
      if (!telemetryColumns.some(column => column.name === 'endpoint')) db.run('ALTER TABLE telemetry ADD COLUMN endpoint TEXT');
      if (!telemetryColumns.some(column => column.name === 'message')) db.run('ALTER TABLE telemetry ADD COLUMN message TEXT');
      if (!telemetryColumns.some(column => column.name === 'http_status')) db.run('ALTER TABLE telemetry ADD COLUMN http_status INTEGER');
      const monitorColumns = db.query<{ name: string }, []>('PRAGMA table_info(monitors)').all();
      if (!monitorColumns.some(column => column.name === 'alert_error')) db.run('ALTER TABLE monitors ADD COLUMN alert_error TEXT');
    } catch {
      try { db?.close(); } catch { /* already closed */ }
      throw Error('Cannot open local database. Check DB_PATH in .env and folder permissions.');
    }
    this.db = db!;
  }

  close() { this.db.close(); }

  // Clears the dashboard feed, the agent's chat memory and all saved copies (reports, artifacts, changes).
  // Watches (monitors) and users stay, so active watches keep running.
  clearDashboardData() {
    this.db.run('DELETE FROM telemetry');
    this.db.run('DELETE FROM turns');
    this.db.run('DELETE FROM history');
    this.db.run('DELETE FROM snapshots');
    this.db.run('DELETE FROM artifacts');
    this.db.run('DELETE FROM changes');
  }

  opt(chat: string, stop: boolean, time: number) {
    if (!Number.isFinite(time)) throw Error('Invalid opt status time');
    this.db.run(`INSERT INTO users(chat,stopped,opt_time) VALUES(?,?,?)
      ON CONFLICT(chat) DO UPDATE SET stopped=excluded.stopped,opt_time=excluded.opt_time
      WHERE excluded.opt_time>users.opt_time OR (excluded.opt_time=users.opt_time AND excluded.stopped=1)`,
      [chat, Number(stop), time]);
  }

  newTurn(chat: string, turn: string): boolean {
    return this.db.transaction(() => {
      this.db.run('INSERT OR IGNORE INTO users(chat) VALUES(?)', [chat]);
      return this.db.run('INSERT OR IGNORE INTO turns VALUES(?,?)', [turn, chat]).changes === 1;
    }).immediate();
  }

  begin(chat: string, turn: string): boolean {
    return this.db.transaction(() => {
      this.db.run('INSERT OR IGNORE INTO users(chat) VALUES(?)', [chat]);
      if (!this.db.run('INSERT OR IGNORE INTO turns VALUES(?,?)', [turn, chat]).changes) return false;
      return this.db.run('UPDATE users SET alerts=0 WHERE chat=? AND stopped=0', [chat]).changes === 1;
    }).immediate();
  }

  focus(chat: string, text: string) {
    this.db.run('UPDATE users SET focus=? WHERE chat=?', [text, chat]);
  }

  profile(chat: string) {
    return this.db.query<{focus: string | null}, [string]>('SELECT focus FROM users WHERE chat=?').get(chat)?.focus;
  }

  addMessage(chat: string, role: 'user' | 'assistant', content: string) {
    this.db.transaction(() => {
      this.db.run('INSERT INTO history(chat,role,content) VALUES(?,?,?)', [chat, role, content.slice(0, 4000)]);
      this.db.run('DELETE FROM history WHERE chat=? AND id NOT IN (SELECT id FROM history WHERE chat=? ORDER BY id DESC LIMIT 30)', [chat, chat]);
    }).immediate();
  }

  history(chat: string, limit = 10) {
    const rows = this.db.query<{ role: 'user' | 'assistant'; content: string }, [string, number]>(
      'SELECT role,content FROM history WHERE chat=? ORDER BY id DESC LIMIT ?'
    ).all(chat, limit);
    return rows.reverse();
  }

  snapshots(chat: string, limit = 5) {
    return this.db.query<Snapshot, [string, number]>(
      'SELECT domain,card,cost_micro_usd,created,facts FROM snapshots WHERE chat=? ORDER BY id DESC LIMIT ?'
    ).all(chat, limit);
  }

  save(chat: string, domain: string, card: string, cost: number | null, receipts: unknown, facts: unknown = null) {
    this.db.run('INSERT INTO snapshots(chat,domain,card,cost_micro_usd,receipts,facts) VALUES(?,?,?,?,?,?)',
      [chat, domain, card, cost, JSON.stringify(receipts), facts == null ? null : JSON.stringify(facts)]);
  }

  latest(chat: string, domain?: string) {
    return this.db.query<Snapshot, [string, string | null, string | null]>(
      `SELECT domain,card,cost_micro_usd,created,facts FROM snapshots
       WHERE chat=? AND (? IS NULL OR domain=?) ORDER BY id DESC LIMIT 1`
    ).get(chat, domain ?? null, domain ?? null);
  }

  latestAny(domain: string) {
    return this.db.query<Snapshot, [string]>(
      'SELECT domain,card,cost_micro_usd,created,facts FROM snapshots WHERE domain=? ORDER BY id DESC LIMIT 1'
    ).get(domain);
  }

  latestPerDomain() {
    return this.db.query<Snapshot, []>(
      `SELECT s.domain,s.card,s.cost_micro_usd,s.created,s.facts FROM snapshots s
       JOIN (SELECT domain, MAX(id) AS id FROM snapshots GROUP BY domain) latest ON latest.id=s.id
       ORDER BY s.id DESC`
    ).all();
  }

  spendForChat(chat: string) {
    return this.db.query<{ total: number | null }, [string]>(
      'SELECT COALESCE(SUM(cost_micro_usd),0) AS total FROM snapshots WHERE chat=? AND cost_micro_usd IS NOT NULL'
    ).get(chat)?.total ?? 0;
  }

  totalSpendMicroUsd() {
    return this.db.query<{ total: number | null }, []>(
      'SELECT COALESCE(SUM(cost_micro_usd),0) AS total FROM snapshots WHERE cost_micro_usd IS NOT NULL'
    ).get()?.total ?? 0;
  }

  recordTelemetry(event: { chat: string; turnId?: string | null; kind: 'turn' | 'tool'; tool: string; domain?: string | null; latencyMs: number; costMicroUsd: number; status?: string; platform?: string | null; endpoint?: string | null; message?: string | null; httpStatus?: number | null }) {
    this.db.run(
      'INSERT INTO telemetry(chat,turn_id,kind,tool,domain,latency_ms,cost_micro_usd,status,platform,endpoint,message,http_status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      [event.chat, event.turnId ?? null, event.kind, event.tool.slice(0, 80), event.domain?.slice(0, 120) ?? null,
        Math.max(0, Math.round(event.latencyMs)), Math.max(0, Math.round(event.costMicroUsd)), (event.status ?? 'ok').slice(0, 20),
        event.platform?.slice(0, 80) ?? null, event.endpoint?.slice(0, 160) ?? null, event.message?.slice(0, 500) ?? null, event.httpStatus ?? null]
    );
  }

  startTurn(event: { chat: string; turnId: string; message: string; channel?: string; domain?: string | null }) {
    const result = this.db.run(
      'INSERT INTO telemetry(chat,turn_id,kind,tool,platform,endpoint,message,domain,status) VALUES(?,?,?,?,?,?,?,?,?)',
      [event.chat, event.turnId, 'turn', 'turn', event.channel ?? 'Keiki', 'inbound', event.message.slice(0, 500), event.domain?.slice(0, 120) ?? null, 'running']
    );
    return Number(result.lastInsertRowid);
  }

  startRequest(event: { chat: string; turnId?: string | null; tool: string; platform: string; endpoint: string; domain?: string | null }) {
    const result = this.db.run(
      'INSERT INTO telemetry(chat,turn_id,kind,tool,platform,endpoint,domain,status) VALUES(?,?,?,?,?,?,?,?)',
      [event.chat, event.turnId ?? null, 'tool', event.tool.slice(0, 80), event.platform.slice(0, 80), event.endpoint.slice(0, 160), event.domain?.slice(0, 120) ?? null, 'running']
    );
    const id = Number(result.lastInsertRowid);
    if (event.turnId && event.domain) {
      this.db.run("UPDATE telemetry SET domain=? WHERE turn_id=? AND kind='turn' AND (domain IS NULL OR domain='')", [event.domain.slice(0, 120), event.turnId]);
    }
    return id;
  }

  finishTelemetry(id: number, update: { status: string; latencyMs: number; costMicroUsd: number; httpStatus?: number | null }) {
    this.db.run(
      'UPDATE telemetry SET status=?, latency_ms=?, cost_micro_usd=?, http_status=COALESCE(?,http_status) WHERE id=?',
      [update.status.slice(0, 20), Math.max(0, Math.round(update.latencyMs)), Math.max(0, Math.round(update.costMicroUsd)), update.httpStatus ?? null, id]
    );
  }

  finishTurn(id: number, update: { status: string; latencyMs: number; costMicroUsd: number; domain?: string | null }) {
    this.finishTelemetry(id, update);
    if (update.domain) {
      this.db.run("UPDATE telemetry SET domain=? WHERE id=? AND (domain IS NULL OR domain='')", [update.domain.slice(0, 120), id]);
    }
  }

  freeCachedCalls() {
    return this.db.query<{ count: number }, []>(
      "SELECT COUNT(*) AS count FROM telemetry WHERE kind='tool' AND cost_micro_usd=0 AND status NOT IN ('error')"
    ).get()?.count ?? 0;
  }

  recentTelemetry(limit = 80) {
    return this.db.query<TelemetryRow, [number]>(
      'SELECT id,chat,turn_id,kind,tool,domain,latency_ms,cost_micro_usd,status,platform,endpoint,message,http_status,created FROM telemetry ORDER BY id DESC LIMIT ?'
    ).all(limit);
  }

  saveArtifact(chat: string, domain: string, kind: string, payload: unknown) {
    this.db.run('INSERT INTO artifacts(chat,domain,kind,payload) VALUES(?,?,?,?)', [chat, domain, kind, JSON.stringify(payload)]);
  }

  latestArtifact(domain: string, kind: string) {
    return this.db.query<{ payload: string; created: string }, [string, string]>(
      'SELECT payload,created FROM artifacts WHERE domain=? AND kind=? ORDER BY id DESC LIMIT 1'
    ).get(domain, kind);
  }

  recordChange(domain: string, monitorId: string, checkId: string, reason: string) {
    this.db.run('INSERT OR IGNORE INTO changes(domain,monitor_id,check_id,reason) VALUES(?,?,?,?)', [domain, monitorId, checkId, reason]);
  }

  changes(domain: string, limit = 10) {
    return this.db.query<{ domain: string; reason: string; created: string }, [string, number]>(
      'SELECT domain,reason,created FROM changes WHERE domain=? ORDER BY id DESC LIMIT ?'
    ).all(domain, limit);
  }

  recentChanges(chat: string, limit = 5) {
    return this.db.query<{ domain: string; reason: string; created: string }, [string, number]>(
      `SELECT c.domain,c.reason,c.created FROM changes c
       WHERE c.domain IN (SELECT domain FROM monitors WHERE chat=?)
       ORDER BY c.id DESC LIMIT ?`
    ).all(chat, limit);
  }

  watch(chat: string, id: string, domain: string, goal: string) {
    this.db.run('INSERT INTO monitors(chat,id,domain,goal) VALUES(?,?,?,?)', [chat,id,domain,goal]);
  }

  list(chat: string) {
    return this.db.query<Watch, [string]>("SELECT * FROM monitors WHERE chat=? AND status!='released' ORDER BY rowid DESC").all(chat);
  }

  allWatches() {
    return this.db.query<Watch, []>("SELECT * FROM monitors WHERE status!='released' ORDER BY rowid DESC").all();
  }

  active(id: string) {
    return this.db.query<Watch, [string]>("SELECT * FROM monitors WHERE id=? AND status='active'").get(id);
  }

  change(chat: string, id: string, status: 'paused' | 'released') {
    return this.db.run("UPDATE monitors SET status=? WHERE chat=? AND id=? AND status!='released'", [status,chat,id]).changes === 1;
  }

  seen(id: string, check: string): boolean {
    return !!this.db.query('SELECT 1 FROM deliveries WHERE monitor=? AND check_id=?').get(id,check);
  }

  // Reserve before sending. A failed push can release its claim, then the
  // webhook retry uses the same idempotency key. A delivered check never resends.
  claim(id: string, check: string): boolean {
    return this.db.transaction(() => {
      const watch = this.active(id);
      if (!watch || watch.last_check_id === check || this.seen(id,check)) return false;
      const reserved = this.db.run(
        'UPDATE users SET alerts=alerts+1 WHERE chat=? AND alerts<2 AND stopped=0', [watch.chat]
      );
      if (reserved.changes !== 1) return false;
      this.db.run('INSERT INTO deliveries(monitor,check_id) VALUES(?,?)', [id,check]);
      return true;
    }).immediate();
  }

  release(id: string, check: string) {
    this.db.transaction(() => {
      const row = this.db.query<{sent:number}, [string,string]>('SELECT sent FROM deliveries WHERE monitor=? AND check_id=?').get(id,check);
      if (!row || row.sent === 1) return;
      const watch = this.db.query<{chat:string}, [string]>('SELECT chat FROM monitors WHERE id=?').get(id);
      if (this.db.run('DELETE FROM deliveries WHERE monitor=? AND check_id=? AND sent=0', [id,check]).changes === 1 && watch) {
        this.db.run('UPDATE users SET alerts=MAX(alerts-1,0) WHERE chat=?', [watch.chat]);
      }
    }).immediate();
  }

  delivered(id: string, check: string) {
    this.db.transaction(() => {
      const result = this.db.run('UPDATE deliveries SET sent=1 WHERE monitor=? AND check_id=? AND sent=0', [id,check]);
      if (result.changes === 1) this.db.run('UPDATE monitors SET last_check_id=?, alert_error=NULL WHERE id=?', [check,id]);
    }).immediate();
  }

  // Keeps the reason an alert could not be sent, so the dashboard can show it.
  alertFailed(id: string, message: string) {
    this.db.run('UPDATE monitors SET alert_error=? WHERE id=?', [message.slice(0, 200), id]);
  }
}
