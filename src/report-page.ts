import type { Store } from './db';
import { normalize } from './utils/domain';
import { snapshotFacts, snapshotSummary } from './tools/intel';
import { labels, type Signal } from './tools/report';
import { comparisonCard } from './tools/compare';
import { receiptLine } from './tools/receipt';
import { vulnerabilityFor } from './tools/vulnerability';

export function escapeHtml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHref(value: unknown) {
  const url = String(value ?? '').trim();
  return /^https?:\/\/[^\s]+$/i.test(url) ? escapeHtml(url) : '#';
}

function csvCell(value: unknown) {
  let text = String(value ?? '');
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const style = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');
:root{color-scheme:light;--canvas:#F7F9FC;--card:#FFFFFF;--border:#E2E8F0;--ink:#0F172A;--secondary:#475569;--muted:#94A3B8;--blue:#2563EB;--blue-wash:#DBEAFE;--emerald:#059669;--emerald-wash:#D1FAE5;--coral:#EA580C;--coral-wash:#FFEDD5;--warn:#EA580C}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background-color:var(--canvas);background-image:radial-gradient(circle at 15% 0%,#E6F0FF 0%,transparent 45%),radial-gradient(circle at 85% 0%,#EDF6FF 0%,transparent 40%);color:var(--ink);font:400 15px/1.55 Inter,-apple-system,BlinkMacSystemFont,sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:1080px;margin:0 auto;padding:36px 20px 64px}
header.top{display:flex;flex-wrap:wrap;gap:16px;justify-content:space-between;align-items:flex-end;border-bottom:1px solid var(--border);padding-bottom:22px;margin-bottom:24px}
.kicker{display:inline-flex;align-items:center;gap:8px;color:var(--blue);background:var(--blue-wash);border-radius:999px;padding:3px 10px;font-size:11px;font-weight:600;letter-spacing:.02em}
h1{font-size:clamp(28px,5vw,44px);font-weight:700;line-height:1.05;margin:10px 0 6px;letter-spacing:-.025em}
h2{font-size:18px;font-weight:600;margin:0 0 12px;letter-spacing:-.025em}
p{margin:0}.muted{color:var(--muted)}.secondary-text{color:var(--secondary)}.mono{font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace}
.tabular{font-variant-numeric:tabular-nums}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin:18px 0 26px}
.card{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:16px 17px;box-shadow:0 8px 30px rgba(15,23,42,.04)}
.card .label{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.08em;font-weight:600;margin-bottom:7px}
.card .value{font-size:14px;overflow-wrap:anywhere}
.receipt{background:var(--card);border:1px solid var(--border);border-left:4px solid var(--emerald);border-radius:16px;padding:13px 15px;margin:18px 0;font-size:13px;color:var(--secondary);box-shadow:0 8px 30px rgba(15,23,42,.04);overflow-wrap:anywhere}
.actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.pill-btn{display:inline-flex;align-items:center;gap:6px;background:var(--card);color:var(--ink);text-decoration:none;font:600 13px/1 Inter,-apple-system,BlinkMacSystemFont,sans-serif;border:1px solid var(--border);border-radius:999px;padding:9px 15px;cursor:pointer;transition:transform .15s ease,box-shadow .15s ease}
.pill-btn:hover{transform:translateY(-1px);box-shadow:0 6px 16px rgba(15,23,42,.08)}
.pill-btn.primary{background:var(--blue);border-color:var(--blue);color:#FFFFFF}
.section{margin:26px 0}.list{list-style:none;padding:0;margin:0;display:grid;gap:10px}
.list li{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:13px 15px;overflow-wrap:anywhere;box-shadow:0 8px 30px rgba(15,23,42,.04)}
.list a{color:var(--blue);text-decoration:none}.list a:hover{text-decoration:underline}
.small{font-size:12px}
.tag{display:inline-block;font:500 11px/1 'JetBrains Mono',ui-monospace,monospace;color:var(--secondary);background:#F1F5F9;border-radius:999px;padding:4px 9px;margin:0 6px 6px 0}
.bar{height:8px;border-radius:999px;background:#EEF2F7;overflow:hidden;margin-top:8px}
.bar-fill{height:100%;border-radius:999px}
.bar-fill.emerald{background:var(--emerald)}.bar-fill.blue{background:var(--blue)}.bar-fill.coral{background:var(--coral)}
pre.teardown{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--card);border:1px solid var(--border);border-radius:16px;padding:16px;box-shadow:0 8px 30px rgba(15,23,42,.04);font:13px/1.6 'JetBrains Mono',ui-monospace,monospace;color:var(--secondary)}
.compare{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:640px){.compare{grid-template-columns:1fr}}
.warn{color:var(--warn)}
.saved{display:inline-flex;align-items:center;gap:6px;background:var(--emerald-wash);color:var(--emerald);border-radius:999px;padding:4px 10px;font-size:12px;font-weight:600}
.saved::before{content:'';width:7px;height:7px;border-radius:50%;background:var(--emerald)}
@media print{@page{margin:14mm}body{background:#fff!important;color:#000!important;font-size:12px}main{max-width:none!important;padding:0!important}.no-print{display:none!important}.card,.receipt,.list li,pre.teardown{background:#fff!important;color:#000!important;border:1px solid #CBD5E1!important;box-shadow:none!important;break-inside:avoid}.kicker,.saved{background:none!important;color:#000!important;padding:0!important}.bar{border:1px solid #CBD5E1}.muted,.secondary-text{color:#444!important}a{color:#000!important}h1{font-size:26px}}
`;

function page(title: string, body: string, status = 200) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(title)}</title><style>${style}</style></head><body><main>${body}</main></body></html>`, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" },
  });
}

function missingPage(label: string, raw: string) {
  return page('RivalText War-Room · Not found', `<div class="kicker">RivalText War-Room</div><h1>No battlecard yet</h1><p class="muted">${escapeHtml(label)} <span class="mono">${escapeHtml(raw)}</span> has not been checked. Send that domain in iMessage to build the 5-signal battlecard.</p>`, 404);
}

function parseArtifact(db: Store, domain: string, kind: string): any {
  const row = db.latestArtifact(domain, kind);
  if (!row) return null;
  try { return JSON.parse(row.payload); } catch { return null; }
}

function artifactHtml(payload: any) {
  if (!payload || typeof payload !== 'object') return '';
  if (Array.isArray(payload.leads)) {
    const items = payload.leads.map((lead: any) => `<li><a href="${safeHref(lead.url)}" rel="noopener noreferrer" target="_blank">${escapeHtml(lead.title)}</a><div class="muted small">${escapeHtml(lead.source || '')}${lead.date ? ` · ${escapeHtml(lead.date)}` : ''}</div><p>${escapeHtml(lead.pain_point)}</p><p class="small"><strong>Reply angle:</strong> ${escapeHtml(lead.reply_angle)}</p></li>`).join('');
    return `<section class="section"><h2>Buyer-Poach Radar</h2><ul class="list">${items}</ul></section>`;
  }
  if (Array.isArray(payload.weaknesses) || Array.isArray(payload.hooks)) {
    const weaknesses = (payload.weaknesses ?? []).map((item: any) => `<li><strong>${escapeHtml(item.label)}:</strong> ${escapeHtml(item.evidence)}</li>`).join('');
    const hooks = (payload.hooks ?? []).map((hook: any) => `<li>${escapeHtml(hook)}</li>`).join('');
    const bullets = (payload.landing?.bullets ?? []).map((item: any) => `<li>${escapeHtml(item)}</li>`).join('');
    return `<section class="section"><h2>Instant Attack Pack</h2><div class="card"><div class="label">Top verified weaknesses</div><ul class="small">${weaknesses}</ul><div class="label">Ad hooks</div><ul class="small">${hooks}</ul><div class="label">Landing page hero</div><div class="value"><strong>${escapeHtml(payload.landing?.headline ?? '')}</strong><ul class="small">${bullets}</ul></div></div></section>`;
  }
  return '';
}

function scoreClass(score: number) {
  return score >= 70 ? 'coral' : score >= 45 ? 'blue' : 'emerald';
}

export function reportResponse(db: Store | undefined, rawDomain: string) {
  if (!db) return missingPage('Domain', rawDomain);
  let domain: string;
  try { domain = normalize(rawDomain); } catch { return missingPage('Domain', rawDomain); }
  const snapshot = db.latestAny(domain);
  if (!snapshot) return missingPage('Domain', rawDomain);
  const facts = snapshotFacts(snapshot);
  const summary = snapshotSummary(snapshot);
  const vulnerability = vulnerabilityFor(facts);
  const receipt = receiptLine(snapshot.cost_micro_usd, snapshot.cost_micro_usd === 0 ? 'free' : 'live');
  const signals = (Object.keys(labels) as Signal[]).map(signal => `<div class="card"><div class="label">${escapeHtml(labels[signal])}</div><div class="value">${escapeHtml(facts[signal])}</div></div>`).join('');
  const changes = db.changes(domain);
  const history = changes.length
    ? `<ul class="list">${changes.map(change => `<li><span class="warn">${escapeHtml(change.reason)}</span><div class="muted small mono">${escapeHtml(change.created)} UTC</div></li>`).join('')}</ul>`
    : `<p class="muted small">No pricing changes recorded yet.</p>`;
  const leads = artifactHtml(parseArtifact(db, domain, 'leads'));
  const attack = artifactHtml(parseArtifact(db, domain, 'attack'));
  const body = `
<header class="top"><div><div class="kicker">RivalText War-Room</div><h1>${escapeHtml(domain)}</h1><p class="secondary-text">5-signal competitive battlecard · <span class="saved">Saved ${escapeHtml(snapshot.created)} UTC</span></p>${summary ? `<p class="secondary-text">${escapeHtml(summary)}</p>` : ''}</div><div class="actions no-print"><button type="button" class="pill-btn primary" onclick="window.print()">Export PDF</button><a class="pill-btn" href="/report/${encodeURIComponent(domain)}.csv">Download CSV</a></div></header>
<div class="receipt mono">${escapeHtml(receipt)}</div>
<section class="section"><h2>Vulnerability Score</h2><div class="card"><div class="label">Competitor Vulnerability</div><div class="value"><strong class="tabular">${vulnerability.score}/100</strong> · ${escapeHtml(vulnerability.label)}</div><div class="bar" role="img" aria-label="Vulnerability score ${vulnerability.score} out of 100"><div class="bar-fill ${scoreClass(vulnerability.score)}" style="width:${vulnerability.score}%"></div></div></div></section>
<section class="section"><h2>Live signals</h2><div class="grid">${signals}</div></section>
${leads}${attack}
<section class="section"><h2>Pricing-watch history</h2>${history}</section>
<p class="muted small">Generated from local SQLite by RivalText · Monid data receipts · follow-ups are free.</p>`;
  return page(`${domain} · RivalText War-Room`, body, 200);
}

export function csvResponse(db: Store | undefined, rawDomain: string) {
  if (!db) return missingPage('Domain', rawDomain);
  let domain: string;
  try { domain = normalize(rawDomain); } catch { return missingPage('Domain', rawDomain); }
  const snapshot = db.latestAny(domain);
  if (!snapshot) return missingPage('Domain', rawDomain);
  const facts = snapshotFacts(snapshot);
  const vulnerability = vulnerabilityFor(facts);
  const receipt = receiptLine(snapshot.cost_micro_usd, snapshot.cost_micro_usd === 0 ? 'free' : 'live');
  const changes = db.changes(domain).map(change => `${change.created} ${change.reason}`).join(' | ');
  const leads = parseArtifact(db, domain, 'leads');
  const attack = parseArtifact(db, domain, 'attack');
  const rows = [
    ['domain', 'saved_at', 'cost_micro_usd', 'cost_receipt', 'vulnerability_score', 'vulnerability_label', 'pricing', 'seo', 'ads', 'reddit', 'jobs', 'watch_changes', 'buyer_poach_leads', 'attack_pack_headline'],
    [domain, snapshot.created, snapshot.cost_micro_usd ?? '', receipt, vulnerability.score, vulnerability.label, facts.pricing, facts.seo, facts.ads, facts.reddit, facts.jobs, changes,
      Array.isArray(leads?.leads) ? leads.leads.map((lead: any) => `${lead.title} ${lead.url}`).join(' | ') : '',
      attack?.landing?.headline ?? ''],
  ];
  const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  return new Response(csv, { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${domain}.csv"` } });
}

export function compareResponse(db: Store | undefined, rawA: string, rawB: string) {
  if (!db) return missingPage('Domain', `${rawA} / ${rawB}`);
  let a: string, b: string;
  try { a = normalize(rawA); b = normalize(rawB); } catch { return missingPage('Domain', `${rawA} / ${rawB}`); }
  if (a === b) return missingPage('Domain', `${rawA} / ${rawB}`);
  const left = db.latestAny(a), right = db.latestAny(b);
  if (!left || !right) return missingPage('Domain', !left ? a : b);
  const fa = snapshotFacts(left), fb = snapshotFacts(right);
  const va = vulnerabilityFor(fa), vb = vulnerabilityFor(fb);
  const teardown = comparisonCard(a, b, fa, fb);
  const costs = [left.cost_micro_usd, right.cost_micro_usd];
  let combined: number | null = 0;
  for (const value of costs) {
    if (value == null) { combined = null; break; }
    combined += value;
  }
  const receipt = receiptLine(combined, combined === 0 ? 'free' : 'live');
  const rows = (Object.keys(labels) as Signal[]).map(signal => `<div class="card"><div class="label">${escapeHtml(labels[signal])}</div><div class="compare"><div><div class="muted small mono">${escapeHtml(a)}</div>${escapeHtml(fa[signal])}</div><div><div class="muted small mono">${escapeHtml(b)}</div>${escapeHtml(fb[signal])}</div></div></div>`).join('');
  const body = `
<header class="top"><div><div class="kicker">RivalText War-Room · Head-to-head</div><h1>${escapeHtml(a)} <span class="muted">vs</span> ${escapeHtml(b)}</h1><p class="secondary-text">${escapeHtml(left.created)} UTC · ${escapeHtml(right.created)} UTC</p></div><div class="actions no-print"><button type="button" class="pill-btn primary" onclick="window.print()">Export PDF</button></div></header>
<div class="receipt mono">${escapeHtml(receipt)}</div>
<section class="section"><h2>Vulnerability scores</h2><div class="grid"><div class="card"><div class="label">Vulnerability · ${escapeHtml(a)}</div><div class="value"><strong>${escapeHtml(va.label)}</strong></div></div><div class="card"><div class="label">Vulnerability · ${escapeHtml(b)}</div><div class="value"><strong>${escapeHtml(vb.label)}</strong></div></div></div></section>
<section class="section"><h2>Signal scorecard</h2><div class="grid">${rows}</div></section>
<section class="section"><h2>Teardown &amp; 3 ways to beat both</h2><pre class="teardown">${escapeHtml(teardown)}</pre></section>
<p class="muted small">Shareable pages: <a href="/report/${encodeURIComponent(a)}">${escapeHtml(a)}</a> · <a href="/report/${encodeURIComponent(b)}">${escapeHtml(b)}</a></p>`;
  return page(`${a} vs ${b} · RivalText War-Room`, body, 200);
}
