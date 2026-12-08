/* Northstar demo stage.
 * Left: the analyst's dashboard (the real app, embedded). Right: a storyboard of the backend —
 * Orchestrator ⇄ subagent exchanges with their evidence, the Orchestrator's evidence check (decided
 * here by the presenter), the report to the analyst, and how the analyst's decision drives the Orchestrator.
 */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const usd = (n) => (n < 0 ? '−' : '') + '$' + Math.abs(Math.round(n)).toLocaleString('en-US');
const hhmm = (s) => s ? s.slice(11, 16) + ' UTC' : 'no time';
const TRIGGERS = {
  crash: {moves:{NVTK:-24, QSMC:-20}, benchmark_return:-2.5, initial_signal:'sector', label:'Extreme: technology crash'},
  watch: {type:'volatility', ticker:'HLXB', vol_hist:10, vol_now:17.5, label:'Low priority: HLXB volatility rising'},
};
const AG = {orchestrator:['Orchestrator', '✦', 'c-orch'], research:['Research', '⌕', 'c-research'], portfolio:['Portfolio', '▥', 'c-portfolio'],
  analysis:['Analysis', '≋', 'c-analysis'], analyst:['Analyst', '◇', 'c-analyst'], monitor:['Trigger engine', '⚡', 'c-trigger']};
const who = (k) => { const a = AG[['human_reviewer', 'human'].includes(k) ? 'analyst' : k] || [k, '•', '']; return `<span class="${a[2]}">${a[0]}</span>`; };
const PHASE_AGENT = {alerted:'orchestrator', planned:'research', research_done:'portfolio', initial_workers_done:'analysis', analysis_done:'orchestrator',
  reanalysis_done:'orchestrator', replan_sent:'research', followup_done:'analysis', portfolio_requested:'portfolio', portfolio_done:'orchestrator',
  directive_received:'orchestrator', directive_sent:'research', directive_research_done:'analysis', directive_reranked:'orchestrator', finalized:'analyst',
  w_planned:'research', w_research_done:'portfolio', w_risk_done:'orchestrator', w_escalated:'portfolio', w_options_done:'orchestrator'};
const PACE = 1500;   // ms between automatic agent steps

const expanded = new Set();    // exchange cards are collapsed by default; these were opened (by work order id)
let C = null, busy = false, auto = true, lastAdvance = 0, toastTimer = null, lastCount = 0;
const tellFront = (msg) => { try { $('frontFrame').contentWindow.postMessage(msg, location.origin); } catch (e) {} };

async function api(path, method = 'GET', data) {
  const r = await fetch(path, {method, headers:{'Content-Type':'application/json'}, body:data === undefined ? undefined : JSON.stringify(data), cache:'no-store'});
  const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Server error'); return j;
}
function toast(msg, err = false) {
  const t = $('toast'); t.textContent = msg; t.classList.toggle('err', err); t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}
const activeAgent = (c) => !c ? null : c.status === 'awaiting_review' ? 'analyst' : c.gate_pending ? 'orchestrator'
  : c.phase === 'directive_sent' && c.directives.at(-1)?.kind === 'reject' ? 'analysis' : c.status === 'active' ? PHASE_AGENT[c.phase] : null;
const effectOf = (d) => d.kind === 'reject'
  ? `The Orchestrator tells the <b>Analysis</b> agent to re-rank the explanations without “${esc(d.hypothesis)}”, re-checks the evidence, then sends a new report.`
  : d.kind === 'focus' ? `The Orchestrator sends the <b>Research</b> agent to look at ${esc((d.text || '').replace(/^Investigate /, '').replace(/\.$/, ''))}, has Analysis re-rank, re-checks the evidence, then sends a new report.`
  : `The Orchestrator turns the question into a <b>Research</b> task, has Analysis re-rank with the answer, re-checks the evidence, then sends a new report.`;

/* ---------- storyboard ---------- */
function evidenceList(c, ids) {
  const ev = Object.fromEntries(c.evidence.map(e => [e.id, e]));
  const items = [...new Set(ids)].map(i => ev[i]).filter(Boolean);
  if (!items.length) return '';
  return `<ul class="evl">${items.map(e => `<li class="${e.admissible ? '' : 'out'}"><span class="st">${e.admissible ? 'ADMITTED' : 'EXCLUDED'}</span><b>${esc(e.id)}</b>${esc(e.headline)}
    <small>Source: ${esc(e.source)} · published ${e.published_at ? hhmm(e.published_at) : 'unknown'}${e.admissible ? '' : ' · ' + esc(e.exclusion_reason)}</small></li>`).join('')}</ul>`;
}
function responseBody(c, agent, p) {
  if (agent === 'research') {
    const ids = [...(p.evidence_ids || []), ...(p.excluded || []), ...(p.new_evidence_ids || [])];
    const text = p.event_summary || p.answer || p.remaining_gap || '';
    return `<p>${esc(text)}</p>${evidenceList(c, ids) || '<p style="color:#6b7686">No new sources found.</p>'}`;
  }
  if (agent === 'portfolio' && p.var_now != null) return `<p>Position ${usd(p.position_value)} (${p.weight.toFixed(1)}% of NAV, limit ${p.max_weight}%). One-day VaR rose from <b>${usd(p.var_then)}</b> to <b>${usd(p.var_now)}</b>. A 2-sigma monthly move would cost about <b>${usd(p.stress_loss)}</b> (${p.stress_pct_nav}% of NAV). No loss yet; ${p.headroom_pp} pp headroom to the limit.</p>`;
  if (agent === 'portfolio' && p.items) return `<p>Suggests <b>${esc(p.recommendation)}</b>. ${esc(p.rationale)}</p><ul class="hyp">${p.items.map(s => `<li><b>${esc(s.name)}</b> · est. cost ${usd(s.estimated_cost)}</li>`).join('')}</ul>`;
  if (agent === 'portfolio') return `<p>P&amp;L impact <b>${usd(p.pnl_change)}</b> · NAV now ${usd(p.nav_after)} · ${p.limit_breaches?.length ? '<b>limit breach: ' + esc(p.limit_breaches.join(', ')) + '</b>' : 'all limits within policy'}.</p>`;
  if (agent === 'analysis') return `<p>Best explanation: <b>${esc(p.driver)}</b> (${esc(p.confidence)} confidence)</p>
    <ul class="hyp">${p.hypotheses.map(h => `<li class="${h.rejected ? 'rej' : ''}">${h.rank}. <b>${esc(h.name)}</b> · for: ${esc(h.support.join(', ') || '—')} · against: ${esc(h.contradict.join(', ') || '—')}${h.rejected ? ' · rejected by analyst' : ''}</li>`).join('')}</ul>
    ${p.needs_more_research ? '<span class="flag">Analysis flags: more research could change this</span>' : '<span class="flag ok">Analysis: explanation settled for now</span>'}`;
  return '';
}
function checklist(checks) {
  const icon = (s) => s === 'ok' ? '✓' : s === 'warn' ? '!' : '✗';
  const col = (s) => s === 'ok' ? '#2f7d5b' : s === 'warn' ? '#a76a12' : '#a1262f';
  return `<ul class="hyp" style="margin-top:6px">${(checks || []).map(k => `<li><b style="color:${col(k.state)}">${icon(k.state)} ${esc(k.label)}</b> · ${esc(k.detail)}</li>`).join('')}</ul>`;
}
function gateLive(c) {
  const a = c.analysis, b = c.gate_budget || {used:0, max:3, left:true};
  return `<div class="card gate live"><div class="kick">ORCHESTRATOR · EVIDENCE CHECK ON BEHALF OF THE ANALYST</div><h3>Is this enough to report?</h3>
    <div class="grid"><div><span>Leading explanation</span><b>${esc(a.driver)}</b></div><div><span>Confidence</span><b>${esc(a.confidence)}</b></div><div><span>Research passes</span><b>${b.used} / ${b.max}</b></div></div>
    ${checklist(c.gate_checks)}
    <p class="sugg"><b>Orchestrator recommends: ${c.gate_suggestion === 'reject' ? 'reject and research more' : 'accept and report'}.</b> ${esc(c.gate_reason || '')}</p>
    <div class="acts"><button class="btn accept" data-gate="accept">✓ Accept evidence → write report</button>
      <button class="btn reject" data-gate="reject" ${b.left ? '' : 'disabled title="Research budget used"'}>✗ Reject → send Research back</button></div>
    <div class="who">In this demo you make the Orchestrator's call. ${b.left ? '' : 'The research budget is used, so it can only report with the gaps stated.'}</div></div>`;
}
function gatePast(g) {
  const acc = g.decision === 'accept';
  return `<div class="card gate"><div class="hd">${who('orchestrator')}<span>evidence check</span><span class="verdict ${acc ? 'acc' : 'rej'}">${acc ? 'ACCEPTED → WRITE REPORT' : 'REJECTED → MORE RESEARCH'}</span></div>
    <p>${esc(g.driver)} · ${esc(g.confidence)} confidence${g.suggested && g.suggested !== g.decision ? ` · <i>overrode its own recommendation to ${g.suggested === 'reject' ? 'research more' : 'report'}</i>` : ''}</p>${checklist(g.checks)}</div>`;
}
function renderStory() {
  const c = C, host = $('story');
  const key = c ? `${c.id}:${c.version}:${c.messages.length}:${c.gate_pending}:${c.status}` : 'none';
  if (key === renderStory.key) return; renderStory.key = key;   // only redraw when the backend changed
  if (!c) { host.innerHTML = `<div class="empty">Pick a simulation above.<br/>The <b>Orchestrator</b> starts investigating automatically and assigns work to the <b>Research</b>, <b>Portfolio</b> and <b>Analysis</b> agents.</div>`; lastCount = 0; return; }
  const items = [...c.messages.map(m => ({seq:m.seq, m})),
    ...c.activity.filter(x => x.kind === 'gate_check' || x.kind === 'triage' || /^Replanned/.test(x.title)).map(x => ({seq:x.seq, x}))].sort((p, q) => p.seq - q.seq);
  const out = [], exch = {}, gh = c.gate_history || [];
  let round = 1, gateIdx = 0;
  for (const {m, x} of items) {
    if (m?.type === 'event') {
      out.push(`<div class="card"><div class="hd">${who('monitor')}<span class="arr">→</span>${who('orchestrator')}<span>Event detected</span></div><p>${esc((m.payload.rules_fired || []).map(r => r.text).join(' · '))}</p></div>`);
      out.push(c.config.mode === 'watch' ? `<div class="round">Low priority · light check, no full investigation</div>` : `<div class="round">Round 1 · Orchestrator investigates automatically</div>`);
    } else if (m?.type === 'request') { exch[m.task_id] = out.length; out.push({req:m}); }
    else if (m?.type === 'response' && exch[m.task_id] != null) out[exch[m.task_id]].res = m;
    else if (x?.kind === 'triage' && c.triage) out.push(`<div class="card triage"><div class="kick">ORCHESTRATOR · AUTOMATIC TRIAGE</div><div class="hd" style="margin-top:4px">${who('orchestrator')}<span>Priority: ${esc(c.triage.priority)}</span><span class="verdict acc">LIGHT CHECK</span></div>${checklist(c.triage.checks)}<div class="effect"><b>Different flow:</b> ${esc(c.triage.decision)}</div></div>`);
    else if (x?.kind === 'gate_check') { const g = gh[gateIdx++]; out.push(g ? gatePast(g) : c.gate_pending ? gateLive(c) : ''); }
    else if (x) { round += 1; out.push(`<div class="round">Round ${round} · Evidence rejected → narrower research</div>`); }
    else if (m?.type === 'advisory') {
      const r = m.payload;
      out.push(`<div class="card report"><div class="hd">${who('orchestrator')}<span class="arr">→</span>${who('analyst')}<span>${r.kind === 'watch' ? (r.escalated ? 'Escalated brief' : 'Watch brief') : 'Report'} v${r.version || 1} sent to the analyst</span></div>
        <p>Suggested next step <b>${esc(r.recommendation)}</b> · ${r.kind === 'watch' ? 'reason' : 'cause'}: <b>${esc(r.driver)}</b> (${esc(r.confidence)} confidence) · ${r.citations.length} cited sources.</p></div>`);
    } else if (m?.type === 'directive') {
      round += 1; const d = c.directives.find(z => z.id === m.task_id) || m.payload;
      out.push(`<div class="round steer">Round ${round} · Steered by the analyst</div>`);
      out.push(`<div class="card analyst"><div class="hd">${who('analyst')}<span class="arr">→</span>${who('orchestrator')}<span>${d.kind === 'reject' ? 'Rejects an explanation' : d.kind === 'focus' ? 'Directs the research' : 'Asks a follow-up question'}</span><code>${esc(m.task_id)}</code></div>
        <p>${d.kind === 'reject' ? `“${esc(d.hypothesis)}”: ${esc(d.text)}` : `“${esc(d.text)}”`}</p><div class="effect"><b>Effect on the Orchestrator:</b> ${effectOf(d)}</div></div>`);
    } else if (m?.type === 'answer') {
      out.push(`<div class="card"><div class="hd">${who('orchestrator')}<span class="arr">→</span>${who('analyst')}<span>Answer to the analyst</span><code>${esc(m.task_id)}</code></div><p>${esc(m.payload.answer)}</p></div>`);
    } else if (m?.type === 'decision') {
      const p = m.payload;
      if (p.decision === 'more_investigation') continue;
      if (p.decision === 'escalate') {
        round += 1;
        out.push(`<div class="round steer">Escalated by the analyst</div><div class="card analyst"><div class="hd">${who('analyst')}<span class="arr">→</span>${who('orchestrator')}<span>Escalate to a full review</span></div>
          <div class="effect"><b>Effect on the Orchestrator:</b> it asks the <b>Portfolio</b> agent for pre-emptive options (hold, or reduce by half) and reissues the brief as an advisory for approval.</div></div>`);
        continue;
      }
      out.push(`<div class="card analyst"><div class="hd">${who('analyst')}<span class="arr">→</span>${who('orchestrator')}<span>${p.decision === 'mark_for_approval' ? 'Accepts and marks an action for approval' : 'Accepts report v' + c.report_history.length}</span></div>
        ${p.scenario ? `<p>${esc(p.scenario)}</p>` : ''}<div class="effect"><b>Effect on the Orchestrator:</b> ${c.config.mode === 'watch' && p.decision === 'acknowledged' ? 'it keeps the watch running and will escalate on its own if the price moves ±5%, volatility keeps rising, or the decision date changes.' : 'it closes the case and records the decision in the audit trail.'} ${p.decision === 'mark_for_approval' ? 'The action goes to a separate approval step. ' : ''}No trade is executed.</div></div>`);
    }
  }
  const html = out.map(o => {
    if (typeof o === 'string') return o;
    const m = o.req, agent = m.to;
    const obj = m.payload.objective || '';
    const verb = agent === 'research' ? (c.config.mode === 'watch' ? 'Find why volatility is rising' : 'Find evidence') : agent === 'analysis' ? 'Rank the explanations'
      : obj.startsWith('Compare') ? 'Compare Hold vs rebalancing' : obj.startsWith('Prepare') ? 'Prepare pre-emptive options' : c.config.mode === 'watch' ? 'Measure the risk' : 'Measure portfolio impact';
    const shut = !expanded.has(m.task_id);
    const nsrc = o.res && agent === 'research' ? new Set([...(o.res.payload.evidence_ids || []), ...(o.res.payload.excluded || []), ...(o.res.payload.new_evidence_ids || [])]).size : 0;
    return `<div class="card req ${shut ? 'shut' : ''}"><div class="hd toggle" data-toggle="${esc(m.task_id)}" title="${shut ? 'Expand' : 'Collapse'}"><span class="chev">${shut ? '▸' : '▾'}</span>${who('orchestrator')}<span class="arr">→</span>${who(agent)}<span>${verb}</span><code>${esc(m.task_id)}</code></div>
      ${shut ? `<p class="sum">${o.res ? `${esc(o.res.title)}${nsrc ? ` · ${nsrc} source${nsrc > 1 ? 's' : ''}` : ''}` : 'Working…'} <span class="more">Show details</span></p>` : `<p>${esc(m.payload.objective)}</p>
      ${o.res ? `<div class="res"><div class="hd">${who(agent)}<span class="arr">→</span>${who('orchestrator')}<span>${esc(o.res.title)}</span></div>${responseBody(c, agent, o.res.payload)}</div>`
        : `<div class="res pending">${AG[agent][0]} agent is working…</div>`}`}</div>`;
  });
  if (c.status === 'awaiting_review') html.push(`<div class="card waiting">⏸ Waiting for the analyst (left pane): <b>${c.config.mode === 'watch' ? (c.report?.escalated ? 'accept or mark an option for approval' : 'keep watching or escalate') : 'accept report v' + c.report_history.length + '</b> or <b>steer the investigation'}</b>. The agents wait for that decision.</div>`);
  if (c.status === 'reviewed') html.push(`<div class="card waiting">Case closed by the analyst. No trade was executed.</div>`);
  const sig = html.length + ':' + (c.gate_pending ? 1 : 0);
  host.innerHTML = html.join('');
  if (sig !== lastCount) { lastCount = sig; host.scrollTop = host.scrollHeight; }
}

function renderAgents() {
  const on = activeAgent(C);
  $('agents').innerHTML = ['orchestrator', 'research', 'portfolio', 'analysis', 'analyst'].map(k =>
    `<span class="ag ${AG[k][2]} ${on === k ? 'on' : ''} ${on === k && (k === 'analyst' || C?.gate_pending) ? 'wait' : ''}"><i>${AG[k][1]}</i>${AG[k][0]}</span>`).join('');
}
function renderTop() {
  const c = C, sl = $('statusline');
  $('autoBtn').textContent = auto ? '⏸ Pause agents' : '▶ Resume agents';
  $('stepBtn').disabled = !c?.can_advance || busy || auto;
  document.querySelectorAll('.trig').forEach(b => { b.disabled = busy; });
  if (!c) { sl.className = 'statusline'; $('statusText').innerHTML = 'Pick a simulation to inject a market event.'; return; }
  const on = activeAgent(c);
  sl.className = 'statusline ' + (c.gate_pending || c.status === 'awaiting_review' ? 'wait' : c.status === 'active' ? 'live' : '');
  $('statusText').innerHTML = `<span class="chip">${esc(c.id)}</span> ` + (
    c.gate_pending ? `<b>YOUR CALL AS THE ORCHESTRATOR:</b> accept the evidence or send Research back (right pane).`
    : c.status === 'awaiting_review' ? (c.config.mode === 'watch' ? `<b>ANALYST'S TURN:</b> ${c.report?.escalated ? 'accept the escalated brief or mark an option for approval' : 'keep watching or escalate to a full review'} (left pane).` : `<b>ANALYST'S TURN:</b> accept report v${c.report_history.length} or steer the investigation (left pane).`)
    : c.status === 'active' ? `<b>${esc(AG[on]?.[0] || 'Agents')}</b> · ${esc(c.phase_label)}${auto ? '' : ' · paused'}`
    : `<b>Closed</b> · ${esc(c.case_status)}`);
}
function render() { renderAgents(); renderTop(); renderStory(); }

async function act(path, body, okMsg) {
  if (busy) return; busy = true; renderTop();
  try { const s = await api(path, 'POST', body); C = s.case; if (okMsg) toast(okMsg); }
  catch (e) { toast(e.message, true); }
  finally { busy = false; lastAdvance = Date.now(); tellFront({type:'refresh'}); render(); }
}
const advance = () => act('/api/advance', {});
async function poll() {
  try {
    const s = await api('/api/state'); C = s.case; render();
    if (auto && C?.can_advance && !busy && Date.now() - lastAdvance > PACE) await advance();
  } catch (e) { $('statusText').textContent = 'Server offline. Start it with START_DEMO.command.'; }
}
async function inject(key) {
  if (busy) return;
  const t = TRIGGERS[key];
  if (C && C.status !== 'reviewed' && !confirm(`Close ${C.id} and start “${t.label}”?`)) return;
  busy = true; renderTop();
  try {
    if (C) await api('/api/reset', 'POST', {});
    tellFront({type:'close-report'});
    const s = await api('/api/trigger', 'POST', {...t, fee_bps:10, gate_mode:'manual'}); C = s.case; expanded.clear();
    document.querySelectorAll('.trig').forEach(b => b.classList.toggle('on', b.dataset.trig === key));
    auto = true; toast(`Simulated event: ${t.label}. The agents start investigating automatically.`);
  } catch (e) { toast(e.message, true); }
  finally { busy = false; lastAdvance = Date.now(); tellFront({type:'refresh'}); render(); }
}

document.querySelectorAll('.trig').forEach(b => b.addEventListener('click', () => inject(b.dataset.trig)));
$('story').addEventListener('click', (e) => {
  const tg = e.target.closest('[data-toggle], .card.shut');
  if (tg && !e.target.closest('[data-gate]')) {
    const id = tg.dataset.toggle || tg.querySelector('[data-toggle]')?.dataset.toggle;
    if (id) { expanded.has(id) ? expanded.delete(id) : expanded.add(id); renderStory.key = null; renderStory(); return; }
  }
  const g = e.target.closest('[data-gate]');
  if (g && !g.disabled) act('/api/gate', {decision:g.dataset.gate}, g.dataset.gate === 'accept' ? 'Evidence accepted: the Orchestrator writes the report.' : 'Evidence rejected: the Orchestrator sends Research back.');
});
$('autoBtn').addEventListener('click', () => { auto = !auto; render(); });
$('stepBtn').addEventListener('click', advance);
$('resetBtn').addEventListener('click', async () => {
  if (!confirm('Reset prices to prior close and close the current case?')) return;
  try { await api('/api/reset', 'POST', {}); C = null; tellFront({type:'close-report'}); document.querySelectorAll('.trig').forEach(b => b.classList.remove('on')); toast('Market reset; case closed.'); }
  catch (e) { toast(e.message, true); }
  tellFront({type:'refresh'}); render();
});
poll(); setInterval(poll, 700);
