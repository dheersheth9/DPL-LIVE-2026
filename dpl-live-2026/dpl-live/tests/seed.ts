// Seeds a local worker with a demo tournament and a half-played match (TEST DATA ONLY).
const BASE = process.env.BASE || 'http://localhost:8799';
const api = async (p: string, b?: any, t?: string) => (await fetch(BASE + p, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined })).json() as any;
const org = (await api('/api/login', { username: 'organizer', password: 'test-organizer-pw' })).token;
const nm = ['Aarav', 'Vivaan', 'Aditya', 'Arjun', 'Kabir', 'Rohan'], ld = ['Anaya', 'Diya', 'Meera'];
const T = ['Thunder Hawks', 'Royal Strikers', 'Desert Lions', 'Blue Titans', 'Storm Riders', 'Gold Eagles', 'Night Kings', 'Fire Foxes'];
await api('/api/admin/teams', { teams: T.map((n, i) => ({ name: n, group: i < 4 ? 'A' : 'B', color: ['#16C784', '#3B82F6', '#F59E0B', '#06B6D4', '#A855F7', '#EAB308', '#EF4444', '#F97316'][i], players: [...nm.map(x => ({ name: `${x} ${n.split(' ')[0][0]}`, gender: 'M' })), ...ld.map(x => ({ name: `${x} ${n.split(' ')[0][0]}`, gender: 'F' }))] })) }, org);
await api('/api/admin/fixtures/generate', {}, org); await api('/api/admin/rules/approve', {}, org);
await api('/api/admin/users', { username: 'scorer1', password: 'pass1234' }, org);
const sc = (await api('/api/login', { username: 'scorer1', password: 'pass1234' })).token;
const st = await api('/api/state'); const ord = (t: any) => [...t.players.filter((p: any) => p.gender === 'M'), ...t.players.filter((p: any) => p.gender === 'F')].map((p: any) => p.id);
await api('/api/admin/fixture', { id: 'L1', time: '17 Dec, 9:00 AM', venue: 'DPL Ground' }, org);
const play = async (fid: string, runsFn: (inn: number, k: number, b: number) => any, upto: number[]) => {
  const f = st.fixtures.find((x: any) => x.id === fid); const [a, b] = f.teams.map((id: string) => st.teams.find((t: any) => t.id === id));
  await api(`/api/match/${fid}/setup`, { squadIds: { [a.id]: a.players.map((p: any) => p.id), [b.id]: b.players.map((p: any) => p.id) }, battingFirst: a.id, battingOrder: { [a.id]: ord(a), [b.id]: ord(b) } }, sc);
  const evs: any[] = [];
  for (const [inn, bat, field] of [[1, a, b], [2, b, a]] as any) for (let k = 0; k < 9; k++) for (let ball = 0; ball < 6; ball++) {
    if (k * 6 + ball >= upto[inn - 1]) continue;
    const base = { innings: inn, bowlerId: ord(field)[k], kind: 'legal' };
    if (ball === 2 && (k + inn) % 3 === 0) evs.push({ id: `s-${fid}-${inn}-${k}-${ball}-wd`, ...base, kind: 'wide' });
    evs.push({ id: `s-${fid}-${inn}-${k}-${ball}`, ...base, ...runsFn(inn, k, ball) });
  }
  for (let i = 0; i < evs.length; i += 50) { const r = await api(`/api/match/${fid}/sync`, { events: evs.slice(i, i + 50) }, sc); if (r.error) console.log('ERR', r.error); }
};
const pat = (inn: number, k: number, b: number) => { const x = (k * 7 + b * 3 + inn) % 11; return x === 0 ? { wicket: 'bowled' } : x === 1 ? { net: 'upper_boundary' } : x === 2 ? { runs: 4 } : x === 3 ? { runs: 1 } : x === 4 ? { net: 'side' } : { runs: x % 3 }; };
await play('L2', pat, [54, 54]); await api('/api/match/L2/finish', {}, sc);
await play('L1', pat, [54, 20]);
console.log('seeded'); 
