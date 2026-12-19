import type { Store, Snapshot, TelemetryRow } from './db';
import { escapeHtml } from './report-page';
import { snapshotFacts, snapshotSummary } from './tools/intel';
import { redact } from './utils/logger';
import { vulnerabilityFor } from './tools/vulnerability';

const SAAS_MONTHLY_USD = 778;

function formatMicroUsd(micro: number) {
  return `$${(Math.max(0, micro) / 1_000_000).toFixed(6)}`;
}

function formatUsd4(micro: number) {
  return `$${(Math.max(0, micro) / 1_000_000).toFixed(4)}`;
}

function formatPercent(value: number) {
  return `${(Math.round(value * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '')}%`;
}

function priceTag(costMicroUsd: number, platform: string | null | undefined) {
  const cost = Math.max(0, costMicroUsd);
  if (cost > 0) return formatUsd4(cost);
  return (platform ?? '').toLowerCase().includes('sqlite') ? '$0.00 CACHE' : '$0.00 FREE';
}

function reportableDomain(domain: string | null | undefined): string | null {
  const value = (domain ?? '').trim();
  if (!value || value.length > 120 || /\s/.test(value)) return null;
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value) ? value : null;
}

function statsFor(db?: Store) {
  const totalSpendMicroUsd = db?.totalSpendMicroUsd() ?? 0;
  const competitors = db?.latestPerDomain() ?? [];
  const watches = db?.allWatches() ?? [];
  const activeWatches = watches.filter(watch => watch.status === 'active').length;
  const freeCachedCalls = db?.freeCachedCalls() ?? 0;
  const savedPercent = Math.max(0, Math.min(100, ((SAAS_MONTHLY_USD - totalSpendMicroUsd / 1_000_000) / SAAS_MONTHLY_USD) * 100));
  return {
    total_spend_micro_usd: totalSpendMicroUsd,
    total_spend_usd: formatMicroUsd(totalSpendMicroUsd),
    total_spend_display: formatUsd4(totalSpendMicroUsd),
    free_cached_calls: freeCachedCalls,
    total_saas_replaced_monthly_usd: SAAS_MONTHLY_USD,
    competitors_tracked: competitors.length,
    active_pricing_watches: activeWatches,
    total_cost_saved_percent: formatPercent(savedPercent),
    total_cost_saved_percent_value: Number(savedPercent.toFixed(3)),
  };
}

function oneLineSummary(snapshot: Snapshot) {
  const stored = snapshotSummary(snapshot);
  if (stored) return stored;
  const lines = snapshot.card.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const intro = lines.find(line => /^What it is:/i.test(line));
  if (intro) return intro.replace(/^What it is:\s*/i, '');
  return lines.find(line => line.startsWith('• ')) ?? 'No summary saved yet.';
}

type RequestTrace = {
  id: number;
  tool: string;
  platform: string;
  endpoint: string;
  domain: string;
  status: string;
  http_status: number | null;
  latency_ms: number;
  cost_micro_usd: number;
  price_tag: string;
  free: boolean;
  created: string;
};

type TurnTrace = {
  id: number;
  turn_id: string;
  message: string;
  channel: string;
  status: string;
  created: string;
  latency_ms: number;
  cost_micro_usd: number;
  cost_usd: string;
  domain: string;
  report_path: string;
  csv_path: string;
  vulnerability: { score: number; label: string } | null;
  requests: RequestTrace[];
};

function vulnerabilityForDomain(db: Store | undefined, domain: string | null) {
  if (!db || !domain) return null;
  try {
    const snapshot = db.latestAny(domain);
    if (!snapshot) return null;
    const value = vulnerabilityFor(snapshotFacts(snapshot));
    return { score: value.score, label: escapeHtml(redact(value.label)) };
  } catch {
    return null;
  }
}

function escapeTelemetry(value: string | null | undefined) {
  return escapeHtml(redact(value ?? ''));
}

function requestTrace(row: TelemetryRow): RequestTrace {
  const platform = escapeTelemetry(row.platform ?? (row.kind === 'turn' ? 'Keiki' : 'Tool'));
  const endpoint = escapeTelemetry(row.endpoint ?? row.tool);
  return {
    id: row.id,
    tool: escapeTelemetry(row.tool),
    platform,
    endpoint,
    domain: escapeTelemetry(row.domain ?? ''),
    status: escapeTelemetry(row.status),
    http_status: row.http_status,
    latency_ms: row.latency_ms,
    cost_micro_usd: row.cost_micro_usd,
    price_tag: escapeHtml(priceTag(row.cost_micro_usd, row.platform)),
    free: row.cost_micro_usd === 0,
    created: escapeTelemetry(row.created),
  };
}

function buildTurns(db?: Store): TurnTrace[] {
  const rows = db?.recentTelemetry(240) ?? [];
  const chronological = rows.slice().reverse();
  const groups = new Map<string, { turnRow: TelemetryRow | null; requests: TelemetryRow[] }>();
  for (const row of chronological) {
    const key = row.turn_id || `orphan-${row.id}`;
    let group = groups.get(key);
    if (!group) {
      group = { turnRow: null, requests: [] };
      groups.set(key, group);
    }
    if (row.kind === 'turn') group.turnRow = row;
    else if (group.turnRow || row.turn_id) group.requests.push(row);
  }
  const turns: TurnTrace[] = [];
  for (const group of groups.values()) {
    const turnRow = group.turnRow;
    if (!turnRow) continue;
    const requests = group.requests.slice().sort((a, b) => a.id - b.id);
    const rawDomain = turnRow.domain ?? requests.find(item => item.domain)?.domain ?? null;
    const validDomain = reportableDomain(rawDomain);
    const vulnerability = validDomain ? vulnerabilityForDomain(db, validDomain) : null;
    const reportable = validDomain && db?.latestAny(validDomain) ? validDomain : null;
    const requestCost = requests.reduce((sum, item) => sum + Math.max(0, item.cost_micro_usd), 0);
    const costMicroUsd = Math.max(Math.max(0, turnRow.cost_micro_usd), requestCost);
    const status = turnRow.status === 'running' ? 'running' : turnRow.status === 'error' ? 'error' : 'completed';
    turns.push({
      id: turnRow.id,
      turn_id: escapeTelemetry(turnRow.turn_id ?? ''),
      message: escapeTelemetry(turnRow.message ?? ''),
      channel: escapeTelemetry(turnRow.platform ?? 'Keiki'),
      status,
      created: escapeTelemetry(turnRow.created),
      latency_ms: Math.max(0, turnRow.latency_ms),
      cost_micro_usd: costMicroUsd,
      cost_usd: formatUsd4(costMicroUsd),
      domain: escapeTelemetry(rawDomain ?? ''),
      report_path: reportable ? escapeHtml(`/report/${encodeURIComponent(reportable)}`) : '',
      csv_path: reportable ? escapeHtml(`/report/${encodeURIComponent(reportable)}.csv`) : '',
      vulnerability,
      requests: requests.map(requestTrace),
    });
  }
  return turns.sort((a, b) => b.id - a.id).slice(0, 20);
}

function eventTrace(row: TelemetryRow) {
  return {
    id: row.id,
    kind: escapeTelemetry(row.kind),
    tool: escapeTelemetry(row.tool),
    platform: escapeTelemetry(row.platform ?? ''),
    endpoint: escapeTelemetry(row.endpoint ?? ''),
    message: escapeTelemetry(row.message ?? ''),
    domain: escapeTelemetry(row.domain ?? ''),
    latency_ms: row.latency_ms,
    cost_micro_usd: row.cost_micro_usd,
    cost_usd: escapeHtml(formatMicroUsd(row.cost_micro_usd)),
    price_tag: escapeHtml(priceTag(row.cost_micro_usd, row.platform)),
    status: escapeTelemetry(row.status),
    http_status: row.http_status,
    created: escapeTelemetry(row.created),
  };
}

export function telemetryResponse(db?: Store) {
  const stats = statsFor(db);
  const rows = db?.recentTelemetry(20) ?? [];
  const events = rows.map(eventTrace);
  const turns = buildTurns(db);
  return new Response(JSON.stringify({ ok: true, generated_at: new Date().toISOString(), stats, telemetry: events, events, turns }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function logoSymbol(id: string, paths: string, extra = '') {
  return `<symbol id="icon-${id}" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"${extra}>${paths}</g></symbol>`;
}

const sprite = `<svg aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">${[
  logoSymbol('firecrawl', '<path d="M12.2 3.2c1.7 2.7 4.8 4.4 4.8 8.4a5 5 0 0 1-10 0c0-1.8.7-3 1.8-4.1 0 1.8.9 2.9 1.8 3.2-.2-2.8-.3-5 1.6-7.5Z"/><path d="M12 20.5a2.7 2.7 0 0 0 2.6-2.8c0-1.5-1.1-2.3-2.6-3.8-1.5 1.5-2.6 2.3-2.6 3.8A2.7 2.7 0 0 0 12 20.5Z"/>'),
  logoSymbol('ahrefs', '<path d="M5 19V10"/><path d="M12 19V5"/><path d="M19 19v-6"/><circle cx="5" cy="7.5" r="1.5"/><circle cx="19" cy="10.5" r="1.5"/>'),
  logoSymbol('meta', '<path d="M4 12.5C4 9.5 5.8 7 8 7c3 0 5.1 10 8 10 2.2 0 4-2.5 4-5.5S18.2 6 16 6c-3 0-5.1 10-8 10-2.2 0-4-1.5-4-3.5Z"/>'),
  logoSymbol('reddit', '<circle cx="12" cy="13" r="6"/><path d="M12 7V4"/><path d="m12 4-2.2-1"/><path d="m12 4 2.2-1"/><circle cx="9.5" cy="12.5" r=".8" fill="currentColor" stroke="none"/><circle cx="14.5" cy="12.5" r=".8" fill="currentColor" stroke="none"/><path d="M9.5 15.2c1.5 1.2 3.5 1.2 5 0"/>'),
  logoSymbol('linkedin', '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 10.5V16"/><path d="M8 7.8v.1"/><path d="M12 16v-3.2a2 2 0 0 1 4 0V16"/><path d="M12 16v-5.5"/>'),
  logoSymbol('tiktok', '<path d="M14 4v10.2a4 4 0 1 1-3.2-3.9"/><path d="M14 4c.9 2.2 2.6 3.4 5 3.5"/>'),
  logoSymbol('youtube', '<rect x="3.5" y="6" width="17" height="12" rx="4"/><path d="m10.3 9.2 4.5 2.8-4.5 2.8V9.2Z" fill="currentColor" stroke="none"/>'),
  logoSymbol('search', '<circle cx="10.8" cy="10.8" r="6.2"/><path d="m15.5 15.5 4.2 4.2"/>'),
  logoSymbol('llm', '<rect x="6" y="6" width="12" height="12" rx="2.5"/><path d="M9 3.8v2.2M15 3.8v2.2M9 18v2.2M15 18v2.2M3.8 9H6M3.8 15H6M18 9h2.2M18 15h2.2"/><path d="M9.5 12h5M12 9.5v5"/>'),
  logoSymbol('sqlite', '<ellipse cx="12" cy="6" rx="7" ry="2.8"/><path d="M5 6v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6"/><path d="M5 12v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-6"/>'),
  logoSymbol('keiki', '<path d="M5.5 6.5h13a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7.8L7 20v-2.5h-1.5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z"/><path d="M8.5 11h7M8.5 14h4.5"/>'),
].join('')}</svg>`;

function logoKey(platform: string) {
  const value = platform.toLowerCase();
  if (value.includes('firecrawl')) return 'firecrawl';
  if (value.includes('ahrefs')) return 'ahrefs';
  if (value.includes('meta')) return 'meta';
  if (value.includes('reddit')) return 'reddit';
  if (value.includes('linkedin')) return 'linkedin';
  if (value.includes('tiktok')) return 'tiktok';
  if (value.includes('youtube')) return 'youtube';
  if (value.includes('sqlite')) return 'sqlite';
  if (value.includes('llm')) return 'llm';
  if (value.includes('keiki')) return 'keiki';
  if (value.includes('search') || value.includes('exa') || value.includes('tinyfish')) return 'search';
  return 'search';
}

function logoSvgHtml(platform: string) {
  return `<svg class="logo" aria-hidden="true"><use href="#icon-${logoKey(platform)}"></use></svg>`;
}

function requestRowHtml(request: RequestTrace) {
  const statusHtml = request.status === 'running'
    ? '<span class="req-status running">running…</span>'
    : request.status === 'error'
      ? `<span class="err-pill">error</span>${request.latency_ms ? `<span class="req-latency"> · ${request.latency_ms}ms</span>` : ''}`
      : `<span class="req-status">${request.http_status ?? 200} · ${request.latency_ms}ms</span>`;
  return `<div class="request-row" data-request-id="${request.id}" data-key="${request.status}|${request.latency_ms}|${request.http_status}|${request.price_tag}"><span class="req-logo">${logoSvgHtml(request.platform)}</span><div class="req-label"><span class="req-platform">${request.platform}</span>${request.endpoint ? `<span class="req-dot"> · </span><span class="req-endpoint">${request.endpoint}</span>` : ''}</div><div class="req-meta">${statusHtml}</div><span class="price${request.cost_micro_usd === 0 ? ' free' : ''}">${request.price_tag}</span></div>`;
}

function turnCardHtml(turn: TurnTrace) {
  const channelLabel = turn.channel === 'Keiki' ? 'iMessage · Keiki' : turn.channel;
  const statusLabel = turn.status === 'running' ? 'Running' : turn.status === 'error' ? 'Error' : 'Completed ✓';
  const statusClass = turn.status === 'running' ? 'running' : turn.status === 'error' ? 'error' : 'completed';
  const badge = turn.status === 'running'
    ? `<span class="turn-badge running"><span class="badge-dot"></span>${statusLabel}</span>`
    : `<span class="turn-badge ${statusClass}">${statusLabel}</span>`;
  const requests = turn.requests.length
    ? turn.requests.map(requestRowHtml).join('')
    : `<div class="trace-empty">${turn.status === 'running' ? 'Waiting for the first API call…' : 'No API calls recorded.'}</div>`;
  const vulnerability = turn.vulnerability
    ? `<span class="receipt-item">Vulnerability: <b class="tabular">${turn.vulnerability.score}/100</b></span>`
    : '';
  const links = `${turn.report_path ? `<a class="receipt-link" href="${turn.report_path}">Open Report →</a>` : ''}${turn.csv_path ? `<a class="receipt-link" href="${turn.csv_path}">CSV</a>` : ''}`;
  return `<article class="turn-card" data-turn-id="${turn.id}" data-status="${turn.status}"><div class="turn-head"><span class="bubble-icon">${logoSvgHtml('Keiki')}</span><div class="turn-title"><div class="turn-kicker"><span class="inbound-label">INBOUND</span><span class="channel-tag">${channelLabel}</span><span class="turn-time">${turn.created}</span></div><div class="turn-message">${turn.message || '(no message)'}</div></div>${badge}</div><div class="trace-list">${requests}</div><div class="receipt-strip"><span class="receipt-item">Turn Total: <b class="tabular turn-total">${turn.cost_usd}</b></span>${vulnerability}${links}</div></article>`;
}

function scoreClass(score: number) {
  return score >= 70 ? 'coral' : score >= 45 ? 'blue' : 'emerald';
}

const style = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');
:root{color-scheme:light;--bg:#FAFAFA;--card:#FFFFFF;--line:#E5E7EB;--line-soft:#F3F4F6;--ink:#111827;--secondary:#6B7280;--muted:#9CA3AF;--pill:#F3F4F6;--footer:#F9FAFB;--blue:#2563EB;--blue-wash:#DBEAFE;--green:#059669;--green-wash:#D1FAE5;--orange:#EA580C;--orange-wash:#FFEDD5;--shadow:0 1px 2px rgba(17,24,39,.04)}
*{box-sizing:border-box}
html{background:var(--bg)}
body{margin:0;background:var(--bg);color:var(--ink);font-family:Inter,-apple-system,BlinkMacSystemFont,sans-serif;font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;min-height:100vh}
a{color:inherit}
button{font-family:inherit}
.tabular,.mono{font-variant-numeric:tabular-nums}
h1,h2,h3{letter-spacing:-.025em;font-weight:600;margin:0}
.topstrip{background:var(--card);border-bottom:1px solid var(--line)}
.strip-inner{max-width:1240px;margin:0 auto;padding:14px 24px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 22px}
.strip-left{display:flex;flex-wrap:wrap;align-items:center;gap:10px 12px}
.wordmark{font-size:17px;font-weight:700;letter-spacing:-.025em;text-decoration:none;color:var(--ink)}
.live-pill{display:inline-flex;align-items:center;gap:7px;border-radius:999px;padding:5px 10px;font-size:11.5px;font-weight:500;color:var(--green);background:var(--green-wash)}
.live-dot{width:7px;height:7px;border-radius:50%;background:var(--green);animation:livePulse 2s ease-out infinite}
@keyframes livePulse{0%{box-shadow:0 0 0 0 rgba(5,150,105,.35)}70%{box-shadow:0 0 0 6px rgba(5,150,105,0)}100%{box-shadow:0 0 0 0 rgba(5,150,105,0)}}
.saas-badge{display:inline-flex;align-items:center;border-radius:999px;padding:5px 10px;font-size:11.5px;font-weight:500;color:var(--blue);background:var(--blue-wash)}
.strip-metrics{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;font-size:12px;color:var(--secondary)}
.metric b{font-weight:600;color:var(--ink);font-variant-numeric:tabular-nums}
.metric-sep{color:#D1D5DB}
.shell{max-width:1240px;margin:0 auto;padding:28px 24px 64px}
.layout{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:24px;align-items:start}
@media(max-width:960px){.layout{grid-template-columns:1fr}.sidebar{order:2}}
.layout.solo{grid-template-columns:minmax(0,860px);justify-content:center}
.section-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:8px 16px;margin-bottom:14px}
.section-head h1{font-size:22px;line-height:1.2}
.section-sub{margin:4px 0 0;color:var(--secondary);font-size:12.5px}
.updated{font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.trace-cards{display:flex;flex-direction:column;gap:14px}
.turn-card{background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);overflow:hidden}
.turn-card.enter{animation:inboundIn 350ms cubic-bezier(0.16,1,0.3,1) both}
@keyframes inboundIn{from{opacity:0;transform:translateY(-16px)}to{opacity:1;transform:translateY(0)}}
.request-row.enter{animation:rowIn 350ms cubic-bezier(0.16,1,0.3,1) both}
@keyframes rowIn{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:translateY(0)}}
.turn-card.done{border-color:#34D399;animation:doneGlow 1.6s ease-out}
@keyframes doneGlow{0%{box-shadow:0 0 0 3px rgba(5,150,105,.35)}100%{box-shadow:0 0 0 0 rgba(5,150,105,0)}}
.toast{position:fixed;top:16px;right:16px;z-index:10;background:var(--green);color:#FFFFFF;border-radius:999px;padding:8px 14px;font-size:12.5px;font-weight:500;box-shadow:0 4px 12px rgba(17,24,39,.15);opacity:0;transform:translateY(-8px);transition:opacity .35s ease,transform .35s ease;pointer-events:none}
.toast.show{opacity:1;transform:translateY(0)}
.turn-head{display:flex;align-items:flex-start;gap:12px;padding:18px 20px 14px}
.bubble-icon{flex:0 0 auto;width:34px;height:34px;border-radius:10px;background:var(--blue-wash);color:var(--blue);display:grid;place-items:center}
.bubble-icon .logo{width:19px;height:19px}
.turn-title{min-width:0;flex:1 1 auto}
.turn-kicker{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin-bottom:5px}
.inbound-label{font-size:10px;font-weight:600;letter-spacing:.06em;color:var(--blue)}
.channel-tag{display:inline-flex;align-items:center;border-radius:999px;padding:2px 7px;background:var(--pill);color:var(--secondary);font-size:10.5px;font-weight:500}
.turn-time{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--muted);white-space:nowrap}
.turn-message{font-size:15px;font-weight:500;letter-spacing:-.01em;color:var(--ink);overflow-wrap:anywhere;line-height:1.45}
.turn-badge{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:4px 9px;font-size:11px;font-weight:500;white-space:nowrap}
.turn-badge.running{background:var(--pill);color:var(--ink)}
.turn-badge.completed{background:var(--green-wash);color:var(--green)}
.turn-badge.error{background:var(--orange-wash);color:var(--orange)}
.badge-dot{width:6px;height:6px;border-radius:50%;background:var(--green);animation:badgePulse 1.4s ease-in-out infinite}
@keyframes badgePulse{0%,100%{opacity:1}50%{opacity:.35}}
.trace-list{margin:0 20px;border-top:1px solid var(--line-soft)}
.request-row{display:grid;grid-template-columns:26px minmax(0,1fr) auto auto;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line-soft);min-width:0}
.request-row:last-child{border-bottom:0}
.req-logo{width:26px;height:26px;border-radius:7px;background:var(--footer);border:1px solid var(--line);color:var(--secondary);display:grid;place-items:center}
.logo{width:15px;height:15px;display:block}
.req-label{display:flex;flex-wrap:wrap;align-items:baseline;min-width:0;gap:0 2px;font-size:12.5px}
.req-platform{font-weight:500;color:var(--ink)}
.req-dot{color:var(--muted)}
.req-endpoint{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--secondary);overflow-wrap:anywhere}
.req-meta{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--secondary);font-variant-numeric:tabular-nums;white-space:nowrap}
.req-status.running{color:var(--blue)}
.req-latency{color:var(--secondary)}
.err-pill{display:inline-flex;align-items:center;border-radius:999px;padding:2px 7px;background:var(--orange-wash);color:var(--orange);font-size:10.5px;font-weight:500}
.price{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-variant-numeric:tabular-nums;border-radius:999px;padding:4px 8px;background:var(--pill);color:var(--ink);white-space:nowrap}
.price.free{background:var(--green-wash);color:var(--green)}
.trace-empty{padding:13px 0;font-size:12px;color:var(--muted)}
.receipt-strip{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin-top:14px;padding:11px 20px;background:var(--footer);border-top:1px solid var(--line);font-size:11.5px;color:var(--secondary)}
.receipt-item b{font-weight:600;color:var(--ink)}
.receipt-link{color:var(--blue);text-decoration:none;font-weight:500}
.receipt-link:hover{text-decoration:underline}
.empty-card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:28px 22px;color:var(--secondary);font-size:13px;text-align:center}
.sidebar{background:var(--card);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);padding:18px}
.sidebar-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:4px}
.sidebar h2{font-size:15px}
.small{font-size:11px;color:var(--muted)}
.index-meta{margin:0 0 12px;font-size:10.5px;color:var(--muted);font-variant-numeric:tabular-nums;line-height:1.45}
.index-item{padding:14px 0;border-top:1px solid var(--line-soft)}
.index-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.index-domain{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;font-weight:500;color:var(--ink);overflow-wrap:anywhere}
.watch-badge{display:inline-flex;align-items:center;border-radius:999px;padding:2px 7px;background:var(--pill);color:var(--secondary);font-size:10px;font-weight:500;white-space:nowrap}
.watch-badge.active{background:var(--green-wash);color:var(--green)}
.watch-badge.paused{background:var(--orange-wash);color:var(--orange)}
.index-summary{margin:6px 0 9px;font-size:12px;color:var(--secondary);line-height:1.45;overflow-wrap:anywhere}
.score-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:11px;color:var(--secondary);margin-bottom:5px}
.score-label{font-weight:500;color:var(--ink);font-variant-numeric:tabular-nums}
.score-caption{color:var(--muted);font-size:10px}
.bar{height:5px;border-radius:999px;background:var(--pill);overflow:hidden}
.bar-fill{height:100%;border-radius:999px;min-width:2px}
.bar-fill.emerald{background:var(--green)}
.bar-fill.blue{background:var(--blue)}
.bar-fill.coral{background:var(--orange)}
.index-links{display:flex;flex-wrap:wrap;gap:6px;margin-top:11px}
.pill-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid var(--line);border-radius:999px;background:var(--card);color:var(--ink);padding:6px 11px;font-size:11.5px;font-weight:500;text-decoration:none;cursor:pointer;transition:transform .15s ease,border-color .15s ease,background .15s ease;white-space:nowrap}
.pill-btn:hover{transform:translateY(-1px);border-color:#D1D5DB;text-decoration:none}
.pill-btn.primary{background:var(--blue);border-color:var(--blue);color:#FFFFFF}
.pill-btn.primary:hover{background:#1D4ED8;border-color:#1D4ED8}
.sidebar-foot{margin-top:14px;padding-top:12px;border-top:1px solid var(--line-soft);display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;font-size:11px;color:var(--muted)}
.sidebar-foot a{color:var(--secondary);text-decoration:none}
.sidebar-foot a:hover{color:var(--blue)}
@media(max-width:600px){.strip-inner,.shell{padding-left:16px;padding-right:16px}.turn-head{padding:16px 16px 12px;flex-wrap:wrap}.turn-badge{margin-left:46px}.trace-list{margin:0 16px}.request-row{grid-template-columns:26px minmax(0,1fr) auto;gap:4px 8px}.req-meta{grid-column:2}.price{grid-column:3;grid-row:1 / span 2}.receipt-strip{padding:11px 16px}}
@media print{body{background:#FFFFFF}.topstrip,.sidebar,.updated{display:none}.shell{padding:0}.turn-card{box-shadow:none;border-color:#D1D5DB;break-inside:avoid}}
`;

const script = `
(function(){
  var cards=document.getElementById('trace-cards');
  var updated=document.getElementById('trace-updated');
  var spend=document.getElementById('kpi-spend');
  var free=document.getElementById('kpi-free');
  if(!cards)return;
  var seen=new Set();
  var known={};
  var toastTimer=null;
  var watchBaseline=Number(document.body.getAttribute('data-watches')||0);
  var firstRender=true;
  var NS='http://www.w3.org/2000/svg';
  function unescapeText(s){var t=document.createElement('textarea');t.innerHTML=String(s);return t.value;}
  function el(tag,className,text){
    var node=document.createElement(tag);
    if(className)node.className=className;
    if(text!==undefined)node.textContent=unescapeText(text);
    return node;
  }
  function logoKey(platform){
    var value=String(platform||'').toLowerCase();
    if(value.indexOf('firecrawl')>=0)return 'firecrawl';
    if(value.indexOf('ahrefs')>=0)return 'ahrefs';
    if(value.indexOf('meta')>=0)return 'meta';
    if(value.indexOf('reddit')>=0)return 'reddit';
    if(value.indexOf('linkedin')>=0)return 'linkedin';
    if(value.indexOf('tiktok')>=0)return 'tiktok';
    if(value.indexOf('youtube')>=0)return 'youtube';
    if(value.indexOf('sqlite')>=0)return 'sqlite';
    if(value.indexOf('llm')>=0)return 'llm';
    if(value.indexOf('keiki')>=0)return 'keiki';
    if(value.indexOf('search')>=0||value.indexOf('exa')>=0||value.indexOf('tinyfish')>=0)return 'search';
    return 'search';
  }
  function logoSvg(platform){
    var svg=document.createElementNS(NS,'svg');
    svg.setAttribute('class','logo');
    svg.setAttribute('aria-hidden','true');
    var use=document.createElementNS(NS,'use');
    use.setAttribute('href','#icon-'+logoKey(platform));
    svg.appendChild(use);
    return svg;
  }
  function markFade(node,key){
    if(!firstRender&&key&&!seen.has(key))node.classList.add('enter');
    if(key)seen.add(key);
  }
  function requestRow(req){
    var row=el('div','request-row');
    row.setAttribute('data-request-id',String(req.id));
    row.setAttribute('data-key',reqKey(req));
    markFade(row,'req-'+req.id);
    var icon=el('span','req-logo');
    icon.appendChild(logoSvg(req.platform));
    row.appendChild(icon);
    var label=el('div','req-label');
    label.appendChild(el('span','req-platform',req.platform||'Tool'));
    if(req.endpoint){
      label.appendChild(el('span','req-dot',' · '));
      label.appendChild(el('span','req-endpoint',req.endpoint));
    }
    row.appendChild(label);
    var meta=el('div','req-meta');
    if(req.status==='running'){
      meta.appendChild(el('span','req-status running','running…'));
    }else if(req.status==='error'){
      meta.appendChild(el('span','err-pill','error'));
      if(req.latency_ms)meta.appendChild(el('span','req-latency',' · '+req.latency_ms+'ms'));
    }else{
      meta.appendChild(el('span','req-status',(req.http_status||200)+' · '+(req.latency_ms||0)+'ms'));
    }
    row.appendChild(meta);
    row.appendChild(el('span','price'+(req.cost_micro_usd===0?' free':''),req.price_tag||'$0.00'));
    return row;
  }
  function turnCard(turn){
    var card=el('article','turn-card');
    card.setAttribute('data-turn-id',String(turn.id||''));
    card.setAttribute('data-status',turn.status);
    markFade(card,'turn-'+turn.id);
    var head=el('div','turn-head');
    var bubble=el('span','bubble-icon');
    bubble.appendChild(logoSvg('Keiki'));
    head.appendChild(bubble);
    var title=el('div','turn-title');
    var kicker=el('div','turn-kicker');
    kicker.appendChild(el('span','inbound-label','INBOUND'));
    kicker.appendChild(el('span','channel-tag',turn.channel==='Keiki'?'iMessage · Keiki':(turn.channel||'Keiki')));
    kicker.appendChild(el('span','turn-time',turn.created||''));
    title.appendChild(kicker);
    title.appendChild(el('div','turn-message',turn.message||'(no message)'));
    head.appendChild(title);
    var badge=el('span','turn-badge '+(turn.status==='running'?'running':turn.status==='error'?'error':'completed'));
    if(turn.status==='running'){
      badge.appendChild(el('span','badge-dot'));
      badge.appendChild(document.createTextNode('Running'));
    }else if(turn.status==='error'){
      badge.textContent='Error';
    }else{
      badge.textContent='Completed ✓';
    }
    head.appendChild(badge);
    card.appendChild(head);
    var trace=el('div','trace-list');
    var requests=Array.isArray(turn.requests)?turn.requests:[];
    if(requests.length){
      requests.forEach(function(req){trace.appendChild(requestRow(req));});
    }else{
      trace.appendChild(el('div','trace-empty',turn.status==='running'?'Waiting for the first API call…':'No API calls recorded.'));
    }
    card.appendChild(trace);
    var foot=el('div','receipt-strip');
    var total=el('span','receipt-item');
    total.appendChild(document.createTextNode('Turn Total: '));
    total.appendChild(el('b','tabular turn-total',turn.cost_usd||'$0.0000'));
    foot.appendChild(total);
    if(turn.vulnerability&&typeof turn.vulnerability.score==='number'){
      var vuln=el('span','receipt-item');
      vuln.appendChild(document.createTextNode('Vulnerability: '));
      vuln.appendChild(el('b','tabular',turn.vulnerability.score+'/100'));
      foot.appendChild(vuln);
    }
    if(turn.report_path&&String(turn.report_path).indexOf('/report/')===0){
      var report=el('a','receipt-link','Open Report →');
      report.setAttribute('href',turn.report_path);
      foot.appendChild(report);
    }
    if(turn.csv_path&&String(turn.csv_path).indexOf('/report/')===0){
      var csv=el('a','receipt-link','CSV');
      csv.setAttribute('href',turn.csv_path);
      foot.appendChild(csv);
    }
    card.appendChild(foot);
    return card;
  }
  function reqKey(req){return [req.status,req.latency_ms,req.http_status,req.price_tag].join('|');}
  function adoptCard(card){
    var requests={};
    card.querySelectorAll('.request-row[data-request-id]').forEach(function(row){
      requests[row.getAttribute('data-request-id')]={row:row,meta:row.querySelector('.req-meta'),price:row.querySelector('.price'),key:row.getAttribute('data-key')};
    });
    return {card:card,badge:card.querySelector('.turn-badge'),total:card.querySelector('.turn-total'),trace:card.querySelector('.trace-list'),status:card.getAttribute('data-status'),requests:requests};
  }
  function setBadge(st,status){
    st.status=status;
    st.badge.className='turn-badge '+(status==='running'?'running':status==='error'?'error':'completed');
    st.badge.textContent='';
    if(status==='running'){st.badge.appendChild(el('span','badge-dot'));st.badge.appendChild(document.createTextNode('Running'));}
    else st.badge.textContent=status==='error'?'Error':'Completed ✓';
  }
  function fillRequest(entry,req){
    var key=reqKey(req);
    if(entry.key===key)return;
    entry.key=key;
    entry.row.setAttribute('data-key',key);
    entry.price.textContent=req.price_tag||'$0.00';
    entry.price.className='price'+(req.cost_micro_usd===0?' free':'');
    entry.meta.textContent='';
    if(req.status==='running'){entry.meta.appendChild(el('span','req-status running','running…'));}
    else if(req.status==='error'){entry.meta.appendChild(el('span','err-pill','error'));if(req.latency_ms)entry.meta.appendChild(el('span','req-latency',' · '+req.latency_ms+'ms'));}
    else entry.meta.appendChild(el('span','req-status',(req.http_status||200)+' · '+(req.latency_ms||0)+'ms'));
  }
  function toast(text){
    var node=document.getElementById('toast');
    if(!node)return;
    node.textContent=text;
    node.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer=setTimeout(function(){node.classList.remove('show');},3500);
  }
  function applyTurns(turns){
    var list=Array.isArray(turns)?turns:[];
    if(firstRender){
      cards.querySelectorAll('.turn-card[data-turn-id]').forEach(function(card){known[card.getAttribute('data-turn-id')]=adoptCard(card);});
    }
    var placeholder=cards.querySelector('.empty-card');
    if(list.length&&placeholder)placeholder.remove();
    if(!list.length){
      if(!Object.keys(known).length&&!cards.querySelector('.empty-card'))cards.appendChild(el('div','empty-card','No inbound messages yet. Send an iMessage or run a tool to see the live trace.'));
      return;
    }
    var present={};
    list.forEach(function(turn){present[String(turn.id)]=true;});
    Object.keys(known).forEach(function(key){
      if(!present[key]){known[key].card.remove();delete known[key];}
    });
    for(var i=list.length-1;i>=0;i--){
      var turn=list[i];
      var key=String(turn.id);
      var st=known[key];
      if(!st){
        var card=turnCard(turn);
        st=adoptCard(card);
        known[key]=st;
        cards.insertBefore(card,cards.firstChild);
        if(!firstRender)window.scrollTo({top:0,behavior:'smooth'});
      }
      if(st.status!==turn.status){
        var wasRunning=st.status==='running';
        setBadge(st,turn.status);
        if(wasRunning&&turn.status==='completed'){
          st.card.classList.add('done');
          toast('Inbound completed · '+(turn.cost_micro_usd>0?turn.cost_usd:'$0.00 FREE'));
        }
      }
      if(st.total)st.total.textContent=turn.cost_usd||'$0.0000';
      (Array.isArray(turn.requests)?turn.requests:[]).forEach(function(req){
        var entry=st.requests[String(req.id)];
        if(entry){fillRequest(entry,req);return;}
        var empty=st.trace.querySelector('.trace-empty');
        if(empty)empty.remove();
        var row=requestRow(req);
        st.trace.appendChild(row);
        st.requests[String(req.id)]={row:row,meta:row.querySelector('.req-meta'),price:row.querySelector('.price'),key:reqKey(req)};
        if(!firstRender)row.scrollIntoView({behavior:'smooth',block:'nearest'});
      });
    }
  }
  async function refresh(){
    try{
      var response=await fetch('/api/telemetry',{cache:'no-store'});
      if(!response.ok)throw new Error('unavailable');
      var data=await response.json();
      if(data.stats&&data.stats.active_pricing_watches!==watchBaseline){location.reload();return;}
      applyTurns(data.turns||[]);
      firstRender=false;
      if(data.stats){
        if(spend)spend.textContent=data.stats.total_spend_display||data.stats.total_spend_usd||'$0.0000';
        if(free)free.textContent=String(data.stats.free_cached_calls==null?0:data.stats.free_cached_calls);
      }
      if(updated)updated.textContent='Updated '+new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});
    }catch(e){
      if(updated)updated.textContent='Telemetry unavailable · retrying';
    }
  }
  refresh();
  setInterval(refresh,1000);var clearBtn=document.getElementById('clear-btn');if(clearBtn)clearBtn.addEventListener('click',async function(){clearBtn.disabled=true;try{var r=await fetch('/api/clear',{method:'POST'});if(!r.ok)throw new Error('failed');location.reload();}catch(e){clearBtn.disabled=false;if(updated)updated.textContent='Clear failed · try again';}});
})();
`;

export function dashboardResponse(db?: Store) {
  const stats = statsFor(db);
  const turns = buildTurns(db);
  const watches = db?.allWatches() ?? [];
  const watchMap = new Map<string, 'active' | 'paused'>();
  for (const watch of watches) {
    if (watch.status === 'active') watchMap.set(watch.domain, 'active');
    else if (watch.status === 'paused' && !watchMap.has(watch.domain)) watchMap.set(watch.domain, 'paused');
  }
  const watchedDomains = [...watchMap.entries()].filter(([, state]) => state === 'active').map(([domain]) => domain);
  const failedAlerts = new Map(watches.filter(watch => watch.status === 'active' && watch.alert_error).map(watch => [watch.domain, watch.alert_error ?? '']));
  const alertWarning = (domain: string) => failedAlerts.has(domain)
    ? `<p class="index-summary" style="color:var(--orange)">Alert not sent to Keiki: ${escapeHtml(failedAlerts.get(domain) ?? '')}</p>`
    : '';
  const indexCards = watchedDomains.map(watchedDomain => {
    const snapshot = db?.latestAny(watchedDomain) ?? null;
    if (!snapshot) return `<article class="index-item"><div class="index-top"><span class="index-domain">${escapeHtml(watchedDomain)}</span><span class="watch-badge active">Active watch</span></div><p class="index-summary">Not checked yet.</p>${alertWarning(watchedDomain)}</article>`;
    const facts = snapshotFacts(snapshot);
    const vulnerability = vulnerabilityFor(facts);
    const watch = watchMap.get(snapshot.domain);
    const badge = watch === 'active' ? 'Active watch' : watch === 'paused' ? 'Paused watch' : 'No watch';
    const domain = escapeHtml(snapshot.domain);
    const href = escapeHtml(encodeURIComponent(snapshot.domain));
    return `<article class="index-item"><div class="index-top"><a class="index-domain" href="/report/${href}">${domain}</a><span class="watch-badge ${watch ?? 'none'}">${badge}</span></div><p class="index-summary">${escapeHtml(oneLineSummary(snapshot))}</p>${alertWarning(snapshot.domain)}<div class="score-top"><span class="score-label">${escapeHtml(vulnerability.label)}</span><span class="score-caption">Vulnerability Score</span></div><div class="bar" role="img" aria-label="Vulnerability score ${vulnerability.score} out of 100"><div class="bar-fill ${scoreClass(vulnerability.score)}" style="width:${vulnerability.score}%"></div></div><div class="index-links"><a class="pill-btn primary" href="/report/${href}">Open Report</a><a class="pill-btn" href="/report/${href}.csv">CSV</a></div></article>`;
  }).join('');
  const initialCards = turns.length
    ? turns.map(turnCardHtml).join('')
    : '<div class="empty-card">No inbound messages yet. Send an iMessage or run a tool to see the live trace.</div>';
  const body = `
${sprite}
<header class="topstrip"><div class="strip-inner"><div class="strip-left"><a class="wordmark" href="/">RivalText</a><span class="live-pill"><span class="live-dot"></span>Live · Keiki + Monid</span><span class="saas-badge">Killed ~$778/mo SaaS</span><button type="button" class="pill-btn" id="clear-btn">Clear dashboard, copies and agent memory</button></div><div class="strip-metrics" aria-label="Key metrics"><span class="metric">Total Spend (<b id="kpi-spend">${escapeHtml(stats.total_spend_display)}</b>)</span><span class="metric-sep">·</span><span class="metric">Free/Cached Calls <b id="kpi-free">${stats.free_cached_calls}</b></span><span class="metric-sep">·</span><span class="metric">SaaS Replaced ($778/mo)</span></div></div></header>
<main class="shell"><div class="layout${watchedDomains.length ? '' : ' solo'}"><section class="trace-column" aria-label="Live request trace"><div class="section-head"><div><h1>Live request trace</h1><p class="section-sub">Live Telemetry Feed · inbound Keiki messages and every Monid request, streamed as they run.</p></div><span class="updated" id="trace-updated">Updated just now</span></div><div class="trace-cards" id="trace-cards">${initialCards}</div></section>${watchedDomains.length ? `<aside class="sidebar" aria-label="Watched competitors"><div class="sidebar-head"><h2>Watched Competitors</h2><span class="small">${watchedDomains.length} active</span></div><p class="index-meta">Active Pricing Watches ${stats.active_pricing_watches}</p>${indexCards}<div class="sidebar-foot"><span>SQLite-backed · secrets redacted</span><span><a href="/health">/health</a> · <a href="/api/telemetry">/api/telemetry</a></span></div></aside>` : ''}</div></main>
<div id="toast" class="toast" role="status" aria-live="polite"></div>
<script>${script}</script>`;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%230f172a'/%3E%3Ctext x='16' y='23' font-family='Arial' font-size='20' font-weight='700' text-anchor='middle' fill='white'%3ER%3C/text%3E%3C/svg%3E"><title>RivalText · Live request trace</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap"><style>${style}</style></head><body data-watches="${stats.active_pricing_watches}">${body}</body></html>`, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'" },
  });
}
