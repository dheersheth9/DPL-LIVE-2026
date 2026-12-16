import { chromium, devices } from '/opt/npm-tools/node_modules/playwright/index.mjs';
const B = 'http://localhost:8799'; const br = await chromium.launch(); const c = await br.newContext({ ...devices['Pixel 7'] }); const p = await c.newPage(); const errs = [];
p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
await p.goto(B + '/#/login'); await p.fill('#u', 'organizer'); await p.fill('#p', 'test-organizer-pw'); await p.click('button[type=submit]'); await p.waitForURL(/#\/admin/);
for (const t of ['home', 'rules', 'teams', 'groups', 'fixtures', 'scorers', 'knock', 'awards', 'backup', 'share']) { await p.goto(B + '/#/admin/' + t); await p.waitForTimeout(500); const n = await p.locator('main .card').count(); console.log(t, n > 0 ? 'ok' : 'EMPTY'); if (t === 'rules') await p.screenshot({ path: process.argv[2] + '/11-admin-rules.png' }); if (t === 'home') await p.screenshot({ path: process.argv[2] + '/12-admin-home.png' }); }
console.log('errors', JSON.stringify(errs)); await br.close();
