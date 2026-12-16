import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replay, DEFAULT_RULES, validateSquad, validateSetup, standings, roundRobin, needsTieDecision, defaultSemis, oversStr, RuleError, type MatchSetup, type LedgerEvent, type Player, type DeliveryInput, type MatchRec } from '../shared/engine.ts';

const mk = (t: string): Player[] => [
  ...[1, 2, 3, 4, 5, 6].map(n => ({ id: `${t}m${n}`, name: `${t} Man${n}`, gender: 'M' as const })),
  ...[1, 2, 3].map(n => ({ id: `${t}f${n}`, name: `${t} Lady${n}`, gender: 'F' as const })),
];
// batting order: M1..M6, F1..F3  (overs 0-5 gents, 6-8 ladies)
const order = (t: string) => [...[1, 2, 3, 4, 5, 6].map(n => `${t}m${n}`), ...[1, 2, 3].map(n => `${t}f${n}`)];
const setup: MatchSetup = { matchId: 'm1', teams: ['X', 'Y'], squads: { X: mk('X'), Y: mk('Y') }, battingFirst: 'X', battingOrder: { X: order('X'), Y: order('Y') }, runnerFor: { X: ['Xm2'], Y: [] } };

let n = 0;
const ev = (inn: number, bowlerId: string, o: Partial<DeliveryInput> = {}): LedgerEvent => ({ id: `e${++n}`, order: n, innings: inn, bowlerId, kind: 'legal', ...o });
// bowler for batting over k (0-based): gents batter -> gents bowler k, ladies -> ladies
const bowlerFor = (fieldT: string, k: number) => k < 6 ? `${fieldT}m${k + 1}` : `${fieldT}f${k - 5}`;
function over(inn: number, fieldT: string, k: number, runs: (number | Partial<DeliveryInput>)[]): LedgerEvent[] {
  return runs.map(r => ev(inn, bowlerFor(fieldT, k), typeof r === 'number' ? { runs: r } : r));
}
const R = (evs: LedgerEvent[], rules = DEFAULT_RULES) => replay(setup, evs, rules);

test('over notation and run rate are not decimals of overs', () => {
  assert.equal(oversStr(27), '4.3');
  const s = R(over(1, 'Y', 0, [1, 1, 1, 1, 1, 1]));
  assert.equal(s.innings[0].overs, '1.0');
  assert.equal(s.innings[0].crr, 6);
  const s2 = R(over(1, 'Y', 0, [2, 2, 2]));
  assert.equal(s2.innings[0].overs, '0.3');
  assert.equal(s2.innings[0].crr, 12); // 6 runs in 3 balls = 12 per over
});

test('wicket on legal ball deducts 2 and batter continues his over; no auto end of innings', () => {
  const s = R(over(1, 'Y', 0, [{ wicket: 'bowled' }, 0, 0, 0, 0, 0]));
  const i = s.innings[0];
  assert.equal(i.net, -2); assert.equal(i.wicketCount, 1); assert.equal(i.legalBalls, 6); assert.equal(i.overNo, 1); assert.equal(i.complete, false);
  assert.equal(i.currentBatter, 'Xm2');
});

test('repeated wicket deductions allow negative scores (not clamped)', () => {
  const s = R(over(1, 'Y', 0, [{ wicket: 'bowled' }, { wicket: 'caught' }, { wicket: 'stumped' }, 0, 0, 0]));
  assert.equal(s.innings[0].net, -6);
  assert.equal(s.innings[0].wicketCount, 3);
});

test('wicket with runs (run-out after 1 run) = runs - 2 by default', () => {
  const s = R(over(1, 'Y', 0, [{ runs: 1, wicket: 'runout' }, 0, 0, 0, 0, 0]));
  assert.equal(s.innings[0].net, -1);
});

test('net rules', () => {
  const t = (o: Partial<DeliveryInput>) => R([ev(1, 'Ym1', o)]).innings[0];
  assert.equal(t({ net: 'side' }).net, 2);
  assert.equal(t({ net: 'side_after_miss' }).net, 2);
  assert.equal(t({ net: 'upper_boundary' }).net, 6);
  assert.equal(t({ net: 'side_boundary' }).net, 4);
  assert.equal(t({ net: 'upper_side', runs: 0 }).net, 0, 'upper->side gives NO automatic 2');
  assert.equal(t({ net: 'upper_side', runs: 1 }).net, 1, 'only actual running runs');
  const c = t({ net: 'upper_caught' }); assert.equal(c.net, -2); assert.equal(c.wicketCount, 1);
  const st = t({ net: 'upper_stuck' }); assert.equal(st.legalBalls, 0); assert.equal(st.net, 0);
  assert.equal(st.balls[0].kind, 'dead');
});

test('dead ball does not consume a legal delivery and scores nothing', () => {
  const s = R([ev(1, 'Ym1', { kind: 'dead', deadReason: 'red_carpet', runs: 4 })]);
  assert.equal(s.innings[0].legalBalls, 0); assert.equal(s.innings[0].net, 0);
});

test('wide: penalty, not legal, no deduction; ladies 4th wide becomes dead ball; counter resets next over', () => {
  // batter over 6 is a lady (index 6) -> ladies bowler Yf1
  const prior = [0, 1, 2, 3, 4, 5].flatMap(k => over(1, 'Y', k, [0, 0, 0, 0, 0, 0]));
  const w = (): LedgerEvent => ev(1, 'Yf1', { kind: 'wide' });
  const s = R([...prior, w(), w(), w(), w()]);
  const i = s.innings[0];
  assert.equal(i.net, 3); // three wides @1; 4th is dead
  assert.equal(i.balls[i.balls.length - 1].kind, 'dead');
  assert.equal(i.legalBalls, 36);
  // finish over; next lady over starts with fresh counter
  const seq = [w(), w(), w(), w(), ...[0, 0, 0, 0, 0, 0].map(r => ev(1, 'Yf1', { runs: r })), ev(1, 'Yf2', { kind: 'wide' })];
  const s2 = R([...prior, ...seq]);
  assert.equal(s2.innings[0].balls[s2.innings[0].balls.length - 1].kind, 'wide');
});

test('wide by gents bowler counts (default), wicket on wide gives no deduction', () => {
  const s = R([ev(1, 'Ym1', { kind: 'wide', wicket: 'bowled' })]);
  assert.equal(s.innings[0].net, 1); assert.equal(s.innings[0].wicketCount, 0);
});

test('no-ball -> free hit; free hit wicket ignored except run-out; free hit clears after legal ball', () => {
  const s = R([ev(1, 'Ym1', { kind: 'noball', runs: 1 })]);
  assert.equal(s.innings[0].freeHit, true); assert.equal(s.innings[0].net, 2);
  assert.equal(s.innings[0].legalBalls, 0);
  const s2 = R([ev(1, 'Ym1', { kind: 'noball' }), ev(1, 'Ym1', { wicket: 'bowled' })]);
  assert.equal(s2.innings[0].wicketCount, 0); assert.equal(s2.innings[0].freeHit, false);
  const s3 = R([ev(1, 'Ym1', { kind: 'noball' }), ev(1, 'Ym1', { wicket: 'runout' })]);
  assert.equal(s3.innings[0].wicketCount, 1);
  const s4 = R([ev(1, 'Ym1', { kind: 'noball' }), ev(1, 'Ym1', { kind: 'wide' }), ev(1, 'Ym1', { wicket: 'bowled' })]);
  assert.equal(s4.innings[0].wicketCount, 0, 'free hit carries over a wide');
  const s5 = R([ev(1, 'Ym1', { kind: 'noball' }), ev(1, 'Ym1', { runs: 1 }), ev(1, 'Ym1', { wicket: 'bowled' })]);
  assert.equal(s5.innings[0].wicketCount, 1, 'free hit over after legal ball');
});

test('bouncer: first warning, second in same over is no-ball + free hit; counter resets', () => {
  const s = R([ev(1, 'Ym1', { bouncer: true }), ev(1, 'Ym1', { bouncer: true })]);
  const i = s.innings[0];
  assert.equal(i.balls[0].warn, true); assert.equal(i.balls[0].kind, 'legal');
  assert.equal(i.balls[1].kind, 'noball'); assert.equal(i.freeHit, true); assert.equal(i.legalBalls, 1);
});

test('gents batter must face gents bowler, ladies must face ladies', () => {
  assert.throws(() => R([ev(1, 'Yf1', { runs: 1 })]), RuleError);
  const prior = [0, 1, 2, 3, 4, 5].flatMap(k => over(1, 'Y', k, [0, 0, 0, 0, 0, 0]));
  assert.throws(() => R([...prior, ev(1, 'Ym1', { runs: 1 })]), RuleError);
});

test('each bowler bowls only one regular over; no mid-over bowler change', () => {
  const o1 = over(1, 'Y', 0, [0, 0, 0, 0, 0, 0]);
  assert.throws(() => R([...o1, ev(1, 'Ym1')]), /already bowled|Gents/);
  assert.throws(() => R([ev(1, 'Ym1'), ev(1, 'Ym2')]), /mid-over/);
});

test('runner rules: only allotted batter, max 1 run/ball, no overthrows', () => {
  const o1 = over(1, 'Y', 0, [0, 0, 0, 0, 0, 0]);
  assert.throws(() => R([ev(1, 'Ym1', { runner: true, runs: 1 })]), /runner/i); // Xm1 has no runner
  assert.throws(() => R([...o1, ev(1, 'Ym2', { runner: true, runs: 2 })]), /1 run/);
  assert.throws(() => R([...o1, ev(1, 'Ym2', { runner: true, runs: 1, overthrow: 1 })]), /Overthrow/);
  assert.equal(R([...o1, ev(1, 'Ym2', { runner: true, runs: 1 })]).innings[0].net, 1);
});

test('overthrows add to batter runs', () => {
  const s = R([ev(1, 'Ym1', { runs: 1, overthrow: 2 })]);
  assert.equal(s.innings[0].net, 3); assert.equal(s.innings[0].bat[0].runs, 3);
});

test('stumping counts as dismissal for bowler; run-out does not credit bowler', () => {
  const s = R([ev(1, 'Ym1', { wicket: 'stumped' }), ev(1, 'Ym1', { wicket: 'runout' })]);
  assert.equal(s.innings[0].bowl[0].wickets, 1);
});

test('full 9-over innings: completes after 9 overs; 18-over match decides result; target computed', () => {
  const inn1 = [...Array(9).keys()].flatMap(k => over(1, 'Y', k, [1, 1, 1, 1, 1, 1])); // 54
  const s1 = R(inn1);
  assert.equal(s1.innings[0].complete, true); assert.equal(s1.innings[0].net, 54); assert.equal(s1.innings[0].overs, '9.0');
  assert.equal(s1.innings[1].target, 55);
  const inn2 = [...Array(9).keys()].flatMap(k => over(2, 'X', k, [2, 0, 0, 0, 0, 0])); // 18
  const s2 = R([...inn1, ...inn2]);
  assert.equal(s2.status, 'completed'); assert.equal(s2.result?.winner, 'X'); assert.match(s2.result!.margin, /by 36 runs/);
  // each player batted exactly one over / bowled exactly one over
  for (const b of s2.innings[0].bat) assert.equal(b.balls, 6);
  for (const b of s2.innings[0].bowl) assert.equal(b.legalBalls, 6);
  assert.deepEqual(s2.innings[0].eligibleBowlers, []);
  assert.throws(() => R([...inn1, ...inn2, ev(2, 'Xm1')]), /complete/);
});

test('second innings cannot start before first completes', () => {
  assert.throws(() => R([ev(2, 'Xm1')]), /not complete/);
});

test('chase can fall below target after reaching it unless chaseStopsAtTarget', () => {
  const inn1 = [...Array(9).keys()].flatMap(k => over(1, 'Y', k, k === 0 ? [1, 0, 0, 0, 0, 0] : [0, 0, 0, 0, 0, 0])); // 1
  const lead = over(2, 'X', 0, [6, 0, 0, 0, 0, 0]);
  const stop = R([...inn1, lead[0]], { ...DEFAULT_RULES, chaseStopsAtTarget: true });
  assert.equal(stop.innings[1].complete, true); assert.equal(stop.result?.winner, 'Y');
  const cont = R([...inn1, ...lead]);
  assert.equal(cont.innings[1].complete, false);
});

test('tie -> super over -> winner', () => {
  const inn1 = [...Array(9).keys()].flatMap(k => over(1, 'Y', k, k === 0 ? [4, 0, 0, 0, 0, 0] : [0, 0, 0, 0, 0, 0]));
  const inn2 = [...Array(9).keys()].flatMap(k => over(2, 'X', k, k === 0 ? [4, 0, 0, 0, 0, 0] : [0, 0, 0, 0, 0, 0]));
  const tied = R([...inn1, ...inn2]);
  assert.equal(tied.status, 'super_over'); assert.equal(tied.result?.tie, true);
  const so = (inn: number, bowl: string, bat: string, runs: number): LedgerEvent[] => [...Array(6)].map((_, k) => ev(inn, bowl, { batterId: bat, runs: k === 0 ? runs : 0 }));
  const done = R([...inn1, ...inn2, ...so(3, 'Ym1', 'Xm1', 6), ...so(4, 'Xm1', 'Ym1', 2)]);
  assert.equal(done.status, 'completed'); assert.equal(done.result?.superOver, true); assert.equal(done.result?.winner, 'X');
  const tie2 = R([...inn1, ...inn2, ...so(3, 'Ym1', 'Xm1', 2), ...so(4, 'Xm1', 'Ym1', 2)]);
  assert.equal(tie2.status, 'tied_needs_decision');
});

test('duplicate event ids are ignored (idempotent)', () => {
  const e = ev(1, 'Ym1', { runs: 4 });
  assert.equal(R([e, { ...e, order: 99 }]).innings[0].net, 4);
});

test('voided events excluded; ledger reproducible', () => {
  const a = ev(1, 'Ym1', { runs: 4 }), b = { ...ev(1, 'Ym1', { runs: 6 }), voided: true };
  assert.equal(R([a, b]).innings[0].net, 4);
});

test('player stats: batting & bowling', () => {
  const s = R(over(1, 'Y', 0, [4, 6, 0, { wicket: 'bowled' }, 1, { kind: 'wide' }, 0]));
  const i = s.innings[0];
  const bat = i.bat[0]; assert.equal(bat.runs, 11); assert.equal(bat.fours, 1); assert.equal(bat.sixes, 1); assert.equal(bat.deductions, 2); assert.equal(bat.net, 9); assert.equal(bat.balls, 6);
  const bw = i.bowl[0]; assert.equal(bw.wickets, 1); assert.equal(bw.wides, 1); assert.equal(bw.dots, 2); assert.equal(bw.legalBalls, 6); assert.equal(bw.runs, 12);
});

test('squad validation: 9 players, 6 gents + 3 ladies, max 2 replacements', () => {
  assert.deepEqual(validateSquad(mk('X')), []);
  assert.ok(validateSquad(mk('X').slice(1)).length);
  const bad = mk('X'); bad[0].gender = 'F'; assert.ok(validateSquad(bad).some(e => /6 Gents/.test(e)));
  const rep = mk('X').map((p, i) => ({ ...p, replacement: i < 3 })); assert.ok(validateSquad(rep).some(e => /replacement/.test(e)));
  assert.deepEqual(validateSetup(setup), []);
});

test('tournament: 8 teams / 2 groups / 12 league matches; points, total-runs tie-break, qualification, semis, tie decision', () => {
  const teams = ['A1', 'A2', 'A3', 'A4'].map(n => ({ id: n, name: n, group: 'A' as const })).concat(['B1', 'B2', 'B3', 'B4'].map(n => ({ id: n, name: n, group: 'B' as const })));
  const fx = [...roundRobin(['A1', 'A2', 'A3', 'A4']).map(t => ({ t, g: 'A' as const })), ...roundRobin(['B1', 'B2', 'B3', 'B4']).map(t => ({ t, g: 'B' as const }))];
  assert.equal(fx.length, 12);
  const ms: MatchRec[] = fx.map((f, i) => ({ id: `L${i}`, stage: 'league', group: f.g, teams: f.t, status: 'completed', winner: f.t[0], scores: { [f.t[0]]: { net: 40 + i, gross: 50 + i }, [f.t[1]]: { net: 20, gross: 30 } } }));
  const st = standings(teams, ms);
  assert.equal(st.A.length, 4); assert.ok(st.A.every(r => r.played === 3));
  assert.equal(st.A[0].teamId, 'A1'); assert.equal(st.A[0].points, 6);
  assert.equal(st.A.filter(r => r.qualified).length, 2); assert.equal(st.B.filter(r => r.qualified).length, 2);
  assert.equal(defaultSemis(st).length, 2);
  // equal points -> higher total runs wins
  const tb: MatchRec[] = [
    { id: '1', stage: 'league', group: 'A', teams: ['A1', 'A2'], status: 'completed', winner: 'A1', scores: { A1: { net: 10, gross: 10 }, A2: { net: 5, gross: 5 } } },
    { id: '2', stage: 'league', group: 'A', teams: ['A3', 'A4'], status: 'completed', winner: 'A3', scores: { A3: { net: 50, gross: 50 }, A4: { net: 1, gross: 1 } } },
  ];
  const s2 = standings(teams, tb).A;
  assert.equal(s2[0].teamId, 'A3'); // both 2 pts, A3 has more runs
  assert.equal(needsTieDecision([{ ...s2[0], played: 3 }, { ...s2[1], played: 3 }, { ...s2[2], points: s2[1].points, runs: s2[1].runs, played: 3 }, { ...s2[3], played: 3 }]), true);
});

test('performance: replay of a full 18-over match is fast', () => {
  const inn1 = [...Array(9).keys()].flatMap(k => over(1, 'Y', k, [1, 2, 0, 4, 6, 1]));
  const inn2 = [...Array(9).keys()].flatMap(k => over(2, 'X', k, [1, 0, 0, 1, 2, 1]));
  const t0 = performance.now(); for (let k = 0; k < 200; k++) R([...inn1, ...inn2]); const dt = (performance.now() - t0) / 200;
  assert.ok(dt < 20, `replay took ${dt}ms`);
});

test('fresh match: current innings, first batter and eligible gents bowlers are known before any ball', () => {
  const s = R([]);
  assert.equal(s.status, 'not_started'); assert.equal(s.current, 0);
  assert.equal(s.innings[0].currentBatter, 'Xm1');
  assert.deepEqual(s.innings[0].eligibleBowlers, ['Ym1', 'Ym2', 'Ym3', 'Ym4', 'Ym5', 'Ym6']);
  const inn1 = [...Array(9).keys()].flatMap(k => over(1, 'Y', k, [1, 0, 0, 0, 0, 0]));
  const mid = R(inn1); assert.equal(mid.current, 1); assert.equal(mid.innings[1].currentBatter, 'Ym1'); assert.equal(mid.innings[1].eligibleBowlers.length, 6);
  // after a gent's over, that bowler is no longer eligible for the next gents batter
  const one = R(over(1, 'Y', 0, [0, 0, 0, 0, 0, 0])); assert.ok(!one.innings[0].eligibleBowlers.includes('Ym1')); assert.equal(one.innings[0].eligibleBowlers.length, 5);
  // ladies batter -> only ladies bowlers
  const l = R([0, 1, 2, 3, 4, 5].flatMap(k => over(1, 'Y', k, [0, 0, 0, 0, 0, 0]))); assert.deepEqual(l.innings[0].eligibleBowlers, ['Yf1', 'Yf2', 'Yf3']);
});
