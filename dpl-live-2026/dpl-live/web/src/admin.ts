import { DEFAULT_RULES, UNDEFINED_RULES, type Rules } from '../../shared/engine';
import { $, $$, esc, api, getAuth, setAuth, toast, sheet, confirmBox, parseCsv, download, qrSvg, qrPng } from './common';

export function renderLogin(root: HTMLElement) {
  document.body.classList.remove('scoring');
  root.innerHTML = `<header class="top"><a class="brand" href="#/"><span class="logo">D</span><span><b>DPL Live</b><small>Scorer &amp; organizer login</small></span></a></header>
  <main class="narrow"><form class="card form" id="f" autocomplete="on"><h2>Log in</h2><label>Username<input id="u" name="username" autocomplete="username" autocapitalize="none" required></label><label>Password<input id="p" name="password" type="password" autocomplete="current-password" required></label><button class="btn primary big" type="submit">Log in</button><p class="hint">Organizer username is <b>organizer</b>. Scorekeeper accounts are created by the organizer. Spectators do not need to log in.</p><p id="err" class="err" role="alert"></p></form></main>`;
  $('#f')!.addEventListener('submit', async e => {
    e.preventDefault(); const btn = $('button', $('#f')!) as HTMLButtonElement; btn.disabled = true;
    const r = await api('/api/login', { username: ($('#u') as HTMLInputElement).value, password: ($('#p') as HTMLInputElement).value }); btn.disabled = false;
    if (!r.ok) { $('#err')!.textContent = r.data.error || 'Login failed'; return; }
    setAuth({ token: r.data.token, role: r.data.role, user: r.data.user }); location.hash = r.data.role === 'organizer' ? '#/admin' : '#/score';
  });
}

const TABS = [['home', 'Checklist'], ['rules', 'Rules'], ['teams', 'Teams'], ['groups', 'Groups'], ['fixtures', 'Fixtures'], ['scorers', 'Scorers'], ['knock', 'Knockouts'], ['awards', 'Awards'], ['backup', 'Backup'], ['share', 'Share']];

export async function renderAdmin(root: HTMLElement, seg: string[]) {
  const a = getAuth(); if (!a) { location.hash = '#/login'; return; } if (a.role !== 'organizer') { location.hash = '#/score'; return; }
  document.body.classList.remove('scoring');
  const tab = seg[0] || 'home';
  const [st, rl, us] = await Promise.all([api('/api/state'), api('/api/rules'), api('/api/admin/users')]);
  const T = st.data, R = rl.data; const users: any[] = us.data.users || [];
  const nav = `<header class="top"><a class="brand" href="#/"><span class="logo">D</span><span><b>Organizer</b><small>${esc(T.name)}</small></span></a><span class="topbtns"><a class="btn small ghost" href="#/score">Scoring</a><button class="btn small ghost" id="out">Log out</button></span></header>
   <div class="filters tabsx" role="tablist">${TABS.map(([k, l]) => `<a role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" href="#/admin/${k}">${l}</a>`).join('')}</div>`;
  let body = '';
  const rerender = () => renderAdmin(root, seg);

  if (tab === 'home') {
    const items: [boolean, string, string][] = [[T.teams.length === 8, `Teams imported (${T.teams.length}/8)`, 'teams'], [T.teams.length === 8 && T.teams.filter((t: any) => t.group === 'A').length === 4, 'Groups set (4 + 4) — after the lucky draw', 'groups'], [T.fixtures.some((f: any) => f.stage === 'league'), 'League fixtures generated (12)', 'fixtures'], [R.approved, 'Scoring rules approved', 'rules'], [users.length > 0, `Scorekeeper accounts (${users.length})`, 'scorers']];
    body = `<div class="card"><h3>Before the first ball</h3><ul class="check">${items.map(([ok, l, t]) => `<li class="${ok ? 'ok' : ''}"><span>${ok ? '✓' : '○'}</span><a href="#/admin/${t}">${esc(l)}</a></li>`).join('')}</ul><p class="hint">Do these in order. Share the public link from the Share tab once fixtures are published.</p></div>`;
  }
  if (tab === 'rules') {
    const r: Rules = R.rules; const un = new Set(R.undefinedKeys as string[]);
    const lab: Record<string, string> = { widePenalty: 'Penalty runs for a wide', noBallPenalty: 'Penalty runs for a no-ball', maleWideCounts: 'Wides by Gents bowlers count as wides', freeHitDismissals: 'Dismissals allowed on a free hit', freeHitCarriesOverIllegal: 'Free hit stays if next ball is wide/dead', deductionStacksWithRuns: 'Runs on the ball still count when batter is out (then −2)', maxWidesFemale: 'Ladies: wides allowed per over (rulebook: 3)', bouncerNoBallAt: 'Bouncer that becomes a no-ball (rulebook: 2nd)', chaseStopsAtTarget: 'Chase ends as soon as target is passed (off = all 9 overs played)', overs: 'Overs per innings (rulebook: 9)', superOverOvers: 'Super over length (overs)', standingsRuns: 'Tie-break "total runs" means', maxRunners: 'Max runners per team (rulebook: 2)', maxReplacements: 'Max replacement players (rulebook: 2)' };
    const field = (k: keyof Rules) => { const v = r[k]; const u = un.has(k); const inp = typeof v === 'boolean' ? `<select data-k="${k}"><option value="true" ${v ? 'selected' : ''}>Yes</option><option value="false" ${!v ? 'selected' : ''}>No</option></select>` : k === 'freeHitDismissals' ? `<select data-k="${k}">${[['runout_only', 'Run-out only'], ['none', 'None'], ['all', 'All']].map(([x, l]) => `<option value="${x}" ${v === x ? 'selected' : ''}>${l}</option>`).join('')}</select>` : k === 'standingsRuns' ? `<select data-k="${k}"><option value="net" ${v === 'net' ? 'selected' : ''}>Net team score (after −2 deductions)</option><option value="gross" ${v === 'gross' ? 'selected' : ''}>Gross (before deductions)</option></select>` : `<input data-k="${k}" type="number" min="0" max="20" value="${v}">`;
      return `<label class="rl ${u ? 'undef' : ''}">${esc(lab[k] || k)}${u ? '<span class="pill warn">Not in rulebook</span>' : ''}${inp}</label>`; };
    body = `<div class="card"><h3>Scoring rules</h3><p class="hint">Items marked <b>Not in rulebook</b> are defaults chosen by the software. Review each one, change if needed, then approve. Scoring is locked until you approve, and rules lock once the first match starts.</p><form id="rf">${(Object.keys(DEFAULT_RULES) as (keyof Rules)[]).map(field).join('')}</form>
    <div class="row"><button class="btn ghost" id="rsave">Save changes</button><button class="btn primary" id="rappr" ${R.approved ? 'disabled' : ''}>${R.approved ? 'Rules approved ✓' : 'Approve rules'}</button></div><p class="hint">Semi-final pairing (not in rulebook): <select id="semi"><option value="A1vB2">A1 v B2 and B1 v A2</option><option value="A1vB1">A1 v B1 and A2 v B2</option></select></p></div>`;
  }
  if (tab === 'teams') {
    body = `<div class="card"><h3>Import teams &amp; players</h3><p class="hint">CSV (or paste from Excel): <code>team,group,player,gender,captain</code>. Gender = M (Gent) or F (Lady). Group A/B may be left blank until the draw. Excel: use File → Save as CSV.</p>
    <div class="row"><button class="btn ghost" id="tpl">Download template</button><label class="btn ghost filebtn">Choose file<input type="file" id="file" accept=".csv,.tsv,.txt,.json" hidden></label></div>
    <textarea id="csv" rows="10" placeholder="team,group,player,gender,captain&#10;Team Alpha,A,Player One,M,yes"></textarea><button class="btn primary" id="imp">Import</button><div id="impres"></div></div>
    <div class="card"><h3>Current teams (${T.teams.length})</h3>${T.teams.map((t: any) => `<p><b>${esc(t.name)}</b> <small>Group ${t.group} · ${t.players.filter((p: any) => p.gender === 'M').length} Gents + ${t.players.filter((p: any) => p.gender === 'F').length} Ladies</small></p>`).join('') || '<p class="muted">None yet</p>'}</div>`;
  }
  if (tab === 'groups') {
    body = `<div class="card"><h3>Groups (lucky draw)</h3><p class="hint">Enter the result of the draw, or press the digital draw. Rulebook: 4 teams per group.</p>${T.teams.map((t: any) => `<label class="rl">${esc(t.name)}<select data-g="${t.id}"><option ${t.group === 'A' ? 'selected' : ''}>A</option><option ${t.group === 'B' ? 'selected' : ''}>B</option></select></label>`).join('') || '<p class="muted">Import teams first</p>'}
    <div class="row"><button class="btn ghost" id="draw">Random draw</button><button class="btn primary" id="gsave">Save groups</button></div><p id="gcount" class="hint"></p></div>`;
  }
  if (tab === 'fixtures') {
    body = `<div class="card"><h3>Fixtures</h3><div class="row"><button class="btn primary" id="gen">Generate 12 league fixtures</button></div><p class="hint">Round-robin inside each group (3 matches per team). Regenerating is blocked once a match has started.</p></div>
    ${T.fixtures.map((f: any) => `<div class="card fx"><b>${esc(f.label || `Match ${f.number} · Group ${f.group}`)}</b> <span class="pill">${esc(f.status)}</span><p>${f.teams.map((t: string) => esc(T.teams.find((x: any) => x.id === t)?.name || t)).join(' vs ')}</p>
      <div class="row"><input data-f="${f.id}" data-fld="time" placeholder="Date / time e.g. 18 Dec, 9:00 AM" value="${esc(f.time || '')}"><input data-f="${f.id}" data-fld="venue" placeholder="Venue" value="${esc(f.venue || '')}"></div>
      <div class="row"><select data-f="${f.id}" data-fld="scorer"><option value="">Scorer: first to open</option>${users.map(u => `<option ${f.scorer === u.name ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select><label class="chk"><input type="checkbox" data-f="${f.id}" data-fld="postponed" ${f.postponed ? 'checked' : ''}> Postponed</label><button class="btn small ghost" data-save="${f.id}">Save</button>${f.status !== 'scheduled' ? `<button class="btn small danger" data-reset="${f.id}">Reset</button>` : ''}${f.status === 'live' && f.score?.length ? `<button class="btn small ghost" data-decide="${f.id}">Decide tie</button>` : ''}</div></div>`).join('')}`;
  }
  if (tab === 'scorers') {
    body = `<div class="card"><h3>Scorekeeper accounts</h3>${users.map(u => `<div class="row split"><span>${esc(u.name)}</span><button class="btn small ghost" data-del="${esc(u.name)}">Remove</button></div>`).join('') || '<p class="muted">None yet</p>'}
    <form id="uf" class="form"><h4>Add / reset password</h4><label>Username<input id="nu" autocapitalize="none" required></label><label>Password (min 6)<input id="np" type="text" minlength="6" required></label><button class="btn primary" type="submit">Save scorekeeper</button></form><p class="hint">Give the username and password to the scorekeeper in person. Re-saving the same username resets the password.</p></div>`;
  }
  if (tab === 'knock') {
    body = `<div class="card"><h3>Knockouts</h3><p class="hint">After all 12 league matches are confirmed: creates the two semi-finals from the standings (top 2 per group). Pairing is set in Rules.</p><div class="row"><button class="btn primary" id="ko">Create semi-finals</button><button class="btn primary" id="fin">Create final</button></div><p id="kores" class="hint"></p></div>`;
  }
  if (tab === 'awards') {
    const aw = ['Best Batter', 'Best Bowler', 'Best Fielder', 'Player of the Tournament', 'Best Male Player', 'Best Female Player'];
    body = `<div class="card"><h3>Awards (organizer-decided)</h3><p class="hint">Awards are subjective, so they are never assigned automatically. They appear on the public Leaderboards page.</p>${aw.map(k => `<label class="rl">${k}<input data-aw="${k}" value="${esc(T.awards?.[k] || '')}"></label>`).join('')}<button class="btn primary" id="awsave">Publish awards</button></div>`;
  }
  if (tab === 'backup') {
    body = `<div class="card"><h3>Backup &amp; restore</h3><p class="hint">Download a full backup (teams, fixtures, every delivery, scorer accounts as hashes). Do this after each match day.</p><div class="row"><button class="btn primary" id="bk">Download backup</button><label class="btn ghost filebtn">Restore from file<input type="file" id="rf2" accept=".json" hidden></label></div></div>
    <div class="card"><h3>Audit log</h3><button class="btn ghost" id="aud">Show recent changes</button><div id="audbox"></div></div>`;
  }
  if (tab === 'share') {
    const u = location.origin + '/';
    body = `<div class="card"><h3>Public spectator link</h3><div class="qr">${qrSvg(u, 260)}</div><p class="big-link">${esc(u)}</p><div class="row"><button class="btn primary" id="cp">Copy link</button><button class="btn ghost" id="dq">Download QR (PNG)</button><a class="btn ghost" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent('Follow DPL live scores: ' + u)}">WhatsApp</a></div><p class="hint">This QR contains the address you are using right now. Open this page from the final public address before printing it.</p></div>`;
  }
  root.innerHTML = nav + `<main>${body}</main>`;
  $('#out')!.addEventListener('click', () => { setAuth(null); location.hash = '#/'; });
  wire();

  function wire() {
    $('#rsave')?.addEventListener('click', async () => { const rules: any = {}; $$('[data-k]').forEach(el => { const k = el.dataset.k!; const v = (el as HTMLInputElement).value; const def = (DEFAULT_RULES as any)[k]; rules[k] = typeof def === 'boolean' ? v === 'true' : typeof def === 'number' ? +v : v; }); const r = await api('/api/admin/rules', { rules }); toast(r.ok ? 'Saved — please approve the rules' : r.data.error, r.ok ? 'info' : 'error'); rerender(); });
    $('#rappr')?.addEventListener('click', async () => { if (!(await confirmBox('Approve these rules for the whole tournament? They lock when the first match starts.', 'Approve'))) return; const r = await api('/api/admin/rules/approve', {}); toast(r.ok ? 'Rules approved' : r.data.error, r.ok ? 'info' : 'error'); rerender(); });
    $('#semi')?.addEventListener('change', async e => { await api('/api/admin/semi-pairing', { pairing: (e.target as HTMLSelectElement).value }); toast('Pairing saved'); });
    $('#tpl')?.addEventListener('click', () => download('DPL-teams-template.csv', 'team,group,player,gender,captain\nTeam Alpha,A,Player One,M,yes\nTeam Alpha,A,Player Two,M,\nTeam Alpha,A,Player Seven,F,\n', 'text/csv'));
    $('#file')?.addEventListener('change', async e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) ($('#csv') as HTMLTextAreaElement).value = await f.text(); });
    $('#imp')?.addEventListener('click', async () => {
      const text = ($('#csv') as HTMLTextAreaElement).value.trim(); if (!text) { toast('Paste or choose a file first', 'error'); return; }
      let teams: any[] = [];
      try {
        if (text.startsWith('{') || text.startsWith('[')) { const j = JSON.parse(text); teams = Array.isArray(j) ? j : j.teams; }
        else { let rows = parseCsv(text); if (/team/i.test(rows[0][0]) && /player|name/i.test(rows[0][2] || '')) rows = rows.slice(1); const m = new Map<string, any>();
          for (const [tn, g, pn, gen, cap] of rows) { if (!tn || !pn) continue; if (!m.has(tn)) m.set(tn, { name: tn, group: g, players: [] }); const t = m.get(tn); if (g) t.group = g; t.players.push({ name: pn, gender: gen, captain: /^(y|yes|c|1|true)/i.test(cap || '') }); }
          teams = [...m.values()]; }
      } catch (e: any) { toast('Could not read the data: ' + e.message, 'error'); return; }
      const r = await api('/api/admin/teams', { teams }); const box = $('#impres')!;
      if (!r.ok) { box.innerHTML = `<p class="err">${esc(r.data.error)}</p>`; return; }
      box.innerHTML = `<p class="okmsg">Imported ${r.data.teams} teams, ${r.data.players} players.</p>${(r.data.warnings || []).map((w: string) => `<p class="err">${esc(w)}</p>`).join('')}`; toast('Teams imported'); setTimeout(rerender, 900);
    });
    const countG = () => { const c = { A: 0, B: 0 }; $$('[data-g]').forEach(s => { c[(s as HTMLSelectElement).value as 'A' | 'B']++; }); const el = $('#gcount'); if (el) el.textContent = `Group A: ${c.A} · Group B: ${c.B} ${c.A === 4 && c.B === 4 ? '✓' : '(need 4 + 4)'}`; };
    $$('[data-g]').forEach(s => s.addEventListener('change', countG)); countG();
    $('#draw')?.addEventListener('click', () => { const ids = T.teams.map((t: any) => t.id); for (let i = ids.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; } ids.forEach((id: string, k: number) => { const s = $(`[data-g="${id}"]`) as HTMLSelectElement; if (s) s.value = k < 4 ? 'A' : 'B'; }); countG(); });
    $('#gsave')?.addEventListener('click', async () => { const groups: any = {}; $$('[data-g]').forEach(s => { groups[s.dataset.g!] = (s as HTMLSelectElement).value; }); const r = await api('/api/admin/groups', { groups }); toast(r.ok ? 'Groups saved' : r.data.error, r.ok ? 'info' : 'error'); });
    $('#gen')?.addEventListener('click', async () => { const r = await api('/api/admin/fixtures/generate', {}); toast(r.ok ? `Created ${r.data.count} fixtures` : r.data.error, r.ok ? 'info' : 'error'); rerender(); });
    $$('[data-save]').forEach(b => b.addEventListener('click', async () => { const id = b.dataset.save!; const body: any = { id }; $$(`[data-f="${id}"]`).forEach(el => { const fld = el.dataset.fld!; body[fld] = fld === 'postponed' ? (el as HTMLInputElement).checked : (el as HTMLInputElement).value; }); const r = await api('/api/admin/fixture', body); toast(r.ok ? 'Saved' : r.data.error, r.ok ? 'info' : 'error'); }));
    $$('[data-reset]').forEach(b => b.addEventListener('click', () => { const id = b.dataset.reset!; sheet(`<h3>Reset ${esc(id)}</h3><p class="hint">This clears all deliveries for this match (a copy is kept in the audit log). Type <b>${esc(id)}</b> to confirm.</p><input id="cf"><button class="btn danger" id="go">Reset match</button>`, (r, close) => $('#go', r)!.addEventListener('click', async () => { const x = await api('/api/admin/reset-match', { id, confirm: ($('#cf', r) as HTMLInputElement).value }); close(); toast(x.ok ? 'Match reset' : x.data.error, x.ok ? 'info' : 'error'); rerender(); })); }));
    $$('[data-decide]').forEach(b => b.addEventListener('click', () => { const f = T.fixtures.find((x: any) => x.id === b.dataset.decide); sheet(`<h3>Decide tied match</h3>${f.teams.map((t: string) => `<button class="btn opt wide" data-w="${t}">${esc(T.teams.find((x: any) => x.id === t)?.name)} wins</button>`).join('')}`, (r, close) => $$('[data-w]', r).forEach(w => w.addEventListener('click', async () => { const x = await api('/api/admin/decide', { id: f.id, winner: w.dataset.w }); close(); toast(x.ok ? 'Decided' : x.data.error, x.ok ? 'info' : 'error'); rerender(); }))); }));
    $('#uf')?.addEventListener('submit', async e => { e.preventDefault(); const r = await api('/api/admin/users', { username: ($('#nu') as HTMLInputElement).value, password: ($('#np') as HTMLInputElement).value }); toast(r.ok ? 'Saved' : r.data.error, r.ok ? 'info' : 'error'); if (r.ok) rerender(); });
    $$('[data-del]').forEach(b => b.addEventListener('click', async () => { if (await confirmBox(`Remove ${b.dataset.del}?`, 'Remove', true)) { await api('/api/admin/users/delete', { username: b.dataset.del }); rerender(); } }));
    $('#ko')?.addEventListener('click', async () => {
      let r = await api('/api/admin/knockouts', {});
      if (!r.ok && r.data.tie) { const fx = await api('/api/state'); const stn = fx.data.standings; const g = fx.data.tieDecisionNeeded.A ? 'A' : 'B'; const rows = stn[g];
        sheet(`<h3>Group ${g}: tie for 2nd place</h3><p class="hint">Equal points and equal total runs. The rulebook has no further tie-breaker — you decide who qualifies.</p>${rows.slice(1, 4).filter((x: any) => x.points === rows[1].points && x.runs === rows[1].runs).map((x: any) => `<button class="btn opt wide" data-q="${x.teamId}">${esc(x.name)} qualifies</button>`).join('')}`, (s, close) => $$('[data-q]', s).forEach(q => q.addEventListener('click', async () => { const order = [rows[0].teamId, q.dataset.q, ...rows.map((x: any) => x.teamId).filter((t: string) => t !== rows[0].teamId && t !== q.dataset.q)]; const o: any = {}; o[g] = order; close(); const rr = await api('/api/admin/knockouts', { order: o }); $('#kores')!.textContent = rr.ok ? 'Semi-finals created.' : rr.data.error; }))); return; }
      $('#kores')!.textContent = r.ok ? 'Semi-finals created.' : r.data.error;
    });
    $('#fin')?.addEventListener('click', async () => { const r = await api('/api/admin/final', {}); $('#kores')!.textContent = r.ok ? 'Final created.' : r.data.error; });
    $('#awsave')?.addEventListener('click', async () => { const awards: any = {}; $$('[data-aw]').forEach(i => { const v = (i as HTMLInputElement).value.trim(); if (v) awards[i.dataset.aw!] = v; }); const r = await api('/api/admin/awards', { awards }); toast(r.ok ? 'Published' : r.data.error, r.ok ? 'info' : 'error'); });
    $('#bk')?.addEventListener('click', async () => { const r = await api('/api/admin/backup'); if (r.ok) download(`DPL-backup-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`, JSON.stringify(r.data), 'application/json'); else toast(r.data.error, 'error'); });
    $('#rf2')?.addEventListener('change', async e => { const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return; if (!(await confirmBox('Restore replaces ALL current data with the backup file. Continue?', 'Restore', true))) return; try { const r = await api('/api/admin/restore', JSON.parse(await f.text())); toast(r.ok ? 'Restored' : r.data.error, r.ok ? 'info' : 'error'); } catch { toast('Not a valid backup file', 'error'); } });
    $('#aud')?.addEventListener('click', async () => { const r = await api('/api/admin/audit'); $('#audbox')!.innerHTML = `<table class="audit"><tbody>${(r.data.rows || []).slice(0, 60).map((x: any) => `<tr><td>${new Date(x.ts).toLocaleString()}</td><td>${esc(x.who)}</td><td>${esc(x.action)}</td></tr>`).join('')}</tbody></table>`; });
    $('#cp')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(location.origin + '/'); toast('Link copied'); } catch { toast(location.origin + '/'); } });
    $('#dq')?.addEventListener('click', () => download('DPL-Live-QR.png', qrPng(location.origin + '/')));
  }
}
