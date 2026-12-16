import qrcode from 'qrcode-generator';

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const $ = <T extends HTMLElement = HTMLElement>(sel: string, el: ParentNode = document) => el.querySelector(sel) as T | null;
export const $$ = (sel: string, el: ParentNode = document) => [...el.querySelectorAll(sel)] as HTMLElement[];

export interface Auth { token: string; role: 'organizer' | 'scorer'; user: string }
export const getAuth = (): Auth | null => { try { return JSON.parse(localStorage.getItem('dpl:auth') || 'null'); } catch { return null; } };
export const setAuth = (a: Auth | null) => { try { a ? localStorage.setItem('dpl:auth', JSON.stringify(a)) : localStorage.removeItem('dpl:auth'); } catch { /* private mode */ } };

export async function api(path: string, body?: unknown, opts: { method?: string } = {}): Promise<{ ok: boolean; status: number; data: any }> {
  const a = getAuth();
  try {
    const r = await fetch(path, { method: opts.method || (body !== undefined ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(a ? { authorization: 'Bearer ' + a.token } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && a && path !== '/api/login') { setAuth(null); toast('Session expired. Please log in again.'); location.hash = '#/login'; }
    return { ok: r.ok, status: r.status, data };
  } catch { return { ok: false, status: 0, data: { error: 'No internet connection' } }; }
}

export function toast(msg: string, kind: 'info' | 'error' = 'info') {
  let box = $('#toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg; box.appendChild(t);
  setTimeout(() => t.remove(), kind === 'error' ? 6000 : 2800);
}
export const haptic = (ms = 12) => { try { navigator.vibrate?.(ms); } catch { /* */ } };

/** Bottom sheet. Returns close function. */
export function sheet(html: string, onMount?: (root: HTMLElement, close: () => void) => void): () => void {
  const bg = document.createElement('div'); bg.className = 'sheet-bg';
  const s = document.createElement('div'); s.className = 'sheet'; s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.innerHTML = `<div class="grab"></div>${html}`;
  bg.appendChild(s); document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener('click', e => { if (e.target === bg) close(); });
  onMount?.(s, close); return close;
}
export function confirmBox(msg: string, yes = 'Confirm', danger = false): Promise<boolean> {
  return new Promise(res => sheet(`<p class="conf-msg">${esc(msg)}</p><div class="row"><button class="btn ghost" data-r="0">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-r="1">${esc(yes)}</button></div>`, (r, close) => {
    r.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { close(); res((b as HTMLElement).dataset.r === '1'); }));
  }));
}

export function qrSvg(text: string, size = 220): string {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 8, margin: 2, scalable: true }).replace('<svg', `<svg width="${size}" height="${size}" role="img" aria-label="QR code"`);
}
export function qrPng(text: string, px = 1024): string {
  const q = qrcode(0, 'M'); q.addData(text); q.make(); const n = q.getModuleCount(), m = 4, cell = Math.floor(px / (n + m * 2));
  const c = document.createElement('canvas'); c.width = c.height = cell * (n + m * 2); const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#0B1526';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + m) * cell, (y + m) * cell, cell, cell);
  return c.toDataURL('image/png');
}
export function download(name: string, data: string, mime = 'application/octet-stream') {
  const a = document.createElement('a'); a.href = data.startsWith('data:') ? data : URL.createObjectURL(new Blob([data], { type: mime })); a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
export function csvEsc(v: unknown) { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let cur: string[] = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true; else if (c === ',' || c === '\t') { cur.push(f.trim()); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; cur.push(f.trim()); f = ''; if (cur.some(x => x)) rows.push(cur); cur = []; }
    else f += c; }
  cur.push(f.trim()); if (cur.some(x => x)) rows.push(cur); return rows;
}

// ---- live connection (spectators) ----
export type Conn = 'live' | 'reconnecting' | 'offline';
export const bus = new EventTarget();
export let conn: Conn = 'reconnecting';
let ws: WebSocket | null = null, tries = 0, lastMsg = 0;
export const lastUpdate = () => lastMsg;
function setConn(c: Conn) { if (c !== conn) { conn = c; bus.dispatchEvent(new CustomEvent('conn')); } }
export function connect() {
  if (ws && ws.readyState <= 1) return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  try { ws = new WebSocket(`${proto}//${location.host}/ws`); } catch { schedule(); return; }
  ws.onopen = () => { tries = 0; setConn('live'); };
  ws.onmessage = e => { lastMsg = Date.now(); try { const m = JSON.parse(e.data); bus.dispatchEvent(new CustomEvent('msg', { detail: m })); } catch { /* */ } };
  ws.onclose = () => { setConn(navigator.onLine ? 'reconnecting' : 'offline'); schedule(); };
  ws.onerror = () => { try { ws?.close(); } catch { /* */ } };
}
function schedule() { tries++; const d = Math.min(30000, 1000 * 2 ** Math.min(tries, 5)) * (0.6 + Math.random() * 0.8); setTimeout(connect, d); }
setInterval(() => { if (ws?.readyState === 1) { try { ws.send('ping'); } catch { /* */ } } }, 25000);
addEventListener('online', () => { tries = 0; connect(); }); addEventListener('offline', () => setConn('offline'));
document.addEventListener('visibilitychange', () => { if (!document.hidden) connect(); });
