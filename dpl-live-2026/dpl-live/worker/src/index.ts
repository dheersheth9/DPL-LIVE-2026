import { DurableObject } from 'cloudflare:workers';
import { replay, validateSetup, standings, roundRobin, defaultSemis, needsTieDecision, DEFAULT_RULES, UNDEFINED_RULES, RuleError,
  type Rules, type MatchSetup, type LedgerEvent, type DeliveryInput, type Player, type MatchState, type MatchRec } from '../../shared/engine';

export interface Env { TOURNAMENT: DurableObjectNamespace<Tournament>; ASSETS: Fetcher; ORGANIZER_PASSWORD: string; TOKEN_SECRET: string }

type Role = 'organizer' | 'scorer';
interface User { name: string; role: Role; salt: string; hash: string }
interface TeamRec { id: string; name: string; group: 'A' | 'B'; color: string; captain?: string; players: Player[] }
interface Fixture extends MatchRec { number: number; time?: string; venue?: string; label?: string; resultText?: string; scorer?: string; postponed?: boolean; setupDone?: boolean }
interface Config { name: string; teams: TeamRec[]; fixtures: Fixture[]; rules: Rules; rulesApproved: boolean; semiPairing: 'A1vB2' | 'A1vB1'; users: User[]; awards: Record<string, string> }
interface MatchData { setup?: MatchSetup; events: LedgerEvent[]; nextOrder: number }

const J = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';

async function hmac(secret: string, data: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}
async function pbkdf2(pw: string, salt: Uint8Array<ArrayBuffer>) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64u(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, k, 256));
}
function safeEq(a: string, b: string) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
async function sign(env: Env, u: string, role: Role) {
  const p = b64u(enc.encode(JSON.stringify({ u, role, exp: Date.now() + 1000 * 60 * 60 * 24 * 3 })));
  return `${p}.${await hmac(env.TOKEN_SECRET, p)}`;
}
async function verify(env: Env, req: Request): Promise<{ u: string; role: Role } | null> {
  const h = req.headers.get('authorization') || ''; const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  const [p, s] = t.split('.'); if (!p || !s) return null;
  if (!safeEq(await hmac(env.TOKEN_SECRET, p), s)) return null;
  try { const d = JSON.parse(new TextDecoder().decode(unb64u(p))); if (d.exp < Date.now()) return null; return { u: d.u, role: d.role }; } catch { return null; }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/') || url.pathname === '/ws') {
      if (!env.TOKEN_SECRET || !env.ORGANIZER_PASSWORD) return J({ error: 'Server secrets not configured (see DEPLOY guide)' }, 500);
      const stub = env.TOURNAMENT.get(env.TOURNAMENT.idFromName('dpl-2026'));
      const who = await verify(env, req);
      const r = new Request(req); r.headers.set('x-user', who ? `${who.role}:${who.u}` : '');
      r.headers.set('x-ip', req.headers.get('cf-connecting-ip') || 'x');
      return stub.fetch(r);
    }
    return env.ASSETS.fetch(req);
  },
};

export class Tournament extends DurableObject<Env> {
  sql: SqlStorage;
  cfg!: Config;
  matches = new Map<string, MatchData>();
  cache = new Map<string, MatchState>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, who TEXT, action TEXT, detail TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS ratelimit (k TEXT PRIMARY KEY, n INTEGER, ts INTEGER)');
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.cfg = this.get<Config>('config') ?? { name: 'DPL 2026', teams: [], fixtures: [], rules: { ...DEFAULT_RULES }, rulesApproved: false, semiPairing: 'A1vB2', users: [], awards: {} };
    if (!this.cfg.awards) this.cfg.awards = {};
  }

  get<T>(k: string): T | undefined { const r = this.sql.exec('SELECT v FROM kv WHERE k=?', k).toArray(); return r.length ? JSON.parse(r[0].v as string) : undefined; }
  put(k: string, v: unknown) { this.sql.exec('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v)); }
  save() { this.put('config', this.cfg); }
  audit(who: string, action: string, detail: unknown) { this.sql.exec('INSERT INTO audit(ts,who,action,detail) VALUES(?,?,?,?)', Date.now(), who, action, JSON.stringify(detail).slice(0, 2000)); }
  md(id: string): MatchData { let m = this.matches.get(id); if (!m) { m = this.get<MatchData>('match:' + id) ?? { events: [], nextOrder: 1 }; this.matches.set(id, m); } return m; }
  saveMatch(id: string) { this.put('match:' + id, this.matches.get(id)); this.cache.delete(id); }
  state(id: string): MatchState | null {
    const m = this.md(id); if (!m.setup) return null;
    let s = this.cache.get(id); if (!s) { s = replay(m.setup, m.events, this.cfg.rules); this.cache.set(id, s); }
    return s;
  }

  teamName = (id: string) => this.cfg.teams.find(t => t.id === id)?.name ?? id;
  publicTournament() {
    const st = standings(this.cfg.teams.map(t => ({ id: t.id, name: t.name, group: t.group })), this.cfg.fixtures, this.cfg.rules);
    const sums = this.cfg.fixtures.map(f => {
      const s = this.state(f.id);
      return { ...f, live: f.status === 'live', score: s ? s.innings.filter(Boolean).map(i => ({ team: i.battingTeam, net: i.net, wk: i.wicketCount, overs: i.overs, superOver: i.superOver })) : [] };
    });
    return { name: this.cfg.name, teams: this.cfg.teams.map(t => ({ id: t.id, name: t.name, group: t.group, color: t.color, captain: t.captain, players: t.players.map(p => ({ id: p.id, name: p.name, gender: p.gender })) })),
      fixtures: sums, standings: st, tieDecisionNeeded: { A: needsTieDecision(st.A), B: needsTieDecision(st.B) }, rulesApproved: this.cfg.rulesApproved, awards: this.cfg.awards, ts: Date.now() };
  }
  broadcast(msg: unknown) { const s = JSON.stringify(msg); for (const ws of this.ctx.getWebSockets()) { try { ws.send(s); } catch { /* closed */ } } }
  /** Per-ball push: match state + this fixture's summary only. Full tournament snapshot only when standings can change. */
  pushMatch(id: string, withTournament = false) {
    const s = this.state(id); const f = this.cfg.fixtures.find(x => x.id === id);
    const fx = f ? { ...f, live: f.status === 'live', score: s ? s.innings.filter(Boolean).map(i => ({ team: i.battingTeam, net: i.net, wk: i.wicketCount, overs: i.overs, superOver: i.superOver })) : [] } : undefined;
    this.broadcast({ t: 'match', id, state: s ? this.publicState(s) : null, fixture: fx, ...(withTournament ? { tournament: this.publicTournament() } : {}) });
  }
  publicState(s: MatchState) { return { ...s, setup: { ...s.setup, runnerFor: undefined } }; }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url); const path = url.pathname; const m = req.method;
    const user = req.headers.get('x-user') || ''; const [role, uname] = user.split(':') as [Role | '', string];

    if (path === '/ws') {
      if (req.headers.get('upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
      const pair = new WebSocketPair(); this.ctx.acceptWebSocket(pair[1]);
      pair[1].send(JSON.stringify({ t: 'hello', tournament: this.publicTournament() }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    try {
      if (m === 'GET' && path === '/api/state') return J(this.publicTournament());
      let mm = path.match(/^\/api\/match\/([\w-]+)$/);
      if (m === 'GET' && mm) { const s = this.state(mm[1]); const f = this.cfg.fixtures.find(f => f.id === mm![1]); if (!f) return J({ error: 'Match not found' }, 404); return J({ fixture: f, state: s ? this.publicState(s) : null }); }
      if (m === 'GET' && path === '/api/rules') return J({ rules: this.cfg.rules, approved: this.cfg.rulesApproved, undefinedKeys: UNDEFINED_RULES });

      if (m === 'POST' && path === '/api/login') return await this.login(req);
      if (!role) return J({ error: 'Login required' }, 401);

      const body = req.method === 'POST' ? await req.json().catch(() => ({})) as any : {};

      // ---------- scorer + organizer ----------
      if (m === 'GET' && path === '/api/me') return J({ user: uname, role });
      if (m === 'GET' && path === '/api/scorer/matches') return J({ fixtures: this.cfg.fixtures, teams: this.cfg.teams, rules: this.cfg.rules, rulesApproved: this.cfg.rulesApproved });
      mm = path.match(/^\/api\/match\/([\w-]+)\/(setup|sync|undo|edit|finish|full)$/);
      if (mm) return await this.matchOp(mm[1], mm[2], body, uname, role as Role, m);

      // ---------- organizer only ----------
      if (role !== 'organizer') return J({ error: 'Organizer access required' }, 403);
      return await this.admin(path, m, body, uname);
    } catch (e: any) {
      if (e instanceof RuleError) return J({ error: e.message, rule: true }, 422);
      return J({ error: 'Server error: ' + (e?.message || e) }, 500);
    }
  }

  async login(req: Request): Promise<Response> {
    const ip = req.headers.get('x-ip') || 'x'; const now = Date.now();
    const rl = this.sql.exec('SELECT n,ts FROM ratelimit WHERE k=?', ip).toArray()[0] as any;
    if (rl && now - rl.ts < 10 * 60000 && rl.n >= 8) return J({ error: 'Too many attempts. Try again in 10 minutes.' }, 429);
    const { username, password } = await req.json().catch(() => ({})) as any;
    const fail = () => { this.sql.exec('INSERT INTO ratelimit(k,n,ts) VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=CASE WHEN ?-ts>600000 THEN 1 ELSE n+1 END, ts=CASE WHEN ?-ts>600000 THEN ? ELSE ts END', ip, now, now, now, now); return J({ error: 'Wrong username or password' }, 401); };
    if (typeof username !== 'string' || typeof password !== 'string') return fail();
    const u = username.trim().toLowerCase();
    if (u === 'organizer') {
      if (!safeEq(await hmac('cmp', password), await hmac('cmp', this.env.ORGANIZER_PASSWORD))) return fail();
      this.sql.exec('DELETE FROM ratelimit WHERE k=?', ip); this.audit('organizer', 'login', {});
      return J({ token: await sign(this.env, 'organizer', 'organizer'), role: 'organizer', user: 'organizer' });
    }
    const rec = this.cfg.users.find(x => x.name === u);
    if (!rec || !safeEq(await pbkdf2(password, unb64u(rec.salt)), rec.hash)) return fail();
    this.sql.exec('DELETE FROM ratelimit WHERE k=?', ip); this.audit(u, 'login', {});
    return J({ token: await sign(this.env, u, rec.role), role: rec.role, user: u });
  }

  async matchOp(id: string, op: string, body: any, uname: string, role: Role, method: string): Promise<Response> {
    const f = this.cfg.fixtures.find(x => x.id === id); if (!f) return J({ error: 'Match not found' }, 404);
    const md = this.md(id);
    if (op === 'full') return J({ fixture: f, setup: md.setup, events: md.events, state: this.state(id) });
    if (method !== 'POST') return J({ error: 'POST required' }, 405);
    if (!this.cfg.rulesApproved) return J({ error: 'Organizer must approve the scoring rules before matches can be scored.' }, 409);
    if (f.postponed) return J({ error: 'Match is postponed' }, 409);
    if (f.scorer && f.scorer !== uname && role !== 'organizer') return J({ error: `Match is being scored by ${f.scorer}. Ask the organizer to hand it over.` }, 403);
    if (f.status === 'completed' && role !== 'organizer') return J({ error: 'Match already completed' }, 409);

    if (op === 'setup') {
      if (md.events.length && role !== 'organizer') return J({ error: 'Match already started; setup is locked' }, 409);
      const squads: Record<string, Player[]> = {};
      for (const t of f.teams) {
        const team = this.cfg.teams.find(x => x.id === t)!;
        const ids: string[] = body.squadIds?.[t] || [];
        const reps: string[] = body.replacements?.[t] || [];
        squads[t] = ids.map(pid => { const p = team.players.find(p => p.id === pid); if (!p) throw new RuleError(`Unknown player ${pid}`); return { ...p, replacement: reps.includes(pid) }; });
      }
      const setup: MatchSetup = { matchId: id, teams: f.teams, squads, battingFirst: body.battingFirst, battingOrder: body.battingOrder || {}, runnerFor: body.runnerFor || {}, scorerRep: body.scorerRep };
      const errs = validateSetup(setup, this.cfg.rules); if (errs.length) return J({ error: errs.join('; '), rule: true }, 422);
      md.setup = setup; f.scorer = f.scorer || uname; f.setupDone = true; (f as any).toss = body.toss;
      this.saveMatch(id); this.save(); this.audit(uname, 'setup', { id }); this.pushMatch(id);
      return J({ ok: true, state: this.state(id) });
    }
    if (!md.setup) return J({ error: 'Match setup not done' }, 409);

    if (op === 'sync') {
      const incoming: DeliveryInput[] = Array.isArray(body.events) ? body.events : [];
      if (incoming.length > 200) return J({ error: 'Too many events in one batch' }, 413);
      const have = new Set(md.events.map(e => e.id)); let applied = 0, dup = 0;
      for (const e of incoming) {
        if (typeof e?.id !== 'string' || e.id.length > 64) return J({ error: 'Bad event id', applied }, 400);
        if (have.has(e.id)) { dup++; continue; }
        const ev: LedgerEvent = { ...e, order: md.nextOrder, scorer: uname, ts: e.ts || Date.now() };
        try { replay(md.setup, [...md.events, ev], this.cfg.rules); }
        catch (err: any) { if (applied) { this.saveMatch(id); this.finishCheck(f, id); this.save(); this.pushMatch(id); } return J({ error: err.message, rule: true, applied, duplicates: dup, failedId: e.id, state: this.state(id) }, 422); }
        md.events.push(ev); md.nextOrder++; have.add(e.id); applied++;
      }
      if (applied) { f.status = 'live'; f.scorer = f.scorer || uname; this.saveMatch(id); this.finishCheck(f, id); this.save(); this.pushMatch(id); }
      return J({ ok: true, applied, duplicates: dup, revision: md.events.filter(e => !e.voided).length, state: this.state(id) });
    }
    if (op === 'undo') {
      const last = [...md.events].reverse().find(e => !e.voided); if (!last) return J({ error: 'Nothing to undo' }, 409);
      last.voided = true; last.reason = body.reason || 'undo';
      this.audit(uname, 'undo', { id, event: last });
      if (f.status === 'completed') { f.status = 'live'; f.winner = undefined; f.scores = undefined; f.resultText = undefined; }
      this.saveMatch(id); this.save(); this.pushMatch(id, true); return J({ ok: true, state: this.state(id) });
    }
    if (op === 'edit') {
      const target = md.events.find(e => e.id === body.id && !e.voided); if (!target) return J({ error: 'Delivery not found' }, 404);
      const repl: LedgerEvent = { ...body.event, id: 'c' + crypto.randomUUID().slice(0, 12), order: target.order, innings: target.innings, supersedes: target.id, scorer: uname, ts: Date.now(), reason: body.reason };
      const evs = md.events.map(e => e.id === target.id ? { ...e, voided: true } : e).concat(repl);
      replay(md.setup, evs, this.cfg.rules); // throws if the correction makes the ledger invalid
      target.voided = true; md.events.push(repl); md.nextOrder++;
      this.audit(uname, 'edit', { id, before: target, after: repl, reason: body.reason });
      this.saveMatch(id); this.finishCheck(f, id); this.save(); this.pushMatch(id, f.status === 'completed'); return J({ ok: true, state: this.state(id) });
    }
    if (op === 'finish') {
      const s = this.state(id)!;
      if (s.status !== 'completed') return J({ error: s.status === 'tied_needs_decision' ? 'Super over tied - organizer must decide the winner' : 'Match is not complete yet' }, 409);
      this.confirmResult(f, s); this.save(); this.audit(uname, 'finish', { id, result: s.result }); this.pushMatch(id, true);
      return J({ ok: true });
    }
    return J({ error: 'Unknown op' }, 404);
  }

  finishCheck(f: Fixture, id: string) {
    const s = this.state(id); if (!s) return;
    if (s.status === 'completed' && f.status !== 'completed') f.resultText = s.result?.margin; // wait for scorer to confirm
    if (f.status === 'completed' && s.status === 'completed') this.confirmResult(f, s);
  }
  confirmResult(f: Fixture, s: MatchState) {
    f.status = 'completed'; f.winner = s.result?.winner ?? null; f.resultText = s.result?.margin;
    const reg = s.innings.slice(0, 2); f.scores = {};
    for (const i of reg) f.scores[i.battingTeam] = { net: i.net, gross: i.gross + i.extras };
  }

  async admin(path: string, m: string, body: any, who: string): Promise<Response> {
    if (m === 'GET' && path === '/api/admin/audit') return J({ rows: this.sql.exec('SELECT * FROM audit ORDER BY id DESC LIMIT 300').toArray() });
    if (m === 'GET' && path === '/api/admin/users') return J({ users: this.cfg.users.map(u => ({ name: u.name, role: u.role })) });
    if (m === 'GET' && path === '/api/admin/backup') {
      const matches: Record<string, MatchData> = {}; for (const f of this.cfg.fixtures) matches[f.id] = this.md(f.id);
      return J({ version: 1, exportedAt: new Date().toISOString(), config: { ...this.cfg, users: this.cfg.users.map(u => ({ ...u })) }, matches });
    }
    if (m !== 'POST') return J({ error: 'Not found' }, 404);

    if (path === '/api/admin/restore') {
      if (!body?.config) return J({ error: 'Not a DPL backup file' }, 400);
      this.cfg = body.config; this.save(); this.matches.clear(); this.cache.clear();
      for (const [id, d] of Object.entries(body.matches || {})) this.put('match:' + id, d);
      this.audit(who, 'restore', {}); this.broadcast({ t: 'tournament', tournament: this.publicTournament() }); return J({ ok: true });
    }
    if (path === '/api/admin/name') { this.cfg.name = String(body.name || 'DPL 2026').slice(0, 80); this.save(); return J({ ok: true }); }

    if (path === '/api/admin/teams') {
      // body.teams: [{name, group:'A'|'B', color?, captain?, players:[{name, gender:'M'|'F', captain?}]}]
      const teams: TeamRec[] = [];
      for (const t of body.teams || []) {
        if (!t.name) return J({ error: 'Every team needs a name' }, 400);
        const id = t.id || slug(t.name); const players: Player[] = (t.players || []).map((p: any, i: number) => {
          const g = String(p.gender || '').trim().toUpperCase()[0];
          const gender = ['M', 'G', 'B'].includes(g) ? 'M' : ['F', 'L', 'W'].includes(g) ? 'F' : null;
          if (!gender) throw new RuleError(`${t.name}: player "${p.name}" needs gender M (Gents) or F (Ladies)`);
          return { id: p.id || `${id}-${i + 1}-${slug(p.name)}`, name: String(p.name).trim(), gender, captain: !!p.captain };
        });
        const grp = String(t.group || '').toUpperCase(); if (grp && grp !== 'A' && grp !== 'B') return J({ error: `${t.name}: group must be A or B` }, 400);
        teams.push({ id, name: String(t.name).trim(), group: (grp || 'A') as 'A' | 'B', color: t.color || '#16C784', captain: t.captain || players.find(p => p.captain)?.name, players });
      }
      if (new Set(teams.map(t => t.id)).size !== teams.length) return J({ error: 'Duplicate team names' }, 400);
      this.cfg.teams = teams; this.save(); this.audit(who, 'teams', { n: teams.length }); this.broadcast({ t: 'tournament', tournament: this.publicTournament() });
      return J({ ok: true, teams: teams.length, players: teams.reduce((a, t) => a + t.players.length, 0), warnings: teams.flatMap(t => t.players.length < 9 ? [`${t.name} has only ${t.players.length} players`] : []) });
    }
    if (path === '/api/admin/groups') { // body.groups: {teamId:'A'|'B'} after lucky draw
      for (const [tid, g] of Object.entries(body.groups || {})) { const t = this.cfg.teams.find(x => x.id === tid); if (t && (g === 'A' || g === 'B')) t.group = g; }
      this.save(); this.audit(who, 'groups', body.groups); this.broadcast({ t: 'tournament', tournament: this.publicTournament() }); return J({ ok: true });
    }
    if (path === '/api/admin/fixtures/generate') {
      const A = this.cfg.teams.filter(t => t.group === 'A').map(t => t.id), B = this.cfg.teams.filter(t => t.group === 'B').map(t => t.id);
      if (A.length !== 4 || B.length !== 4) return J({ error: `Need 4 teams in each group (A has ${A.length}, B has ${B.length})` }, 400);
      if (this.cfg.fixtures.some(f => f.status !== 'scheduled')) return J({ error: 'Matches already started; cannot regenerate fixtures' }, 409);
      const a = roundRobin(A), b = roundRobin(B); const out: Fixture[] = []; let n = 1;
      for (let i = 0; i < 6; i++) { out.push({ id: `L${n}`, number: n++, stage: 'league', group: 'A', teams: a[i], status: 'scheduled' }); out.push({ id: `L${n}`, number: n++, stage: 'league', group: 'B', teams: b[i], status: 'scheduled' }); }
      this.cfg.fixtures = out; this.save(); this.audit(who, 'fixtures', { n: out.length }); this.broadcast({ t: 'tournament', tournament: this.publicTournament() }); return J({ ok: true, count: out.length });
    }
    if (path === '/api/admin/fixture') { // edit time/venue/postpone
      const f = this.cfg.fixtures.find(x => x.id === body.id); if (!f) return J({ error: 'Match not found' }, 404);
      if ('time' in body) f.time = body.time; if ('venue' in body) f.venue = body.venue; if ('postponed' in body) f.postponed = !!body.postponed;
      if (body.scorer !== undefined) f.scorer = body.scorer || undefined; // controlled scorer handover
      this.save(); this.audit(who, 'fixture', body); this.broadcast({ t: 'tournament', tournament: this.publicTournament() }); return J({ ok: true });
    }
    if (path === '/api/admin/knockouts') {
      const lg = this.cfg.fixtures.filter(f => f.stage === 'league');
      if (!lg.length || lg.some(f => f.status !== 'completed')) return J({ error: 'All league matches must be completed first' }, 409);
      const st = standings(this.cfg.teams.map(t => ({ id: t.id, name: t.name, group: t.group })), this.cfg.fixtures, this.cfg.rules);
      let ordered = { A: [...st.A], B: [...st.B] };
      if (body.order) { for (const g of ['A', 'B'] as const) if (body.order[g]) ordered[g] = body.order[g].map((tid: string) => st[g].find(r => r.teamId === tid)!).filter(Boolean); }
      else if (needsTieDecision(st.A) || needsTieDecision(st.B)) return J({ error: 'Equal points and equal runs for 2nd place. Organizer must choose the qualifier (send order).', tie: true }, 409);
      const pairs: [string, string][] = this.cfg.semiPairing === 'A1vB1' ? [[ordered.A[0].teamId, ordered.B[0].teamId], [ordered.A[1].teamId, ordered.B[1].teamId]] : defaultSemis(ordered);
      this.cfg.fixtures = this.cfg.fixtures.filter(f => f.stage === 'league');
      pairs.forEach((p, i) => this.cfg.fixtures.push({ id: `S${i + 1}`, number: 13 + i, stage: 'semi', teams: p, status: 'scheduled', label: `Semi-final ${i + 1}` }));
      this.save(); this.audit(who, 'knockouts', pairs); this.broadcast({ t: 'tournament', tournament: this.publicTournament() }); return J({ ok: true, pairs });
    }
    if (path === '/api/admin/final') {
      const s = this.cfg.fixtures.filter(f => f.stage === 'semi'); if (s.length !== 2 || s.some(f => f.status !== 'completed' || !f.winner)) return J({ error: 'Both semi-finals must be completed' }, 409);
      this.cfg.fixtures = this.cfg.fixtures.filter(f => f.stage !== 'final');
      this.cfg.fixtures.push({ id: 'F1', number: 15, stage: 'final', teams: [s[0].winner!, s[1].winner!], status: 'scheduled', label: 'Final' });
      this.save(); this.audit(who, 'final', {}); this.broadcast({ t: 'tournament', tournament: this.publicTournament() }); return J({ ok: true });
    }
    if (path === '/api/admin/semi-pairing') { this.cfg.semiPairing = body.pairing === 'A1vB1' ? 'A1vB1' : 'A1vB2'; this.save(); return J({ ok: true }); }
    if (path === '/api/admin/decide') { // super over tied -> organizer decides
      const f = this.cfg.fixtures.find(x => x.id === body.id); const s = f && this.state(f.id);
      if (!f || !s || s.status !== 'tied_needs_decision') return J({ error: 'Match is not awaiting a decision' }, 409);
      if (!f.teams.includes(body.winner)) return J({ error: 'Winner must be one of the teams' }, 400);
      f.status = 'completed'; f.winner = body.winner; f.resultText = `${this.teamName(body.winner)} won (organizer decision)`; f.scores = {};
      for (const i of s.innings.slice(0, 2)) f.scores[i.battingTeam] = { net: i.net, gross: i.gross + i.extras };
      this.save(); this.audit(who, 'decide', body); this.pushMatch(f.id, true); return J({ ok: true });
    }
    if (path === '/api/admin/rules') {
      const r = body.rules || {}; const next = { ...this.cfg.rules };
      for (const k of Object.keys(DEFAULT_RULES) as (keyof Rules)[]) if (k in r && typeof r[k] === typeof DEFAULT_RULES[k]) (next as any)[k] = r[k];
      if (this.cfg.fixtures.some(f => f.status !== 'scheduled')) return J({ error: 'Rules are locked once a match has started' }, 409);
      this.cfg.rules = next; this.cfg.rulesApproved = false; this.save(); this.cache.clear(); this.audit(who, 'rules', next); return J({ ok: true });
    }
    if (path === '/api/admin/rules/approve') { this.cfg.rulesApproved = true; this.save(); this.audit(who, 'rules-approved', this.cfg.rules); this.broadcast({ t: 'tournament', tournament: this.publicTournament() }); return J({ ok: true }); }
    if (path === '/api/admin/awards') { this.cfg.awards = { ...this.cfg.awards, ...(body.awards || {}) }; this.save(); this.broadcast({ t: 'tournament', tournament: this.publicTournament() }); return J({ ok: true }); }
    if (path === '/api/admin/users') {
      const name = String(body.username || '').trim().toLowerCase(); const pw = String(body.password || '');
      if (!/^[a-z0-9_.-]{3,24}$/.test(name) || name === 'organizer') return J({ error: 'Username: 3-24 letters/numbers' }, 400);
      if (pw.length < 6) return J({ error: 'Password must be at least 6 characters' }, 400);
      const salt = crypto.getRandomValues(new Uint8Array(16)); const hash = await pbkdf2(pw, salt);
      const rec: User = { name, role: body.role === 'organizer' ? 'scorer' : 'scorer', salt: b64u(salt), hash };
      this.cfg.users = this.cfg.users.filter(u => u.name !== name).concat(rec); this.save(); this.audit(who, 'user', { name }); return J({ ok: true });
    }
    if (path === '/api/admin/users/delete') { this.cfg.users = this.cfg.users.filter(u => u.name !== body.username); this.save(); this.audit(who, 'user-delete', body); return J({ ok: true }); }
    if (path === '/api/admin/reset-match') { // organizer-only, requires typed confirmation
      if (body.confirm !== body.id) return J({ error: 'Type the match id to confirm' }, 400);
      const f = this.cfg.fixtures.find(x => x.id === body.id); if (!f) return J({ error: 'Match not found' }, 404);
      this.audit(who, 'reset-match', { id: f.id, events: this.md(f.id).events.length, backup: this.md(f.id) });
      this.matches.set(f.id, { events: [], nextOrder: 1 }); this.saveMatch(f.id); Object.assign(f, { status: 'scheduled', winner: undefined, scores: undefined, resultText: undefined, scorer: undefined, setupDone: false });
      this.save(); this.broadcast({ t: 'tournament', tournament: this.publicTournament() }); return J({ ok: true });
    }
    return J({ error: 'Not found' }, 404);
  }

  webSocketMessage(_ws: WebSocket, _msg: string | ArrayBuffer) { /* read-only for spectators; clients cannot write */ }
  webSocketClose(ws: WebSocket, code: number) { try { ws.close(code); } catch { /* */ } }
}
