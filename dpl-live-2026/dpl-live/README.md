# DPL Live 2026

One free Cloudflare Worker serves everything: the public live-score website (works on any phone browser, no install, no login),
the scorekeeper app (same site, `/#/score` - "Add to Home screen" to install it like an app) and the organizer panel (`/#/admin`).
Scores are stored in a SQLite-backed Durable Object and pushed to spectators over WebSockets.

## Deploy (about 15 minutes, no coding)

You need: a free Cloudflare account (cloudflare.com, no card) and a free GitHub account.

### Option A - dashboard only (nothing to install)
1. Create a GitHub repository (private is fine) and upload this whole folder (GitHub -> "Add file" -> "Upload files").
2. Cloudflare dashboard -> **Workers & Pages** -> **Create** -> **Import a repository** -> pick the repo.
3. Build settings: **Build command** `npm ci && npm run build` - **Deploy command** `npx wrangler deploy`. Leave the root directory empty.
4. After the first deploy: Worker -> **Settings** -> **Variables and secrets** -> **Add** (type **Secret**):
   - `ORGANIZER_PASSWORD` = a strong password you choose (10+ characters). This is the organizer login.
   - `TOKEN_SECRET` = any long random text (40+ characters, e.g. mash the keyboard). Never share it.
   Then press **Deploy** again so the secrets take effect.
5. Your public address is shown on the Worker page, like `https://dpl-live-2026.<your-name>.workers.dev`. Open it.

### Option B - from a laptop with Node.js 20+
```
npm install
npx wrangler login
npx wrangler secret put ORGANIZER_PASSWORD
npx wrangler secret put TOKEN_SECRET
npm run deploy
```

> Free-plan note: Durable Objects with SQLite are available on the Workers Free plan. Check the limits on your dashboard (see docs/COST_AND_QUOTA.md).
> This package was built and tested locally with Cloudflare's own runtime (workerd), but it could NOT be deployed from the build environment,
> so the first real deployment is yours. Run the checklist in docs/GO_LIVE_CHECKLIST.md.

## First-day setup (organizer)
1. Open `<your address>/#/login` -> user `organizer` + your password.
2. **Rules** tab: review the items marked "Not in rulebook", press **Approve rules**. (Scoring stays locked until you do.)
3. **Teams** tab: import the CSV (template in docs/teams-template.csv). Needs 9 players per team: 6 Gents + 3 Ladies per playing squad.
4. After the lucky draw: **Groups** tab -> save A/B. **Fixtures** tab -> *Generate 12 league fixtures*, then add time and venue.
5. **Scorers** tab: create a username + password for each scorekeeper.
6. **Share** tab: the public link and QR code. Print/post it.
7. After every match day: **Backup** -> Download backup.

## Develop / test locally
```
npm install
cp .dev.vars.example .dev.vars      # set test passwords
npm run dev                         # http://localhost:8799
npm run test:engine ; npm run test:api
```
