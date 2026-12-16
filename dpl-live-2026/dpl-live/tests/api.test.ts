// End-to-end API test against a locally running worker (wrangler dev on :8799).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://localhost:8799';
const api = async (path: string, body?: any, token?: string, method?: string) => {
  const r = await fetch(BASE + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};
const names = ['Aarav', 'Vivaan', 'Aditya', 'Arjun', 'Kabir', 'Rohan'];
const lady = ['Anaya', 'Diya', 'Meera'];
const mkTeam = (n: string, g: string) => ({ name: n, group: g, players: [...names.map((x, i) => ({ name: `${n} ${x}`, gender: 'M', captain: i === 0 })), ...lady.map(x => ({ name: `${n} ${x}`, gender: 'F' }))] });
const TEAMS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel'];

let org = '', scorer = '';
let evN = 0;
const order = (t: any) => [...t.players.filter((p: any) => p.gender === 'M'), ...t.players.filter((p: any) => p.gender === 'F')].map((p: any) => p.id);
async function playMatch(fid: string, winnerFirst: boolean, t1: any, t2: any) {
  const first = t1, second = t2;
  const setup = await api(`/api/match/${fid}/setup`, { squadIds: { [t1.id]: t1.players.map((p: any) => p.id), [t2.id]: t2.players.map((p: any) => p.id) }, battingFirst: first.id, battingOrder: { [t1.id]: order(t1), [t2.id]: order(t2) }, toss: { winner: first.id, decision: 'bat' } }, scorer);
  assert.equal(setup.status, 200, JSON.stringify(setup.body));
  const innings = (no: number, bat: any, field: any, runsPerOver: number[]) => {
    const bo = order(bat), fo = order(field); const evs: any[] = [];
    for (let k = 0; k < 9; k++) for (let b = 0; b < 6; b++) evs.push({ id: `ev-${fid}-${no}-${k}-${b}-${++evN}`, innings: no, bowlerId: fo[k], kind: 'legal', runs: b === 0 ? runsPerOver[k] : 0 });
    return evs;
  };
  const w = winnerFirst;
  const a = await api(`/api/match/${fid}/sync`, { events: innings(1, first, second, Array(9).fill(w ? 4 : 1)) }, scorer);
  assert.equal(a.status, 200, JSON.stringify(a.body)); assert.equal(a.body.applied, 54);
  const b = await api(`/api/match/${fid}/sync`, { events: innings(2, second, first, Array(9).fill(w ? 1 : 4)) }, scorer);
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal(b.body.state.status, 'completed');
  const f = await api(`/api/match/${fid}/finish`, {}, scorer); assert.equal(f.status, 200, JSON.stringify(f.body));
}

test('auth: wrong password rejected, organizer & scorer login', async () => {
  assert.equal((await api('/api/login', { username: 'organizer', password: 'nope' })).status, 401);
  const r = await api('/api/login', { username: 'organizer', password: 'test-organizer-pw' }); assert.equal(r.status, 200); org = r.body.token;
  assert.equal((await api('/api/admin/users', { username: 'scorer1', password: 'pass1234' }, org)).status, 200);
  const s = await api('/api/login', { username: 'scorer1', password: 'pass1234' }); assert.equal(s.status, 200); scorer = s.body.token;
});

test('authorization: spectators/scorers cannot write or use admin', async () => {
  assert.equal((await api('/api/admin/teams', { teams: [] })).status, 401);
  assert.equal((await api('/api/admin/teams', { teams: [] }, scorer)).status, 403);
  assert.equal((await api('/api/match/L1/sync', { events: [] })).status, 401);
  assert.equal((await api('/api/admin/backup', undefined, scorer)).status, 403);
  assert.equal((await api('/api/me', undefined, 'garbage.token')).status, 401);
  const forged = await api('/api/admin/teams', { teams: [] }, Buffer.from(JSON.stringify({ u: 'x', role: 'organizer', exp: 9e15 })).toString('base64url') + '.abc'); assert.equal(forged.status, 401);
});

test('import 8 teams, groups, fixtures (12 league matches)', async () => {
  const r = await api('/api/admin/teams', { teams: TEAMS.map((n, i) => mkTeam(n, i < 4 ? 'A' : 'B')) }, org);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.teams, 8); assert.equal(r.body.players, 72);
  const bad = await api('/api/admin/teams', { teams: [{ name: 'X', group: 'A', players: [{ name: 'p' }] }] }, org); assert.equal(bad.status, 422);
  await api('/api/admin/teams', { teams: TEAMS.map((n, i) => mkTeam(n, i < 4 ? 'A' : 'B')) }, org);
  const g = await api('/api/admin/fixtures/generate', {}, org); assert.equal(g.body.count, 12);
});

test('scoring blocked until organizer approves rules', async () => {
  const st = await api('/api/state'); const t = st.body.teams;
  const f = st.body.fixtures[0];
  const r = await api(`/api/match/${f.id}/setup`, {}, scorer); assert.equal(r.status, 409); assert.match(r.body.error, /approve/);
  assert.equal((await api('/api/admin/rules/approve', {}, org)).status, 200);
  assert.equal((await api('/api/rules')).body.approved, true);
});

test('setup validation: rejects bad squad composition', async () => {
  const st = await api('/api/state'); const f = st.body.fixtures[0]; const [a, b] = f.teams.map((id: string) => st.body.teams.find((t: any) => t.id === id));
  const ids = a.players.map((p: any) => p.id);
  const r = await api(`/api/match/${f.id}/setup`, { squadIds: { [a.id]: ids.slice(0, 8), [b.id]: b.players.map((p: any) => p.id) }, battingFirst: a.id, battingOrder: { [a.id]: ids.slice(0, 8), [b.id]: order(b) } }, scorer);
  assert.equal(r.status, 422);
});

test('full match: sync, WebSocket live update, invalid delivery rejected, duplicates ignored, undo, finish', async () => {
  const st = await api('/api/state'); const f = st.body.fixtures[0]; const T = (id: string) => st.body.teams.find((t: any) => t.id === id);
  const t1 = T(f.teams[0]), t2 = T(f.teams[1]);
  // spectator websocket (no auth)
  const msgs: any[] = []; const ws = new WebSocket(BASE.replace('http', 'ws') + '/ws'); ws.onmessage = e => msgs.push(JSON.parse(e.data as string));
  await new Promise(r => { ws.onopen = () => r(null); }); await new Promise(r => setTimeout(r, 300));
  assert.equal(msgs[0].t, 'hello');
  const setup = await api(`/api/match/${f.id}/setup`, { squadIds: { [t1.id]: t1.players.map((p: any) => p.id), [t2.id]: t2.players.map((p: any) => p.id) }, battingFirst: t1.id, battingOrder: { [t1.id]: order(t1), [t2.id]: order(t2) } }, scorer);
  assert.equal(setup.status, 200, JSON.stringify(setup.body));
  const fo = order(t2);
  const e1 = { id: 'acc-1', innings: 1, bowlerId: fo[0], kind: 'legal', runs: 4 };
  const s1 = await api(`/api/match/${f.id}/sync`, { events: [e1] }, scorer); assert.equal(s1.body.applied, 1); assert.equal(s1.body.state.innings[0].net, 4);
  await new Promise(r => setTimeout(r, 300));
  const live = msgs.filter(m => m.t === 'match').pop(); assert.equal(live.state.innings[0].net, 4, 'spectator got live update'); assert.ok(live.state.commentary.length);
  assert.equal(live.state.setup.runnerFor, undefined);
  // duplicate ignored
  const dup = await api(`/api/match/${f.id}/sync`, { events: [e1] }, scorer); assert.equal(dup.body.applied, 0); assert.equal(dup.body.duplicates, 1);
  // wicket -2 and net event
  const wk = await api(`/api/match/${f.id}/sync`, { events: [{ id: 'acc-2', innings: 1, bowlerId: fo[0], kind: 'legal', wicket: 'bowled' }, { id: 'acc-3', innings: 1, bowlerId: fo[0], kind: 'legal', net: 'upper_boundary' }, { id: 'acc-4', innings: 1, bowlerId: fo[0], kind: 'noball' }] }, scorer);
  assert.equal(wk.body.state.innings[0].net, 4 - 2 + 6 + 1); assert.equal(wk.body.state.innings[0].freeHit, true);
  // invalid: wrong gender bowler for next over's lady? current batter is male -> lady bowler rejected mid-over by changing bowler
  const bad = await api(`/api/match/${f.id}/sync`, { events: [{ id: 'acc-5', innings: 1, bowlerId: fo[1], kind: 'legal', runs: 1 }] }, scorer);
  assert.equal(bad.status, 422); assert.match(bad.body.error, /mid-over/);
  // undo
  const u = await api(`/api/match/${f.id}/undo`, {}, scorer); assert.equal(u.body.state.innings[0].freeHit, false);
  // another scorer is locked out
  await api('/api/admin/users', { username: 'scorer2', password: 'pass5678' }, org);
  const s2 = (await api('/api/login', { username: 'scorer2', password: 'pass5678' })).body.token;
  assert.equal((await api(`/api/match/${f.id}/sync`, { events: [] }, s2)).status, 403);
  // organizer hands over
  await api('/api/admin/fixture', { id: f.id, scorer: 'scorer2' }, org);
  assert.equal((await api(`/api/match/${f.id}/sync`, { events: [] }, s2)).status, 200);
  assert.equal((await api(`/api/match/${f.id}/sync`, { events: [] }, scorer)).status, 403);
  await api('/api/admin/fixture', { id: f.id, scorer: 'scorer1' }, org);
  // edit earlier delivery (4 -> 6)
  const ed = await api(`/api/match/${f.id}/edit`, { id: 'acc-1', event: { innings: 1, bowlerId: fo[0], kind: 'legal', runs: 6 }, reason: 'mis-tap' }, scorer);
  assert.equal(ed.status, 200, JSON.stringify(ed.body)); assert.equal(ed.body.state.innings[0].net, 6 - 2 + 6);
  const audit = await api('/api/admin/audit', undefined, org); assert.ok(audit.body.rows.some((r: any) => r.action === 'edit') && audit.body.rows.some((r: any) => r.action === 'undo'));
  ws.close();
  // wipe this match to play it fully below
  const rs = await api('/api/admin/reset-match', { id: f.id, confirm: f.id }, org); assert.equal(rs.status, 200);
});

test('simulate entire tournament: 12 league, standings, tie-break, 2 semis, final', async () => {
  let st = (await api('/api/state')).body; const T = (id: string) => st.teams.find((t: any) => t.id === id);
  // the first team in each fixture wins; first-listed team bats first
  for (const f of st.fixtures) { await playMatch(f.id, true, T(f.teams[0]), T(f.teams[1])); }
  st = (await api('/api/state')).body;
  for (const g of ['A', 'B']) { assert.ok(st.standings[g].every((r: any) => r.played === 3)); assert.equal(st.standings[g].filter((r: any) => r.qualified).length, 2); }
  assert.equal(st.standings.A[0].points, 6);
  const ko = await api('/api/admin/knockouts', {}, org); assert.equal(ko.status, 200, JSON.stringify(ko.body));
  st = (await api('/api/state')).body; const semis = st.fixtures.filter((f: any) => f.stage === 'semi'); assert.equal(semis.length, 2);
  assert.equal(semis[0].teams[0], st.standings.A[0].teamId); assert.equal(semis[0].teams[1], st.standings.B[1].teamId);
  for (const f of semis) await playMatch(f.id, true, T(f.teams[0]), T(f.teams[1]));
  assert.equal((await api('/api/admin/final', {}, org)).status, 200);
  st = (await api('/api/state')).body; const fin = st.fixtures.find((f: any) => f.stage === 'final'); assert.ok(fin);
  await playMatch(fin.id, false, T(fin.teams[0]), T(fin.teams[1]));
  st = (await api('/api/state')).body; assert.equal(st.fixtures.length, 15); assert.ok(st.fixtures.every((f: any) => f.status === 'completed'));
  assert.equal(st.fixtures.find((f: any) => f.id === 'F1').winner, fin.teams[1]);
});

test('backup export contains everything; spectator payload has no secrets', async () => {
  const bk = await api('/api/admin/backup', undefined, org); assert.equal(bk.status, 200); assert.equal(Object.keys(bk.body.matches).length, 15);
  const pub = JSON.stringify((await api('/api/state')).body); assert.ok(!/salt|hash|password/i.test(pub));
  const m = JSON.stringify((await api('/api/match/L1')).body); assert.ok(!/salt|hash|password/i.test(m));
});

test('login rate limiting', async () => {
  let last = 0; for (let i = 0; i < 12; i++) last = (await api('/api/login', { username: 'organizer', password: 'bad' + i })).status;
  assert.equal(last, 429);
});

test('100 concurrent spectators can connect and receive updates', async () => {
  const sockets: WebSocket[] = []; let got = 0;
  await Promise.all(Array.from({ length: 100 }, () => new Promise<void>(res => { const w = new WebSocket(BASE.replace('http', 'ws') + '/ws'); w.onmessage = () => { got++; res(); }; w.onerror = () => res(); sockets.push(w); })));
  assert.equal(got, 100); sockets.forEach(s => s.close());
});
