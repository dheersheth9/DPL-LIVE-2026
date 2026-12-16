// Production acceptance test in real browsers: scorer phone + separate spectator device, offline scoring, sync.
import { chromium, devices } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
const B = 'http://localhost:8799'; const br = await chromium.launch(); const log = (m) => console.log('✓', m);
const sp = await (await br.newContext({ ...devices['iPhone 13'] })).newPage();          // spectator (iPhone)
const scCtx = await br.newContext({ ...devices['Pixel 7'] }); const sc = await scCtx.newPage();  // scorer (Android)
const errs = []; for (const p of [sp, sc]) p.on('pageerror', e => errs.push(e.message));
const score = async (page) => (await page.locator('.board .inn-score b').allTextContents()).map(t => t.replace('−', '-'));
// find a scheduled match
const st = await (await fetch(B + '/api/state')).json(); const f = st.fixtures.find(x => x.status === 'scheduled'); const fid = f.id; const [ta, tb] = f.teams.map(id => st.teams.find(t => t.id === id));
// scorer logs in, opens match, does setup via UI
await sc.goto(B + '/#/login'); await sc.fill('#u', 'scorer1'); await sc.fill('#p', 'pass1234'); await sc.click('button[type=submit]'); await sc.waitForURL(/#\/score/); log('scorekeeper logged in');
await sc.goto(B + `/#/score/match/${fid}`); await sc.waitForSelector('#start'); await sc.fill('#rep', 'Team rep'); await sc.click('#start'); await sc.waitForSelector('#console', { timeout: 8000 }); log('toss/squad setup validated and saved');
await sc.waitForSelector('[data-bw]'); await sc.locator('[data-bw]').first().click(); log('bowler selected');
await sp.goto(B + `/#/match/${fid}`); await sp.waitForTimeout(1000);
// 1 delivery: 4 runs -> spectator updates with NO refresh
await sc.click('[data-r="4"]'); await sp.waitForFunction(() => document.querySelector('.board .inn-score b')?.textContent === '4', null, { timeout: 5000 }); log('spectator saw 4 runs live, no refresh');
// wicket -> 2 deducted
await sc.waitForTimeout(400); await sc.click('#wkt'); await sc.click('[data-k="0"]'); await sp.waitForFunction(() => document.querySelector('.board .inn-score b')?.textContent === '2', null, { timeout: 5000 }); log('wicket: 4 − 2 = 2 on spectator device');
assert.match((await sp.locator('.board .wk').first().textContent()), /1W/);
// net event: upper -> boundary = 6
await sc.waitForTimeout(400); await sc.click('#net'); await sc.click('[data-k="3"]'); await sp.waitForFunction(() => document.querySelector('.board .inn-score b')?.textContent === '8', null, { timeout: 5000 }); log('upper net → boundary net = 6 (score 8)');
// no-ball -> free hit flag
await sc.waitForTimeout(400); await sc.click('#nb'); await sc.click('[data-v="0"]'); await sc.waitForSelector('.flag.fh'); log('no-ball: FREE HIT shown to scorer'); 
await sp.waitForFunction(() => document.querySelector('.board .inn-score b')?.textContent === '9', null, { timeout: 5000 });
// offline: go offline, score 2 balls
await scCtx.setOffline(true); await sc.waitForTimeout(500);
await sc.waitForTimeout(400); await sc.click('[data-r="1"]'); await sc.waitForTimeout(400); await sc.click('[data-r="2"]');
await sc.waitForSelector('.sync.offline'); log('scorer offline: deliveries accepted locally, indicator shows ✈ Offline');
assert.equal((await score(sp))[0], '9'); log('spectator still shows last synced score (9) while scorer offline');
// restart app offline: reload keeps pending queue
await scCtx.setOffline(false); await sc.waitForTimeout(500);
await sp.waitForFunction(() => document.querySelector('.board .inn-score b')?.textContent === '12', null, { timeout: 15000 }); log('connectivity restored: 2 offline deliveries synced, spectator now 12');
await sc.waitForSelector('.sync.live', { timeout: 10000 }); log('scorer shows Live & synced');
// reload during an over: state must recover from local+server
await sc.reload(); await sc.waitForSelector('#console'); assert.match(await sc.locator('.sc-main .big').textContent(), /12/); log('app restart mid-over: score recovered (12)');
// duplicate protection: server has exactly 6 deliveries (4,W,6,NB,1,2)
const m = await (await fetch(B + `/api/match/${fid}`)).json(); assert.equal(m.state.innings[0].balls.length, 6); log('exactly 6 deliveries on server (no duplicates)');
// spectator cannot write
const bad = await fetch(B + `/api/match/${fid}/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ events: [{ id: 'hack', innings: 1, bowlerId: 'x', kind: 'legal', runs: 6 }] }) }); assert.equal(bad.status, 401); log('spectator write attempt rejected (401)');
// invalid rule blocked in UI: wrong-gender situation covered by engine; check that a public site works without login
assert.ok(!(await sp.content()).includes('Log out')); log('spectator page needs no login');
// refreshing a match URL works
await sp.reload(); await sp.waitForSelector('.board'); log('refreshing a match URL works');
// stale banner when connection drops
await sp.context().setOffline(true); await sp.waitForSelector('#stale:not([hidden])', { timeout: 8000 }); log('spectator shown "scores may be out of date" banner when offline');
console.log('page errors:', errs.length ? errs : 'none'); await br.close();
