# Test report (run locally on Cloudflare's workerd runtime; NOT against a live Cloudflare deployment)

| Suite | Result |
|---|---|
| TypeScript strict typecheck (worker, shared engine, web) | clean |
| Scoring engine unit tests (26) | 26 pass |
| Backend API integration tests (10) against the real Worker + SQLite Durable Object | 10 pass |
| Browser end-to-end (Chromium, iPhone + Pixel emulation, 2 separate devices) | 17 checks pass, 0 page errors |
| Organizer panel smoke test (all 10 tabs) | 0 errors |

**Engine covers:** over notation (4.3) and run rate not computed from decimals; -2 per legal-ball wicket, batter continues his over, no auto all-out; negative scores;
all net events (side 2, miss-then-side 2, upper->side runs-only, upper->boundary 6, side->boundary 4, upper catch = wicket, stuck = dead);
dead balls consume nothing; wides (Ladies 4th wide -> dead, counter resets); no-ball + free hit (+ carry rules); bouncer warning/2nd = no-ball; Gents/Ladies bowler matching;
one regular over per bowler, no mid-over change; runner rules (allotted batter, 1 run/ball, no overthrows); overthrows; stumping/run-out; full 9-over innings and 18-over match;
chase options; tie -> super over -> result / organizer decision; duplicate-event idempotency; voided events; squad validation (9 = 6 + 3, max 2 replacements);
tournament: 8 teams, 12 league matches, 2 points, total-runs tie-break, top-2 qualification, semis, final, equal-points-and-runs flag.
**API covers:** login, wrong password, rate limit (429), forged token, spectator/scorer privilege checks, import, fixtures, rules-approval gate, setup validation, sync, idempotent duplicates,
rule rejection (422), undo, edit-with-audit, scorer lock + organizer handover, full 15-match tournament simulation, backup export, no secrets in public payloads, 100 concurrent WebSocket spectators.
**Browser covers:** login, setup UI, live update on a second device without refresh, wicket deduction, net event, free hit, offline scoring + reconnect sync, app reload mid-over, no duplicates, spectator write blocked, match-URL refresh, "may be out of date" banner.

## Not tested / not possible here
- **No real Cloudflare deployment** (network blocked). Deployment, real-world latency and Cloudflare's free-plan quotas are unverified.
- **No load test beyond 100 local sockets.** Do not assume unlimited spectators.
- **No physical Android/iPhone device**; only browser emulation.
- **No Flutter APK** (SDK unavailable). Delivered instead: installable PWA (Add to Home screen). It is not a Play-Store/APK app.
- PDF export is via the browser's Print -> Save as PDF on the scorecard; CSV export exists for player stats; full JSON backup in the organizer panel. No dedicated PDF/CSV for points table or tournament results.
- Self-hosted Node/Docker fallback was **not built**. The identical code runs on any computer with `npm run dev` (Cloudflare's open-source workerd), but that needs a computer kept running and a public tunnel.
- No team logos/photos (colored initials badges used). No Hindi UI.
