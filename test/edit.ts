import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const tmp = mkdtempSync(join(tmpdir(), 'edit-'));
const client = () => {
  let cookie = '';
  return async (path: string, { method = 'GET', body, raw, headers = {} }: any = {}) => {
    const r = await fetch(BASE + path, { method, redirect: 'manual', headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return r;
  };
};
const J = async (p: any): Promise<any> => { const r = await p; const d = await r.json().catch(() => ({})); return { s: r.status, ...d }; };
const admin = client();
assert.equal((await J(admin('/api/auth/login', { method: 'POST', body: { email: 'admin', password: 'local-dev-pass' } }))).s, 200);

const wav = join(tmp, 'a.wav');
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=440:duration=3', wav]);
const buf = readFileSync(wav);
async function upload(kind: string, body: Uint8Array) {
  const st = await J(admin('/api/admin/uploads', { method: 'POST', body: { kind } }));
  const parts = [];
  for (let i = 1, off = 0; off < body.length; i++, off += st.partSize) {
    const r = await J(admin(`/api/admin/uploads/part?key=${encodeURIComponent(st.key)}&uploadId=${encodeURIComponent(st.uploadId)}&n=${i}`, { method: 'PUT', raw: body.subarray(off, off + st.partSize) }));
    if (r.s !== 200) return r;
    parts.push({ partNumber: r.partNumber, etag: r.etag });
  }
  return J(admin('/api/admin/uploads/complete', { method: 'POST', body: { key: st.key, uploadId: st.uploadId, parts } }));
}
const up = await upload('audio', buf);
assert.equal(up.s, 200);
const img = await J(admin('/api/admin/images', { method: 'POST', raw: readFileSync('web/icon-512.png') }));
assert.equal(img.s, 201);

const created = await J(admin('/api/admin/tracks', { method: 'POST', body: { key: up.key, title: 'Tahrir Sinovi', artist: 'Eski Ijrochi', album: 'Eski Albom', year: 2019, genre: 'Pop', lyrics: 'eski matn' } }));
assert.equal(created.s, 201);
const id = created.id as string;
try {
  const before = await J(admin(`/api/admin/tracks/${id}`));
  assert.equal(before.year, 2019);
  assert.equal(before.lyrics, 'eski matn');

  const patch = await J(admin(`/api/admin/tracks/${id}`, { method: 'PATCH', body: { title: 'Yangi Nom', artist: 'Yangi Ijrochi', album: 'Yangi Albom', year: 2024, genre: 'Rock', lyrics: 'yangi matn', promoText: 'reklama' } }));
  assert.equal(patch.s, 200);
  const after = await J(admin(`/api/admin/tracks/${id}`));
  assert.deepEqual({ title: after.title, artist: after.artist, album: after.album, year: after.year, genre: after.genre, lyrics: after.lyrics, promoText: after.promoText }, { title: 'Yangi Nom', artist: 'Yangi Ijrochi', album: 'Yangi Albom', year: 2024, genre: 'Rock', lyrics: 'yangi matn', promoText: 'reklama' });

  const cat = await J(admin('/api/catalog'));
  assert.equal(cat.tracks.find((t: any) => t.id === id).year, 2024);
  console.log('  ok every editable field survives a reload and reaches the catalogue');

  const covered = await J(admin(`/api/admin/tracks/${id}`, { method: 'PATCH', body: { coverKey: img.key } }));
  assert.equal(covered.s, 200);
  assert.equal((await J(admin(`/api/admin/tracks/${id}`))).coverKey, img.key);
  const dropped = await J(admin(`/api/admin/tracks/${id}`, { method: 'PATCH', body: { coverKey: null } }));
  assert.equal(dropped.s, 200);
  assert.equal((await J(admin(`/api/admin/tracks/${id}`))).coverKey, null);
  console.log('  ok cover can be set and removed');

  assert.equal((await J(admin(`/api/admin/tracks/${id}`, { method: 'PATCH', body: { year: 1800 } }))).s, 400);
  assert.equal((await J(admin(`/api/admin/tracks/${id}`, { method: 'PATCH', body: { title: '' } }))).s, 400);
  console.log('  ok invalid year and empty title are refused');
} finally {
  await J(admin(`/api/admin/tracks/${id}`, { method: 'DELETE' }));
}
