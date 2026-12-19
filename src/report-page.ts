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
:root{color-scheme:dark light;--bg:#0b0d12;--panel:#131722;--panel2:#1a2030;--ink:#f4f6fb;--muted:#9aa6bf;--line:#273047;--accent:#7cf7c4;--accent2:#8db4ff;--warn:#ffcf70}
@media(prefers-color-scheme:light){:root{--bg:#f6f7fb;--panel:#ffffff;--panel2:#eef1f8;--ink:#121621;--muted:#566179;--line:#d7dcea;--accent:#087f5b;--accent2:#1f5fd1;--warn:#9a5b00}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1080px;margin:0 auto;padding:36px 20px 64px}
header.top{display:flex;flex-wrap:wrap;gap:16px;justify-content:space-between;align-items:flex-end;border-bottom:1px solid var(--line);padding-bottom:22px;margin-bottom:24px}
.kicker{color:var(--accent);text-transform:uppercase;letter-spacing:.14em;font-size:12px;font-weight:700}
h1{font-size:clamp(28px,5vw,44px);line-height:1.05;margin:8px 0 6px;letter-spacing:-.03em}
h2{font-size:18px;margin:0 0 12px;letter-spacing:-.01em}
p{margin:0}.muted{color:var(--muted)}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin:18px 0 26px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:16px 17px;box-shadow:0 10px 30px rgba(0,0,0,.08)}
.card .label{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.12em;font-weight:700;margin-bottom:7px}
.card .value{font-size:14px;overflow-wrap:anywhere}
.receipt{background:var(--panel2);border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:12px;padding:13px 15px;margin:18px 0;font-size:13px;overflow-wrap:anywhere}
.button{display:inline-block;background:var(--accent);color:#08110d;text-decoration:none;font-weight:700;border-radius:9px;padding:9px 13px;font-size:13px;border:0;cursor:pointer;font-family:inherit}
.button.secondary{background:var(--panel2);color:var(--ink);border:1px solid var(--line)}
.actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
@media(prefers-color-scheme:light){.button:not(.secondary){color:#fff}}
.section{margin:26px 0}.list{list-style:none;padding:0;margin:0;display:grid;gap:10px}
.list li{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:13px 15px;overflow-wrap:anywhere}
.list a{color:var(--accent2);text-decoration:none}.list a:hover{text-decoration:underline}
.small{font-size:12px}.pill{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:3px 9px;margin:0 6px 6px 0;font-size:12px;color:var(--muted)}
pre.teardown{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px;font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace}
.compare{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:640px){.compare{grid-template-columns:1fr}}
.warn{color:var(--warn)}
@media print{body{background:#fff!important;color:#000!important}main{max-width:none!important;padding:0!important}.no-print{display:none!important}.card,.receipt,.list li,pre.teardown{background:#fff!important;color:#000!important;border-color:#bbb!important;box-shadow:none!important;break-inside:avoid}.button{display:none!important}.muted{color:#444!important}a{color:#000!important}}
`;

function page(title: string, body: string, status = 200) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>${escapeHtml(title)}</title><style>${style}</style></head><body><main>${body}</main></body></html>`, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" },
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
<header class="top"><div><div class="kicker">RivalText War-Room</div><h1>${escapeHtml(domain)}</h1><p class="muted">5-signal competitive battlecard · saved ${escapeHtml(snapshot.created)} UTC</p>${summary ? `<p>${escapeHtml(summary)}</p>` : ''}</div><div class="actions no-print"><button type="button" class="button" onclick="window.print()">Save as PDF</button><a class="button secondary" href="/report/${encodeURIComponent(domain)}.csv">Download CSV</a></div></header>
<div class="receipt mono">${escapeHtml(receipt)}</div>
<section class="section"><h2>Vulnerability Score</h2><div class="card"><div class="label">Competitor Vulnerability</div><div class="value"><strong>${escapeHtml(vulnerability.label)}</strong></div></div></section>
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
<header class="top"><div><div class="kicker">RivalText War-Room · Head-to-head</div><h1>${escapeHtml(a)} <span class="muted">vs</span> ${escapeHtml(b)}</h1><p class="muted">${escapeHtml(left.created)} UTC · ${escapeHtml(right.created)} UTC</p></div><div class="actions no-print"><button type="button" class="button" onclick="window.print()">Save as PDF</button></div></header>
<div class="receipt mono">${escapeHtml(receipt)}</div>
<section class="section"><h2>Vulnerability scores</h2><div class="grid"><div class="card"><div class="label">Vulnerability · ${escapeHtml(a)}</div><div class="value"><strong>${escapeHtml(va.label)}</strong></div></div><div class="card"><div class="label">Vulnerability · ${escapeHtml(b)}</div><div class="value"><strong>${escapeHtml(vb.label)}</strong></div></div></div></section>
<section class="section"><h2>Signal scorecard</h2><div class="grid">${rows}</div></section>
<section class="section"><h2>Teardown &amp; 3 ways to beat both</h2><pre class="teardown">${escapeHtml(teardown)}</pre></section>
<p class="muted small">Shareable pages: <a href="/report/${encodeURIComponent(a)}">${escapeHtml(a)}</a> · <a href="/report/${encodeURIComponent(b)}">${escapeHtml(b)}</a></p>`;
  return page(`${a} vs ${b} · RivalText War-Room`, body, 200);
}
