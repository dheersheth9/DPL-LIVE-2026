import { replay, validateSquad, RuleError, DEFAULT_RULES, type MatchState, type MatchSetup, type LedgerEvent, type DeliveryInput, type Rules, type Player, type InningsState, type Ball } from '../../shared/engine';
import { $, $$, esc, api, getAuth, setAuth, toast, sheet, confirmBox, haptic, qrSvg, qrPng, download } from './common';

interface Local { setup?: MatchSetup; confirmed: LedgerEvent[]; pending: DeliveryInput[]; conflict?: string }
const key = (id: string) => 'dpl:m:' + id;
const loadLocal = (id: string): Local => { try { return JSON.parse(localStorage.getItem(key(id)) || '') || { confirmed: [], pending: [] }; } catch { return { confirmed: [], pending: [] }; } };
const saveLocal = (id: string, l: Local) => { try { localStorage.setItem(key(id), JSON.stringify(l)); } catch { /* storage full */ } };
const uid = () => (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 36);
const fmt = (n: number) => (n < 0 ? '−' + Math.abs(n) : String(n));

export async function renderScorer(root: HTMLElement, seg: string[]) {
  const a = getAuth(); if (!a) { location.hash = '#/login'; return; }
  document.body.classList.add('scoring');
  if (seg[0] === 'match' && seg[1]) return matchFlow(root, seg[1]);
  document.body.classList.remove('scoring');
  const r = await api('/api/scorer/matches'); if (!r.ok) { root.innerHTML = `<main class="pad"><p class="empty">${esc(r.data.error || 'Cannot load')}</p></main>`; return; }
  try { localStorage.setItem('dpl:rules', JSON.stringify(r.data.rules)); } catch { /* */ }
  const { fixtures, teams, rulesApproved } = r.data; const tn = (id: string) => teams.find((t: any) => t.id === id)?.name || id;
  const grp = (title: string, list: any[]) => list.length ? `<h2>${title}</h2>${list.map(f => `<a class="card match ${f.status === 'live' ? 'is-live' : ''}" href="#/score/match/${f.id}"><div class="meta"><span>Match ${f.number} · ${esc(f.label || (f.group ? 'Group ' + f.group : f.stage))}</span><span class="pill ${f.status === 'live' ? 'live' : ''}">${f.postponed ? 'Postponed' : f.status === 'live' ? '● LIVE' : esc(f.time || f.status)}</span></div><div class="row-t"><span class="tn">${esc(tn(f.teams[0]))}</span></div><div class="row-t"><span class="tn">${esc(tn(f.teams[1]))}</span></div><div class="status">${f.status === 'completed' ? esc(f.resultText || 'Completed') : f.scorer ? 'Scorer: ' + esc(f.scorer) : ''} <b class="go">${f.status === 'live' ? 'Resume ▶' : f.status === 'completed' ? 'View' : 'Start ▶'}</b></div></a>`).join('')}` : '';
  root.innerHTML = `<header class="top"><a class="brand" href="#/"><span class="logo">D</span><span><b>DPL Scorer</b><small>${esc(a.user)} · ${a.role}</small></span></a><span class="topbtns">${a.role === 'organizer' ? '<a class="btn small ghost" href="#/admin">Organizer</a>' : ''}<button class="btn small ghost" id="out">Log out</button></span></header>
  <main>${!rulesApproved ? '<div class="flag warn block">The organizer has not approved the scoring rules yet. Scoring is locked until they do.</div>' : ''}
  ${fixtures.length ? '' : '<p class="empty">No fixtures yet. The organizer must import teams and generate fixtures.</p>'}
  ${grp('Live', fixtures.filter((f: any) => f.status === 'live'))}${grp('Upcoming', fixtures.filter((f: any) => f.status === 'scheduled'))}${grp('Completed', fixtures.filter((f: any) => f.status === 'completed'))}</main>`;
  $('#out')!.addEventListener('click', () => { setAuth(null); location.hash = '#/'; });
}

async function matchFlow(root: HTMLElement, id: string) {
  root.innerHTML = '<main class="pad"><p class="empty">Loading match…</p></main>';
  let loc = loadLocal(id); let fixture: any = null; let teams: any[] = []; let rules: Rules = DEFAULT_RULES;
  try { rules = JSON.parse(localStorage.getItem('dpl:rules') || '') || DEFAULT_RULES; } catch { /* */ }
  const mt = await api('/api/scorer/matches'); if (mt.ok) { teams = mt.data.teams; rules = mt.data.rules; try { localStorage.setItem('dpl:rules', JSON.stringify(rules)); localStorage.setItem('dpl:teams', JSON.stringify(teams)); } catch { /* */ } } else { try { teams = JSON.parse(localStorage.getItem('dpl:teams') || '[]'); } catch { /* */ } }
  const full = await api(`/api/match/${id}/full`);
  if (full.ok) {
    fixture = full.data.fixture;
    if (full.data.setup) { loc.setup = full.data.setup; loc.confirmed = full.data.events; saveLocal(id, loc); }
    else if (loc.setup || loc.confirmed.length || loc.pending.length) { loc = { confirmed: [], pending: [] }; saveLocal(id, loc); } // organizer reset this match: forget the old local copy so setup starts fresh
  }
  else if (!loc.setup) { root.innerHTML = `<main class="pad"><a class="back" href="#/score">← Matches</a><p class="empty">${esc(full.data.error || 'Cannot load match')} </p></main>`; return; }
  else fixture = { id, teams: loc.setup.teams, status: 'live' };
  if (!loc.setup) return setupScreen(root, id, fixture, teams);
  return console_(root, id, fixture, teams, loc, rules);
}

// ---------- setup (step-by-step) ----------
// Flow: 1 toss winner -> 2 what they chose -> 3 squads -> 4 batting order (who goes to the pitch, in order) -> 5 scorer rep & start
function setupScreen(root: HTMLElement, id: string, fixture: any, teams: any[]) {
  if (fixture.status === 'completed') { root.innerHTML = '<main class="pad"><a class="back" href="#/score">← Matches</a><p class="empty">This match is completed.</p></main>'; return; }
  const T = fixture.teams.map((t: string) => teams.find(x => x.id === t));
  const sel: Record<string, string[]> = {}, rep: Record<string, Set<string>> = {}, run: Record<string, Set<string>> = {};
  for (const t of T) { sel[t.id] = t.players.length === 9 ? t.players.map((p: any) => p.id) : []; rep[t.id] = new Set(); run[t.id] = new Set(); }
  let toss = '', decision = '', scorerRep = '', step = 1;
  const tm = (tid: string) => T.find((t: any) => t.id === tid);
  const other = (tid: string) => T.find((t: any) => t.id !== tid).id;
  const firstTeam = () => decision === 'bat' ? toss : other(toss);
  const genderOf = (pid: string) => { for (const t of T) { const p = t.players.find((x: any) => x.id === pid); if (p) return p.gender; } return 'M'; };
  const squadErrs = (t: any) => validateSquad(sel[t.id].map(pid => ({ ...t.players.find((p: any) => p.id === pid), replacement: rep[t.id].has(pid) })));
  const allValid = () => T.every((t: any) => squadErrs(t).length === 0);
  // spread the ladies through the order instead of leaving them all at the end
  const mix = (tid: string) => {
    const arr = sel[tid], n = arr.length; const f = arr.filter(p => genderOf(p) === 'F'), m = arr.filter(p => genderOf(p) !== 'F');
    const pos = new Set(f.map((_, k) => Math.min(n - 1, Math.floor((k + 0.5) * n / f.length))));
    let fi = 0, mi = 0; sel[tid] = arr.map((_, k) => pos.has(k) ? f[fi++] : m[mi++]);
  };
  const draw = () => {
    const head = `<header class="top"><a class="back" href="#/score">← Matches</a><b>Match setup</b><span></span></header>`;
    const prog = `<p class="hint">Step ${step} of 5</p>`;
    const back = step > 1 ? '<button class="btn ghost" id="back">Back</button>' : '';
    let body = '';
    if (step === 1) {
      body = `<div class="card"><h3>Who won the toss?</h3><div class="optlist">${T.map((t: any) => `<button class="btn opt wide" data-toss="${t.id}">${esc(t.name)}</button>`).join('')}</div></div>`;
    } else if (step === 2) {
      body = `<div class="card"><h3>${esc(tm(toss).name)} won the toss.<br>What did they choose?</h3><div class="optlist"><button class="btn opt wide" data-dec="bat">Chose to BAT</button><button class="btn opt wide" data-dec="field">Chose to FIELD (bowl first)</button></div></div><div class="row">${back}</div>`;
    } else if (step === 3) {
      body = `<div class="card"><p>${esc(tm(toss).name)} won the toss and chose to <b>${decision === 'bat' ? 'bat' : 'field'}</b>. <b>${esc(tm(firstTeam()).name)}</b> bat first.</p></div>` +
        T.map((t: any) => { const errs = squadErrs(t);
          return `<div class="card"><h3>${esc(t.name)} — playing squad</h3><p class="hint">Exactly 6 Gents + 3 Ladies. Tap to select.</p><div class="pick">${t.players.map((p: any) => `<label class="pk ${sel[t.id].includes(p.id) ? 'on' : ''}"><input type="checkbox" data-t="${t.id}" data-p="${p.id}" ${sel[t.id].includes(p.id) ? 'checked' : ''}>${esc(p.name)} <small>${p.gender === 'M' ? 'Gent' : 'Lady'}</small>${sel[t.id].includes(p.id) ? `<button type="button" class="rp ${rep[t.id].has(p.id) ? 'on' : ''}" data-rep="${t.id}|${p.id}" aria-label="Replacement player">Repl</button><button type="button" class="rp ${run[t.id].has(p.id) ? 'on' : ''}" data-run="${t.id}|${p.id}" aria-label="Runner allotted">Runner</button>` : ''}</label>`).join('')}</div>${errs.length ? `<p class="err">${errs.map(esc).join('<br>')}</p>` : '<p class="okmsg">Squad valid ✓</p>'}</div>`; }).join('') +
        `<div class="row">${back}<button class="btn primary" id="next">Next: batting order</button></div>`;
    } else if (step === 4) {
      body = `<div class="card"><p>Set the order batters come to the pitch (one over each). Each over's bowler will be of the same gender as the batter, so <b>mix Gents and Ladies</b> here to avoid all Gents first and then all Ladies.</p></div>` +
        T.map((t: any) => `<div class="card"><h3>${esc(t.name)}${t.id === firstTeam() ? ' <small>(bats first)</small>' : ''}</h3><ol class="order">${sel[t.id].map((pid, k) => `<li>${esc(t.players.find((p: any) => p.id === pid).name)} <small>${genderOf(pid) === 'M' ? 'Gent' : 'Lady'}</small><span><button type="button" class="mv" data-mv="${t.id}|${k}|-1" aria-label="Move up">▲</button><button type="button" class="mv" data-mv="${t.id}|${k}|1" aria-label="Move down">▼</button></span></li>`).join('')}</ol><button type="button" class="btn small ghost" data-mix="${t.id}">Mix Gents &amp; Ladies</button></div>`).join('') +
        `<div class="row">${back}<button class="btn primary" id="next">Next</button></div>`;
    } else {
      body = `<div class="card"><h3>Ready</h3><p>${esc(tm(toss).name)} won the toss and chose to ${decision === 'bat' ? 'bat' : 'field'}.<br>Batting first: <b>${esc(tm(firstTeam()).name)}</b></p></div>
      <div class="card"><label>Batting team's scoring representative (rulebook: compulsory)<input id="rep" value="${esc(scorerRep)}" placeholder="Name"></label></div>
      <div class="row">${back}<button class="btn primary big" id="start">Save setup &amp; open scoring</button></div>`;
    }
    root.innerHTML = `${head}<main class="setup">${prog}${body}</main>`;
    $('#back')?.addEventListener('click', () => { step--; draw(); });
    $$('[data-toss]').forEach(b => b.addEventListener('click', () => { toss = b.dataset.toss!; decision = ''; step = 2; draw(); }));
    $$('[data-dec]').forEach(b => b.addEventListener('click', () => { decision = b.dataset.dec!; step = 3; draw(); }));
    $$('input[data-p]').forEach(i => i.addEventListener('change', () => { const t = i.dataset.t!, p = i.dataset.p!; const inp = i as HTMLInputElement; if (inp.checked) sel[t].push(p); else { sel[t] = sel[t].filter(x => x !== p); rep[t].delete(p); run[t].delete(p); } draw(); }));
    $$('[data-rep]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); const [t, p] = b.dataset.rep!.split('|'); rep[t].has(p) ? rep[t].delete(p) : rep[t].add(p); draw(); }));
    $$('[data-run]').forEach(b => b.addEventListener('click', e => { e.preventDefault(); const [t, p] = b.dataset.run!.split('|'); if (run[t].has(p)) run[t].delete(p); else if (run[t].size < 2) run[t].add(p); else toast('Maximum 2 runners per team', 'error'); draw(); }));
    $$('[data-mv]').forEach(b => b.addEventListener('click', () => { const [t, k, d] = b.dataset.mv!.split('|'); const i = +k, j = i + +d; if (j < 0 || j >= sel[t].length) return; [sel[t][i], sel[t][j]] = [sel[t][j], sel[t][i]]; draw(); }));
    $$('[data-mix]').forEach(b => b.addEventListener('click', () => { mix(b.dataset.mix!); draw(); }));
    $('#rep')?.addEventListener('input', e => { scorerRep = (e.target as HTMLInputElement).value; });
    $('#next')?.addEventListener('click', () => {
      if (step === 3 && !allValid()) { toast('Both squads must be exactly 6 Gents + 3 Ladies', 'error'); return; }
      step++; draw(); window.scrollTo(0, 0);
    });
    $('#start')?.addEventListener('click', async () => {
      const body = { squadIds: sel, replacements: Object.fromEntries(Object.entries(rep).map(([k, v]) => [k, [...v]])), runnerFor: Object.fromEntries(Object.entries(run).map(([k, v]) => [k, [...v]])), battingOrder: sel, battingFirst: firstTeam(), toss: { winner: toss, decision }, scorerRep };
      const r = await api(`/api/match/${id}/setup`, body); if (!r.ok) { toast(r.data.error || 'Setup failed', 'error'); return; }
      location.hash = '#/score/match/' + id; setTimeout(() => location.reload(), 50);
    });
  }; draw();
}

// ---------- live console ----------
function console_(root: HTMLElement, id: string, fixture: any, teams: any[], loc: Local, rules: Rules) {
  const setup = loc.setup!; let busy = false, online = navigator.onLine, flushing = false; let chosenBowler: string | null = null, chosenBatter: string | null = null, runnerOn = false, batterOkKey: string | null = null;
  const nm = (tid: string) => teams.find(t => t.id === tid)?.name || tid;
  const pn = (pid: string) => { for (const t of setup.teams) { const p = setup.squads[t].find(x => x.id === pid); if (p) return p; } return null; };
  let st!: MatchState; let state: MatchState;
  const events = (): LedgerEvent[] => [...loc.confirmed, ...loc.pending.map((e, k) => ({ ...e, order: 1e9 + k }))];
  const recompute = () => { st = replay(setup, events(), rules); state = st; };
  try { recompute(); } catch (e: any) { loc.conflict = 'Local data error: ' + e.message; st = replay(setup, loc.confirmed, rules); state = st; }
  const curNo = () => { if (st.status === 'super_over' || st.status === 'tied_needs_decision') { const i2 = st.innings[2]; return !i2 ? 3 : i2.complete ? 4 : 3; } return st.current + 1; };
  const curInn = (): InningsState | undefined => st.innings[curNo() - 1];
  const syncState = () => loc.conflict ? 'conflict' : !online ? 'offline' : loc.pending.length ? 'pending' : 'live';

  async function flush() {
    if (flushing || !loc.pending.length || !navigator.onLine || loc.conflict) return; flushing = true; render();
    try {
      const batch = loc.pending.slice(0, 50); const r = await api(`/api/match/${id}/sync`, { events: batch });
      if (r.status === 0) { online = false; }
      else if (r.ok) { online = true; let next = Math.max(0, ...loc.confirmed.map(e => e.order)) + 1; for (const e of batch) loc.confirmed.push({ ...e, order: next++ }); loc.pending = loc.pending.slice(batch.length); saveLocal(id, loc); }
      else if (r.status === 422 || r.status === 403 || r.status === 409) { // keep the events! never discard
        const applied = r.data.applied || 0; if (applied) { let next = Math.max(0, ...loc.confirmed.map(e => e.order)) + 1; for (const e of batch.slice(0, applied)) loc.confirmed.push({ ...e, order: next++ }); loc.pending = loc.pending.slice(applied); }
        loc.conflict = r.data.error || 'Server rejected a delivery'; saveLocal(id, loc); online = true;
      } else online = false;
    } finally { flushing = false; recompute(); render(); if (loc.pending.length && online && !loc.conflict) setTimeout(flush, 100); }
  }
  addEventListener('online', () => { online = true; flush(); }); addEventListener('offline', () => { online = false; render(); });
  const timer = setInterval(() => { if (!document.getElementById('console')) { clearInterval(timer); return; } if (loc.pending.length) flush(); }, 8000);

  function submit(p: Partial<DeliveryInput>, afterOk?: () => void) {
    if (busy) return; const i = curInn(); const no = curNo();
    const bowlerId = i?.currentBowler || chosenBowler; if (!bowlerId) { toast('Select the bowler first', 'error'); return; }
    const isSO = no > 2; const batterId = isSO ? (i?.currentBatter || chosenBatter || undefined) : undefined; if (isSO && !batterId) { toast('Select the super-over batter first', 'error'); return; }
    const ev: DeliveryInput = { id: uid(), innings: no, bowlerId, batterId, kind: 'legal', runs: 0, ...(runnerOn && p.kind !== 'dead' ? { runner: true } : {}), scorer: getAuth()?.user, ts: Date.now(), ...p };
    try { replay(setup, [...events(), { ...ev, order: 1e9 + loc.pending.length }], rules); } catch (e: any) { haptic(80); toast(e instanceof RuleError ? e.message : 'Cannot record: ' + e.message, 'error'); return; }
    busy = true; setTimeout(() => { busy = false; }, 300); haptic(); loc.pending.push(ev); saveLocal(id, loc); const wasOver = i && i.ballsInOver === 5 && ev.kind === 'legal'; recompute(); if (wasOver) { chosenBowler = null; runnerOn = false; } afterOk?.(); render(); flush();
  }

  function render() {
    const i = curInn(); const done = st.status === 'completed'; const batting = i?.battingTeam; const syn = syncState();
    const so = curNo() > 2; const noInn = !i;
    const SOstart = (st.status === 'super_over' && (!st.innings[2] || st.innings[2].complete && !st.innings[3])) ;
    const batterId = so ? (i && !i.complete ? i.currentBatter || chosenBatter : chosenBatter) : i?.currentBatter; const batter = batterId ? pn(batterId) : null;
    const needBowler = !done && st.status !== 'tied_needs_decision' && (!i || !i.complete || SOstart) && !(i && i.currentBowler) && !chosenBowler;
    const needBatter = so && !done && st.status !== 'tied_needs_decision' && !batterId;
    const needBatterOk = !done && !so && !!i && !i.complete && !!i.currentBatter && needBowler && batterOkKey !== `${i.no}:${i.overNo}`;
    const bowlerNow = i?.currentBowler || chosenBowler; const bowl = i?.bowl.find(b => b.id === bowlerNow); const bat = i?.bat.find(b => b.id === batterId);
    const ladiesStart = batter?.gender === 'F' && i && i.ballsInOver === 0 && i.balls.length >= 0 && !done;
    const overBalls = i ? i.balls.filter(b => b.over === i.overNo) : [];
    const runnerOk = !!(batterId && setup.runnerFor?.[batting || '']?.includes(batterId));
    const first = st.innings[0], sec = st.innings[1];
    const chipC = (l: string) => l === 'W' ? 'w' : l === '4' ? 'four' : l === '6' ? 'six' : /^NB/.test(l) ? 'nb' : l === 'WD' ? 'wd' : l === 'DB' ? 'db' : '';
    const lock = loc.conflict ? 'disabled' : '';
    const bowlersList = needBowler ? bowlerChoices() : [];
    root.innerHTML = `<div id="console" class="console">
     <header class="chead"><a href="#/score" class="back" id="exit">‹ Exit</a><span class="sync ${syn}" role="status">${{ live: '● Live & synced', pending: `⟳ ${loc.pending.length} pending`, offline: `✈ Offline — ${loc.pending.length} saved`, conflict: '⚠ Sync conflict' }[syn]}</span><button class="btn small ghost" id="menu" aria-label="More">⋯</button></header>
     ${loc.conflict ? `<div class="flag err block"><b>Sync problem:</b> ${esc(loc.conflict)}<br><small>Your ${loc.pending.length} unsent deliveries are safe on this phone. Undo the last delivery or ask the organizer.</small><div class="row"><button class="btn small" id="retry">Retry</button><button class="btn small ghost" id="undoConf">Undo last</button></div></div>` : ''}
     <section class="sc">${i ? `<div class="sc-top"><span>${esc(nm(i.battingTeam))}${i.superOver ? ' · SUPER OVER' : ''}</span><span>vs ${esc(nm(i.bowlingTeam))} · Inn ${i.no > 2 ? 'SO' : i.no}</span></div>
      <div class="sc-main"><b class="num big">${fmt(i.net)}</b><span class="wk">${i.wicketCount}W <small>(−${i.deductionTotal})</small></span><span class="ov num">${i.overs}<small>/${i.maxOvers}</small></span></div>
      <div class="sc-rates"><span>CRR ${i.crr.toFixed(2)}</span>${i.target !== undefined ? `<span>Target ${i.target}</span><span>Need ${Math.max(i.need ?? 0, 0)} / ${i.ballsLeft}b</span><span>RRR ${i.rrr !== undefined ? i.rrr.toFixed(2) : '–'}</span>` : `<span>${i.ballsLeft} balls left</span>`}</div>` : `<div class="sc-main"><b>${first ? '' : 'Ready'}</b></div>`}</section>
     ${done ? doneBox() : st.status === 'tied_needs_decision' ? '<div class="flag warn block">Super Over tied. The organizer must decide the winner.</div>' : ''}
     ${st.status === 'super_over' && !done ? '<div class="flag fh block">MATCH TIED — SUPER OVER</div>' : ''}
     ${needBatter ? batterPicker() : needBatterOk ? batterOkCard() : needBowler && !done ? `<div class="card pick-b"><h3>${batter ? `Who is bowling to ${esc(batter.name)} (${batter.gender === 'M' ? 'Gent' : 'Lady'})?` : 'Select bowler'}</h3><div class="bgrid">${bowlersList.map(p => `<button class="btn bo" data-bw="${p.id}">${esc(p.name)}</button>`).join('') || '<p class="muted">No eligible bowler left</p>'}</div></div>` : !done && i && !i.complete ? `
     <section class="who"><div><small>Batter${i.superOver ? '' : ` · over ${i.overNo + 1} of ${i.maxOvers}`}</small><b>${esc(batter?.name || '—')}</b><span class="num">${bat ? `${bat.runs} (${bat.balls})${bat.deductions ? ' −' + bat.deductions : ''}` : '0 (0)'}</span></div><div><small>Bowler</small><b>${esc(pn(bowlerNow || '')?.name || '—')}</b><span class="num">${bowl ? `${bowl.runs}-${bowl.wickets}` : '0-0'} · ${6 - (i.ballsInOver)} left</span></div></section>
     <div class="flags">${i.freeHit ? '<span class="flag fh">FREE HIT — no field change</span>' : ''}${pn(bowlerNow || '')?.gender === 'F' ? `<span class="flag info">Wides ${i.wideInOver}/${rules.maxWidesFemale}${i.wideInOver >= rules.maxWidesFemale ? ' — next wide = dead ball' : ''}</span>` : ''}${i.bouncersInOver ? `<span class="flag warn">Bouncers ${i.bouncersInOver} — next = no-ball</span>` : ''}${runnerOk ? `<button class="flag info tg ${runnerOn ? 'on' : ''}" id="runner">Runner ${runnerOn ? 'ON (max 1 run)' : 'off'}</button>` : ''}${ladiesStart ? '<span class="flag info">Ladies batting: 5 in front (keeper + 2 ladies + 2), 3 behind</span>' : ''}</div>
     <div class="chips" aria-label="This over">${overBalls.map(b => `<span class="chip ${chipC(b.label)}${b.legal ? '' : ' illegal'}">${esc(b.label)}</span>`).join('') || '<span class="muted">New over</span>'}</div>
     <section class="pad-keys" ${lock}>
      <div class="keys">${[0, 1, 2, 3].map(n => `<button class="k" data-r="${n}">${n}</button>`).join('')}<button class="k four" data-r="4">4</button><button class="k" data-r="5">5</button><button class="k six" data-r="6">6</button><button class="k wkt" id="wkt">WICKET<small>−2</small></button></div>
      <div class="keys2"><button class="k2" id="wd">Wide</button><button class="k2" id="nb">No-ball</button><button class="k2" id="db">Dead</button><button class="k2" id="net">Net</button><button class="k2" id="bn">Bouncer</button><button class="k2" id="ot">Overthrow</button><button class="k2" id="ro">Run-out</button><button class="k2" id="sp">Stumping</button></div>
     </section>
     <div class="util"><button class="btn ghost" id="undo">↶ Undo</button><button class="btn ghost" id="hist">Ball history</button><button class="btn ghost" id="pause">Save &amp; exit</button></div>` : !done && st.status !== 'tied_needs_decision' && i?.complete ? `<div class="card"><p>Innings complete.</p></div>` : ''}
    </div>`;
    wire();
  }

  function bowlerChoices(): Player[] {
    const i = curInn(); const so = curNo() > 2; const bt = so ? (curNo() === 3 ? setup.battingFirst : setup.teams.find(t => t !== setup.battingFirst)!) : i?.battingTeam || setup.battingFirst;
    const ft = setup.teams.find(t => t !== bt)!; const batterId = so ? chosenBatter : (i?.currentBatter ?? setup.battingOrder[bt][0]); const bp = batterId ? pn(batterId) : null;
    if (i && !so) return i.eligibleBowlers.map(b => pn(b)!).filter(Boolean);
    return setup.squads[ft].filter(p => !bp || p.gender === bp.gender);
  }
  function batterOkCard() {
    const i = curInn()!; const b = pn(i.currentBatter!); const nx = (i as any).nextBatter ? pn((i as any).nextBatter) : null;
    return `<div class="card pick-b"><h3>Over ${i.overNo + 1} of ${i.maxOvers} — batter on the pitch</h3><p><b>${esc(b?.name || '—')}</b> <small>${b?.gender === 'M' ? 'Gent' : 'Lady'} · ${esc(nm(i.battingTeam))}</small></p>${nx ? `<p class="hint">Next batter: ${esc(nx.name)}</p>` : ''}<button class="btn primary big" id="batok">Confirm batter, then choose bowler ▶</button></div>`;
  }
  function batterPicker() {
    const no = curNo(); const bt = no === 3 ? setup.battingFirst : setup.teams.find(t => t !== setup.battingFirst)!; const i = st.innings[no - 1]; const used = i?.completedBatters || [];
    return `<div class="card pick-b"><h3>Super over — ${esc(nm(bt))} batter</h3><div class="bgrid">${setup.squads[bt].filter(p => !used.includes(p.id)).map(p => `<button class="btn bo" data-bt="${p.id}">${esc(p.name)} <small>${p.gender === 'M' ? 'Gent' : 'Lady'}</small></button>`).join('')}</div></div>`;
  }
  function doneBox() {
    const r = st.result!; const confirmed = fixture.status === 'completed';
    return `<div class="card result"><h3>${esc(r.margin.replace(r.winner || '§', nm(r.winner || '')))}</h3><p class="hint">${st.innings.slice(0, 2).map(i => `${esc(nm(i.battingTeam))} ${fmt(i.net)}`).join(' · ')}</p>${confirmed ? '<p class="okmsg">Result confirmed ✓ — standings updated</p>' : `<button class="btn primary big" id="finish">Confirm result</button>`}</div>`;
  }

  function wire() {
    $$('[data-r]').forEach(b => b.addEventListener('click', () => submit({ runs: +b.dataset.r! })));
    $('#batok')?.addEventListener('click', () => { const i = curInn(); if (i) batterOkKey = `${i.no}:${i.overNo}`; render(); });
    $$('[data-bw]').forEach(b => b.addEventListener('click', () => { chosenBowler = b.dataset.bw!; render(); }));
    $$('[data-bt]').forEach(b => b.addEventListener('click', () => { chosenBatter = b.dataset.bt!; chosenBowler = null; render(); }));
    $('#runner')?.addEventListener('click', () => { runnerOn = !runnerOn; render(); });
    $('#retry')?.addEventListener('click', () => { loc.conflict = undefined; recompute(); flush(); });
    $('#undoConf')?.addEventListener('click', () => { loc.conflict = undefined; undo(); });
    $('#wkt')?.addEventListener('click', () => optSheet('How was the batter out?', [['Bowled', { wicket: 'bowled' }], ['Caught', { wicket: 'caught' }], ['Hit wicket', { wicket: 'hitwicket' }]], 'Two runs will be deducted'));
    $('#sp')?.addEventListener('click', () => submit({ wicket: 'stumped' }));
    $('#db')?.addEventListener('click', () => optSheet('Dead ball — reason', [['Outside red carpet', { kind: 'dead', deadReason: 'red_carpet' }], ['Over-speed (umpire confirmed)', { kind: 'dead', deadReason: 'overspeed' }], ['Other / umpire call', { kind: 'dead', deadReason: 'other' }]], 'Dead ball is not counted as a delivery'));
    $('#wd')?.addEventListener('click', () => runsSheet('Wide — extra runs run', [0, 1, 2, 3, 4], n => ({ kind: 'wide', runs: n }), `Wide = ${rules.widePenalty} run + runs run. Ladies: 4th wide in an over becomes a dead ball automatically.`));
    $('#nb')?.addEventListener('click', () => runsSheet('No-ball — runs off the bat', [0, 1, 2, 3, 4, 6], n => ({ kind: 'noball', runs: n }), `No-ball = ${rules.noBallPenalty} run + free hit next ball.`));
    $('#bn')?.addEventListener('click', () => runsSheet('Bouncer — runs scored', [0, 1, 2, 3, 4, 6], n => ({ bouncer: true, runs: n }), 'First bouncer in the over = warning. Second = no-ball (automatic).'));
    $('#ro')?.addEventListener('click', () => runsSheet('Run-out — runs completed', [0, 1, 2, 3], n => ({ wicket: 'runout', runs: n }), 'Crossed red carpet → throw to bowler\'s end. Turned back → throw to keeper\'s end. Throw must be at the running-end wicket. Confirm with umpire.'));
    $('#ot')?.addEventListener('click', () => sheet(`<h3>Overthrow</h3><p class="hint">Runs by batters, then overthrow runs. Not allowed for a batter with a runner.</p><div class="lbl">Runs run</div><div class="opts" id="o1">${[0, 1, 2, 3].map(n => `<button class="btn opt" data-v="${n}">${n}</button>`).join('')}</div><div class="lbl">Overthrow runs</div><div class="opts" id="o2">${[1, 2, 3, 4].map(n => `<button class="btn opt" data-v="${n}">${n}</button>`).join('')}</div>`, (r, close) => { let a = 0; $$('#o1 .opt', r).forEach(b => b.addEventListener('click', () => { a = +b.dataset.v!; $$('#o1 .opt', r).forEach(x => x.classList.toggle('sel', x === b)); })); $$('#o2 .opt', r).forEach(b => b.addEventListener('click', () => { close(); submit({ runs: a, overthrow: +b.dataset.v! }); })); }));
    $('#net')?.addEventListener('click', () => optSheet('Net contact', [['Direct side net  (2 runs)', { net: 'side' }], ['Fielder missed on 1st bounce → side net  (2)', { net: 'side_after_miss' }], ['Upper net → side net  (running runs only)', 'ups'], ['Upper net → boundary net  (6)', { net: 'upper_boundary' }], ['Side net → boundary net  (4)', { net: 'side_boundary' }], ['Upper net → caught  (WICKET −2)', { net: 'upper_caught' }], ['Ball stuck in upper net  (dead ball)', { net: 'upper_stuck' }]], 'Upper net never gives an automatic 2 runs.'));
    $('#undo')?.addEventListener('click', undo); $('#hist')?.addEventListener('click', history);
    $('#pause')?.addEventListener('click', () => { flush().finally(() => { location.hash = '#/score'; }); });
    $('#menu')?.addEventListener('click', menu);
    $('#finish')?.addEventListener('click', async () => { await flush(); if (loc.pending.length) { toast('Waiting for sync…', 'error'); return; } const r = await api(`/api/match/${id}/finish`, {}); if (r.ok) { fixture.status = 'completed'; toast('Result confirmed'); render(); } else toast(r.data.error || 'Failed', 'error'); });
    $('#exit')?.addEventListener('click', () => { document.body.classList.remove('scoring'); });
  }
  function optSheet(title: string, opts: [string, any][], hint = '') {
    sheet(`<h3>${esc(title)}</h3><div class="optlist">${opts.map(([l], k) => `<button class="btn opt wide" data-k="${k}">${esc(l)}</button>`).join('')}</div>${hint ? `<p class="hint">${esc(hint)}</p>` : ''}`, (r, close) => $$('[data-k]', r).forEach(b => b.addEventListener('click', () => { const o = opts[+b.dataset.k!][1]; close(); if (o === 'ups') runsSheet('Upper → side net: runs actually run', [0, 1, 2, 3], n => ({ net: 'upper_side', runs: n }), 'No automatic 2 runs.'); else submit(o); })));
  }
  function runsSheet(title: string, nums: number[], f: (n: number) => Partial<DeliveryInput>, hint = '') {
    sheet(`<h3>${esc(title)}</h3><div class="opts">${nums.map(n => `<button class="btn opt" data-v="${n}">${n}</button>`).join('')}</div><p class="hint">${esc(hint)}</p>`, (r, close) => $$('[data-v]', r).forEach(b => b.addEventListener('click', () => { close(); submit(f(+b.dataset.v!)); })));
  }
  async function undo() {
    if (loc.pending.length) { const e = loc.pending.pop()!; saveLocal(id, loc); recompute(); render(); toast('Last delivery removed'); return; }
    if (!(await confirmBox('Undo the last confirmed delivery? This is recorded in the audit log.', 'Undo', true))) return;
    const r = await api(`/api/match/${id}/undo`, {}); if (!r.ok) { toast(r.data.error || 'Cannot undo while offline', 'error'); return; }
    const f = await api(`/api/match/${id}/full`); if (f.ok) { loc.confirmed = f.data.events; saveLocal(id, loc); fixture = f.data.fixture; } recompute(); render();
  }
  function history() {
    const bs = [...st.innings.filter(Boolean).flatMap(i => i.balls)].reverse().slice(0, 40);
    sheet(`<h3>Ball history</h3><div class="hist">${bs.map(b => `<div class="h"><span class="chip ${/^NB/.test(b.label) ? 'nb' : b.label === 'W' ? 'w' : ''}">${esc(b.label)}</span><span class="ht">${esc(b.text)}</span><button class="btn small ghost" data-e="${b.id}">Edit</button></div>`).join('') || '<p class="muted">No deliveries yet</p>'}</div>`, (r, close) => $$('[data-e]', r).forEach(b => b.addEventListener('click', () => { close(); editBall(b.dataset.e!); })));
  }
  async function editBall(bid: string) {
    if (loc.pending.length) { await flush(); if (loc.pending.length) { toast('Go online to edit earlier deliveries', 'error'); return; } }
    const ev = loc.confirmed.find(e => e.id === bid); if (!ev) { toast('Cannot edit this delivery', 'error'); return; }
    sheet(`<h3>Edit delivery</h3><label>Type<select id="ek">${['legal', 'wide', 'noball', 'dead'].map(k => `<option ${ev.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label><label>Runs<input id="er" type="number" min="0" max="6" value="${ev.runs ?? 0}"></label><label>Wicket<select id="ew"><option value="">none</option>${['bowled', 'caught', 'stumped', 'runout', 'hitwicket'].map(k => `<option ${ev.wicket === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label><label>Reason<input id="erz" placeholder="e.g. wrong tap"></label><div class="row"><button class="btn primary" id="esave">Save correction</button></div>`, (r, close) => $('#esave', r)!.addEventListener('click', async () => {
      const ne = { ...ev, kind: ($('#ek', r) as HTMLSelectElement).value, runs: +($('#er', r) as HTMLInputElement).value, wicket: ($('#ew', r) as HTMLSelectElement).value || undefined, net: undefined };
      const res = await api(`/api/match/${id}/edit`, { id: bid, event: ne, reason: ($('#erz', r) as HTMLInputElement).value }); if (!res.ok) { toast(res.data.error || 'Edit failed', 'error'); return; }
      close(); const f = await api(`/api/match/${id}/full`); if (f.ok) { loc.confirmed = f.data.events; saveLocal(id, loc); } recompute(); render(); toast('Correction saved');
    }));
  }
  function menu() {
    const url = location.origin + '/#/match/' + id;
    sheet(`<h3>Match menu</h3><div class="optlist"><button class="btn opt wide" id="mshare">Share spectator link</button><button class="btn opt wide" id="mqr">Show QR code</button><button class="btn opt wide" id="mbk">Export local backup (JSON)</button><a class="btn opt wide" href="#/tv/${id}" target="_blank">Open TV scoreboard</a></div><p class="hint">Scorer rep (batting team): ${esc(setup.scorerRep || 'not set')}</p>`, r => {
      $('#mshare', r)!.addEventListener('click', async () => { try { if (navigator.share) await navigator.share({ url, title: 'DPL live' }); else { await navigator.clipboard.writeText(url); toast('Link copied'); } } catch { /* cancelled */ } });
      $('#mqr', r)!.addEventListener('click', () => sheet(`<div class="qr">${qrSvg(url, 240)}</div><p class="hint">${esc(url)}</p><button class="btn primary" id="dq">Download PNG</button>`, rr => $('#dq', rr)!.addEventListener('click', () => download(`DPL-${id}-QR.png`, qrPng(url)))));
      $('#mbk', r)!.addEventListener('click', () => download(`DPL-${id}-backup.json`, JSON.stringify({ setup, confirmed: loc.confirmed, pending: loc.pending }), 'application/json'));
    });
  }
  recompute(); render(); flush();
}
