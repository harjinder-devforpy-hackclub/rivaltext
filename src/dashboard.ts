import type { Store, Snapshot, TelemetryRow } from './db';
import { escapeHtml } from './report-page';
import { snapshotFacts, snapshotSummary } from './tools/intel';
import { redact } from './utils/logger';
import { vulnerabilityFor } from './tools/vulnerability';

const SAAS_MONTHLY_USD = 778;

function formatMicroUsd(micro: number) {
  return `$${(Math.max(0, micro) / 1_000_000).toFixed(6)}`;
}

function formatPercent(value: number) {
  return `${(Math.round(value * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '')}%`;
}

function statsFor(db?: Store) {
  const totalSpendMicroUsd = db?.totalSpendMicroUsd() ?? 0;
  const competitors = db?.latestPerDomain() ?? [];
  const watches = db?.allWatches() ?? [];
  const activeWatches = watches.filter(watch => watch.status === 'active').length;
  const savedPercent = Math.max(0, Math.min(100, ((SAAS_MONTHLY_USD - totalSpendMicroUsd / 1_000_000) / SAAS_MONTHLY_USD) * 100));
  return {
    total_spend_micro_usd: totalSpendMicroUsd,
    total_spend_usd: formatMicroUsd(totalSpendMicroUsd),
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
  const intro = lines.find(line => /^What they do:/i.test(line));
  if (intro) return intro.replace(/^What they do:\s*/i, '');
  return lines.find(line => line.startsWith('• ')) ?? 'No summary saved yet.';
}

function telemetryRowHtml(row: TelemetryRow) {
  const label = redact(row.kind === 'turn' ? 'turn' : row.tool);
  return `<tr><td><span class="tag ${row.kind === 'turn' ? 'turn' : 'tool'}">${escapeHtml(redact(row.kind))}</span> ${escapeHtml(label)}</td><td class="mono">${escapeHtml(redact(row.domain ?? '—'))}</td><td class="mono">${row.latency_ms} ms</td><td class="mono">${escapeHtml(formatMicroUsd(row.cost_micro_usd))}<span class="muted small"> · ${row.cost_micro_usd} µUSD</span></td><td class="mono muted">${escapeHtml(redact(row.created))}</td></tr>`;
}

export function telemetryResponse(db?: Store) {
  const stats = statsFor(db);
  const rows = db?.recentTelemetry(20) ?? [];
  const events = rows.map(row => ({
    id: row.id,
    kind: escapeHtml(redact(row.kind)),
    tool: escapeHtml(redact(row.tool)),
    domain: escapeHtml(redact(row.domain ?? '')),
    latency_ms: row.latency_ms,
    cost_micro_usd: row.cost_micro_usd,
    cost_usd: escapeHtml(formatMicroUsd(row.cost_micro_usd)),
    status: escapeHtml(redact(row.status)),
    created: escapeHtml(redact(row.created)),
  }));
  return new Response(JSON.stringify({ ok: true, generated_at: new Date().toISOString(), stats, telemetry: events, events }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

const style = `
:root{color-scheme:dark;--bg:#070a10;--panel:#0f1522;--panel2:#151d2f;--ink:#eef3ff;--muted:#8fa0bf;--line:#202b43;--accent:#61f2bd;--accent2:#8fb5ff;--warn:#ffcc66;--danger:#ff8b8b}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(1200px 600px at 15% -10%,#12233a 0,transparent 55%),linear-gradient(180deg,#080c14,#070a10 55%);color:var(--ink);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;min-height:100vh}
a{color:var(--accent2);text-decoration:none}a:hover{text-decoration:underline}
main{max-width:1240px;margin:0 auto;padding:28px 18px 64px}
.topbar{display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px;align-items:flex-end;border-bottom:1px solid var(--line);padding-bottom:20px;margin-bottom:20px}
.brand{display:flex;align-items:center;gap:10px}.brand-mark{width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,var(--accent),var(--accent2));display:grid;place-items:center;color:#06100c;font-weight:900;font-size:17px}
.kicker{color:var(--accent);text-transform:uppercase;letter-spacing:.15em;font-size:11px;font-weight:800}
h1{font-size:clamp(24px,4vw,38px);line-height:1.05;letter-spacing:-.03em;margin:4px 0 0}
h2{font-size:16px;letter-spacing:-.01em;margin:0 0 12px}
.sub{color:var(--muted);margin:5px 0 0}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}.muted{color:var(--muted)}.small{font-size:11px}
.live{display:inline-flex;align-items:center;gap:7px;color:var(--muted);font-size:12px;border:1px solid var(--line);border-radius:999px;padding:6px 11px;background:rgba(15,21,34,.75)}
.dot{width:7px;height:7px;border-radius:50%;background:var(--accent);box-shadow:0 0 12px var(--accent)}
.kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px;margin:0 0 24px}
@media(max-width:900px){.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:520px){.kpis{grid-template-columns:1fr}}
.kpi{background:linear-gradient(180deg,rgba(21,29,47,.95),rgba(15,21,34,.95));border:1px solid var(--line);border-radius:14px;padding:14px 15px;box-shadow:0 18px 40px rgba(0,0,0,.25);min-width:0}
.kpi .label{color:var(--muted);font-size:10px;text-transform:uppercase;letter-spacing:.12em;font-weight:800;margin-bottom:7px}
.kpi .value{font-size:clamp(19px,2.4vw,26px);font-weight:800;letter-spacing:-.03em;overflow-wrap:anywhere}
.kpi .hint{font-size:11px;color:var(--muted);margin-top:4px}
.layout{display:grid;grid-template-columns:1.35fr .85fr;gap:18px;align-items:start}
@media(max-width:960px){.layout{grid-template-columns:1fr}}
.panel{background:rgba(15,21,34,.9);border:1px solid var(--line);border-radius:16px;padding:16px;box-shadow:0 18px 40px rgba(0,0,0,.22);min-width:0}
.panel-head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px}
.telemetry-wrap{overflow:auto;border:1px solid var(--line);border-radius:12px;max-height:430px}
table{width:100%;border-collapse:collapse;font-size:12px}th{position:sticky;top:0;background:#111a2b;color:var(--muted);text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.09em;padding:9px 10px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:9px 10px;border-bottom:1px solid rgba(32,43,67,.65);vertical-align:top}tr:last-child td{border-bottom:0}
.tag{display:inline-block;font-size:9px;letter-spacing:.08em;text-transform:uppercase;font-weight:800;border-radius:5px;padding:2px 5px;margin-right:3px;border:1px solid var(--line)}
.tag.turn{color:var(--accent);background:rgba(97,242,189,.08)}.tag.tool{color:var(--accent2);background:rgba(143,181,255,.08)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:14px}
.comp-card{background:linear-gradient(180deg,rgba(21,29,47,.95),rgba(13,19,31,.95));border:1px solid var(--line);border-radius:15px;padding:15px;display:flex;flex-direction:column;gap:11px;min-width:0;transition:border-color .15s,transform .15s}
.comp-card:hover{border-color:#34486d;transform:translateY(-1px)}
.comp-head{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}
.comp-head h3{margin:0;font-size:15px;overflow-wrap:anywhere;letter-spacing:-.01em}
.badge{border-radius:999px;padding:3px 8px;font-size:10px;font-weight:800;white-space:nowrap;border:1px solid var(--line);color:var(--muted)}
.badge.active{color:var(--accent);border-color:rgba(97,242,189,.35);background:rgba(97,242,189,.08)}
.badge.paused{color:var(--warn);border-color:rgba(255,204,102,.35);background:rgba(255,204,102,.08)}
.summary{margin:0;color:#c9d4e8;font-size:12.5px;min-height:38px;overflow-wrap:anywhere}
.score-top{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:12px}
.score-label{font-weight:800}.bar{height:8px;border-radius:999px;background:#1b263c;overflow:hidden;border:1px solid rgba(43,61,93,.7)}
.bar-fill{height:100%;border-radius:999px;background:linear-gradient(90deg,#61f2bd,#ffcc66 58%,#ff8b8b);min-width:2px}
.actions{display:flex;flex-wrap:wrap;gap:7px;margin-top:auto;align-items:center}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:0;border-radius:8px;padding:7px 10px;font-size:11.5px;font-weight:800;cursor:pointer;text-decoration:none;background:var(--accent);color:#06100c;font-family:inherit;white-space:nowrap}
.btn:hover{text-decoration:none;filter:brightness(1.06)}.btn.secondary{background:var(--panel2);color:var(--ink);border:1px solid var(--line)}
select.compare-pick{background:var(--panel2);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:6px 7px;font-size:11px;max-width:130px;font-family:inherit}
.empty{padding:22px;text-align:center;color:var(--muted);font-size:12.5px}
footer{margin-top:26px;color:var(--muted);font-size:11.5px;display:flex;flex-wrap:wrap;gap:12px;justify-content:space-between}
`;

const script = `
(function(){
  const body=document.getElementById('telemetry-body');
  const status=document.getElementById('feed-status');
  const spend=document.getElementById('kpi-spend');
  const tracked=document.getElementById('kpi-tracked');
  const watches=document.getElementById('kpi-watches');
  const saved=document.getElementById('kpi-saved');
  if(!body)return;
  function cell(text, className){
    const td=document.createElement('td');
    if(className)td.className=className;
    td.textContent=text;
    return td;
  }
  function render(events){
    body.replaceChildren();
    if(!events||!events.length){
      const tr=document.createElement('tr');
      const td=cell('No telemetry yet. Send an iMessage or run a tool.','empty');
      td.colSpan=5;
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }
    for(const event of events){
      const tr=document.createElement('tr');
      const eventCell=document.createElement('td');
      const tag=document.createElement('span');
      tag.className='tag '+(event.kind==='turn'?'turn':'tool');
      tag.textContent=event.kind||'tool';
      eventCell.appendChild(tag);
      eventCell.appendChild(document.createTextNode(' '+(event.tool||'')));
      tr.appendChild(eventCell);
      tr.appendChild(cell(event.domain||'—','mono'));
      tr.appendChild(cell((event.latency_ms??0)+' ms','mono'));
      tr.appendChild(cell((event.cost_usd||'$0.000000')+' · '+(event.cost_micro_usd??0)+' µUSD','mono'));
      tr.appendChild(cell(event.created||'','mono muted'));
      body.appendChild(tr);
    }
  }
  async function refresh(){
    try{
      const response=await fetch('/api/telemetry',{cache:'no-store'});
      if(!response.ok)throw new Error('telemetry unavailable');
      const data=await response.json();
      render(Array.isArray(data.events)?data.events:data.telemetry||[]);
      if(data.stats){
        if(spend)spend.textContent=data.stats.total_spend_usd;
        if(tracked)tracked.textContent=String(data.stats.competitors_tracked);
        if(watches)watches.textContent=String(data.stats.active_pricing_watches);
        if(saved)saved.textContent=data.stats.total_cost_saved_percent;
      }
      if(status)status.textContent='Live · updated '+new Date().toLocaleTimeString();
    }catch{
      if(status)status.textContent='Telemetry unavailable · retrying';
    }
  }
  document.querySelectorAll('[data-compare-domain]').forEach(function(button){
    button.addEventListener('click',function(){
      const card=button.closest('.comp-card');
      const pick=card?card.querySelector('.compare-pick'):null;
      if(!pick||!pick.value)return;
      window.location.href='/compare/'+encodeURIComponent(button.dataset.compareDomain||'')+'/'+encodeURIComponent(pick.value);
    });
  });
  refresh();
  setInterval(refresh,2000);
})();
`;

export function dashboardResponse(db?: Store) {
  const stats = statsFor(db);
  const rows = db?.recentTelemetry(20) ?? [];
  const snapshots = db?.latestPerDomain() ?? [];
  const watches = db?.allWatches() ?? [];
  const watchMap = new Map<string, 'active' | 'paused'>();
  for (const watch of watches) {
    if (watch.status === 'active') watchMap.set(watch.domain, 'active');
    else if (watch.status === 'paused' && !watchMap.has(watch.domain)) watchMap.set(watch.domain, 'paused');
  }
  const domains = snapshots.map(snapshot => snapshot.domain);
  const cards = snapshots.map(snapshot => {
    const facts = snapshotFacts(snapshot);
    const vulnerability = vulnerabilityFor(facts);
    const watch = watchMap.get(snapshot.domain);
    const badge = watch === 'active' ? 'Active watch' : watch === 'paused' ? 'Paused watch' : 'No watch';
    const others = domains.filter(domain => domain !== snapshot.domain).map(domain => `<option value="${escapeHtml(domain)}">${escapeHtml(domain)}</option>`).join('');
    const compare = others ? `<select class="compare-pick" aria-label="Compare ${escapeHtml(snapshot.domain)} with">${others}</select><button type="button" class="btn secondary" data-compare-domain="${escapeHtml(snapshot.domain)}">Compare</button>` : '';
    return `<article class="comp-card"><div class="comp-head"><h3>${escapeHtml(snapshot.domain)}</h3><span class="badge ${watch ?? 'none'}">${escapeHtml(badge)}</span></div><p class="summary">${escapeHtml(oneLineSummary(snapshot))}</p><div class="score-top"><span class="score-label">${escapeHtml(vulnerability.label)}</span><span class="muted small">Vulnerability Score</span></div><div class="bar" role="img" aria-label="Vulnerability score ${vulnerability.score} out of 100"><div class="bar-fill" style="width:${vulnerability.score}%"></div></div><div class="actions"><a class="btn" href="/report/${encodeURIComponent(snapshot.domain)}">Open report</a><a class="btn secondary" href="/report/${encodeURIComponent(snapshot.domain)}.csv">Download CSV</a>${compare}</div></article>`;
  }).join('');
  const initialRows = rows.length ? rows.map(telemetryRowHtml).join('') : `<tr><td colspan="5" class="empty">No telemetry yet. Send an iMessage or run a tool.</td></tr>`;
  const body = `
<header class="topbar"><div><div class="brand"><div class="brand-mark">R</div><div><div class="kicker">RivalText · Mission Control</div><h1>Competitive intelligence, live.</h1></div></div><p class="sub">SQLite-backed War-Room dashboard · exact Monid spend · zero paid calls on this page.</p></div><span class="live"><span class="dot"></span><span id="feed-status">Live · polling every 2s</span></span></header>
<section class="kpis" aria-label="Key metrics">
  <div class="kpi"><div class="label">Total Monid Spend</div><div class="value mono" id="kpi-spend">${escapeHtml(stats.total_spend_usd)}</div><div class="hint">exact SQLite micro-USD</div></div>
  <div class="kpi"><div class="label">Total SaaS Replaced</div><div class="value">$778/mo</div><div class="hint">Klue + Ahrefs + Brand24 + AdSpy</div></div>
  <div class="kpi"><div class="label">Competitors Tracked</div><div class="value" id="kpi-tracked">${stats.competitors_tracked}</div><div class="hint">saved battlecards</div></div>
  <div class="kpi"><div class="label">Active Pricing Watches</div><div class="value" id="kpi-watches">${stats.active_pricing_watches}</div><div class="hint">Firecrawl monitors</div></div>
  <div class="kpi"><div class="label">Total Cost Saved</div><div class="value" id="kpi-saved">${escapeHtml(stats.total_cost_saved_percent)}</div><div class="hint">vs ~$778/mo stack</div></div>
</section>
<section class="panel">
  <div class="panel-head"><h2>Live Telemetry Feed</h2><span class="muted small">latest 20 iMessage turns + tool calls · secrets redacted</span></div>
  <div class="telemetry-wrap"><table><thead><tr><th>Event</th><th>Domain</th><th>Latency</th><th>Cost</th><th>Time (UTC)</th></tr></thead><tbody id="telemetry-body">${initialRows}</tbody></table></div>
</section>
<section class="section" style="margin-top:24px">
  <div class="panel-head"><h2>Tracked Competitors</h2><span class="muted small">${snapshots.length} saved</span></div>
  <div class="grid">${cards || `<div class="panel empty">No competitors tracked yet. Text a domain in iMessage to build the first battlecard.</div>`}</div>
</section>
<footer><span>RivalText War-Room · read-only dashboard from local SQLite</span><span><a href="/health">/health</a> · <a href="/api/telemetry">/api/telemetry</a></span></footer>
<script>${script}</script>`;
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>RivalText · Mission Control</title><style>${style}</style></head><body><main>${body}</main></body></html>`, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'" },
  });
}
