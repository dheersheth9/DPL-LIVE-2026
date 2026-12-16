import { aggregatePlayers, type MatchState, type InningsState, type Ball, type PlayerAgg } from '../../shared/engine';
import { $, $$, esc, api, bus, connect, conn, lastUpdate, qrSvg, qrPng, download, toast, csvEsc, getAuth } from './common';
import { renderScorer } from './scorer';
import { renderAdmin, renderLogin } from './admin';

let T: any = null;                       // public tournament snapshot
const matchCache = new Map<string, { fixture: any; state: MatchState | null }>();
const root = () => $('#app')!;
export const tournament = () => T;
export const teamOf = (id: string) => T?.teams.find((t: any) => t.id === id);
export const tName = (id: string) => teamOf(id)?.name ?? id;
const initials = (n: string) => n.split(/\s+/).map(w => w[0]).join('').slice(0, 3).toUpperCase();
export const badge = (id: string, big = false) => { const t = teamOf(id); const c = t?.color || '#16C784'; return `<span class="badge${big ? ' big' : ''}" style="--c:${esc(c)}" aria-hidden="true">${esc(initials(t?.name || id))}</span>`; };

// ---------- data ----------
async function loadState() { const r = await api('/api/state'); if (r.ok) { T = r.data; try { localStorage.setItem('dpl:snap', JSON.stringify(T)); } catch { /* */ } } else { try { T = JSON.parse(localStorage.getItem('dpl:snap') || 'null'); } catch { /* */ } } return T; }
async function loadMatch(id: string, force = false) {
  if (!force && matchCache.has(id)) return matchCache.get(id)!;
  const r = await api('/api/match/' + id); if (r.ok) matchCache.set(id, r.data); return r.ok ? r.data : null;
}
bus.addEventListener('msg', (e: any) => {
  const m = e.detail;
  if (m.tournament) T = m.tournament;
  if (m.t === 'match') {
    const i = T?.fixtures.findIndex((x: any) => x.id === m.id) ?? -1; if (i >= 0 && m.fixture) T.fixtures[i] = m.fixture;
    const f = T?.fixtures.find((x: any) => x.id === m.id); if (f) matchCache.set(m.id, { fixture: f, state: m.state });
  }
  if (m.t === 'match' || m.t === 'tournament' || m.t === 'hello') scheduleRender();
});
bus.addEventListener('conn', () => { updateBanner(); if (conn === 'live') { loadState().then(() => { matchCache.clear(); scheduleRender(); }); } });
let raf = 0; function scheduleRender() { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (!/^#\/(score|admin|login)/.test(location.hash)) route(); }); }

function updateBanner() {
  const b = $('#conn'); if (!b) return; const txt = conn === 'live' ? 'LIVE' : conn === 'reconnecting' ? 'Reconnecting…' : 'Offline';
  b.className = 'conn ' + conn; b.textContent = txt;
  const w = $('#stale'); if (w) { w.hidden = conn === 'live'; w.textContent = conn === 'live' ? '' : 'Connection lost — scores shown may be out of date. Reconnecting automatically.'; }
}

// ---------- helpers ----------
const fmtNet = (n: number) => (n < 0 ? '−' + Math.abs(n) : String(n));
const chipCls = (l: string) => l === 'W' ? 'w' : l === '4' ? 'four' : l === '6' ? 'six' : /^NB/.test(l) ? 'nb' : l === 'WD' ? 'wd' : l === 'DB' ? 'db' : '';
const chip = (b: Ball) => `<span class="chip ${chipCls(b.label)}${b.legal ? '' : ' illegal'}" title="${esc(b.text)}">${esc(b.label)}</span>`;
export const stageLabel = (f: any) => f.label || (f.stage === 'league' ? `Match ${f.number} · Group ${f.group}` : f.stage);
function inningsLine(i: InningsState) {
  return `<div class="inn"><div class="inn-team">${badge(i.battingTeam)}<span>${esc(tName(i.battingTeam))}${i.superOver ? ' <small>Super Over</small>' : ''}</span></div>
  <div class="inn-score"><b class="num">${fmtNet(i.net)}</b><span class="wk">${i.wicketCount}W</span><span class="ov">${i.overs}/${i.maxOvers} ov</span></div></div>`;
}
function statusLine(s: MatchState | null, f: any) {
  if (f.status === 'completed' && f.resultText) return esc(f.resultText);
  if (!s) return f.postponed ? 'Postponed' : f.time ? 'Starts ' + esc(f.time) : 'Scheduled';
  if (s.status === 'completed') return esc(s.result?.margin || 'Completed');
  if (s.status === 'super_over' || s.status === 'tied_needs_decision') return 'Match tied — Super Over';
  const i = s.innings[s.current];
  if (i?.target !== undefined && !i.complete) return `${tName(i.battingTeam)} need ${Math.max(i.need ?? 0, 0)} from ${i.ballsLeft} balls`;
  return i ? `${tName(i.battingTeam)} batting` : 'Live';
}
function matchCard(f: any) {
  const live = f.status === 'live', done = f.status === 'completed';
  const sc = (tid: string) => { const x = (f.score || []).filter((s: any) => s.team === tid && !s.superOver).pop(); return x ? `<b class="num">${fmtNet(x.net)}</b><small>${x.wk}W · ${x.overs}</small>` : ''; };
  const t = f.teams;
  return `<a class="card match ${live ? 'is-live' : ''}" href="#/match/${f.id}">
    <div class="meta"><span>${esc(stageLabel(f))}</span>${live ? '<span class="pill live">● LIVE</span>' : done ? '<span class="pill">Result</span>' : f.postponed ? '<span class="pill warn">Postponed</span>' : `<span class="pill">${esc(f.time || 'Upcoming')}</span>`}</div>
    ${t.map((id: string) => `<div class="row-t">${badge(id)}<span class="tn">${esc(tName(id))}${f.winner === id ? ' <span class="win">WON</span>' : ''}</span><span class="msc">${sc(id)}</span></div>`).join('')}
    <div class="status">${live ? statusLineFromFixture(f) : esc(f.resultText || (f.venue ? f.venue : ''))}</div></a>`;
}
function statusLineFromFixture(f: any) { const c = matchCache.get(f.id); return statusLine(c?.state ?? null, f); }

// ---------- views ----------
function shell(inner: string, active: string) {
  const nav = [['', 'Home'], ['matches', 'Matches'], ['table', 'Points Table'], ['stats', 'Leaderboards'], ['info', 'Info']];
  root().innerHTML = `<header class="top"><a class="brand" href="#/"><span class="logo" aria-hidden="true">D</span><span><b>DPL Live</b><small>${esc(T?.name || 'DPL 2026')}</small></span></a>
    <nav class="desk">${nav.map(([h, l]) => `<a href="#/${h}" class="${active === h ? 'on' : ''}">${l}</a>`).join('')}</nav>
    <span id="conn" class="conn"></span></header><div id="stale" class="stale" role="alert" hidden></div>
    <main>${inner}</main>
    <nav class="tabbar" aria-label="Main">${nav.map(([h, l]) => `<a href="#/${h}" class="${active === h ? 'on' : ''}">${l.replace('Points Table', 'Table').replace('Leaderboards', 'Stats')}</a>`).join('')}</nav>`;
  updateBanner();
}
const empty = (msg: string) => `<div class="empty">${esc(msg)}</div>`;

function standingsTable(g: 'A' | 'B') {
  const rows = T.standings[g]; if (!rows.length) return empty('Groups will appear after the draw.');
  return `<div class="card tbl"><h3>Group ${g}</h3><table><thead><tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>L</th><th>Runs</th><th>Pts</th></tr></thead><tbody>
  ${rows.map((r: any) => `<tr class="${r.qualified ? 'q' : ''}"><td>${r.rank}</td><td class="tm">${badge(r.teamId)}${esc(r.name)}${r.qualified ? ' <span class="pill ok">Q</span>' : ''}</td><td>${r.played}</td><td>${r.won}</td><td>${r.lost}</td><td class="num">${r.runs}</td><td class="num"><b>${r.points}</b></td></tr>`).join('')}
  </tbody></table><p class="hint">Top 2 qualify. Equal points: higher total runs across 3 league matches.</p></div>`;
}
function bracket() {
  const semis = T.fixtures.filter((f: any) => f.stage === 'semi'), fin = T.fixtures.find((f: any) => f.stage === 'final');
  if (!semis.length) return '';
  return `<section><h2>Knockouts</h2><div class="bracket">${semis.map(matchCard).join('')}${fin ? matchCard(fin) : '<div class="card ph">Final<br><small>TBD</small></div>'}</div></section>`;
}
function winnerBanner() {
  const fin = T.fixtures.find((f: any) => f.stage === 'final' && f.status === 'completed' && f.winner);
  return fin ? `<div class="champ"><small>CHAMPIONS</small><b>${esc(tName(fin.winner))}</b></div>` : '';
}

async function home() {
  if (!T) { shell(empty('Loading…'), ''); return; }
  const fx: any[] = T.fixtures; const live = fx.filter(f => f.status === 'live');
  const upcoming = fx.filter(f => f.status === 'scheduled' && !f.postponed), done = fx.filter(f => f.status === 'completed').reverse(), post = fx.filter(f => f.postponed);
  for (const f of live) if (!matchCache.has(f.id)) loadMatch(f.id).then(() => scheduleRender());
  shell(`${winnerBanner()}
   ${live.length ? `<section><h2><span class="dot"></span>Live now</h2><div class="grid">${live.map(matchCard).join('')}</div></section>` : ''}
   ${!fx.length ? `<div class="hero card"><h2>${esc(T.name)}</h2><p>Fixtures will be published after the lucky draw. This page updates by itself — keep it open.</p></div>` : ''}
   ${upcoming.length ? `<section><h2>Upcoming</h2><div class="grid">${upcoming.slice(0, 6).map(matchCard).join('')}</div>${upcoming.length > 6 ? '<a class="more" href="#/matches">All fixtures →</a>' : ''}</section>` : ''}
   ${post.length ? `<section><h2>Postponed</h2><div class="grid">${post.map(matchCard).join('')}</div></section>` : ''}
   ${done.length ? `<section><h2>Recent results</h2><div class="grid">${done.slice(0, 6).map(matchCard).join('')}</div></section>` : ''}
   ${T.teams.length ? `<section><h2>Standings</h2><div class="grid two">${standingsTable('A')}${standingsTable('B')}</div></section>` : ''}
   ${bracket()}
   <section class="share-row"><button class="btn primary" id="share">Share tournament</button><a class="btn ghost" href="#/info">QR code</a></section>`, '');
  $('#share')?.addEventListener('click', () => share(location.origin + '/', 'Follow DPL live scores'));
}
async function share(url: string, text: string) {
  try { if (navigator.share) { await navigator.share({ title: 'DPL Live', text, url }); return; } } catch { return; }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { toast(url); }
}

function matchesPage() {
  const fx: any[] = T?.fixtures || [];
  const filt = (new URLSearchParams(location.hash.split('?')[1] || '').get('f')) || 'all';
  const f2 = fx.filter(f => filt === 'all' || (filt === 'live' && f.status === 'live') || (filt === 'upcoming' && f.status === 'scheduled') || (filt === 'done' && f.status === 'completed'));
  shell(`<h1>Matches</h1><div class="filters" role="tablist">${['all', 'live', 'upcoming', 'done'].map(k => `<a role="tab" aria-selected="${filt === k}" class="${filt === k ? 'on' : ''}" href="#/matches?f=${k}">${k[0].toUpperCase() + k.slice(1)}</a>`).join('')}</div>
   ${f2.length ? `<div class="grid">${f2.map(matchCard).join('')}</div>` : empty('No matches here yet.')}`, 'matches');
}
function tablePage() {
  shell(`<h1>Points Table</h1>${T?.teams.length ? `<div class="grid two">${standingsTable('A')}${standingsTable('B')}</div>` : empty('Groups will appear after the draw.')}${bracket()}
  ${T?.tieDecisionNeeded?.A || T?.tieDecisionNeeded?.B ? '<p class="hint warn">Equal points and equal runs for 2nd place — the organizers will decide the qualifier.</p>' : ''}`, 'table');
}

// ---------- match page ----------
function batTable(i: InningsState) {
  return `<div class="card tbl"><h3>${esc(tName(i.battingTeam))} — Batting${i.superOver ? ' (Super Over)' : ''}</h3><div class="scroll"><table><thead><tr><th>Batter</th><th>Runs</th><th>−W</th><th>Net</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead><tbody>
  ${i.bat.map(b => `<tr><td>${esc(b.name)}${b.out ? ` <small class="out">${esc(b.out.replace('_', ' '))}</small>` : ''}</td><td class="num">${b.runs}</td><td class="num neg">${b.deductions ? '−' + b.deductions : '0'}</td><td class="num"><b>${fmtNet(b.net)}</b></td><td class="num">${b.balls}</td><td class="num">${b.fours}</td><td class="num">${b.sixes}</td><td class="num">${b.sr.toFixed(0)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Yet to bat</td></tr>'}
  </tbody></table></div><p class="hint">Extras ${i.extras} · Gross ${i.gross + i.extras} − ${i.deductionTotal} (wickets) = <b>${fmtNet(i.net)}</b></p></div>`;
}
function bowlTable(i: InningsState) {
  return `<div class="card tbl"><h3>${esc(tName(i.bowlingTeam))} — Bowling</h3><div class="scroll"><table><thead><tr><th>Bowler</th><th>O</th><th>Balls</th><th>R</th><th>W</th><th>Wd</th><th>NB</th><th>Dots</th><th>Econ</th></tr></thead><tbody>
  ${i.bowl.map(b => `<tr><td>${esc(b.name)}</td><td class="num">${b.overs}</td><td class="num">${b.legalBalls}</td><td class="num">${b.runs}</td><td class="num"><b>${b.wickets}</b></td><td class="num">${b.wides}</td><td class="num">${b.noballs}</td><td class="num">${b.dots}</td><td class="num">${b.econ.toFixed(1)}</td></tr>`).join('') || '<tr><td colspan="9" class="muted">—</td></tr>'}
  </tbody></table></div></div>`;
}
function overBars(s: MatchState) {
  const inns = s.innings.filter(i => i && !i.superOver); const max = Math.max(6, ...inns.flatMap(i => i.byOver.map(Math.abs)));
  const colors = ['var(--em)', 'var(--lime)'];
  const W = 340, H = 140, bw = W / (9 * 2 + 10);
  const bars = inns.map((i, k) => Array.from({ length: 9 }, (_, o) => { const v = i.byOver[o]; if (v === undefined) return ''; const h = Math.abs(v) / max * 50, x = 14 + o * (bw * 2 + 3) + k * bw, y = v >= 0 ? 60 - h : 60;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(bw - 1).toFixed(1)}" height="${Math.max(h, 1).toFixed(1)}" fill="${v < 0 ? 'var(--red)' : colors[k]}"><title>${tName(i.battingTeam)} over ${o + 1}: ${v}</title></rect>`; }).join('')).join('');
  const lab = Array.from({ length: 9 }, (_, o) => `<text x="${(14 + o * (bw * 2 + 3) + bw).toFixed(1)}" y="${H - 52}" text-anchor="middle" class="ax">${o + 1}</text>`).join('');
  return `<div class="card"><h3>Runs per over</h3><svg viewBox="0 0 ${W} ${H - 40}" role="img" aria-label="Runs per over bar chart"><line x1="10" x2="${W}" y1="60" y2="60" class="axl"/>${bars}${lab}</svg>
  <div class="legend">${inns.map((i, k) => `<span><i style="background:${colors[k]}"></i>${esc(tName(i.battingTeam))}</span>`).join('')}</div></div>`;
}
function extrasCard(s: MatchState) {
  return `<div class="card"><h3>Match numbers</h3><div class="grid two">${s.innings.filter(i => i && !i.superOver).map(i => {
    const bs = i.balls; const c = (f: (b: Ball) => boolean) => bs.filter(f).length;
    return `<dl class="kv"><dt>${esc(tName(i.battingTeam))}</dt><dd></dd><dt>Fours</dt><dd>${c(b => b.runs === 4)}</dd><dt>Sixes</dt><dd>${c(b => b.runs === 6)}</dd><dt>Wides</dt><dd>${c(b => b.kind === 'wide')}</dd><dt>No-balls</dt><dd>${c(b => b.kind === 'noball')}</dd><dt>Dead balls</dt><dd>${c(b => b.kind === 'dead')}</dd><dt>Wickets (−2 each)</dt><dd>${i.wicketCount} (−${i.deductionTotal})</dd><dt>Dot balls</dt><dd>${c(b => b.legal && b.total === 0)}</dd></dl>`; }).join('')}</div></div>`;
}
function liveBlock(s: MatchState, f: any) {
  const i = s.innings[s.current]; if (!i) return '';
  const cur = i.balls.filter(b => b.over === (i.ballsInOver === 0 && i.balls.length ? i.overNo - 1 : i.overNo));
  const batter = i.currentBatter ? i.bat.find(b => b.id === i.currentBatter) : undefined; const bowler = i.currentBowler ? i.bowl.find(b => b.id === i.currentBowler) : i.bowl[i.bowl.length - 1];
  return `<div class="card now"><div class="chips" aria-label="This over">${cur.map(chip).join('') || '<span class="muted">New over</span>'}</div>
   ${i.freeHit && !i.complete ? '<div class="flag fh">FREE HIT</div>' : ''}
   <div class="duo"><div><small>Batter</small><b>${esc(i.currentBatter ? (batter?.name ?? s.setup.squads[i.battingTeam].find(p => p.id === i.currentBatter)?.name) : '—')}</b>${batter ? `<span class="num">${batter.runs} (${batter.balls})</span>` : ''}</div>
   <div><small>Bowler</small><b>${esc(bowler?.name || '—')}</b>${bowler ? `<span class="num">${bowler.runs}-${bowler.wickets} · ${bowler.overs}</span>` : ''}</div></div>
   <div class="rates"><span>CRR <b class="num">${i.crr.toFixed(2)}</b></span>${i.target !== undefined ? `<span>Target <b class="num">${i.target}</b></span><span>Need <b class="num">${Math.max(i.need ?? 0, 0)}</b> off <b class="num">${i.ballsLeft}</b></span><span>RRR <b class="num">${i.rrr !== undefined ? i.rrr.toFixed(2) : '–'}</b></span>` : ''}</div></div>`;
}
function scoreboard(s: MatchState | null, f: any) {
  const inns = s ? s.innings.filter(Boolean) : [];
  return `<div class="card board">
   <div class="meta"><span>${esc(stageLabel(f))}${f.venue ? ' · ' + esc(f.venue) : ''}</span>${f.status === 'live' ? '<span class="pill live">● LIVE</span>' : f.status === 'completed' ? '<span class="pill">Final</span>' : ''}</div>
   ${inns.length ? inns.map(inningsLine).join('') : f.teams.map((t: string) => `<div class="inn"><div class="inn-team">${badge(t)}<span>${esc(tName(t))}</span></div></div>`).join('')}
   <div class="statusbig">${statusLine(s, f)}</div>
   <p class="hint">DPL scoring: every wicket on a legal ball deducts 2 runs, so scores can go below zero. Shown as <b>net score</b> and wickets (W).</p></div>`;
}
let matchTab = 'live';
async function matchPage(id: string) {
  const d = await loadMatch(id); if (!d && !matchCache.has(id)) { shell(empty('Match not found.'), 'matches'); return; }
  const f = T?.fixtures.find((x: any) => x.id === id) || d!.fixture; const s: MatchState | null = (matchCache.get(id)?.state) ?? null;
  const tabs = [['live', 'Live'], ['card', 'Scorecard'], ['comm', 'Commentary'], ['stats', 'Stats']];
  let body = '';
  if (!s) body = empty('Scoring has not started yet. This page will update automatically.');
  else if (matchTab === 'live') body = liveBlock(s, f) + `<div class="card"><h3>Last balls</h3><div class="chips wrap">${[...s.innings[s.current].balls].slice(-12).reverse().map(chip).join('') || '—'}</div></div>${s.commentary.slice(-4).reverse().map(c => `<p class="comm">${esc(c.text)}</p>`).join('')}`;
  else if (matchTab === 'card') body = s.innings.filter(Boolean).map(i => batTable(i) + bowlTable(i)).join('') + '<button class="btn ghost no-print" onclick="print()">Print / Save as PDF</button>';
  else if (matchTab === 'comm') body = `<div class="card">${[...s.commentary].reverse().map(c => `<p class="comm"><span class="co">${esc(c.over)}</span>${esc(c.text)}</p>`).join('') || '—'}</div>`;
  else body = overBars(s) + extrasCard(s);
  shell(`<a class="back" href="#/matches">← Matches</a>${scoreboard(s, f)}
   <div class="filters" role="tablist">${tabs.map(([k, l]) => `<a role="tab" aria-selected="${matchTab === k}" class="${matchTab === k ? 'on' : ''}" data-tab="${k}">${l}</a>`).join('')}</div>${body}
   <p class="hint">Last updated ${lastUpdate() ? new Date(lastUpdate()).toLocaleTimeString() : '—'}</p>
   <section class="share-row no-print"><button class="btn primary" id="share">Share match</button><a class="btn ghost" href="#/tv/${id}">TV mode</a><button class="btn ghost" id="mqr">QR</button></section>`, 'matches');
  $$('[data-tab]').forEach(a => a.addEventListener('click', () => { matchTab = a.dataset.tab!; matchPage(id); }));
  $('#share')?.addEventListener('click', () => share(location.origin + '/#/match/' + id, `${f.teams.map(tName).join(' vs ')} — live on DPL`));
  $('#mqr')?.addEventListener('click', () => { const u = location.origin + '/#/match/' + id; import('./common').then(c => c.sheet(`<h3>Match QR</h3><div class="qr">${qrSvg(u, 240)}</div><p class="hint">${esc(u)}</p><div class="row"><button class="btn primary" id="dq">Download PNG</button></div>`, r => $('#dq', r)!.addEventListener('click', () => download(`DPL-match-${id}-QR.png`, qrPng(u))))); });
}

// ---------- TV mode ----------
async function tvPage(id?: string) {
  if (!T) { root().innerHTML = '<div class="tv"><p>Loading…</p></div>'; return; }
  const live = T.fixtures.find((f: any) => f.id === id) || T.fixtures.find((f: any) => f.status === 'live') || [...T.fixtures].reverse().find((f: any) => f.status === 'completed') || T.fixtures[0];
  if (!live) { root().innerHTML = `<div class="tv"><h1>${esc(T.name)}</h1><p>Fixtures coming soon</p></div>`; return; }
  await loadMatch(live.id); const s = matchCache.get(live.id)?.state ?? null; const i = s?.innings[s.current];
  const cur = i ? i.balls.filter(b => b.over === (i.ballsInOver === 0 && i.balls.length ? i.overNo - 1 : i.overNo)) : [];
  const first = s?.innings[0], sec = s?.innings[1];
  root().innerHTML = `<div class="tv"><div id="stale" class="stale" hidden></div><div class="tv-top"><span>${esc(T.name)} · ${esc(stageLabel(live))}</span><span id="conn" class="conn"></span></div>
   <div class="tv-teams">${live.teams.map((t: string) => { const inn = s?.innings.filter(x => x && x.battingTeam === t && !x.superOver).pop(); const batting = i && i.battingTeam === t && !i.complete; return `<div class="tv-team ${batting ? 'bat' : ''}"><div>${badge(t, true)}<h2>${esc(tName(t))}</h2></div><div class="tv-score num">${inn ? fmtNet(inn.net) : '–'}<small>${inn ? inn.wicketCount + 'W · ' + inn.overs + ' ov' : ''}</small></div></div>`; }).join('')}</div>
   <div class="tv-status">${s ? statusLine(s, live) : 'Starting soon'}</div>
   ${i && !i.complete ? `<div class="tv-bottom"><div><small>BATTER</small><b>${esc(i.bat.find(b => b.id === i.currentBatter)?.name || s!.setup.squads[i.battingTeam].find(p => p.id === i.currentBatter)?.name || '—')}</b></div><div class="chips big">${cur.map(chip).join('')}${i.freeHit ? '<span class="flag fh">FREE HIT</span>' : ''}</div><div><small>BOWLER</small><b>${esc(i.bowl.find(b => b.id === i.currentBowler)?.name || '—')}</b></div></div>` : ''}
   ${first && sec ? '' : ''}<a class="tv-exit" href="#/match/${live.id}">Exit</a></div>`;
  updateBanner();
}

// ---------- leaderboards ----------
let aggCache: PlayerAgg[] | null = null; let aggSig = '';
async function statsPage() {
  shell(empty('Loading statistics…'), 'stats');
  const fx: any[] = (T?.fixtures || []).filter((f: any) => f.status === 'live' || f.status === 'completed');
  const sig = fx.map(f => f.id + f.status + (f.score || []).map((s: any) => s.net + s.overs).join()).join('|');
  if (sig !== aggSig) { const ds = await Promise.all(fx.map(f => loadMatch(f.id, true))); aggCache = aggregatePlayers(ds.filter(d => d?.state).map(d => ({ state: d.state }))); aggSig = sig; }
  const ps = (aggCache || []); const team = (id: string) => esc(tName(id));
  const board = (title: string, rows: PlayerAgg[], val: (p: PlayerAgg) => string) => `<div class="card tbl"><h3>${title}</h3>${rows.length ? `<table><tbody>${rows.slice(0, 5).map((p, k) => `<tr><td>${k + 1}</td><td>${esc(p.name)}<small class="muted"> ${team(p.teamId)}</small></td><td class="num"><b>${val(p)}</b></td></tr>`).join('')}</tbody></table>` : '<p class="muted">No data yet</p>'}</div>`;
  const by = (f: (p: PlayerAgg) => number, filter: (p: PlayerAgg) => boolean = () => true) => ps.filter(filter).sort((a, b) => f(b) - f(a));
  shell(`<h1>Leaderboards</h1>${ps.length ? `<div class="grid two">
   ${board('Most runs (gross)', by(p => p.runs, p => p.balls > 0), p => String(p.runs))}
   ${board('Best net batting contribution', by(p => p.net, p => p.balls > 0), p => fmtNet(p.net))}
   ${board('Most wickets', by(p => p.wickets, p => p.legalBalls > 0), p => String(p.wickets))}
   ${board('Best economy (min 1 over)', ps.filter(p => p.legalBalls >= 6).sort((a, b) => a.bowlRuns / a.legalBalls - b.bowlRuns / b.legalBalls), p => (p.bowlRuns * 6 / p.legalBalls).toFixed(1))}
   ${board('Most boundaries', by(p => p.fours + p.sixes, p => p.balls > 0), p => `${p.fours + p.sixes} (${p.fours}×4, ${p.sixes}×6)`)}
   ${board('Highest net score in an over', by(p => p.best, p => p.balls > 0), p => fmtNet(p.best))}</div>
   <button class="btn ghost no-print" id="csv">Download player stats (CSV)</button>` : empty('Statistics will appear after the first match.')}
   ${Object.keys(T?.awards || {}).length ? `<section><h2>Awards</h2><div class="card tbl"><table><tbody>${Object.entries(T.awards).map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</tbody></table></div></section>` : ''}`, 'stats');
  $('#csv')?.addEventListener('click', () => download('DPL-player-stats.csv', ['Player,Team,Runs,Net,Balls,Fours,Sixes,Deductions,Wickets,BowlRuns,LegalBalls,Dots', ...ps.map(p => [p.name, tName(p.teamId), p.runs, p.net, p.balls, p.fours, p.sixes, p.deductions, p.wickets, p.bowlRuns, p.legalBalls, p.dots].map(csvEsc).join(','))].join('\n'), 'text/csv'));
}

function infoPage() {
  const u = location.origin + '/';
  shell(`<h1>Tournament info</h1><div class="grid two"><div class="card"><h3>Share this page</h3><div class="qr">${qrSvg(u, 220)}</div><p class="hint">${esc(u)}</p><div class="row"><button class="btn primary" id="share">Share link</button><button class="btn ghost" id="dq">Download QR</button><a class="btn ghost" href="https://wa.me/?text=${encodeURIComponent('Follow DPL live scores: ' + u)}" target="_blank" rel="noopener">WhatsApp</a></div></div>
  <div class="card"><h3>How DPL scoring works</h3><ul class="rules"><li>9 overs each. 6 Gents + 3 Ladies. Every player bats one over and bowls one over.</li><li>A wicket on a legal ball deducts <b>2 runs</b> — scores can go negative. The batter finishes their over.</li><li>Side net direct = 2 runs. Upper net → boundary net = 6. Side net → boundary net = 4. Ball stuck in upper net = dead ball.</li><li>Ladies: first 3 wides count; later wides are dead balls. Every no-ball gives a free hit.</li><li>Win = 2 points. Top 2 per group reach the semi-finals. Equal points: higher total runs.</li></ul></div></div>
  <section><h2>Teams</h2><div class="grid">${(T?.teams || []).map((t: any) => `<div class="card"><h3>${badge(t.id)} ${esc(t.name)} <small>Group ${t.group}</small></h3><p class="players">${t.players.map((p: any) => `${esc(p.name)}${p.gender === 'F' ? ' (L)' : ''}`).join(' · ')}</p></div>`).join('') || empty('Teams will be announced soon.')}</div></section>
  <p class="hint"><a href="#/login">Scorer / organizer login</a></p>`, 'info');
  $('#share')?.addEventListener('click', () => share(u, 'Follow DPL live scores'));
  $('#dq')?.addEventListener('click', () => download('DPL-Live-QR.png', qrPng(u)));
}

// ---------- router ----------
export async function route() {
  const h = location.hash.replace(/^#/, '') || '/'; const path = h.split('?')[0]; const seg = path.split('/').filter(Boolean);
  document.body.classList.toggle('tvmode', seg[0] === 'tv');
  if (seg[0] === 'login') return renderLogin(root());
  if (seg[0] === 'score') return renderScorer(root(), seg.slice(1));
  if (seg[0] === 'admin') return renderAdmin(root(), seg.slice(1));
  if (!T) { shell(empty('Loading…'), ''); await loadState(); }
  if (!seg.length) return home();
  if (seg[0] === 'matches') return matchesPage();
  if (seg[0] === 'table') return tablePage();
  if (seg[0] === 'stats') return statsPage();
  if (seg[0] === 'info') return infoPage();
  if (seg[0] === 'match' && seg[1]) return matchPage(seg[1]);
  if (seg[0] === 'tv') return tvPage(seg[1]);
  return home();
}
export const refreshTournament = async () => { await loadState(); matchCache.clear(); return T; };

addEventListener('hashchange', () => { window.scrollTo(0, 0); route(); });
connect(); loadState().then(route);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => { /* optional */ });
setInterval(updateBanner, 5000);
