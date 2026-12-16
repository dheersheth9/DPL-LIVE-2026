// DPL Live 2026 - scoring engine. Pure functions, no I/O. Source of truth = ordered delivery ledger.

export type Gender = 'M' | 'F';
export interface Player { id: string; name: string; gender: Gender; captain?: boolean; replacement?: boolean }

export interface Rules {
  widePenalty: number;            // runs added to total for a wide (NOT in rulebook -> organizer setting)
  noBallPenalty: number;          // runs added for a no-ball (NOT in rulebook)
  maleWideCounts: boolean;        // rulebook defines wide limit for ladies only; men: wides always count
  freeHitDismissals: 'runout_only' | 'none' | 'all'; // NOT in rulebook
  freeHitCarriesOverIllegal: boolean; // free hit stays if next ball is wide/no-ball/dead
  deductionStacksWithRuns: boolean;   // runs on the ball still count + (-2)
  maxWidesFemale: number;         // 3 per rulebook
  bouncerNoBallAt: number;        // 2nd bouncer in over = no-ball
  chaseStopsAtTarget: boolean;    // false = chasing team plays all 9 overs
  overs: number;                  // 9
  superOverOvers: number;         // 1 (NOT in rulebook)
  standingsRuns: 'net' | 'gross'; // which "total runs" is used for tie-break (NOT explicit)
  maxRunners: number;             // 2
  maxReplacements: number;        // 2
}
export const DEFAULT_RULES: Rules = {
  widePenalty: 1, noBallPenalty: 1, maleWideCounts: true,
  freeHitDismissals: 'runout_only', freeHitCarriesOverIllegal: true,
  deductionStacksWithRuns: true, maxWidesFemale: 3, bouncerNoBallAt: 2,
  chaseStopsAtTarget: false, overs: 9, superOverOvers: 1,
  standingsRuns: 'net', maxRunners: 2, maxReplacements: 2,
};
/** Rules the rulebook does not define; organizer must approve before matches. */
export const UNDEFINED_RULES: (keyof Rules)[] = [
  'widePenalty', 'noBallPenalty', 'maleWideCounts', 'freeHitDismissals', 'freeHitCarriesOverIllegal',
  'deductionStacksWithRuns', 'chaseStopsAtTarget', 'superOverOvers', 'standingsRuns',
];

export type Kind = 'legal' | 'wide' | 'noball' | 'dead';
export type NetType = 'side' | 'upper_side' | 'upper_boundary' | 'side_boundary' | 'side_after_miss' | 'upper_stuck' | 'upper_caught';
export type Dismissal = 'bowled' | 'caught' | 'stumped' | 'runout' | 'lbw' | 'hitwicket' | 'upper_caught';
export type DeadReason = 'red_carpet' | 'overspeed' | 'upper_stuck' | 'wide_limit' | 'other';

/** What the scorer enters for one delivery. */
export interface DeliveryInput {
  id: string;                 // client-generated unique id (idempotency)
  innings: number;            // 1,2 regulation; 3,4 super over
  bowlerId: string;
  batterId?: string;          // required only in super over
  kind: Kind;
  runs?: number;              // runs from the bat/running (for net events UI fills 2/4/6)
  overthrow?: number;         // overthrow runs
  net?: NetType;
  wicket?: Dismissal;
  bouncer?: boolean;          // ball was a bouncer (first = warning, second = no-ball)
  twoBounce?: boolean;        // ladies two-tappa (legal, informational)
  deadReason?: DeadReason;
  runner?: boolean;           // batter is using a runner on this ball
  scorer?: string; ts?: number;
}
export interface LedgerEvent extends DeliveryInput { order: number; voided?: boolean; supersedes?: string; reason?: string }

export interface MatchSetup {
  matchId: string;
  teams: [string, string];                   // team ids: [A, B]
  squads: Record<string, Player[]>;          // 9 players each
  battingFirst: string;                      // team id
  battingOrder: Record<string, string[]>;    // 9 player ids
  runnerFor?: Record<string, string[]>;      // team -> player ids allowed runners (max 2)
  scorerRep?: string;
  superOverBatters?: Record<string, string[]>;
}

export interface Ball {
  id: string; innings: number; over: number; ball: number | null; legalNo: number | null; kind: Kind;
  batterId: string; bowlerId: string; runs: number; extras: number; deduction: number;
  total: number; // net effect on team score
  label: string; legal: boolean; freeHit: boolean; wicket?: Dismissal; text: string; net?: NetType; warn?: boolean; ts?: number;
}
export interface BatStat { id: string; name: string; runs: number; balls: number; fours: number; sixes: number; deductions: number; out?: Dismissal; net: number; sr: number }
export interface BowlStat { id: string; name: string; legalBalls: number; runs: number; wickets: number; wides: number; noballs: number; dots: number; overs: string; econ: number }
export interface InningsState {
  no: number; battingTeam: string; bowlingTeam: string; maxOvers: number; superOver: boolean;
  gross: number; extras: number; wicketCount: number; deductionTotal: number; net: number;
  legalBalls: number; overs: string; overNo: number; ballsInOver: number;
  wideInOver: number; bouncersInOver: number; freeHit: boolean;
  currentBowler: string | null; currentBatter: string | null;
  completedBowlers: string[]; completedBatters: string[];
  complete: boolean; balls: Ball[]; bat: BatStat[]; bowl: BowlStat[];
  runnersUsed: number; byOver: number[];
  crr: number; target?: number; need?: number; ballsLeft: number; rrr?: number;
  eligibleBowlers: string[]; nextBatter: string | null;
}
export interface MatchState {
  matchId: string; setup: MatchSetup; innings: InningsState[];
  status: 'not_started' | 'live' | 'super_over' | 'completed' | 'tied_needs_decision';
  current: number; result?: { winner: string | null; margin: string; tie: boolean; superOver: boolean };
  commentary: { text: string; id: string; over: string; label: string }[];
  revision: number;
}

export class RuleError extends Error {}

export function oversStr(legal: number): string { return `${Math.floor(legal / 6)}.${legal % 6}`; }
const rate = (runs: number, legal: number) => (legal ? (runs * 6) / legal : 0);

function emptyInnings(no: number, batting: string, bowling: string, maxOvers: number, so: boolean): InningsState {
  return { no, battingTeam: batting, bowlingTeam: bowling, maxOvers, superOver: so, gross: 0, extras: 0, wicketCount: 0,
    deductionTotal: 0, net: 0, legalBalls: 0, overs: '0.0', overNo: 0, ballsInOver: 0, wideInOver: 0, bouncersInOver: 0,
    freeHit: false, currentBowler: null, currentBatter: null, completedBowlers: [], completedBatters: [], complete: false,
    balls: [], bat: [], bowl: [], runnersUsed: 0, byOver: [], crr: 0, ballsLeft: maxOvers * 6, eligibleBowlers: [], nextBatter: null };
}

export function validateSquad(players: Player[], rules: Rules = DEFAULT_RULES): string[] {
  const errs: string[] = [];
  if (players.length !== 9) errs.push(`Squad must have exactly 9 players (has ${players.length})`);
  const m = players.filter(p => p.gender === 'M').length, f = players.filter(p => p.gender === 'F').length;
  if (m !== 6 || f !== 3) errs.push(`Squad must be 6 Gents + 3 Ladies (has ${m} + ${f})`);
  if (players.filter(p => p.replacement).length > rules.maxReplacements) errs.push(`Maximum ${rules.maxReplacements} replacement players`);
  if (new Set(players.map(p => p.id)).size !== players.length) errs.push('Duplicate player in squad');
  return errs;
}

export function validateSetup(s: MatchSetup, rules: Rules = DEFAULT_RULES): string[] {
  const errs: string[] = [];
  for (const t of s.teams) {
    errs.push(...validateSquad(s.squads[t] || [], rules).map(e => `${t}: ${e}`));
    const ord = s.battingOrder[t] || [];
    const ids = new Set((s.squads[t] || []).map(p => p.id));
    if (ord.length !== 9 || new Set(ord).size !== 9 || !ord.every(i => ids.has(i))) errs.push(`${t}: batting order must list all 9 squad players once`);
    if ((s.runnerFor?.[t] || []).length > rules.maxRunners) errs.push(`${t}: max ${rules.maxRunners} runners`);
  }
  if (!s.teams.includes(s.battingFirst)) errs.push('battingFirst must be one of the teams');
  return errs;
}

/** Replay the ledger into a full match state. Throws RuleError on an invalid delivery. */
export function replay(setup: MatchSetup, events: LedgerEvent[], rules: Rules = DEFAULT_RULES): MatchState {
  const teams = setup.teams;
  const first = setup.battingFirst, second = teams[0] === first ? teams[1] : teams[0];
  const find = (tid: string, pid: string) => (setup.squads[tid] || []).find(p => p.id === pid);
  const nameOf = (pid: string) => { for (const t of teams) { const p = find(t, pid); if (p) return p.name; } return pid; };
  const genderOf = (pid: string): Gender => { for (const t of teams) { const p = find(t, pid); if (p) return p.gender; } throw new RuleError(`Unknown player ${pid}`); };

  const inn: InningsState[] = [emptyInnings(1, first, second, rules.overs, false), emptyInnings(2, second, first, rules.overs, false)];
  const st: MatchState = { matchId: setup.matchId, setup, innings: inn, status: 'not_started', current: 0, commentary: [], revision: 0 };
  const live = events.filter(e => !e.voided).sort((a, b) => a.order - b.order);
  const seen = new Set<string>();

  const refresh = (i: InningsState) => {
    i.net = i.gross + i.extras - i.deductionTotal;
    i.overs = oversStr(i.legalBalls);
    i.crr = rate(i.net, i.legalBalls);
    i.ballsLeft = i.maxOvers * 6 - i.legalBalls;
    const bt = i.battingTeam;
    const order = i.superOver ? (setup.superOverBatters?.[bt] || []) : setup.battingOrder[bt];
    // current batter for regulation = order[overNo]
    if (!i.superOver) {
      i.currentBatter = i.complete ? null : order[i.overNo] ?? null;
      i.nextBatter = order[i.overNo + 1] ?? null;
    }
    const ct = i.bowlingTeam;
    if (i.currentBatter && !i.complete) {
      const g = genderOf(i.currentBatter);
      const pool = i.superOver ? setup.squads[ct] : setup.squads[ct].filter(p => !i.completedBowlers.includes(p.id));
      i.eligibleBowlers = i.currentBowler ? [i.currentBowler] : pool.filter(p => p.gender === g).map(p => p.id);
    } else i.eligibleBowlers = [];
    for (const b of i.bat) { b.net = b.runs - b.deductions; b.sr = b.balls ? (b.runs * 100) / b.balls : 0; }
    for (const b of i.bowl) { b.overs = oversStr(b.legalBalls); b.econ = rate(b.runs, b.legalBalls); }
  };

  const batStat = (i: InningsState, id: string) => { let s = i.bat.find(b => b.id === id); if (!s) { s = { id, name: nameOf(id), runs: 0, balls: 0, fours: 0, sixes: 0, deductions: 0, net: 0, sr: 0 }; i.bat.push(s); } return s; };
  const bowlStat = (i: InningsState, id: string) => { let s = i.bowl.find(b => b.id === id); if (!s) { s = { id, name: nameOf(id), legalBalls: 0, runs: 0, wickets: 0, wides: 0, noballs: 0, dots: 0, overs: '0.0', econ: 0 }; i.bowl.push(s); } return s; };

  for (let ev of live) {
    if (seen.has(ev.id)) continue; // duplicate-event prevention
    seen.add(ev.id);
    const idx = ev.innings - 1;
    if (idx < 0 || idx > 3) throw new RuleError('Bad innings number');
    // lazily create super-over innings
    if (idx >= 2 && !inn[idx]) {
      const bt = idx === 2 ? first : second, bw = idx === 2 ? second : first;
      inn[idx] = emptyInnings(idx + 1, bt, bw, rules.superOverOvers, true);
    }
    const i = inn[idx];
    if (!i) throw new RuleError('Innings not started');
    if (idx > 0 && !inn[idx - 1].complete) throw new RuleError('Previous innings is not complete');
    if (i.complete) throw new RuleError('Innings already complete');
    refresh(i);

    // determine batter
    let batterId = i.currentBatter;
    if (i.superOver) {
      batterId = ev.batterId || i.currentBatter;
      if (!batterId) throw new RuleError('Super over needs a batter');
      if (i.completedBatters.includes(batterId) && ev.batterId !== i.currentBatter) throw new RuleError('Batter already batted in super over');
      i.currentBatter = batterId;
    }
    if (!batterId) throw new RuleError('No batter at the crease');
    const bg = genderOf(batterId);

    // bowler checks
    const bowler = find(i.bowlingTeam, ev.bowlerId);
    if (!bowler) throw new RuleError('Bowler is not in the fielding squad');
    if (i.currentBowler && ev.bowlerId !== i.currentBowler) throw new RuleError('Bowler cannot change mid-over');
    if (bowler.gender !== bg) throw new RuleError(bg === 'M' ? 'Gents batter must be bowled to by a Gents bowler' : 'Ladies batter must be bowled to by a Ladies bowler');
    if (!i.superOver && i.completedBowlers.includes(ev.bowlerId)) throw new RuleError(`${bowler.name} has already bowled their compulsory over`);
    i.currentBowler = ev.bowlerId;

    // runner validation
    let runs = Math.max(0, Math.floor(ev.runs ?? 0));
    let over = Math.max(0, Math.floor(ev.overthrow ?? 0));
    if (ev.runner) {
      const allowed = setup.runnerFor?.[i.battingTeam] || [];
      if (!allowed.includes(batterId)) throw new RuleError('Batter has not been allotted a runner');
      if (over > 0) throw new RuleError('Overthrow runs not allowed for a batter with a runner');
      if (runs > 1 && !ev.net) throw new RuleError('Runner: only 1 run allowed per ball');
      if (ev.net === 'upper_side' && runs > 1) throw new RuleError('Runner: only 1 run allowed per ball');
    }
    // net rules
    if (ev.net === 'side' || ev.net === 'side_after_miss') runs = 2;
    else if (ev.net === 'upper_boundary') runs = 6;
    else if (ev.net === 'side_boundary') runs = 4;
    else if (ev.net === 'upper_stuck') { ev = { ...ev, kind: 'dead', deadReason: 'upper_stuck' }; }
    else if (ev.net === 'upper_caught') { ev = { ...ev, wicket: 'caught' }; runs = 0; }
    // upper_side: only actual running runs (runs as entered)

    let kind: Kind = ev.kind;
    let warn = false;
    // bouncers
    if (ev.bouncer && (kind === 'legal')) {
      i.bouncersInOver += 1;
      if (i.bouncersInOver >= rules.bouncerNoBallAt) kind = 'noball'; else warn = true;
    }
    // wides by ladies
    if (kind === 'wide' && (bowler.gender === 'F' || !rules.maleWideCounts)) {
      i.wideInOver += 1;
      if (bowler.gender === 'F' && i.wideInOver > rules.maxWidesFemale) { kind = 'dead'; ev = { ...ev, deadReason: 'wide_limit' }; }
    } else if (kind === 'wide') i.wideInOver += 1;

    const freeHit = i.freeHit;
    let extras = 0, deduction = 0, legal = false;
    let wicket: Dismissal | undefined = ev.wicket;

    if (kind === 'dead') { runs = 0; over = 0; wicket = undefined; extras = 0; }
    else if (kind === 'wide') { extras = rules.widePenalty + runs + over; runs = 0; over = 0; wicket = wicket === 'stumped' || wicket === 'runout' ? wicket : undefined; }
    else if (kind === 'noball') { extras = rules.noBallPenalty; }
    else legal = true;

    // dismissals count only on legal deliveries (rulebook: legal delivery). Run-out on illegal ball is recorded only if rules allow, no deduction.
    if (wicket) {
      let valid = legal;
      if (valid && freeHit) valid = rules.freeHitDismissals === 'all' || (rules.freeHitDismissals === 'runout_only' && wicket === 'runout');
      if (valid) deduction = 2; else if (kind !== 'wide' && kind !== 'noball') wicket = undefined;
      if (!valid) wicket = undefined;
    }
    if (!rules.deductionStacksWithRuns && deduction) { runs = 0; over = 0; }

    // apply
    const batRuns = runs + over;
    i.gross += batRuns; i.extras += extras; i.deductionTotal += deduction;
    if (deduction) i.wicketCount += 1;
    if (ev.runner) i.runnersUsed += 1;
    const bs = batStat(i, batterId), bw = bowlStat(i, ev.bowlerId);
    const bowlerConceded = batRuns + extras;
    bw.runs += bowlerConceded;
    if (kind === 'wide') bw.wides += 1;
    if (kind === 'noball') bw.noballs += 1;
    if (kind === 'legal' || kind === 'noball') {
      bs.runs += batRuns;
      if (kind === 'legal' || kind === 'noball') bs.balls += 1;
      if (batRuns === 4) bs.fours += 1; if (batRuns === 6) bs.sixes += 1;
    }
    if (deduction) { bs.deductions += 2; bs.out = wicket; bw.wickets += wicket === 'runout' ? 0 : 1; }
    if (legal) { bw.legalBalls += 1; if (batRuns === 0 && !deduction) bw.dots += 1; i.legalBalls += 1; i.ballsInOver += 1; }

    const total = batRuns + extras - deduction;
    const label = deduction ? 'W' : kind === 'wide' ? 'WD' : kind === 'noball' ? (batRuns ? `NB+${batRuns}` : 'NB') : kind === 'dead' ? 'DB' : String(batRuns);
    const overNo = i.overNo;
    const ballNo = legal ? i.ballsInOver : null;
    const text = commentary({ kind, batRuns, extras, deduction, wicket, net: ev.net, deadReason: ev.deadReason, warn, freeHit, twoBounce: ev.twoBounce, batter: nameOf(batterId), bowler: bowler.name, wideLimit: ev.deadReason === 'wide_limit' });
    const ball: Ball = { id: ev.id, innings: ev.innings, over: overNo, ball: ballNo, legalNo: legal ? i.legalBalls : null, kind, batterId, bowlerId: ev.bowlerId, runs: batRuns, extras, deduction, total, label, legal, freeHit, wicket, text, net: ev.net, warn, ts: ev.ts };
    i.balls.push(ball);
    i.byOver[overNo] = (i.byOver[overNo] || 0) + total;
    st.commentary.push({ text, id: ev.id, over: `${overNo}.${ballNo ?? '–'}`, label });

    // free hit state
    if (kind === 'noball') i.freeHit = true;
    else if (freeHit) { i.freeHit = rules.freeHitCarriesOverIllegal && (kind === 'wide' || kind === 'dead'); }

    // over completion
    if (i.ballsInOver === 6) {
      i.completedBatters.push(batterId);
      if (!i.superOver) i.completedBowlers.push(ev.bowlerId);
      i.overNo += 1; i.ballsInOver = 0; i.wideInOver = 0; i.bouncersInOver = 0; i.currentBowler = null;
      if (i.superOver) i.currentBatter = null;
      st.commentary.push({ text: `End of over ${i.overNo}. ${i.net} after ${i.overs} overs.`, id: ev.id + ':eo', over: String(i.overNo), label: 'EO' });
      if (i.overNo >= i.maxOvers) i.complete = true;
    }
    // chase target reached (optional rule)
    const prev = idx === 1 || idx === 3 ? inn[idx - 1] : null;
    i.net = i.gross + i.extras - i.deductionTotal;
    if (prev && rules.chaseStopsAtTarget && i.net > prev.net) i.complete = true;
    refresh(i);
  }

  inn.forEach(i => { if (i) refresh(i); });
  // targets
  for (const [a, b] of [[0, 1], [2, 3]]) {
    const A = inn[a], B = inn[b];
    if (A && B && A.complete) { B.target = A.net + 1; B.need = B.target - B.net; B.rrr = B.ballsLeft > 0 ? rate(Math.max(B.need, 0), B.ballsLeft) : undefined; }
  }
  // status & result
  st.current = !inn[0].complete ? 0 : !inn[1].complete ? 1 : (inn[3] ? 3 : inn[2] ? 2 : 1);
  st.revision = live.length;
  const regDone = inn[0].complete && inn[1].complete;
  if (!live.length) st.status = 'not_started';
  else if (!regDone) st.status = 'live';
  else {
    const dec = (a: InningsState, b: InningsState, so: boolean) => {
      if (a.net === b.net) return null;
      const win = a.net > b.net ? a : b, lose = win === a ? b : a;
      return { winner: win.battingTeam, margin: `${win.battingTeam} won by ${win.net - lose.net} run${win.net - lose.net === 1 ? '' : 's'}${so ? ' (Super Over)' : ''}`, tie: false, superOver: so };
    };
    const r = dec(inn[0], inn[1], false);
    if (r) { st.result = r; st.status = 'completed'; }
    else if (inn[2] && inn[3] && inn[2].complete && inn[3].complete) {
      const r2 = dec(inn[2], inn[3], true);
      if (r2) { st.result = r2; st.status = 'completed'; } else st.status = 'tied_needs_decision';
    } else st.status = inn[2] ? 'super_over' : 'super_over';
    if (st.status === 'super_over' || st.status === 'tied_needs_decision') st.result = { winner: null, margin: 'Match tied', tie: true, superOver: false };
  }
  return st;
}

function commentary(o: { kind: Kind; batRuns: number; extras: number; deduction: number; wicket?: Dismissal; net?: NetType; deadReason?: DeadReason; warn: boolean; freeHit: boolean; twoBounce?: boolean; batter: string; bowler: string; wideLimit: boolean }): string {
  const nets: Record<string, string> = { side: 'Direct side net', side_after_miss: 'Fielder missed on first bounce, then side net', upper_side: 'Upper net then side net - ball stays in play', upper_boundary: 'Upper net followed by boundary net', side_boundary: 'Side net followed by boundary net', upper_caught: 'Upper net and caught' };
  const nt = o.net && nets[o.net] ? ` ${nets[o.net]}.` : '';
  const who = `${o.bowler} to ${o.batter}:`;
  if (o.kind === 'dead') return `DEAD BALL! ${o.deadReason === 'red_carpet' ? 'First bounce outside the red carpet.' : o.deadReason === 'overspeed' ? 'Over-speed delivery confirmed by umpire.' : o.deadReason === 'upper_stuck' ? 'Ball stuck in the upper net.' : o.deadReason === 'wide_limit' ? 'Fourth wide in the over for a lady bowler.' : ''} Ball not counted.`.replace(/\s+/g, ' ');
  if (o.kind === 'wide') return `WIDE! ${who} ${o.extras} run${o.extras === 1 ? '' : 's'} added.`;
  if (o.kind === 'noball') return `NO-BALL! ${who}${o.batRuns ? ` ${o.batRuns} off the bat.` : ''} Free hit next.${nt}`;
  if (o.deduction) return `WICKET! ${who} ${o.wicket?.replace('_', ' ')}. Two runs deducted.${nt}`;
  const fh = o.freeHit ? ' (free hit)' : '';
  if (o.batRuns === 6) return `SIX!${fh} ${who}${nt || ' Cleared the boundary.'}`;
  if (o.batRuns === 4) return `FOUR!${fh} ${who}${nt || ' Races away.'}`;
  if (o.batRuns === 0) return `${who} dot ball${fh}.${nt}${o.warn ? ' Bouncer - warning.' : ''}`;
  return `${o.batRuns} run${o.batRuns === 1 ? '' : 's'}${fh}. ${who}${nt}${o.warn ? ' Bouncer - warning.' : ''}`;
}

// ---------- tournament ----------
export interface TeamRef { id: string; name: string; group: 'A' | 'B' }
export interface MatchRec { id: string; stage: 'league' | 'semi' | 'final'; group?: 'A' | 'B'; teams: [string, string]; status: string; winner?: string | null; scores?: Record<string, { net: number; gross: number }>; }
export interface Standing { teamId: string; name: string; played: number; won: number; lost: number; runs: number; points: number; rank: number; qualified: boolean }

export function standings(teams: TeamRef[], matches: MatchRec[], rules: Rules = DEFAULT_RULES): Record<'A' | 'B', Standing[]> {
  const out: Record<'A' | 'B', Standing[]> = { A: [], B: [] };
  for (const g of ['A', 'B'] as const) {
    const rows: Standing[] = teams.filter(t => t.group === g).map(t => ({ teamId: t.id, name: t.name, played: 0, won: 0, lost: 0, runs: 0, points: 0, rank: 0, qualified: false }));
    for (const m of matches.filter(m => m.stage === 'league' && m.group === g && m.status === 'completed')) {
      for (const t of m.teams) {
        const r = rows.find(x => x.teamId === t); if (!r) continue;
        r.played++; r.runs += m.scores?.[t]?.[rules.standingsRuns] ?? 0;
        if (m.winner === t) { r.won++; r.points += 2; } else r.lost++;
      }
    }
    rows.sort((a, b) => b.points - a.points || b.runs - a.runs || a.name.localeCompare(b.name));
    rows.forEach((r, i) => { r.rank = i + 1; });
    const allDone = rows.length > 0 && rows.every(r => r.played >= 3);
    rows.forEach(r => { r.qualified = allDone && r.rank <= 2; });
    out[g] = rows;
  }
  return out;
}

/** Equal points AND equal runs between rank 2 and 3 needs organizer decision. */
export function needsTieDecision(rows: Standing[]): boolean {
  return rows.length >= 3 && rows[1].points === rows[2].points && rows[1].runs === rows[2].runs && rows.every(r => r.played >= 3);
}

/** Round-robin: 4 teams in a group -> 6 matches. Each team plays 3. */
export function roundRobin(groupTeams: string[]): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i < groupTeams.length; i++) for (let j = i + 1; j < groupTeams.length; j++) out.push([groupTeams[i], groupTeams[j]]);
  return out;
}

/** Semi-final pairing is NOT in rulebook. Default (A1 v B2, B1 v A2) is configurable in organizer panel. */
export function defaultSemis(st: Record<'A' | 'B', Standing[]>): [string, string][] {
  return [[st.A[0].teamId, st.B[1].teamId], [st.B[0].teamId, st.A[1].teamId]];
}

export interface PlayerAgg { id: string; name: string; teamId: string; runs: number; net: number; balls: number; fours: number; sixes: number; deductions: number; wickets: number; bowlRuns: number; legalBalls: number; dots: number; best: number }
export function aggregatePlayers(states: { state: MatchState }[]): PlayerAgg[] {
  const m = new Map<string, PlayerAgg>();
  const get = (id: string, name: string, teamId: string) => { let p = m.get(id); if (!p) { p = { id, name, teamId, runs: 0, net: 0, balls: 0, fours: 0, sixes: 0, deductions: 0, wickets: 0, bowlRuns: 0, legalBalls: 0, dots: 0, best: -999 }; m.set(id, p); } return p; };
  for (const { state } of states) for (const i of state.innings) { if (!i) continue; if (i.superOver) continue;
    for (const b of i.bat) { const p = get(b.id, b.name, i.battingTeam); p.runs += b.runs; p.net += b.net; p.balls += b.balls; p.fours += b.fours; p.sixes += b.sixes; p.deductions += b.deductions; p.best = Math.max(p.best, b.net); }
    for (const b of i.bowl) { const p = get(b.id, b.name, i.bowlingTeam); p.wickets += b.wickets; p.bowlRuns += b.runs; p.legalBalls += b.legalBalls; p.dots += b.dots; } }
  return [...m.values()];
}
