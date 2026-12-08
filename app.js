/* Northstar — portfolio dashboard, investigation, one-page report, and presenter control room.
 * All numbers come from /server.py; the client never invents agent results.
 */
const $ = (id) => document.getElementById(id);
const q = (s) => document.querySelector(s);
const all = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const SVGNS = 'http://www.w3.org/2000/svg';
// Categorical slots, fixed order (validated reference palette, light mode).
const DONUT_RAMP = ['#0d366b', '#184f95', '#2a78d6', '#5598e7', '#86b6ef'];
const SERIES = ['#2a78d6','#eb6834','#1baf7a','#eda100','#e87ba4','#008300','#6250d6','#e34948'];

let S = null;               // latest /api/state
let caseObj = null, pf = null;
let currentView = (() => { const v = new URLSearchParams(location.search).get('view'); return ['dashboard','case','control'].includes(v) ? v : 'dashboard'; })();
let selectedMsgId = null;
let selectedTask = null, logFilter = 'all', autoplay = false, autoTimer = null, busy = false, toastTimer = null;
let lastPfSig = null, lastCaseSig = null, lastAlertId = null;
let ccy = 'USD';
const EMBED = new URLSearchParams(location.search).get('embed') === '1';   // pane inside demo.html
if (EMBED) document.body.classList.add('embed');
try { const c = localStorage.getItem('northstar-ccy'); if (c) ccy = c; } catch (e) {}

/* ---------------- formatting ---------------- */
const fx = () => pf?.fx_rates?.[ccy] ?? 1;
const money = (usd, o = {}) => new Intl.NumberFormat('en-US', {style:'currency', currency:ccy, minimumFractionDigits:o.dec ?? 0, maximumFractionDigits:o.dec ?? 0, ...(o.compact ? {notation:'compact', maximumFractionDigits:1} : {})}).format(Number(usd || 0) * fx());
const smoney = (usd, o) => (usd >= 0 ? '+' : '−') + money(Math.abs(usd), o);
const pct = (n, d = 2) => `${Number(n || 0).toFixed(d)}%`;
const spct = (n, d = 2) => `${Number(n) >= 0 ? '+' : '−'}${Math.abs(Number(n || 0)).toFixed(d)}%`;
const spp = (n, d = 2) => `${Number(n) >= 0 ? '+' : '−'}${Math.abs(Number(n || 0)).toFixed(d)} pp`;
const cls = (n) => Number(n) >= 0 ? 'pos' : 'neg';
const fmtDate = (s) => s ? new Date((s.length === 10 ? s + 'T00:00:00Z' : s)).toLocaleDateString('en-US', {month:'short', day:'numeric', year:'numeric', timeZone:'UTC'}) : '—';
const fmtTime = (s) => s ? new Date(s).toLocaleTimeString('en-US', {hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false, timeZone:'UTC'}) + ' UTC' : '';
const fmtDT = (s) => s ? `${fmtDate(s)} ${fmtTime(s)}` : '—';
const rolename = (k) => ({monitor:'Trigger engine', orchestrator:'Orchestrator', research:'Research', analysis:'Analysis', portfolio:'Portfolio', human:'Analyst', analyst:'Analyst', presenter:'Presenter'})[k] || k;
const rolemark = (k) => ({monitor:'◷', orchestrator:'✦', research:'⌕', analysis:'≋', portfolio:'▥', human:'◇', presenter:'✳'})[k] || '•';
const holding = (t) => pf?.holdings.find(h => h.ticker === t);

/* ---------------- api ---------------- */
async function api(path, method = 'GET', data) {
  const r = await fetch(path, {method, headers:{'Content-Type':'application/json'}, body: data === undefined ? undefined : JSON.stringify(data), cache:'no-store'});
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || 'The server returned an error.');
  return j;
}
function notice(msg, error = false) {
  const t = $('toast'); t.textContent = msg; t.classList.toggle('error', error); t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3800);
}
function setConnection(ok) { $('connectionText').textContent = ok ? 'CONNECTED' : 'OFFLINE'; q('.live-indicator').classList.toggle('offline', !ok); }
async function refresh(force = false) {
  try { apply(await api('/api/state'), force); setConnection(true); } catch (e) { setConnection(false); }
}
async function post(path, data = {}, msg) {
  if (busy) return; busy = true; updateBar();
  try { apply(await api(path, 'POST', data), true); if (msg) notice(msg); }
  catch (e) { notice(e.message, true); }
  finally { busy = false; updateBar(); }
}
function apply(state, force) {
  S = state; pf = state.portfolio; caseObj = state.case;
  $('topClock').textContent = `As of ${fmtDT(pf.as_of)}`;
  $('sideRefresh').textContent = `Last refresh ${fmtTime(pf.as_of)}`;
  const pfSig = JSON.stringify([pf.nav, pf.holdings.map(h => h.alert), pf.review_items.length, S.history.length, caseObj?.status, ccy]);
  const caseSig = caseObj ? `${caseObj.id}:${caseObj.version}` : 'none';
  if (force || pfSig !== lastPfSig) { lastPfSig = pfSig; renderDashboard(); }
  if (force || caseSig !== lastCaseSig) {
    lastCaseSig = caseSig; renderCase(); renderWorkspace(); renderControl(); renderSide(); renderAlertBanner();
    if (!$('reportBackdrop').classList.contains('is-hidden')) renderReport();
  }
  renderConnections();
  if (caseObj && lastAlertId !== null && caseObj.id !== lastAlertId && caseObj.status === 'active') notice(`New alert ${caseObj.id}: ${caseObj.trigger_summary}`);
  if (lastAlertId !== null) lastAlertId = caseObj?.id ?? 'none';
  updateBar();
}

/* ---------------- views ---------------- */
function switchView(view) {
  currentView = view;
  const url = new URL(location.href); if (view === 'dashboard') url.searchParams.delete('view'); else url.searchParams.set('view', view);
  history.replaceState({}, '', url.pathname + url.search);
  all('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.view === view));
  $('dashboardView').classList.toggle('is-hidden', view !== 'dashboard');
  $('caseView').classList.toggle('is-hidden', view !== 'case');
  $('controlView').classList.toggle('is-hidden', view !== 'control');
  $('breadView').textContent = {dashboard:'Portfolio dashboard', case:'Investigation', control:'Agent control room'}[view];
  $('runBar').classList.toggle('is-hidden', view !== 'control');
  document.body.classList.toggle('with-runbar', view === 'control');
  window.scrollTo({top:0});
  if (view === 'dashboard' && pf) requestAnimationFrame(drawProfitLine);
}

/* ---------------- dashboard ---------------- */
function renderDashboard() {
  if (!pf) return;
  $('pfSub').textContent = `Net asset value ${money(pf.nav)} · since inception ${fmtDate(pf.inception)} · values in ${ccy}${ccy !== pf.base_currency ? ' (converted from USD)' : ''}`;
  renderAlertBanner();
  const p = pf.pnl, r = pf.risk;
  const kpis = [
    ['Net asset value', money(pf.nav), `Invested ${money(pf.invested)} · cash ${money(pf.cash)} (${pct(pf.cash_weight, 1)})`, ''],
    ['Total P&L since inception', smoney(p.total), `${spct(p.total_pct)} on ${money(pf.capital_invested)} invested capital`, cls(p.total)],
    ['Unrealized P&L', smoney(p.unrealized), `${spct(p.unrealized_pct)} vs cost basis · today ${smoney(p.day_change)}`, cls(p.unrealized)],
    ['Realized P&L', smoney(p.realized), `${pf.rebalances.length} quarterly rebalancings`, cls(p.realized)],
    ['Trading costs', money(pf.costs.total), `Avg ${pf.costs.avg_bps} bps of turnover · ${pf.costs.pct_of_gross}% of gross gains`, ''],
    ['Risk margin (1-day VaR 95%)', money(r.var95_1d), `${r.breaches ? r.breaches + ' limit breach' + (r.breaches > 1 ? 'es' : '') : 'No limit breaches'} · tightest: ${esc(r.min_headroom.ticker)} ${r.min_headroom.pp.toFixed(1)} pp headroom`, r.breaches ? 'neg' : ''],
  ];
  $('kpiGrid').innerHTML = kpis.map(([l, v, n, c]) => `<div class="kpi"><span>${l}</span><strong class="${c}" title="${esc(v)}">${esc(v)}</strong><small>${n}</small></div>`).join('');
  $('benchName').textContent = pf.benchmark_name;
  $('returnsBody').innerHTML = Object.values(pf.returns).map(x => `<tr><td><b>${x.label}</b></td><td class="muted">${fmtDate(x.from)}</td><td class="num ${cls(x.portfolio)}">${spct(x.portfolio)}</td><td class="num">${spct(x.benchmark)}</td><td class="num ${cls(x.relative)}">${spp(x.relative)}</td></tr>`).join('');
  $('cashFlowNote').textContent = pf.cash_flow_note;
  $('breachPill').textContent = `${r.breaches} breach${r.breaches === 1 ? '' : 'es'}`;
  $('breachPill').classList.toggle('pill-bad', r.breaches > 0);
  $('riskGrid').innerHTML = [
    ['Largest position', `${r.largest_position.ticker} · ${pct(r.largest_position.weight)}`],
    ['Top 3 holdings', pct(r.top3_weight)],
    ['Tightest limit headroom', `${r.min_headroom.ticker} · ${r.min_headroom.pp.toFixed(2)} pp`],
    ['1-day VaR (95%)', `${money(r.var95_1d)} · ${pct(100 * r.var95_1d / pf.nav)} of NAV`],
    ['Volatility assumption', `${r.assumed_annual_vol_pct}% annualized`],
    ['Cash vs target', `${pct(pf.cash_weight)} vs ${pct(pf.cash_target, 1)}`],
  ].map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join('');
  drawDonut(); drawProfitLine();
  $('rbBody').innerHTML = pf.rebalances.map(x => `<tr><td>${fmtDate(x.date)}</td><td class="muted">${fmtDate(x.until)}</td><td class="num ${cls(x.profit_since)}">${smoney(x.profit_since)}</td><td class="num">${smoney(x.realized_gain)}</td><td class="num">${money(x.trading_cost)}</td><td class="num muted">${x.cost_bps}</td></tr>`).join('');
  $('sectorList').innerHTML = pf.sectors.map(s => {
    const scale = Math.max(s.limit, s.weight) * 1.08;
    return `<div class="sector-row ${s.breach ? 'breach' : ''}"><div class="sector-top"><b>${esc(s.sector)}</b><span>${pct(s.weight, 1)} <em>· target ${pct(s.target, 1)} · limit ${pct(s.limit, 0)}</em></span></div>
      <div class="meter"><i style="width:${100 * s.weight / scale}%"></i><u style="left:${100 * s.target / scale}%" title="Target"></u><s style="left:${100 * s.limit / scale}%" title="Limit"></s></div></div>`;
  }).join('') + `<p class="pf-foot">Bar = current weight · thin mark = target · red mark = limit.</p>`;
  $('reviewItems').innerHTML = pf.review_items.map(i => `<li class="ri-${i.kind}"><span>${{case:'◎', breach:'!', watch:'△', scheduled:'◷'}[i.kind] || '•'}</span><div>${esc(i.text)}${i.kind === 'case' ? ' <button class="text-button" data-view="case">Open →</button>' : ''}</div></li>`).join('');
  $('holdingsNav').textContent = money(pf.invested) + ' invested';
  $('holdingsBody').innerHTML = pf.holdings.map(h => `<tr data-holding="${esc(h.ticker)}" class="${h.alert && h.alert !== 'Near limit' ? 'picked' : ''}">
    <td class="tk">${esc(h.ticker)}</td><td>${esc(h.name)}<div class="sub">${esc(h.sector)}</div></td><td class="num">${h.shares.toLocaleString('en-US')}</td>
    <td class="num">${money(h.price, {dec:2})}</td><td class="num ${h.day_return ? cls(h.day_return) : 'muted'}">${h.day_return ? spct(h.day_return) : '0.00%'}</td>
    <td class="num">${money(h.value)}</td><td class="num ${h.breach ? 'breach' : ''}">${pct(h.weight)}</td><td class="num muted">${pct(h.target_weight, 1)}</td>
    <td class="num muted">${money(h.cost_basis)}</td><td class="num ${cls(h.unrealized)}">${smoney(h.unrealized)}</td><td class="num ${cls(h.return_pct)}">${spct(h.return_pct, 1)}</td>
    <td>${h.alert ? `<span class="alert-chip ${h.alert === 'Near limit' ? 'watch' : h.alert === 'Limit breach' ? 'bad' : 'case'}">${esc(h.alert)}</span>` : '<span class="muted">—</span>'}</td></tr>`).join('');
  $('holdingsFoot').innerHTML = `<tr><td colspan="5"><b>Cash</b></td><td class="num">${money(pf.cash)}</td><td class="num">${pct(pf.cash_weight)}</td><td class="num muted">${pct(pf.cash_target, 1)}</td><td colspan="4"></td></tr>
    <tr class="total"><td colspan="5"><b>Total</b></td><td class="num"><b>${money(pf.nav)}</b></td><td class="num">100.00%</td><td></td><td class="num muted">${money(pf.holdings.reduce((a, h) => a + h.cost_basis, 0))}</td><td class="num ${cls(pf.pnl.unrealized)}"><b>${smoney(pf.pnl.unrealized)}</b></td><td colspan="2"></td></tr>`;
  $('costPill').textContent = `Trading costs to date ${money(pf.costs.total)}`;
  $('txBody').innerHTML = pf.transactions.map(t => `<tr><td>${fmtDate(t.date)}</td><td><span class="tx ${t.type.toLowerCase()}">${t.type}</span></td><td class="tk">${t.ticker}</td><td class="num">${t.shares}</td><td class="num">${money(t.price, {dec:2})}</td><td class="num">${money(t.value)}</td><td class="num muted">${money(t.cost, {dec:2})}</td></tr>`).join('');
  $('caseHistory').innerHTML = S.history.slice(0, 5).map(c => `<div class="hist-row"><div><b>${esc(c.id)}</b> <span class="muted">· ${fmtDate(c.date)} · ${esc(c.tickers.join(', '))}</span></div><p>${esc(c.trigger)}</p><small>${esc(c.outcome)} · ${esc(c.status)}</small></div>`).join('') || '<div class="empty-copy">No prior investigations.</div>';
}
function renderAlertBanner() { keepInputs($('alertBanner'), renderAlertBannerInner); }
function renderAlertBannerInner() {
  const el = $('alertBanner');
  if (!caseObj) { el.classList.add('is-hidden'); return; }
  const c = caseObj, sev = {critical:'Critical', high:'High', medium:'Medium', low:'Low priority'}[c.severity] || 'Medium';
  const drop = c.rules.find(r => r.rule === 'pnl_drop'), watch = c.config.mode === 'watch';
  el.className = `alert-card card sev-${c.severity}`;
  const title = watch ? `${c.config.primary} volatility rising: 30-day ${c.config.vol_now}% vs ${c.config.vol_hist}% average`
    : `${c.config.tickers.map(t => `${t} ${spct(c.config.moves[t], 1)}`).join(' · ')} — ${drop ? 'unrealized P&L down ' + Math.abs(drop.change_pct).toFixed(1) + '% vs prior close' : c.rules.some(r => r.rule === 'weight_limit') ? 'position above policy limit' : 'abnormal price move'}`;
  el.innerHTML = `<div class="alert-icon">${c.severity === 'critical' ? '!!' : c.severity === 'high' ? '!' : c.severity === 'low' ? 'i' : '△'}</div>
    <div class="alert-main"><div class="alert-tags"><span class="sev">${sev} severity</span><span class="mono">${esc(c.id)}</span><span>${fmtDT(c.created_at)}</span><span class="status">${esc(c.case_status)}</span></div>
      <h3>${esc(title)}</h3>
      <ul>${c.rules.map(r => `<li>${esc(r.text)}</li>`).join('')}</ul></div>
    <div class="alert-side"><div>${watch ? `<small>Loss so far</small><b>None</b><small>Early warning</small>` : `<small>P&amp;L impact</small><b class="${cls(c.impact.pnl_change)}">${smoney(c.impact.pnl_change)}</b><small>NAV ${spct(c.impact.nav_change_pct)}</small>`}</div>
      ${EMBED ? (c.report ? `<button class="button button-primary" data-open-report>${watch ? 'Open brief →' : 'Open one-page report →'}</button>` : '')
        : `<button class="button button-primary" data-view="case">${c.status === 'active' ? 'Investigate →' : 'Open case →'}</button>`}</div>`;
  if (!EMBED) return;
  el.insertAdjacentHTML('beforeend', analystFlowHTML(c));
}

/* ---------------- embedded analyst flow: investigating → report → accept or steer ---------------- */
const STAGE_OF = {alerted:0, planned:0, research_done:0, replan_sent:0, directive_received:0, directive_sent:0, initial_workers_done:1, followup_done:1,
  directive_research_done:1, analysis_done:2, reanalysis_done:2, directive_reranked:2, portfolio_requested:3, portfolio_done:3, finalized:4, reviewed:4};
const DIR_EFFECT = (d) => d.kind === 'reject' ? `The Orchestrator has the Analysis agent re-rank the explanations without “${esc(d.hypothesis)}”, re-checks the evidence and sends you an updated report.`
  : d.kind === 'focus' ? 'The Orchestrator sends the Research agent to that source, has Analysis re-rank, re-checks the evidence and sends you an updated report.'
  : 'The Orchestrator turns your question into a Research task, has Analysis re-rank with the answer, re-checks the evidence and sends you an updated report.';
function watchFlowHTML(c) {
  const hist = c.report_history || [], cur = hist.at(-1), r = c.report, k = c.risk;
  if (c.status === 'active') {
    const esc8 = c.phase === 'w_escalated' || c.phase === 'w_options_done';
    const stages = esc8 ? ['Escalation received', 'Preparing options', 'Writing escalated brief'] : ['Triage: low priority', 'Checking why volatility is rising', 'Measuring the risk', 'Writing a watch brief'];
    const st = esc8 ? (c.phase === 'w_escalated' ? 1 : 2) : ({alerted:0, w_planned:1, w_research_done:2, w_risk_done:3}[c.phase] ?? 0);
    const [who, what] = activeOf(c);
    return `<div class="af">
      <div class="af-k"><span class="af-pulse"></span>${esc8 ? 'YOUR ESCALATION IS BEING HANDLED' : 'EARLY WARNING · our agents noticed this before it affected the portfolio'}</div>
      <ol class="af-steps" style="grid-template-columns:repeat(${stages.length},minmax(0,1fr))">${stages.map((t, i) => `<li class="${i < st ? 'done' : i === st ? 'cur' : ''}"><span>${i < st ? '✓' : i + 1}</span>${t}</li>`).join('')}</ol>
      <p class="af-now">${esc((who ? rolename(who) + ': ' : '') + (what || c.phase_label))}</p></div>`;
  }
  if (!cur || !r) return '';
  const src = r.citations.slice(0, 3);
  const body = `<div class="af-report"><div class="af-rh"><span class="af-k">${r.escalated ? 'ESCALATED BRIEF' : 'WATCH BRIEF'} v${cur.version} · LOW PRIORITY</span><button class="text-button" data-open-report>Open full brief →</button></div>
    <h4>Suggested next step: ${esc(r.recommendation)}</h4>
    <p><b>What we noticed:</b> 30-day volatility ${r.vol_now}% vs ${r.vol_hist}% average. No loss and no limit breach so far.</p>
    <p><b>Why it may be rising:</b> ${esc(r.explanation)}</p>
    <ul class="af-src">${src.map(e => `<li><a href="#" class="src-link" data-src="${esc(e.id)}"><b>${esc(e.id)}</b> ${esc(e.headline)}</a> <small>${esc(e.source)}</small></li>`).join('')}</ul>
    <p><b>Risk if it continues:</b> one-day VaR ${money(k.var_then)} → ${money(k.var_now)}; a 2-sigma monthly move ≈ ${money(k.stress_loss)} (${k.stress_pct_nav}% of NAV).</p>
    ${r.escalated ? `<p><b>Options:</b> ${r.scenarios.map(x => `${esc(x.name)} (${money(x.estimated_cost, {dec:2})})`).join(' · ')}</p>` : `<p class="af-unc"><b>The agents will alert you again if:</b> ${esc(r.watch_triggers.join('; '))}.</p>`}</div>`;
  if (c.status === 'reviewed') {
    const hr = c.human_review;
    return `<div class="af">${body}<div class="af-done">✓ ${hr?.decision === 'mark_for_approval' ? `You marked “${esc(hr.scenario)}” for approval.` : r.escalated ? 'You accepted the escalated brief.' : 'Acknowledged. The Orchestrator keeps watching and will alert you if a trigger is hit.'} No trade was executed.</div></div>`;
  }
  const sc = (r.scenarios || []).filter(x => x.id !== 'hold');
  return `<div class="af">${body}
    <div class="af-decide"><span class="af-k">YOUR DECISION</span>
      ${r.escalated ? `<div class="af-acc"><button class="button button-primary" data-accept="ack">✓ Accept brief</button><span class="muted">or</span><select class="rev-select" data-keep="approve-scn">${sc.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select><button class="button button-ghost" data-accept="approve">Mark for approval</button></div>`
        : `<div class="af-acc"><button class="button button-primary" data-accept="ack">✓ Acknowledge · keep watching</button><button class="button button-ghost" data-escalate>Escalate to a full review →</button></div>
           <p class="ws-hint" style="color:var(--muted)">Escalating asks the Orchestrator to prepare pre-emptive options before the decision date.</p>`}</div></div>`;
}
function analystFlowHTML(c) {
  if (c.config.mode === 'watch') return watchFlowHTML(c);
  const a = c.analysis, hist = c.report_history || [], cur = hist.at(-1), prev = hist.at(-2);
  const dirs = c.directives || [], lastDir = dirs.at(-1);
  const steering = c.status === 'active' && lastDir && !hist.some(h => h.cause === lastDir.id);
  const adm = c.evidence.filter(e => e.admissible).length, exc = c.evidence.length - adm;
  // 1 · agents working (automatic investigation, or the analyst's request being handled)
  if (c.status === 'active') {
    const st = c.gate_pending ? 2 : STAGE_OF[c.phase] ?? 0;
    const stages = ['Gathering evidence', 'Ranking explanations', 'Checking the evidence', 'Writing the report'];
    const [who, what] = activeOf(c);
    return `<div class="af">
      ${steering ? `<div class="af-req"><span class="af-k">YOUR REQUEST ${esc(lastDir.id)}</span><p>${lastDir.kind === 'reject' ? `Reject “${esc(lastDir.hypothesis)}”: ${esc(lastDir.text)}` : `“${esc(lastDir.text)}”`}</p><div class="af-eff"><b>What the Orchestrator does with it:</b> ${DIR_EFFECT(lastDir)}</div></div>`
        : `<div class="af-k"><span class="af-pulse"></span>OUR AGENTS ARE INVESTIGATING · started automatically when the alert fired</div>`}
      <ol class="af-steps">${stages.map((t, i) => `<li class="${i < st ? 'done' : i === st ? 'cur' : ''}"><span>${i < st ? '✓' : i + 1}</span>${t}</li>`).join('')}</ol>
      <p class="af-now">${c.gate_pending ? 'The Orchestrator is checking whether the evidence is strong enough to report to you.' : esc((who ? rolename(who) + ': ' : '') + (what || c.phase_label))}</p>
      <div class="af-mini"><span><b>${adm}</b> sources found</span><span><b>${exc}</b> excluded</span>${a ? `<span>Leading so far: <b>${esc(a.driver)}</b> (${esc(a.confidence)})</span>` : ''}</div></div>`;
  }
  if (!cur) return '';
  const r = c.report, ev = Object.fromEntries(c.evidence.map(e => [e.id, e]));
  const top = a.hypotheses.find(h => !h.rejected);
  const keySrc = (top?.support || []).slice(0, 3).map(i => ev[i]).filter(Boolean);
  // 2 · what changed because of the analyst's decision
  const answered = prev && dirs.find(d => d.id === cur.cause);
  const row = (k, p, n) => `<tr><td>${k}</td><td>${esc(p)}</td><td>→</td><td class="${p !== n ? 'chg' : ''}">${esc(n)}${p === n ? ' <small>(unchanged)</small>' : ''}</td></tr>`;
  const diff = answered ? `<div class="af-diff"><span class="af-k">WHAT CHANGED BECAUSE OF YOUR DECISION</span>
      <p class="af-you">You: ${answered.kind === 'reject' ? `rejected “${esc(answered.hypothesis)}”` : `“${esc(answered.text)}”`}</p>
      ${answered.answer ? `<p class="af-ans"><b>Orchestrator:</b> ${esc(answered.answer)}</p>` : ''}
      <table>${row('Cause', prev.driver, cur.driver)}${row('Confidence', prev.confidence, cur.confidence)}${row('Suggested step', prev.recommendation, cur.recommendation)}${row('Sources', String(prev.sources), String(cur.sources))}</table></div>` : '';
  const head = `<div class="af-report"><div class="af-rh"><span class="af-k">REPORT v${cur.version} FROM THE ORCHESTRATOR</span><button class="text-button" data-open-report>Open full report →</button></div>
      <h4>Suggested next step: ${esc(r?.recommendation || cur.recommendation)}</h4>
      <p><b>Why it happened:</b> ${esc(a.driver)} · ${esc(a.confidence)} confidence. ${esc(a.rationale)}</p>
      ${keySrc.length ? `<ul class="af-src">${keySrc.map(e => `<li><a href="#" class="src-link" data-src="${esc(e.id)}"><b>${esc(e.id)}</b> ${esc(e.headline)}</a> <small>${esc(e.source)} · ${fmtTime(e.published_at)}</small></li>`).join('')}</ul>` : '<p class="muted">No direct supporting source.</p>'}
      <p class="af-unc"><b>Still uncertain:</b> ${esc(a.unresolved.join('; ') || 'nothing material')}</p></div>`;
  // 3 · reviewed
  if (c.status === 'reviewed') {
    const hr = c.human_review;
    return `<div class="af">${diff}${head}<div class="af-done">✓ You ${hr?.decision === 'mark_for_approval' ? 'accepted the report and marked “' + esc(hr.scenario) + '” for approval' : 'accepted report v' + cur.version}. The Orchestrator closed the case and logged your decision. No trade was executed.</div></div>`;
  }
  // 4 · the analyst decides: accept, or steer through the Orchestrator
  const live = a.hypotheses.filter(h => !h.rejected);
  const sc = (r?.scenarios || []).filter(x => x.id !== 'hold');
  const dis = c.can_direct ? '' : 'disabled';
  return `<div class="af">${diff}${head}
    <div class="af-decide"><span class="af-k">YOUR DECISION</span>
      <div class="af-acc"><button class="button button-primary" data-accept="ack">✓ Accept report</button>
        ${r?.recommendation === 'Review for rebalancing' && sc.length ? `<span class="muted">or</span><select class="rev-select" data-keep="approve-scn">${sc.map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select><button class="button button-ghost" data-accept="approve">Accept &amp; mark for approval</button>` : ''}</div>
      <div class="af-or">or steer the investigation through the Orchestrator</div>
      <div class="ws-ask"><input data-keep="ask" class="ws-input" placeholder="Ask a follow-up, e.g. Was there a CPI release?" maxlength="280" ${dis}/><button class="button button-ghost button-small" data-ask ${dis}>Ask →</button></div>
      <div class="ws-focus"><span>Reject an explanation</span>${live.map(h => `<button class="ws-pill rej" data-reject-open="${esc(h.name)}" ${dis}>✗ ${esc(h.name)}</button>`).join('')}</div>
      ${rejectOpen && live.some(h => h.name === rejectOpen) ? `<div class="ws-reject"><input data-keep="reject-reason" class="ws-input" placeholder="Why reject “${esc(rejectOpen)}”? (optional)" maxlength="200"/><button class="button button-primary button-small" data-reject-confirm="${esc(rejectOpen)}">Send to Orchestrator</button><button class="ws-link" data-reject-cancel>Cancel</button></div>` : ''}
      <div class="ws-focus"><span>Direct research to</span><button class="ws-pill" data-focus="company" ${dis}>Company filings</button><button class="ws-pill" data-focus="sector" ${dis}>Sector &amp; peers</button><button class="ws-pill" data-focus="macro" ${dis}>Macro calendar</button></div>
      ${c.can_direct ? '' : `<p class="ws-hint">${esc(c.direct_reason)}</p>`}</div></div>`;
}

/* ---------------- analyst workspace: findings, evidence, uncertainty, progress + direction ---------------- */
let rejectOpen = null;
function keepInputs(host, fn) {   // re-render without losing what the analyst is typing
  const vals = {}; let focus = null;
  host.querySelectorAll('[data-keep]').forEach(el => { vals[el.dataset.keep] = el.value; if (el === document.activeElement) focus = el.dataset.keep; });
  fn();
  host.querySelectorAll('[data-keep]').forEach(el => { if (vals[el.dataset.keep] != null) el.value = vals[el.dataset.keep]; });
  if (focus) host.querySelector(`[data-keep="${focus}"]`)?.focus();
}
function workspaceHTML(c) {
  const a = c.analysis, ev = c.evidence, dirs = c.directives || [];
  const evById = Object.fromEntries(ev.map(e => [e.id, e]));
  const chip = (id) => `<span class="ws-cite" title="${esc(evById[id]?.headline || '')}">${esc(id)}</span>`;
  // Task progress
  const tasks = c.tasks.filter(t => t.status !== 'superseded');
  const [nowAgent, nowText] = activeOf(c);
  const progress = `<div class="ws-tasks">${tasks.map(t => `<span class="ws-task ${t.status}"><b>${esc(t.id)}</b>${esc(rolename(t.agent))}<i>${t.status === 'completed' ? '✓' : '…'}</i></span>`).join('') || '<span class="muted">No tasks yet</span>'}</div>
    <p class="ws-now">${c.status === 'active' ? `<b>Now:</b> ${esc(rolename(nowAgent))}: ${esc(nowText || c.next_action)}` : c.status === 'awaiting_review' ? '<b>Now:</b> waiting for your review' : '<b>Closed</b> · no trade executed'}</p>`;
  // Findings
  const findings = a ? a.hypotheses.map(h => {
    const isTop = !h.rejected && h.rank === 1;
    const rej = rejectOpen === h.name && !h.rejected;
    return `<div class="ws-hyp ${h.rejected ? 'rejected' : ''} ${isTop ? 'top' : ''}">
      <div class="ws-hyp-top"><span class="ws-rank">${h.rank}</span><b>${esc(h.name)}</b>${isTop ? `<span class="ws-conf c-${esc(a.confidence.toLowerCase())}">${esc(a.confidence)} confidence</span>` : ''}
        ${h.rejected ? '<span class="ws-rej-tag">Rejected by you</span>' : c.can_direct && !rej ? `<button class="ws-link" data-reject-open="${esc(h.name)}">Reject</button>` : ''}</div>
      <p>${esc(h.assessment)}${h.rejected ? ` · <i>${esc(h.rejected_reason)}</i>` : ''}</p>
      <div class="ws-ev"><span>For</span>${h.support.map(chip).join('') || '<span class="muted">—</span>'}<span>Against</span>${h.contradict.map(chip).join('') || '<span class="muted">—</span>'}</div>
      ${rej ? `<div class="ws-reject"><input data-keep="reject-reason" class="ws-input" placeholder="Why reject it? (optional)" maxlength="200"/><button class="button button-primary button-small" data-reject-confirm="${esc(h.name)}">Send to Orchestrator</button><button class="ws-link" data-reject-cancel>Cancel</button></div>` : ''}
    </div>`; }).join('') : '<p class="muted ws-empty">The Analysis agent has not ranked explanations yet.</p>';
  // Uncertainty
  const unc = a ? `<div class="ws-unc"><div><span>Confidence</span><b class="c-${esc(a.confidence.toLowerCase())}">${esc(a.confidence)}</b></div><div><span>Evidence check</span><b>${a.needs_more_research ? 'More research needed' : a.classification === 'unresolved' ? 'Cause unresolved' : 'Sufficient'}</b></div><div><span>Research passes</span><b>${c.tasks.filter(t => t.agent === 'research').length}</b><small class="muted" style="display:block;font-size:9.5px">${c.tasks.filter(t => t.agent === 'research' && t.inputs?.directive_id).length ? c.tasks.filter(t => t.agent === 'research' && t.inputs?.directive_id).length + ' requested by you' : ''}</small></div></div>
    <ul class="ws-open">${a.unresolved.map(u => `<li>${esc(u)}</li>`).join('') || '<li>No open questions</li>'}</ul>` : '<p class="muted ws-empty">Uncertainty is assessed after the first findings.</p>';
  // Conversation with the Orchestrator
  const thread = dirs.map(d => `<div class="ws-q"><span>You · ${esc(d.id)}</span>${d.kind === 'reject' ? `Reject <b>${esc(d.hypothesis)}</b>: ${esc(d.text)}` : d.kind === 'focus' ? `Direct research: ${esc(d.text)}` : esc(d.text)}</div>
    ${d.answer ? `<div class="ws-a"><span>Orchestrator</span>${esc(d.answer)}</div>` : `<div class="ws-a pending"><span>Orchestrator</span>Working on it with the ${d.kind === 'reject' ? 'Analysis' : 'Research'} agent…</div>`}`).join('');
  const dis = c.can_direct ? '' : 'disabled';
  const ask = `<div class="ws-thread">${thread || '<p class="muted ws-empty">Ask the Orchestrator a follow-up question, or point the investigation somewhere specific. It assigns the work to the right agent and answers here.</p>'}</div>
    <div class="ws-ask"><input data-keep="ask" class="ws-input" placeholder="e.g. Was there any filing before the drop?" maxlength="280" ${dis}/><button class="button button-primary button-small" data-ask ${dis}>Ask →</button></div>
    <div class="ws-focus"><span>Direct research to</span><button class="ws-pill" data-focus="company" ${dis}>Company filings</button><button class="ws-pill" data-focus="sector" ${dis}>Sector &amp; peers</button><button class="ws-pill" data-focus="macro" ${dis}>Macro calendar</button></div>
    ${c.can_direct ? '' : `<p class="ws-hint">${esc(c.direct_reason)}</p>`}`;
  // Source evidence
  const adm = ev.filter(e => e.admissible), exc = ev.filter(e => !e.admissible);
  const src = ev.length ? `<ul class="ws-src">${[...adm, ...exc].map(e => `<li class="${e.admissible ? '' : 'excluded'}"><b>${esc(e.id)}</b> ${esc(e.headline)}<small>${esc(e.source)} · ${e.published_at ? 'published ' + fmtDT(e.published_at) : 'no verifiable time'} · ${e.admissible ? esc(e.relevance) : 'Excluded: ' + esc(e.exclusion_reason)}</small></li>`).join('')}</ul>` : '<p class="muted ws-empty">No sources yet.</p>';
  return `<div class="ws">
    <div class="ws-col">
      <section class="ws-sec"><h5>TASK PROGRESS</h5>${progress}</section>
      <section class="ws-sec"><h5>FINDINGS · RANKED EXPLANATIONS</h5>${findings}</section>
      <section class="ws-sec"><h5>UNCERTAINTY</h5>${unc}</section>
    </div>
    <div class="ws-col">
      <section class="ws-sec ws-chat"><h5>ASK OR DIRECT THE ORCHESTRATOR</h5>${ask}</section>
      <section class="ws-sec"><h5>SOURCE EVIDENCE <span class="muted">· ${adm.length} admitted · ${exc.length} excluded</span></h5>${src}</section>
    </div></div>`;
}
function renderWorkspace() {   // standalone Investigation page (the embedded dashboard renders it in the alert card)
  const host = $('caseWorkspace'); if (!host) return;
  host.classList.toggle('is-hidden', !caseObj || EMBED);
  if (!caseObj || EMBED) return;
  keepInputs(host, () => { host.innerHTML = `<div class="card-header"><div><span class="overline">INVESTIGATION WORKSPACE</span><h2>Findings, evidence and direction</h2></div></div>${workspaceHTML(caseObj)}`; });
}
function drawDonut() {
  // Order by policy target weight (fixed), so each holding keeps its colour when prices move.
  const items = [...pf.holdings].sort((a, b) => b.target_weight - a.target_weight || a.ticker.localeCompare(b.ticker));
  // Categorical slots in fixed order (validated reference palette); remaining holdings and cash in neutral greys.
  const segs = items.slice(0, 7).map((h, i) => ({label:h.ticker, name:h.name, value:h.value, color:SERIES[i]}));
  const rest = items.slice(7);
  segs.push({label:`Other (${rest.length})`, name:rest.map(h => h.ticker).join(', '), value:rest.reduce((a, h) => a + h.value, 0), color:'#a3abb6'});
  segs.push({label:'Cash', name:'Cash', value:pf.cash, cash:true});
  const total = pf.nav, cx = 110, cy = 110, R = 104, r = 68;
  let a0 = -Math.PI / 2; const svg = $('donut'); svg.innerHTML = '';
  segs.forEach((seg, i) => {
    const a1 = a0 + 2 * Math.PI * seg.value / total, large = a1 - a0 > Math.PI ? 1 : 0;
    const P = (rad, ang) => `${cx + rad * Math.cos(ang)},${cy + rad * Math.sin(ang)}`;
    const path = document.createElementNS(SVGNS, 'path');
    path.setAttribute('d', `M${P(R, a0)} A${R},${R} 0 ${large} 1 ${P(R, a1)} L${P(r, a1)} A${r},${r} 0 ${large} 0 ${P(r, a0)} Z`);
    path.setAttribute('fill', seg.cash ? '#d6d9de' : seg.color); path.setAttribute('stroke', '#fff'); path.setAttribute('stroke-width', '2');
    path.dataset.idx = i;
    const t = document.createElementNS(SVGNS, 'title'); t.textContent = `${seg.label}${seg.cash ? '' : ' · ' + seg.name}: ${money(seg.value)} (${(100 * seg.value / total).toFixed(1)}%)`; path.appendChild(t);
    svg.appendChild(path); a0 = a1;
  });
  $('donutTotal').textContent = money(total, {compact:true});
  $('donutLegend').innerHTML = segs.map((seg, i) => `<li data-idx="${i}" title="${esc(seg.name)}"><i style="background:${seg.cash ? '#d6d9de' : seg.color}"></i>${esc(seg.label)}<b>${(100 * seg.value / total).toFixed(1)}%</b></li>`).join('');
  const hl = (idx) => { all('#donut path').forEach(p => p.style.opacity = idx == null || p.dataset.idx == idx ? 1 : .35); all('#donutLegend li').forEach(li => li.classList.toggle('hl', li.dataset.idx == idx)); };
  svg.onmouseover = (e) => { const p = e.target.closest('path'); if (p) hl(p.dataset.idx); }; svg.onmouseleave = () => hl(null);
  $('donutLegend').onmouseover = (e) => { const li = e.target.closest('li'); if (li) hl(li.dataset.idx); }; $('donutLegend').onmouseleave = () => hl(null);
}
function niceStep(raw) { const p = Math.pow(10, Math.floor(Math.log10(raw || 1))), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }
function drawProfitLine() {
  if (!pf) return;
  const svg = $('profitLine'), wrap = $('lineWrap');
  if (!wrap.clientWidth) return;
  const W = Math.max(320, wrap.clientWidth), H = 250, m = {t:14, r:16, b:28, l:62}, iw = W - m.l - m.r, ih = H - m.t - m.b;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const pts = pf.history.map(p => ({...p, v:p.profit * fx()}));
  const rb = new Map(pf.rebalances.map(r => [r.date.slice(0, 7), r]));
  const maxV = Math.max(...pts.map(p => p.v)), minV = Math.min(0, ...pts.map(p => p.v));
  const step = niceStep((maxV - minV) / 4), yMax = Math.ceil(maxV / step) * step, yMin = Math.floor(minV / step) * step;
  const x = i => m.l + iw * i / (pts.length - 1), y = v => m.t + ih * (1 - (v - yMin) / (yMax - yMin));
  const tick = v => new Intl.NumberFormat('en-US', {style:'currency', currency:ccy, notation:'compact', maximumFractionDigits:1}).format(v);
  let g = '';
  for (let v = yMin; v <= yMax + 1e-9; v += step) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="${v === 0 ? '#c3c2b7' : '#e1e0d9'}" stroke-width="1"/><text x="${m.l - 8}" y="${y(v) + 3.5}" text-anchor="end" font-size="10" fill="#898781" style="font-variant-numeric:tabular-nums">${tick(v)}</text>`;
  pts.forEach((p, i) => { if (p.date.slice(5, 7) === '01') g += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#898781">${p.date.slice(0, 4)}</text>`; });
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const base = y(Math.max(0, yMin));
  g += `<path d="${line}L${x(pts.length - 1)},${base}L${x(0)},${base}Z" fill="#184f95" opacity=".07"/><path d="${line}" fill="none" stroke="#2a78d6" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  pts.forEach((p, i) => { if (rb.has(p.date.slice(0, 7))) g += `<circle cx="${x(i)}" cy="${y(p.v)}" r="4" fill="#2a78d6" stroke="#fff" stroke-width="2"/>`; });
  const last = pts[pts.length - 1];
  g += `<circle cx="${x(pts.length - 1)}" cy="${y(last.v)}" r="4.5" fill="#2a78d6" stroke="#fff" stroke-width="2"/><text x="${x(pts.length - 1) - 8}" y="${y(last.v) - 10}" text-anchor="end" font-size="11" font-weight="800" fill="#0b0b0b">${money(last.profit)}</text>`;
  g += `<line id="xhair" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" stroke="#898781" stroke-width="1" visibility="hidden"/><circle id="xdot" r="5" fill="#2a78d6" stroke="#fff" stroke-width="2" visibility="hidden"/><rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" id="lineHit"/>`;
  svg.innerHTML = g;
  const tip = $('vizTip'), xh = svg.querySelector('#xhair'), xd = svg.querySelector('#xdot');
  const lastRb = (d) => { let hit = null; for (const r of pf.rebalances) if (r.date.slice(0, 7) <= d.slice(0, 7)) hit = r; return hit; };
  svg.querySelector('#lineHit').onmousemove = (e) => {
    const box = svg.getBoundingClientRect(), sx = (e.clientX - box.left) * W / box.width;
    const i = Math.max(0, Math.min(pts.length - 1, Math.round((sx - m.l) / iw * (pts.length - 1)))), p = pts[i];
    xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('visibility', 'visible');
    xd.setAttribute('cx', x(i)); xd.setAttribute('cy', y(p.v)); xd.setAttribute('visibility', 'visible');
    const r = rb.get(p.date.slice(0, 7)), prev = lastRb(p.date);
    let h = `<b>${fmtDate(p.date)}${r ? ' · Rebalanced' : ''}</b><div><span>Cumulative profit</span><span>${smoney(p.profit)}</span></div>`;
    if (r) h += `<div><span>Realized at rebalance</span><span>${smoney(r.realized_gain)}</span></div><div><span>Trading cost</span><span>${money(r.trading_cost)}</span></div><div><span>Earned until next</span><span>${smoney(r.profit_since)}</span></div>`;
    else if (prev) h += `<div><span>Since ${fmtDate(prev.date)} rebalance</span><span>${smoney(p.profit - prev.profit_at_rebalance)}</span></div>`;
    tip.innerHTML = h; tip.hidden = false;
    const px = x(i) * box.width / W, tw = tip.offsetWidth;
    tip.style.left = (px + 12 + tw > box.width ? Math.max(0, px - tw - 12) : px + 12) + 'px';
    tip.style.top = Math.max(0, y(p.v) * box.height / H - tip.offsetHeight - 12) + 'px';
  };
  svg.querySelector('#lineHit').onmouseleave = () => { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); xd.setAttribute('visibility', 'hidden'); };
}

/* ---------------- holding drawer ---------------- */
async function openHolding(ticker) {
  const h = holding(ticker); if (!h) return;
  $('drawerBackdrop').classList.remove('is-hidden');
  $('drawerBody').innerHTML = `<div class="empty-copy">Loading ${esc(ticker)}…</div>`;
  let d; try { d = await api('/api/holding?ticker=' + encodeURIComponent(ticker)); } catch (e) { $('drawerBody').innerHTML = `<div class="empty-copy">${esc(e.message)}</div>`; return; }
  const prices = d.prices, W = 420, H = 120, m = 6;
  const lo = Math.min(...prices.map(p => p.close)), hi = Math.max(...prices.map(p => p.close));
  const X = i => m + (W - 2 * m) * i / (prices.length - 1), Y = v => m + (H - 2 * m) * (1 - (v - lo) / ((hi - lo) || 1));
  const path = prices.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.close).toFixed(1)}`).join('');
  const first = prices[0].close, lastP = prices[prices.length - 1].close, chg = 100 * (lastP / first - 1);
  const c = d.constraints;
  $('drawerBody').innerHTML = `<div class="overline">HOLDING DETAIL</div><h2 class="drawer-title">${esc(h.ticker)} · ${esc(h.name)}</h2><p class="muted small">${esc(h.sector)} · ${h.shares.toLocaleString('en-US')} shares · last ${money(h.price, {dec:2})} <span class="${h.day_return ? cls(h.day_return) : ''}">${h.day_return ? spct(h.day_return) : ''}</span></p>
    <div class="drawer-sec"><div class="pf-panel-head"><b>Price · last ${prices.length} sessions</b><small>${spct(chg)} over period · ${money(lo, {dec:2})}–${money(hi, {dec:2})}</small></div>
      <svg viewBox="0 0 ${W} ${H}" class="spark" role="img" aria-label="${esc(h.ticker)} price history"><path d="${path}" fill="none" stroke="#2a78d6" stroke-width="2" stroke-linejoin="round"/><circle cx="${X(prices.length - 1)}" cy="${Y(lastP)}" r="4" fill="#2a78d6" stroke="#fff" stroke-width="2"/></svg>
      <div class="spark-axis"><span>${fmtDate(prices[0].date)}</span><span>${fmtDate(prices[prices.length - 1].date)}</span></div></div>
    <div class="drawer-grid"><div><span>Market value</span><b>${money(h.value)}</b></div><div><span>Weight</span><b class="${h.breach ? 'neg' : ''}">${pct(h.weight)}</b></div><div><span>Target / limit</span><b>${pct(c.target_weight, 1)} / ${pct(c.max_weight, 1)}</b></div><div><span>Headroom</span><b>${h.headroom_pp.toFixed(2)} pp</b></div><div><span>Cost basis</span><b>${money(h.cost_basis)}</b></div><div><span>Unrealized P&amp;L</span><b class="${cls(h.unrealized)}">${smoney(h.unrealized)} (${spct(h.unrealized_pct, 1)})</b></div><div><span>${esc(c.sector)} sector</span><b>${pct(c.sector_weight, 1)} of ${pct(c.sector_limit, 0)} limit</b></div><div><span>Alert status</span><b>${esc(h.alert || 'None')}</b></div></div>
    <div class="drawer-sec"><div class="pf-panel-head"><b>Related announcements</b></div><ul class="ann-list">${d.announcements.map(a => `<li><time>${fmtDate(a.date)}</time><div><b>${esc(a.headline)}</b><small>${esc(a.source)}</small></div></li>`).join('')}</ul></div>
    <div class="drawer-sec"><div class="pf-panel-head"><b>Investigation history</b></div>${d.history.length ? d.history.map(x => `<div class="hist-row"><div><b>${esc(x.id)}</b> <span class="muted">· ${fmtDate(x.date)}</span></div><p>${esc(x.trigger)}</p><small>${esc(x.outcome)} · ${esc(x.status)}</small></div>`).join('') : '<p class="muted small">No prior investigations.</p>'}</div>`;
}

/* ---------------- investigation ---------------- */
const STATUS_BADGE = (c) => c.status === 'active' ? ['status-blue', 'INVESTIGATING'] : c.status === 'awaiting_review' ? (c.case_status.includes('incomplete') ? ['status-orange', 'READY · EVIDENCE INCOMPLETE'] : ['status-orange', 'READY FOR REVIEW']) : ['status-mint', 'REVIEWED'];
function phaseProgress(c) {
  return {alerted:6, planned:16, research_done:26, initial_workers_done:34, analysis_done:42, replan_sent:48, followup_done:56, reanalysis_done:63, portfolio_requested:72, portfolio_done:82, finalized:92, reviewed:100, directive_received:58, directive_sent:62, directive_research_done:66, directive_reranked:70, w_planned:25, w_research_done:50, w_risk_done:75, w_escalated:60, w_options_done:80}[c.phase] ?? 5;
}
function narrative(c) {
  const a = c.analysis, sc = c.scenarios, T = c.config.primary, tk = c.config.tickers.join(', ');
  switch (c.phase) {
    case 'alerted': return ['ALERT RAISED', 'A monitoring rule fired', `${c.trigger_summary}. The Orchestrator is planning the investigation.`, 'NEXT · Research and exposure checks'];
    case 'planned': return ['INVESTIGATING', 'Research and exposure checks running', `Evidence on ${tk} is being gathered while portfolio exposure and limits are checked in parallel.`, 'NEXT · First evidence'];
    case 'research_done': return ['EVIDENCE', 'First-pass evidence received', c.config.initial_signal === 'company' ? `A company disclosure from ${T} precedes the move, and peers diverged.` : `Peers moved similarly; no company-specific disclosure was found. One unverifiable post was excluded.`, 'NEXT · Exposure results'];
    case 'initial_workers_done': return ['EXPOSURE', 'Portfolio impact calculated', `P&L impact ${smoney(c.impact.pnl_change)}; ${c.drift.breaches.length ? 'limit breached: ' + c.drift.breaches.join(', ') : 'all limits within policy'}.`, 'NEXT · Compare explanations'];
    case 'analysis_done': return ['EVIDENCE CHECK', a.needs_more_research ? 'Explanation not yet supported' : 'Explanation supported', a.rationale, a.needs_more_research ? 'NEXT · Targeted follow-up research' : 'NEXT · Hold vs rebalance'];
    case 'replan_sent': return ['FOLLOW-UP', `Targeted research pass ${c.loops + 1}`, 'The question was narrowed to the specific gap rather than repeating the broad search.', 'NEXT · Follow-up evidence'];
    case 'followup_done': return ['FOLLOW-UP', 'New evidence received', c.followup_signal === 'sector' ? 'Industry and sector-index evidence returned.' : 'No new verified catalyst found.', 'NEXT · Re-rank explanations'];
    case 'reanalysis_done': return ['EVIDENCE CHECK', a.needs_more_research ? 'One more question to test' : 'Explanation settled with stated uncertainty', a.rationale, a.needs_more_research ? 'NEXT · Final targeted search' : 'NEXT · Hold vs rebalance'];
    case 'portfolio_requested': return ['DECISION SUPPORT', 'Comparing Hold with rebalancing', `Scenarios use current prices, targets, limits and ${c.config.fee_bps} bps estimated costs.`, 'NEXT · Scenarios'];
    case 'portfolio_done': return ['DECISION SUPPORT', `Suggested: ${sc.recommendation}`, sc.rationale, 'NEXT · One-page report'];
    case 'directive_received': return ['YOUR REQUEST', 'The Orchestrator received your request', `${c.directives.at(-1).text}`, 'NEXT · Routed to a worker'];
    case 'directive_sent': return ['YOUR REQUEST', c.directives.at(-1).kind === 'reject' ? 'Re-ranking without the rejected explanation' : 'Researching your request', c.directives.at(-1).text, 'NEXT · Findings'];
    case 'directive_research_done': return ['YOUR REQUEST', 'Research answered your request', c.directives.at(-1).research_answer || '', 'NEXT · Re-rank explanations'];
    case 'directive_reranked': return ['YOUR REQUEST', 'Explanations updated', `Best explanation now: ${a.driver} (${a.confidence} confidence).`, 'NEXT · Answer and updated scenarios'];
    case 'w_planned': case 'w_research_done': case 'w_risk_done': case 'w_escalated': case 'w_options_done':
      return ['WATCH', c.phase_label, 'Low-priority check: no loss so far; the agents surface the rising risk early.', 'NEXT · ' + c.next_action];
    case 'finalized': return ['READY FOR REVIEW', c.case_status, 'The one-page report is ready. Acknowledge it, request more investigation, or mark an action for approval. No order is placed.', 'NEXT · Reviewer decision'];
    default: return ['REVIEWED', c.case_status, 'The decision is recorded in the audit trail. No order was placed.', 'COMPLETE'];
  }
}
function insightsHTML(c) {
  const a = c.analysis, d = c.drift;
  const ins = [['⊙', 'Event', `${c.config.tickers.map(t => `${t} ${spct(c.config.moves[t], 1)}`).join(', ')} vs benchmark ${spct(c.config.benchmark_return, 1)}.`, ''],
    ['≋', 'Explanation', a ? `${a.driver} · ${a.confidence} confidence.` : 'Comparing company, sector and macro explanations.', 'violet'],
    ['▥', 'Portfolio', d ? `P&L ${smoney(c.impact.pnl_change)}; ${d.breaches.length ? 'breach: ' + d.breaches.join(', ') : 'within all limits'}.` : 'Exposure check running.', 'warn'],
    ['⌕', 'Evidence', a ? (a.needs_more_research ? 'Follow-up research in progress.' : `${c.evidence.filter(e => e.admissible).length} timestamped sources admitted; ${c.evidence.filter(e => !e.admissible).length} excluded.`) : 'Gathering sources.', 'success']];
  if (c.scenarios) ins.push(['◇', 'Suggested next step', `${c.scenarios.recommendation}. ${c.scenarios.rationale}`, '']);
  return '<div class="insight-list">' + ins.map(([i, t, dd, k]) => `<div class="insight-row"><div class="insight-dot ${k}">${i}</div><div><b>${t}</b><p>${esc(dd)}</p></div></div>`).join('') + '</div>';
}
function renderCase() {
  const c = caseObj;
  $('navCaseBadge').classList.toggle('is-hidden', !(c && ['active', 'awaiting_review'].includes(c.status)));
  $('caseEmpty').classList.toggle('is-hidden', !!c); $('caseLive').classList.toggle('is-hidden', !c);
  $('openReportTop').classList.toggle('is-hidden', !(c && c.report));
  if (!c) { $('caseHeading').textContent = 'No open investigation'; $('caseSubheading').textContent = 'Alerts open here when a monitoring rule fires.'; return; }
  const [bcls, btxt] = STATUS_BADGE(c);
  $('caseHeading').textContent = `${c.config.tickers.join(' · ')} — ${c.case_status}`;
  $('caseSubheading').textContent = `${c.id} · opened ${fmtDT(c.created_at)} · evidence cutoff ${fmtTime(c.cutoff)}`;
  $('caseStatusTag').textContent = btxt; $('eventID').textContent = c.id;
  $('eventTitle').textContent = c.config.tickers.map(t => `${holding(t)?.name || t} ${spct(c.config.moves[t], 1)}`).join(' · ');
  $('eventSubtitle').textContent = c.rules.map(r => r.text).join(' · ');
  $('eventPnl').textContent = smoney(c.impact.pnl_change);
  const d = c.drift;
  const metrics = [
    ['BENCHMARK', spct(c.config.benchmark_return, 1), 'Same window'],
    ['NAV CHANGE', spct(c.impact.nav_change_pct), `${money(c.impact.nav_before)} → ${money(c.impact.nav_after)}`],
    ['UNREALIZED P&L', smoney(c.impact.unrealized_after), `was ${smoney(c.impact.unrealized_before)} at prior close`],
    ['POLICY STATUS', d ? (d.breaches.length ? `${d.breaches.length} breach` : 'Within limits') : '—', d ? (d.breaches.join(', ') || 'Position and sector limits') : 'Awaiting exposure check'],
  ];
  $('caseMetrics').innerHTML = metrics.map(([k, v, n], i) => `<div class="metric-card card"><span>${k}</span><strong class="${i === 3 && d ? (d.breaches.length ? 'breach' : 'safe') : ''}">${esc(v)}</strong><small>${esc(n)}</small></div>`).join('');
  $('impactNote').textContent = d ? 'Calculated by the Portfolio Worker' : 'Awaiting exposure check';
  $('impactBody').innerHTML = c.config.tickers.map(t => {
    const h = holding(t), im = d?.impact.find(x => x.ticker === t);
    return `<tr class="picked"><td class="tk">${t}</td><td>${esc(h?.name)}</td><td class="num ${cls(c.config.moves[t])}">${spct(c.config.moves[t], 1)}</td><td class="num ${im ? cls(im.pnl_change) : ''}">${im ? smoney(im.pnl_change) : '—'}</td><td class="num muted">${im ? pct(im.weight_before) : '—'}</td><td class="num ${im?.breach ? 'breach' : ''}">${im ? pct(im.weight_after) : '—'}</td><td class="num muted">${pct(h?.target_weight, 1)}</td><td class="num muted">${pct(h?.max_weight, 1)}</td><td>${im ? (im.breach ? '<span class="alert-chip bad">Above limit</span>' : Math.abs(im.drift_pp) > 1 ? `<span class="alert-chip watch">${spp(im.drift_pp, 1)} vs target</span>` : '<span class="alert-chip ok">Within policy</span>') : '—'}</td></tr>`;
  }).join('');
  $('stageHeadline').textContent = c.phase_label;
  $('stageBadge').className = 'status-badge ' + bcls; $('stageBadge').textContent = btxt;
  $('phaseFill').style.width = phaseProgress(c) + '%';
  const n = narrative(c);
  $('narrativePanel').innerHTML = `<div class="mini-overline">${esc(n[0])}</div><h3>${esc(n[1])}</h3><p>${esc(n[2])}</p><div class="narrative-action">${esc(n[3])}</div>`;
  $('stageHelper').textContent = `${c.tasks.length} tasks · ${c.tasks.filter(t => t.agent === 'research').length} research pass(es) · ${c.evidence.filter(e => e.admissible).length} sources admitted`;
  $('insightsPanel').innerHTML = insightsHTML(c);
  $('activityCount').textContent = `${c.activity.filter(l => l.agent !== 'presenter').length} updates`;
  $('analystTimeline').innerHTML = [...c.activity].reverse().filter(l => l.agent !== 'presenter').slice(0, 9).map(l => `<div class="timeline-item"><span class="timeline-dot">${rolemark(l.agent)}</span><div><b>${esc(l.title)}</b><p>${esc(l.detail)}</p><time>${fmtTime(l.time)} · ${rolename(l.agent)}</time></div></div>`).join('');
  const m = c.report;
  $('memoPanel').innerHTML = !m ? `<div class="empty-copy"><div style="font-size:34px;color:#b9c9d4;margin-bottom:12px">▤</div><b style="color:#5b6e7f">Report in preparation</b><p style="margin-top:8px">The report combines verified evidence, portfolio impact, hold-versus-rebalance scenarios and open questions. Reviewer sign-off is always required.</p></div>`
    : `<div class="memo-ready"><span class="memo-priority">${esc(c.case_status.toUpperCase())}</span><h3>${esc(m.recommendation)}</h3><p>${esc(m.recommendation_rationale)}</p>
       <div class="memo-line"><span>Explanation</span><b>${esc(m.driver)} · ${esc(m.confidence)}</b></div><div class="memo-line"><span>P&amp;L impact</span><b>${smoney(m.impact.pnl_change)}</b></div><div class="memo-line"><span>Limit breaches</span><b>${m.impact.breaches.length ? esc(m.impact.breaches.join(', ')) : 'None'}</b></div><div class="memo-line"><span>Sources cited</span><b>${m.citations.length}</b></div>
       ${c.human_review ? `<div class="reviewed-indicator">✓ ${esc(c.human_review.decision_label)}${c.human_review.scenario ? ' · ' + esc(c.human_review.scenario) : ''} · no trade executed</div>` : ''}
       <div class="review-actions"><button class="button button-primary" data-open-report>Open one-page report →</button></div></div>`;
}

/* ---------------- one-page report ---------------- */
function openReport() { if (!caseObj?.report) return; $('reportBackdrop').classList.remove('is-hidden'); renderReport(); }
function renderReport() {
  const c = caseObj, m = c?.report;
  if (!m) { $('reportBackdrop').classList.add('is-hidden'); return; }
  if (document.activeElement?.id === 'reviewNote') return;
  if (m.kind === 'watch') { renderWatchMemo(c, m); return; }
  const ev = Object.fromEntries(c.evidence.map(e => [e.id, e]));
  const refNo = Object.fromEntries(m.citations.map((s, i) => [s.id, i + 1]));
  const cite = (ids) => ids.length ? ids.map(i => `<a href="#" class="fn" data-src="${esc(i)}" title="Open source ${esc(i)}">[${refNo[i] || esc(i)}]</a>`).join(' ') : '—';
  const sc = m.scenarios, reviewed = c.human_review;
  const fmtLong = (s) => s ? new Date(s).toLocaleString('en-GB', {day:'numeric', month:'long', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'UTC', hour12:false}) + ' UTC' : '—';
  const evShort = m.tickers.map(t => `${t} ${spct(m.impact.holdings.find(h => h.ticker === t)?.return_pct ?? 0, 1)}`).join(', ');
  const status = reviewed ? `Reviewed: ${reviewed.decision_label}` : c.case_status;
  const breaches = m.impact.breaches.length ? m.impact.breaches.join(', ') : 'None';
  const dirs = m.analyst_directives || [];
  $('reportBody').innerHTML = `
  <div class="memo">
  <div class="memo-band"><span>NORTHSTAR ASSET MANAGEMENT · PORTFOLIO INTELLIGENCE</span><span>INTERNAL · CONFIDENTIAL</span></div>
  <header class="memo-title"><h1>Investment Advisory Memorandum</h1><p>${esc(m.tickers.join(' and '))}: material price event of ${fmtDate(m.as_of)}</p></header>
  <table class="memo-meta"><tbody>
    <tr><th>To</th><td>Portfolio Manager, Northstar Growth Portfolio</td><th>Reference</th><td>${esc(m.event_id)} · Version ${m.version || 1}</td></tr>
    <tr><th>From</th><td>Portfolio Intelligence (Orchestrator)</td><th>Evidence cut-off</th><td>${fmtLong(m.as_of)}</td></tr>
    <tr><th>Date</th><td>${fmtLong(m.generated_at)}</td><th>Status</th><td>${esc(status)}</td></tr>
    <tr><th>Subject</th><td colspan="3">${esc(evShort)} against benchmark; assessment of cause, portfolio impact and options</td></tr>
  </tbody></table>

  <section class="memo-exec"><h2>Executive summary</h2>
    <p><b>Recommendation: ${esc(m.recommendation)}.</b> ${esc(m.recommendation_rationale)}</p>
    <p>The portfolio's profit and loss changed by <b>${smoney(m.impact.pnl_change)}</b> (${spct(m.impact.nav_change_pct)} of net asset value). The most likely cause is assessed as <b>${esc(m.driver.toLowerCase())}</b>, with <b>${esc(m.confidence.toLowerCase())}</b> confidence. Policy limit breaches: <b>${esc(breaches)}</b>. This memorandum is advisory; no transaction has been or will be executed without separate approval.</p>
  </section>

  <section class="memo-sec"><h2><span>1.</span> Event</h2><p>${esc(m.event_summary)}</p></section>

  <section class="memo-sec"><h2><span>2.</span> Portfolio impact</h2>
    <table class="memo-tbl kv"><tbody>
      <tr><th>Change in profit and loss</th><td class="${cls(m.impact.pnl_change)}">${smoney(m.impact.pnl_change)}</td><th>Net asset value</th><td>${money(m.impact.nav_before)} → ${money(m.impact.nav_after)}</td></tr>
      <tr><th>Change in net asset value</th><td class="${cls(m.impact.nav_change_pct)}">${spct(m.impact.nav_change_pct)}</td><th>Policy limit breaches</th><td class="${m.impact.breaches.length ? 'neg' : ''}">${esc(breaches)}</td></tr>
    </tbody></table>
    <table class="memo-tbl"><thead><tr><th>Holding</th><th class="num">Price move</th><th class="num">P&amp;L contribution</th><th class="num">Weight before</th><th class="num">Weight after</th><th class="num">Target</th><th class="num">Limit</th></tr></thead><tbody>
    ${m.impact.holdings.map(h => `<tr><td>${h.ticker}</td><td class="num ${cls(h.return_pct)}">${spct(h.return_pct, 1)}</td><td class="num ${cls(h.pnl_change)}">${smoney(h.pnl_change)}</td><td class="num">${pct(h.weight_before)}</td><td class="num ${h.breach ? 'neg' : ''}">${pct(h.weight_after)}</td><td class="num">${pct(h.target_weight, 1)}</td><td class="num">${pct(h.max_weight, 1)}</td></tr>`).join('')}</tbody></table></section>

  <section class="memo-sec"><h2><span>3.</span> Assessment of cause</h2>
    <p>${esc(m.explanation)} Overall confidence: <b>${esc(m.confidence)}</b>.</p>
    <table class="memo-tbl"><thead><tr><th>Rank</th><th>Explanation</th><th>Assessment</th><th>Supporting</th><th>Contradicting</th></tr></thead><tbody>${m.hypotheses.map(h => `<tr class="${h.rejected ? 'struck' : ''}"><td>${h.rank}</td><td><b>${esc(h.name)}</b>${h.rejected ? '<br/><small>Set aside at the portfolio manager\'s direction</small>' : ''}</td><td>${esc(h.assessment)}</td><td>${cite(h.support)}</td><td>${cite(h.contradict)}</td></tr>`).join('')}</tbody></table>
    <p class="memo-note"><b>Matters requiring further review:</b> ${esc(m.unresolved.join('; ') || 'None identified')}.</p>
    ${dirs.length ? `<p class="memo-note"><b>Direction received from the portfolio manager:</b> ${dirs.map(d => `${esc(d.id)}, ${d.kind === 'reject' ? `set aside the ${esc((d.hypothesis || '').toLowerCase())} explanation (${esc(d.text)})` : d.kind === 'focus' ? `directed research to ${esc((d.text || '').replace(/^Investigate /, '').replace(/\.$/, ''))}` : `asked “${esc(d.text)}”`}`).join('; ')}.</p>` : ''}
  </section>

  <section class="memo-sec"><h2><span>4.</span> Options considered</h2>
    <table class="memo-tbl"><thead><tr><th>Option</th><th>Proposed transactions</th><th class="num">Estimated cost</th><th>Considerations</th></tr></thead><tbody>
    ${sc.map(s => `<tr><td><b>${esc(s.name)}</b></td><td>${s.trades.length ? s.trades.map(t => `${t.action === 'BUY' ? 'Buy' : 'Sell'} ${t.ticker}, approx. ${t.shares.toLocaleString('en-US')} shares (${money(t.value)}); weight ${pct(t.weight_from, 1)} → ${pct(t.weight_to, 1)}`).join('<br/>') : 'No transactions'}</td><td class="num">${money(s.estimated_cost, {dec:2})}</td><td>${esc(s.summary)} ${esc(s.tradeoff)}</td></tr>`).join('')}</tbody></table></section>

  <section class="memo-sec"><h2><span>5.</span> Recommendation</h2><p class="memo-rec"><b>${esc(m.recommendation)}.</b> ${esc(m.recommendation_rationale)}</p></section>

  <section class="memo-sec"><h2><span>6.</span> Authorisation and controls</h2>
    <p>This memorandum is advisory only. It cannot place orders; any transaction requires separate approval and execution outside this system. Research passes: ${m.research_passes}. Work orders: ${esc(m.task_ids.join(', '))}.</p>
    <table class="memo-sign"><tbody>
      <tr><th>Prepared by</th><td>Portfolio Intelligence (Orchestrator, with Research, Analysis and Portfolio agents)</td><td>${fmtLong(m.generated_at)}</td></tr>
      <tr><th>Reviewed by</th><td>${reviewed ? 'Portfolio Manager' : '<span class="memo-blank">Awaiting review</span>'}</td><td>${reviewed ? fmtLong(reviewed.at) : ''}</td></tr>
      <tr><th>Decision</th><td colspan="2">${reviewed ? esc(reviewed.decision_label) + (reviewed.scenario ? ': ' + esc(reviewed.scenario) : '') + '. No trade executed.' : '<span class="memo-blank">Pending</span>'}</td></tr>
    </tbody></table>
    ${(c.reviews || []).filter(r => r !== reviewed).map(r => `<p class="memo-note">Prior review: ${esc(r.decision_label)} on ${fmtLong(r.at)}${r.note ? ' (“' + esc(r.note) + '”)' : ''}.</p>`).join('')}
    ${!reviewed && c.status === 'awaiting_review' ? `<div class="no-print rev-box"><textarea class="review-note" id="reviewNote" placeholder="Reviewer note (optional; used as the follow-up question if you request more investigation)"></textarea>
      <div class="review-actions"><button class="button button-primary" data-review="acknowledged">✓ Acknowledge</button><button class="button button-ghost" data-review="more_investigation" ${c.loops >= c.max_loops ? 'disabled title="Research budget used"' : ''}>Request more investigation</button>
      ${sc.filter(s => s.id !== 'hold').length ? `<select id="approvalScenario" class="rev-select">${sc.filter(s => s.id !== 'hold').map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select><button class="button button-ghost" data-review="mark_for_approval">Mark for approval</button>` : ''}</div></div>` : ''}
  </section>

  <section class="memo-sec memo-refs"><h2>Sources</h2>
    <ol>${m.citations.map(s => `<li id="src-${s.id}"><a href="#" class="src-link" data-src="${esc(s.id)}">${esc(ev[s.id]?.headline)}</a>. <i>${esc(s.source)}</i>, published ${fmtLong(s.published_at)}; retrieved ${fmtLong(ev[s.id]?.retrieved_at)}. Ref. ${esc(s.id)}.</li>`).join('')}</ol>
    ${m.excluded.length ? `<p class="memo-note">Excluded from the assessment: ${m.excluded.map(x => `<a href="#" class="src-link" data-src="${esc(x.id)}">${esc(x.id)}</a> (${esc(x.reason.toLowerCase())})`).join('; ')}.</p>` : ''}
    <p class="memo-note no-print"><i>Select any source to view its full record.</i></p>
  </section>
  <footer class="memo-foot">This memorandum was prepared from information available at the evidence cut-off and is intended for internal use by the portfolio management team. It does not constitute investment advice or an instruction to trade.</footer>
  </div>
  <footer class="rep-foot no-print"><button class="button button-ghost" onclick="window.print()">Print / save PDF</button><a class="button button-ghost" href="/api/export" download>Export audit JSON</a></footer>`;
}

function renderWatchMemo(c, m) {
  const ev = Object.fromEntries(c.evidence.map(e => [e.id, e])), k = m.risk, reviewed = c.human_review;
  const fmtLong = (s) => s ? new Date(s).toLocaleString('en-GB', {day:'numeric', month:'long', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'UTC', hour12:false}) + ' UTC' : '—';
  const T = m.tickers[0];
  $('reportBody').innerHTML = `<div class="memo">
  <div class="memo-band"><span>NORTHSTAR ASSET MANAGEMENT · PORTFOLIO INTELLIGENCE</span><span>INTERNAL · LOW PRIORITY</span></div>
  <header class="memo-title"><h1>${m.escalated ? 'Risk Watch Note: Escalated' : 'Risk Watch Note'}</h1><p>${esc(T)}: volatility rising ahead of a scheduled decision</p></header>
  <table class="memo-meta"><tbody>
    <tr><th>To</th><td>Portfolio Manager, Northstar Growth Portfolio</td><th>Reference</th><td>${esc(m.event_id)} · Version ${m.version}</td></tr>
    <tr><th>From</th><td>Portfolio Intelligence (Orchestrator)</td><th>As of</th><td>${fmtLong(m.as_of)}</td></tr>
    <tr><th>Date</th><td>${fmtLong(m.generated_at)}</td><th>Status</th><td>${esc(reviewed ? 'Reviewed: ' + reviewed.decision_label : c.case_status)}</td></tr>
  </tbody></table>
  <section class="memo-exec"><h2>Summary</h2><p><b>Recommendation: ${esc(m.recommendation)}.</b> ${esc(m.recommendation_rationale)}</p></section>
  <section class="memo-sec"><h2><span>1.</span> Observation</h2><p>${esc(m.event_summary)}</p></section>
  <section class="memo-sec"><h2><span>2.</span> Likely drivers</h2><p>${esc(m.explanation)}</p>
    <ol class="memo-refs-inline">${m.citations.map(s => `<li><a href="#" class="src-link" data-src="${esc(s.id)}">${esc(ev[s.id]?.headline)}</a>. <i>${esc(s.source)}</i>, published ${fmtLong(s.published_at)}. Ref. ${esc(s.id)}.</li>`).join('')}</ol></section>
  <section class="memo-sec"><h2><span>3.</span> Portfolio exposure</h2>
    <table class="memo-tbl kv"><tbody>
      <tr><th>Position value</th><td>${money(k.position_value)} (${pct(k.weight)} of NAV)</td><th>Policy limit</th><td>${pct(k.max_weight, 1)} · headroom ${k.headroom_pp} pp</td></tr>
      <tr><th>One-day VaR (95%)</th><td>${money(k.var_then)} → ${money(k.var_now)}</td><th>2-sigma monthly move</th><td>${money(k.stress_loss)} (${k.stress_pct_nav}% of NAV)</td></tr>
      <tr><th>Loss to date</th><td>None</td><th>Limit breaches</th><td>None</td></tr>
    </tbody></table></section>
  ${m.escalated ? `<section class="memo-sec"><h2><span>4.</span> Options considered</h2><table class="memo-tbl"><thead><tr><th>Option</th><th>Proposed transactions</th><th class="num">Estimated cost</th><th>Considerations</th></tr></thead><tbody>
    ${m.scenarios.map(s => `<tr><td><b>${esc(s.name)}</b></td><td>${s.trades.length ? s.trades.map(t => `Sell ${t.ticker}, approx. ${t.shares.toLocaleString('en-US')} shares (${money(t.value)}); weight ${pct(t.weight_from, 1)} → ${pct(t.weight_to, 1)}`).join('<br/>') : 'No transactions'}</td><td class="num">${money(s.estimated_cost, {dec:2})}</td><td>${esc(s.tradeoff)}</td></tr>`).join('')}</tbody></table></section>`
    : `<section class="memo-sec"><h2><span>4.</span> Monitoring</h2><p>The Orchestrator will continue to watch the position and will escalate automatically if any of the following occurs: ${esc(m.watch_triggers.join('; '))}.</p></section>`}
  <section class="memo-sec"><h2><span>5.</span> Authorisation and controls</h2><p>This note is advisory only and cannot place orders.</p>
    <table class="memo-sign"><tbody><tr><th>Prepared by</th><td>Portfolio Intelligence (Orchestrator, with Research and Portfolio agents)</td><td>${fmtLong(m.generated_at)}</td></tr>
      <tr><th>Reviewed by</th><td>${reviewed ? 'Portfolio Manager' : '<span class="memo-blank">Awaiting review</span>'}</td><td>${reviewed ? fmtLong(reviewed.at) : ''}</td></tr>
      <tr><th>Decision</th><td colspan="2">${reviewed ? esc(reviewed.decision_label) + (reviewed.scenario ? ': ' + esc(reviewed.scenario) : '') + '. No trade executed.' : '<span class="memo-blank">Pending</span>'}</td></tr></tbody></table></section>
  <footer class="memo-foot">Prepared from information available at the time stated and intended for internal use by the portfolio management team. It does not constitute investment advice or an instruction to trade.</footer>
  </div><footer class="rep-foot no-print"><button class="button button-ghost" onclick="window.print()">Print / save PDF</button><a class="button button-ghost" href="/api/export" download>Export audit JSON</a></footer>`;
}

/* ---------------- source record viewer ---------------- */
function openSource(id) {
  const c = caseObj, e = c?.evidence.find(x => x.id === id);
  if (!e) return;
  const fmtLong = (s) => s ? new Date(s).toLocaleString('en-GB', {day:'numeric', month:'long', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'UTC', hour12:false}) + ' UTC' : 'Not verifiable';
  const task = c.tasks.find(t => t.result && [...(t.result.evidence_ids || []), ...(t.result.new_evidence_ids || []), ...(t.result.excluded || [])].includes(id));
  const hyps = (c.analysis?.hypotheses || []).flatMap(h => [...(h.support.includes(id) ? [`Supports “${h.name}”`] : []), ...(h.contradict.includes(id) ? [`Contradicts “${h.name}”`] : [])]);
  const mins = e.published_at ? Math.round((new Date(c.cutoff) - new Date(e.published_at)) / 60000) : null;
  $('srcBody').innerHTML = `<div class="src-band"><span>SOURCE RECORD · ${esc(e.id)}</span><span class="src-status ${e.admissible ? 'in' : 'out'}">${e.admissible ? 'Admitted' : 'Excluded'}</span></div>
    <h3>${esc(e.headline)}</h3>
    <blockquote>${esc(e.claim)}</blockquote>
    <table class="src-tbl"><tbody>
      <tr><th>Source</th><td>${esc(e.source)}</td></tr>
      <tr><th>Type</th><td>${esc(e.category)}${e.ticker ? ' · ' + esc(e.ticker) : ''}</td></tr>
      <tr><th>Published</th><td>${fmtLong(e.published_at)}${mins != null ? ` <small>(${mins >= 60 ? Math.floor(mins / 60) + ' h ' : ''}${mins % 60} min before the event cut-off)</small>` : ''}</td></tr>
      <tr><th>Retrieved</th><td>${fmtLong(e.retrieved_at)}</td></tr>
      <tr><th>Relevance</th><td>${esc(e.relevance)}</td></tr>
      ${e.admissible ? '' : `<tr><th>Reason excluded</th><td>${esc(e.exclusion_reason)}</td></tr>`}
      <tr><th>Used in assessment</th><td>${hyps.length ? hyps.map(esc).join('; ') : 'Context only'}</td></tr>
      <tr><th>Retrieved by</th><td>${task ? `${esc(rolename(task.agent))} agent · work order ${esc(task.id)}` : '—'}</td></tr>
    </tbody></table>
    <p class="src-foot">Point-in-time record: only material published before the event cut-off is admitted. Excluded items are kept for audit but not relied on.</p>`;
  $('srcBackdrop').classList.remove('is-hidden');
}

/* ---------------- side panel ---------------- */
function renderSide() {
  const c = caseObj;
  $('sideCase').innerHTML = !c ? `<div class="side-case-blank">No open alerts</div><span class="side-case-hint">Monitoring all 10 holdings.</span>`
    : `<span class="side-case-id">${esc(c.id)}</span><div class="side-case-name">${esc(c.config.tickers.join(' · '))}</div><span class="side-case-pill">${c.status === 'active' ? '● Investigating' : c.status === 'awaiting_review' ? '◇ Ready for review' : '✓ Reviewed'}</span>`;
}

/* ---------------- control room ---------------- */
function renderConnections() {
  $('connList').innerHTML = S.connections.map(c => `<div class="conn"><span class="conn-dot"></span><div><b>${esc(c.name)}</b><small>${esc(c.use)}</small></div><span class="mode mode-${c.mode}">${c.mode.toUpperCase()}</span><time>${fmtTime(c.last_refresh)}</time></div>`).join('');
}
// Which agent acts on the next backend step, per phase.
const ACTIVE_BY_PHASE = {alerted:['orchestrator', 'Planning the investigation and dispatching workers'],
  planned:['research', null], research_done:['portfolio', null], initial_workers_done:['analysis', 'Ranking company, sector and macro explanations'],
  analysis_done:['orchestrator', 'Evaluating the evidence gate'], reanalysis_done:['orchestrator', 'Evaluating the evidence gate'],
  replan_sent:['research', null], followup_done:['analysis', 'Re-ranking explanations with new evidence'],
  portfolio_requested:['portfolio', null], portfolio_done:['orchestrator', 'Writing the one-page advisory'], finalized:['human', 'Reviewing the one-page advisory'],
  directive_received:['orchestrator', 'Routing the analyst request to a worker'], directive_sent:['research', null], directive_research_done:['analysis', 'Re-ranking explanations with the new evidence'],
  directive_reranked:['orchestrator', 'Answering the analyst'],
  w_planned:['research', 'Checking why volatility is rising'], w_research_done:['portfolio', 'Measuring the risk to the portfolio'], w_risk_done:['orchestrator', 'Writing the watch brief'],
  w_escalated:['portfolio', 'Preparing pre-emptive options'], w_options_done:['orchestrator', 'Writing the escalated brief']};
const activeOf = (c) => c?.phase === 'directive_sent' && c.directives?.at(-1)?.kind === 'reject' ? ['analysis', 'Re-ranking without the rejected explanation'] : (c && ACTIVE_BY_PHASE[c.phase]) || [null, null];
const AGENT_TABS = [['orchestrator', 'Orchestrator', 'orchestrator-avatar'], ['research', 'Research', 'research-avatar'], ['analysis', 'Analysis', 'analysis-avatar'], ['portfolio', 'Portfolio', 'portfolio-avatar'], ['human', 'Analyst', 'human-avatar']];
function renderAgentTabs() {
  const c = caseObj, [activeAgent, activeText] = activeOf(c);
  $('agentTabs').innerHTML = AGENT_TABS.map(([key, name, av]) => {
    const tasks = c ? c.tasks.filter(t => t.agent === key) : [];
    const queued = tasks.filter(t => t.status === 'queued'), done = tasks.filter(t => t.status === 'completed');
    const last = c ? [...c.activity].reverse().find(l => l.agent === key) : null;
    let state = 'idle', label = 'IDLE', text = c ? 'Not involved yet' : 'Waiting for an event';
    if (key === activeAgent) {
      state = key === 'human' ? 'waiting' : 'active'; label = key === 'human' ? 'DECISION PENDING' : (autoplay || busy ? 'WORKING' : 'ACTIVE · NEXT');
      text = queued[0] ? `<code>${esc(queued[0].id)}</code>${esc(queued[0].objective)}` : esc(activeText);
    } else if (queued.length) { state = 'queued'; label = `${queued.length} QUEUED`; text = `<code>${esc(queued[0].id)}</code>${esc(queued[0].objective)}`; }
    else if (key === 'human' && c?.human_review) { state = 'done'; label = 'DECIDED'; text = esc(c.human_review.decision_label) + ' · no trade executed'; }
    else if (key === 'human' && c?.directives?.length) { const d = c.directives.at(-1); state = 'queued'; label = 'STEERING'; text = `<code>${esc(d.id)}</code>${esc(d.kind === 'reject' ? 'Rejected ' + d.hypothesis : d.text)}`; }
    else if (key === 'orchestrator' && c) { state = c.status === 'active' ? 'queued' : 'done'; label = c.status === 'active' ? 'COORDINATING' : 'ADVISORY ISSUED'; text = esc(last?.title || 'Event received'); }
    else if (done.length) { state = 'done'; label = 'DONE'; text = `<code>${esc(done[done.length - 1].id)}</code>${esc(last?.title || done[done.length - 1].objective)}`; }
    if (state === 'active') state = 'working';
    const foot = key === 'human' ? 'Final authority · no order routing' : key === 'orchestrator' ? `${c ? c.tasks.length : 0} tasks dispatched${last ? ' · ' + fmtTime(last.time) : ''}` : `${done.length} done${queued.length ? ` · ${queued.length} queued` : ''}${last ? ' · ' + fmtTime(last.time) : ''}`;
    return `<button class="agent-tab ${state} ${logFilter === key ? 'focused' : ''}" data-agent-tab="${key}" role="tab" aria-selected="${logFilter === key}"><div class="at-top"><span class="agent-avatar ${av}">${rolemark(key)}</span><b>${name}</b><span class="at-status"><i></i>${label}</span></div><div class="at-task">${text}</div><div class="at-foot">${foot}</div></button>`;
  }).join('');
}
function renderControl() {
  const c = caseObj;
  renderAgentTabs();
  $('controlEmpty').classList.toggle('is-hidden', !!c); $('controlLive').classList.toggle('is-hidden', !c);
  if (!c) return;
  $('controlCaseId').textContent = `${c.id} / ${c.config.tickers.join(', ')}`;
  $('controlHeadline').textContent = c.phase_label;
  $('controlSubtitle').textContent = c.status === 'active' ? `Next backend action: ${c.next_action}` : c.status === 'reviewed' ? 'Closed by the human reviewer. No trade was executed.' : 'The agents have stopped. The case is with the human reviewer.';
  const passes = c.tasks.filter(t => t.agent === 'research' && !t.inputs?.directive_id).length, asked = c.tasks.filter(t => t.agent === 'research' && t.inputs?.directive_id).length;
  $('loopCounter').innerHTML = `RESEARCH PASSES <b>${passes} / ${c.max_loops + 1}</b>${asked ? ` <small>+${asked} analyst-directed</small>` : ''}`;
  $('cutoffPill').textContent = `Cutoff ${fmtTime(c.cutoff)}`;
  const beforeFirst = ['alerted', 'planned'].includes(c.phase);
  const inFollow = ['analysis_done', 'replan_sent', 'reanalysis_done'].includes(c.phase) && c.analysis?.needs_more_research;
  all('.inject-choice').forEach(b => { b.disabled = !((beforeFirst || inFollow) && c.can_advance) || (!beforeFirst && b.dataset.signal === 'company'); b.classList.toggle('selected', b.dataset.signal === (beforeFirst ? c.config.initial_signal : c.followup_signal)); });
  $('injectionHelper').textContent = beforeFirst ? 'Choose the first-pass branch before R-001 runs.' : inFollow ? 'Choose what the targeted follow-up research will find.' : 'Research input is locked at this stage.';
  const a = c.analysis;
  let gc = '', head = 'Waiting for Analysis Worker', txt = 'The Analysis Worker judges evidence sufficiency and can set needs_more_research.';
  if (a) { if (a.needs_more_research) { gc = 'warn'; head = 'NEEDS MORE RESEARCH'; txt = 'The Orchestrator must replan. ' + a.rationale; } else { gc = 'good'; head = a.classification === 'unresolved' ? 'PROCEED · EVIDENCE INCOMPLETE' : 'PROCEED · EVIDENCE SUFFICIENT'; txt = a.rationale; } }
  renderFlow();
  $('gateDetails').innerHTML =`<div class="gate-callout ${gc}"><span class="gate-icon">${!a ? '⋯' : a.needs_more_research ? '!' : '✓'}</span><div><b>${esc(head)}</b><p>${esc(txt)}</p></div></div>`;
  renderInspector();
  $('logCount').textContent = `${c.activity.length} actions`;
  const logs = [...c.activity].reverse().filter(x => logFilter === 'all' || x.agent === logFilter);
  $('executionLog').innerHTML = logs.length ? logs.map(x => `<div class="log-row"><div class="log-agent">${rolemark(x.agent)}</div><div><strong>${esc(x.title)}</strong><p>${esc(x.detail)}</p><small>${rolename(x.agent)} · ${fmtTime(x.time)} ${x.task_id ? '· ' + esc(x.task_id) : ''}</small></div></div>`).join('') : `<div class="empty-copy">No actions from this agent yet.</div>`;
  $('evidenceLedger').innerHTML = c.evidence.length ? `<div class="evidence-list">${[...c.evidence].reverse().map(e => `<div class="evidence-item ${e.admissible ? '' : 'excluded'}"><div class="evidence-head"><strong>${esc(e.id)} · ${esc(e.category)}</strong><span><span class="mode mode-replay">${esc(e.provenance.toUpperCase())}</span> <span class="source-status ${e.admissible ? '' : 'out'}">${e.admissible ? 'ADMITTED' : 'EXCLUDED'}</span></span></div><p><b>${esc(e.headline)}.</b> ${esc(e.claim)}</p><small>${esc(e.source)} · relevance: ${esc(e.relevance)}${e.exclusion_reason ? ' · ' + esc(e.exclusion_reason) : ''}</small><div class="source-time">Published ${e.published_at ? fmtDT(e.published_at) : 'unknown'} · retrieved ${fmtDT(e.retrieved_at)}</div></div>`).join('')}</div>` : `<div class="empty-copy">No evidence yet. Each item records source, publication time, retrieval time and admissibility.</div>`;
}
/* ---------------- agent interaction swimlane ---------------- */
const LANES = [['monitor', 'Trigger', '◷'], ['orchestrator', 'Orchestrator', '✦'], ['research', 'Research', '⌕'], ['analysis', 'Analysis', '≋'], ['portfolio', 'Portfolio', '▥'], ['human_reviewer', 'Analyst', '◇']];
const laneOf = (k) => LANES.findIndex(l => l[0] === (['human', 'analyst'].includes(k) ? 'human_reviewer' : k));
const laneName = (k) => k === 'human_reviewer' ? 'Analyst (reviewer)' : rolename(k);
const center = (i) => (i + .5) * 100 / LANES.length;
let lastFlowLen = 0;
function flowItems(c) {
  const sub = (m) => {
    const p = m.payload || {};
    if (m.type === 'event') return (p.rules_fired || []).map(r => r.text).join(' · ');
    if (m.type === 'request') return p.objective || '';
    if (m.type === 'advisory') return `Suggested next step: ${p.recommendation || '—'}. Human approval required; no trade executed.`;
    if (m.type === 'directive') return p.text || '';
    if (m.type === 'answer') return p.answer || '';
    if (m.type === 'decision') return [p.scenario, p.note].filter(Boolean).join(' · ') || 'No trade executed.';
    if (p.event_summary) return p.event_summary;
    if (p.driver) return `${p.driver} · ${p.confidence} confidence${p.needs_more_research ? ' · needs more research' : ''}`;
    if (p.recommendation) return `Suggested: ${p.recommendation}`;
    if (p.pnl_change != null) return `P&L ${smoney(p.pnl_change)}${p.limit_breaches?.length ? ' · breach: ' + p.limit_breaches.join(', ') : ' · within limits'}`;
    if (p.new_evidence_ids) return p.supported_hypothesis ? `Supports a ${p.supported_hypothesis} explanation. ${p.remaining_gap || ''}` : (p.remaining_gap || 'No new verified catalyst.');
    return '';
  };
  const items = c.messages.map((m, i) => ({seq:m.seq ?? i, kind:'msg', m, from:m.from, to:m.to, type:m.type, title:m.title, sub:sub(m)}));
  c.activity.filter(x => x.agent === 'orchestrator' && x.seq != null && (x.kind === 'gate' || /^Replanned|^Investigation plan/.test(x.title)))
    .forEach(x => items.push({seq:x.seq, kind:'self', from:'orchestrator', to:'orchestrator', type:x.kind === 'gate' ? 'gate' : 'plan', title:x.title, sub:x.detail}));
  return items.sort((a, b) => a.seq - b.seq);
}
function renderFlow() {
  const c = caseObj; if (!c) return;
  $('flowHead').innerHTML = LANES.map(([k, n, i]) => `<span class="${k === 'human_reviewer' ? 'lane-human' : ''}"><i>${i}</i>${n}</span>`).join('');
  const lanes = LANES.map((l, i) => `<span class="lane-line${i === 5 ? ' human' : ''}" style="left:${center(i)}%"></span>`).join('');
  const items = flowItems(c);
  $('flowCount').textContent = `${c.messages.length} messages`;
  const rows = items.map((it, n) => {
    const a = laneOf(it.from), b = laneOf(it.to), lo = Math.min(a, b), hi = Math.max(a, b);
    const mark = it.kind === 'self' ? `<span class="flow-self" style="left:${center(a)}%"></span>`
      : `<span class="flow-arrow ${b < a ? 'rtl' : 'ltr'}" style="left:${center(lo)}%;width:${center(hi) - center(lo)}%"></span>`;
    const who = it.kind === 'self' ? `<b>Orchestrator decides</b>` : `<b>${esc(laneName(it.from))} → ${esc(laneName(it.to))}</b>`;
    const sel = it.m && (selectedMsgId === it.m.id);
    return `<button class="flow-row t-${it.type}${n === items.length - 1 ? ' latest' : ''}${sel ? ' selected' : ''}" ${it.m ? `data-msgid="${esc(it.m.id)}"` : ''}>
      <div class="flow-track">${lanes}${mark}</div>
      <div class="flow-text"><span class="flow-step">${n + 1}</span><div>${who} <span class="flow-title">${esc(it.title)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</div></div></button>`;
  });
  if (c.status === 'awaiting_review') rows.push(`<div class="flow-row t-wait"><div class="flow-track">${lanes}<span class="flow-wait" style="left:${center(5)}%"></span></div>
      <div class="flow-text"><span class="flow-step">⏸</span><div><b>Waiting for the human reviewer</b><small>The agents have stopped. Only a person can acknowledge, send it back for more investigation, or mark an action for approval.</small></div></div></div>`);
  else if (c.status === 'active') { const nx = activeOf(c)[0]; rows.push(`<div class="flow-row t-next"><div class="flow-track">${lanes}${nx ? `<span class="flow-next" style="left:${center(laneOf(nx))}%"></span>` : ''}</div>
      <div class="flow-text"><span class="flow-step">→</span><div><b>Next</b> <span class="flow-title">${esc(c.next_action)}</span></div></div></div>`); }
  $('flowBody').innerHTML = rows.join('');
  if (items.length !== lastFlowLen) { lastFlowLen = items.length; const fb = $('flowBody'); fb.scrollTop = fb.scrollHeight; }
  // Human-in-the-loop checkpoints
  const sent = c.messages.some(m => m.type === 'advisory'), backs = c.reviews.filter(r => r.decision === 'more_investigation').length;
  const st = (done, cur) => cur ? 'cur' : done ? 'done' : '';
  const dirs = c.directives || [];
  const steps = [
    [st(dirs.length > 0, ['directive_received', 'directive_sent', 'directive_research_done', 'directive_reranked'].includes(c.phase)), '1', 'Steers the investigation', dirs.length ? `${dirs.length} request${dirs.length > 1 ? 's' : ''}: questions, rejections or directions` : 'Ask questions, reject hypotheses, direct research'],
    [st(sent, c.status === 'awaiting_review' && !backs), '2', 'Receives every advisory', c.status === 'awaiting_review' ? 'Waiting for the reviewer now' : sent ? 'Advisory delivered' : 'After the agents finish'],
    [st(backs > 0, c.status === 'awaiting_review' && backs > 0), '3', 'Can send it back', backs ? `Sent back ${backs}× → Orchestrator replanned` : 'Request more investigation loops to the Orchestrator'],
    [st(c.status === 'reviewed', false), '4', 'Has the final say', c.human_review ? `${c.human_review.decision_label} · no trade executed` : 'Agents cannot execute trades'],
  ];
  $('hitlStrip').innerHTML = `<span class="hitl-label">HUMAN IN THE LOOP</span>` + steps.map(([s, n, t, d]) => `<div class="hitl-step ${s}"><span>${n}</span><div><b>${t}</b><small>${esc(d)}</small></div></div>`).join('');
}
function selectedMessage() {
  const c = caseObj; if (!c?.messages.length) return null;
  if (selectedMsgId) { const m = c.messages.find(x => x.id === selectedMsgId); if (m) return m; }
  if (selectedTask) { const hits = c.messages.filter(x => x.task_id === selectedTask); if (hits.length) return hits[hits.length - 1]; }
  return c.messages[c.messages.length - 1];
}
function renderInspector() {
  const m = selectedMessage();
  if (!m) { $('messageMeta').textContent = ''; $('messageInspector').textContent = 'No messages yet.'; return; }
  $('messageMeta').textContent = `${m.id} · ${rolename(m.from)} → ${rolename(m.to)} · ${m.type.toUpperCase()}`;
  $('messageInspector').textContent = JSON.stringify(m, null, 2);
}
function updateBar() {
  const c = caseObj;
  $('runbarTitle').textContent = !c ? 'No open case' : c.status === 'active' ? 'Investigation in progress' : c.case_status;
  $('runbarSubtitle').textContent = !c ? 'Inject an event to start' : c.phase_label;
  $('runbarStage').textContent = !c ? '—' : `${c.id} / ${c.phase.replaceAll('_', ' ').toUpperCase()}`;
  $('advanceButton').disabled = !c || !c.can_advance || busy;
  $('autoplayButton').disabled = !c || !c.can_advance;
  $('advanceButton').textContent = c?.can_advance ? c.next_action + ' →' : 'Next action →';
  $('autoplayButton').textContent = autoplay ? 'Ⅱ Pause' : '▷ Auto-run';
  if (S) renderAgentTabs();
}

/* ---------------- actions ---------------- */
function eventPayload() {
  const preset = q('input[name="preset"]:checked').value;
  const base = {initial_signal:$('initialSignal').value, fee_bps:$('feeBps').value};
  if (preset === 'selloff') return {...base, moves:{NVTK:-11, QSMC:-9}, benchmark_return:-1.5};
  if (preset === 'spike') return {...base, moves:{NVTK:8}, benchmark_return:1};
  return {...base, moves:{[$('customTicker').value]:$('customReturn').value}, benchmark_return:$('customBench').value};
}
async function advance() { if (!caseObj?.can_advance) return; await post('/api/advance'); if (caseObj && !caseObj.can_advance) stopAuto(); }
function startAuto() {
  if (!caseObj?.can_advance) return; autoplay = true; updateBar();
  const loop = async () => { if (!autoplay) return; if (caseObj?.can_advance && !busy) await advance(); if (autoplay && caseObj?.can_advance) autoTimer = setTimeout(loop, 1700); else stopAuto(); };
  autoTimer = setTimeout(loop, 500);
}
function stopAuto() { autoplay = false; clearTimeout(autoTimer); autoTimer = null; updateBar(); }

document.addEventListener('click', async (e) => {
  const sl = e.target.closest('[data-src]'); if (sl) { e.preventDefault(); openSource(sl.dataset.src); return; }
  if (e.target.closest('[data-close-src]') || e.target.id === 'srcBackdrop') { $('srcBackdrop').classList.add('is-hidden'); return; }
  const v = e.target.closest('[data-view]');
  if (v) { if (EMBED) { if (v.dataset.view === 'case' && caseObj?.report) openReport(); return; } switchView(v.dataset.view); return; }
  const h = e.target.closest('[data-holding]'); if (h) { openHolding(h.dataset.holding); return; }
  if (e.target.closest('[data-close-drawer]') || e.target.id === 'drawerBackdrop') { $('drawerBackdrop').classList.add('is-hidden'); return; }
  if (e.target.closest('[data-open-report]') || e.target.id === 'openReportTop') { openReport(); return; }
  if (e.target.closest('[data-close-report]') || e.target.id === 'reportBackdrop') { $('reportBackdrop').classList.add('is-hidden'); return; }
  if (e.target.closest('[data-escalate]')) { await post('/api/review', {decision:'escalate'}, 'Escalated to the Orchestrator.'); return; }
  const acc = e.target.closest('[data-accept]');
  if (acc) { const approve = acc.dataset.accept === 'approve', scn = acc.closest('.af')?.querySelector('[data-keep="approve-scn"]')?.value;
    await post('/api/review', approve ? {decision:'mark_for_approval', scenario:scn} : {decision:'acknowledged'}, approve ? 'Accepted; action marked for approval. No trade executed.' : 'Report accepted. No trade executed.'); return; }
  const ro = e.target.closest('[data-reject-open]'); if (ro) { rejectOpen = ro.dataset.rejectOpen; rerenderWorkspaces(); return; }
  if (e.target.closest('[data-reject-cancel]')) { rejectOpen = null; rerenderWorkspaces(); return; }
  const rc = e.target.closest('[data-reject-confirm]');
  if (rc) { const host = rc.closest('.ws, .af'); const reason = host.querySelector('[data-keep="reject-reason"]')?.value || ''; rejectOpen = null;
    await post('/api/direct', {kind:'reject', hypothesis:rc.dataset.rejectConfirm, text:reason}, 'Sent to the Orchestrator.'); return; }
  const ak = e.target.closest('[data-ask]');
  if (ak && !ak.disabled) { const inp = ak.closest('.ws, .af').querySelector('[data-keep="ask"]'); const text = inp.value.trim(); if (!text) { inp.focus(); return; }
    inp.value = ''; await post('/api/direct', {kind:'question', text}, 'Question sent to the Orchestrator.'); return; }
  const fc = e.target.closest('[data-focus]');
  if (fc && !fc.disabled) { await post('/api/direct', {kind:'focus', focus:fc.dataset.focus}, 'Direction sent to the Orchestrator.'); return; }
  const fm = e.target.closest('[data-msgid]'); if (fm) { selectedMsgId = selectedMsgId === fm.dataset.msgid ? null : fm.dataset.msgid; renderControl(); return; }
  const t = e.target.closest('[data-taskid]'); if (t) { selectedMsgId = null; selectedTask = t.dataset.taskid; renderControl(); return; }
  const at = e.target.closest('[data-agent-tab]');
  if (at) {  // focus the log + inspector on this agent; click again to clear
    const key = at.dataset.agentTab, same = logFilter === key;
    selectedMsgId = null;
    logFilter = same || key === 'human' && !caseObj?.report ? 'all' : key;
    const tasks = caseObj?.tasks.filter(x => x.agent === key) || [];
    selectedTask = same ? null : key === 'human' ? (caseObj?.report ? 'FINAL' : null) : tasks.length ? tasks[tasks.length - 1].id : null;
    all('[data-agent-filter]').forEach(b => b.classList.toggle('active', b.dataset.agentFilter === logFilter));
    renderControl(); return;
  }
  const inj = e.target.closest('[data-signal]'); if (inj && !inj.disabled) { await post('/api/evidence', {signal:inj.dataset.signal}, 'Evidence branch updated.'); return; }
  const f = e.target.closest('[data-agent-filter]'); if (f) { logFilter = f.dataset.agentFilter; all('[data-agent-filter]').forEach(b => b.classList.toggle('active', b === f)); renderControl(); return; }
  const rv = e.target.closest('[data-review]');
  if (rv && !rv.disabled) {
    const body = {decision:rv.dataset.review, note:$('reviewNote')?.value || '', scenario:$('approvalScenario')?.value};
    rv.blur();
    await post('/api/review', body, {acknowledged:'Report acknowledged. No trade executed.', more_investigation:'Follow-up investigation requested.', mark_for_approval:'Action marked for approval. No trade executed.'}[body.decision]);
    if (body.decision === 'more_investigation') $('reportBackdrop').classList.add('is-hidden');
    return;
  }
  if (e.target.closest('[data-modal]')) { $('modalBackdrop').classList.remove('is-hidden'); return; }
  if (['modalClose', 'modalOkay', 'modalBackdrop'].includes(e.target.id)) { $('modalBackdrop').classList.add('is-hidden'); }
});
all('input[name="preset"]').forEach(i => i.addEventListener('change', () => {
  all('#presetList .scenario-choice').forEach(l => l.classList.toggle('selected', l.querySelector('input').checked));
  $('customFields').classList.toggle('is-hidden', q('input[name="preset"]:checked').value !== 'custom');
}));
$('triggerButton').addEventListener('click', async () => { stopAuto(); selectedTask = null; selectedMsgId = null; await post('/api/trigger', eventPayload(), 'Event injected. Rule fired — case opened.'); });
$('resetButton').addEventListener('click', async () => { if (!confirm('Reset prices to prior close and close the current case?')) return; stopAuto(); selectedTask = null; selectedMsgId = null; await post('/api/reset', {}, 'Market reset; case archived.'); });
$('advanceButton').addEventListener('click', advance);
$('autoplayButton').addEventListener('click', () => autoplay ? stopAuto() : startAuto());
$('copyMessage').addEventListener('click', async () => { const m = selectedMessage(); if (!m) return; try { await navigator.clipboard.writeText(JSON.stringify(m, null, 2)); notice('Copied.'); } catch (e) { notice('Clipboard unavailable.', true); } });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (!$('srcBackdrop').classList.contains('is-hidden')) { $('srcBackdrop').classList.add('is-hidden'); return; } ['modalBackdrop', 'drawerBackdrop', 'reportBackdrop'].forEach(id => $(id).classList.add('is-hidden')); return; }
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'n' || e.key === 'N') advance();           // presenter shortcut
  if (e.key === 'a' || e.key === 'A') autoplay ? stopAuto() : startAuto();
});
function rerenderWorkspaces() { if (EMBED) renderAlertBanner(); else renderWorkspace(); }
document.addEventListener('keydown', (e) => {   // Enter in the ask box sends the question
  if (e.key === 'Enter' && e.target.matches?.('[data-keep="ask"]')) { e.preventDefault(); e.target.closest('.ws, .af').querySelector('[data-ask]')?.click(); }
}, true);
window.addEventListener('message', (e) => {   // commands from demo.html (same origin only)
  if (e.origin !== location.origin || !e.data) return;
  if (e.data.type === 'report') openReport();
  if (e.data.type === 'close-report') $('reportBackdrop').classList.add('is-hidden');
  if (e.data.type === 'refresh') refresh(true);
});
let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(drawProfitLine, 120); });

(async () => {
  switchView(currentView);
  try { S = await api('/api/state'); pf = S.portfolio; } catch (e) { setConnection(false); }
  if (pf && !pf.fx_rates[ccy]) ccy = 'USD';
  const cs = $('currencySelect');
  if (pf) {
    cs.innerHTML = Object.keys(pf.fx_rates).map(k => `<option value="${k}">${k}</option>`).join(''); cs.value = ccy;
    $('customTicker').innerHTML = pf.holdings.map(h => `<option value="${h.ticker}">${h.ticker} · ${esc(h.name)}</option>`).join(''); $('customTicker').value = 'HLXB';
    lastAlertId = S.case?.id ?? 'none';
    apply(S, true); setConnection(true);
  }
  cs.addEventListener('change', () => { ccy = cs.value; try { localStorage.setItem('northstar-ccy', ccy); } catch (e) {} lastPfSig = null; renderDashboard(); renderCase(); if (!$('reportBackdrop').classList.contains('is-hidden')) renderReport(); });
  if (new URLSearchParams(location.search).get('report') === '1') openReport();  // deep link to the report
  setInterval(() => refresh(false), 1000);
})();
