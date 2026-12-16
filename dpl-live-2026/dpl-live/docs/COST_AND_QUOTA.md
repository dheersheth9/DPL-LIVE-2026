# Cost and quota

Mandatory cost: Rs 0. Cloudflare Workers Free plan, SQLite Durable Object, static assets served by the same Worker. No card, no domain, no ads, no paid APIs, no Firebase.
Public address is a free `*.workers.dev` subdomain (I could not check name availability; the name is whatever your account gives).

**Quotas are NOT verified** (Cloudflare was unreachable from the build environment). From memory the free plan has daily request and Durable-Object limits that change over time.
Check **Workers & Pages -> your Worker -> Metrics** and Cloudflare's current "Limits" page before the tournament. Design choices that save quota: WebSocket hibernation, ping/pong auto-response (doesn't wake the object),
no polling, static files cached by the browser, tournament snapshot pushed only when standings change.

**Data per spectator:** each ball pushes the full match state (~30-55 KB uncompressed; far less if the connection compresses it). A 9+9 over match is a few MB per spectator at worst on mobile data.
If quota ends: scoring continues on the scorer's phone, deliveries queue and sync later; spectators see the "out of date" banner. The app never upgrades to a paid plan.
**Spectators opening a match** use the cached copy of the page; very large crowds (hundreds simultaneously) are untested.
