import { MUTE_ARGS, silence } from './silent.ts';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', ...MUTE_ARGS] });
const lc = await b.newContext({ viewport: { width: 390, height: 844 } });
await silence(lc);
const p = await lc.newPage();
const errs: string[] = []; p.on('pageerror', e => errs.push(e.message));
await p.addInitScript(() => { const handlers: Record<string, () => void> = {}; (window as any).__ms = handlers; const set = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession); navigator.mediaSession.setActionHandler = (n: any, h: any) => { handlers[n] = h; set(n, h); }; const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { (window as any).__a = this; return play.apply(this, arguments as any); }; let hide = false; Object.defineProperty(document, 'hidden', { get: () => hide }); (window as any).__hide = (v: boolean) => { hide = v; document.dispatchEvent(new Event('visibilitychange')); }; });
await p.goto('http://127.0.0.1:8787');
await p.evaluate(() => fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin', password: 'local-dev-pass' }) }));
const f = join(mkdtempSync(join(tmpdir(), 'ls-')), 'a.wav');
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=300:duration=40', f]);
const id = await p.evaluate(async b64 => {
  const body = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const j = { 'content-type': 'application/json' };
  const st = await (await fetch('/api/admin/uploads', { method: 'POST', headers: j, body: '{"kind":"audio"}' })).json();
  const part = await (await fetch(`/api/admin/uploads/part?key=${encodeURIComponent(st.key)}&uploadId=${encodeURIComponent(st.uploadId)}&n=1`, { method: 'PUT', body })).json();
  await fetch('/api/admin/uploads/complete', { method: 'POST', headers: j, body: JSON.stringify({ key: st.key, uploadId: st.uploadId, parts: [part] }) });
  return (await (await fetch('/api/admin/tracks', { method: 'POST', headers: j, body: JSON.stringify({ key: st.key, title: 'QulfSinov', artist: 'LS' }) })).json()).id;
}, readFileSync(f).toString('base64'));
try {

  await p.evaluate(async i => {
    const map = new Uint8Array(40 * 20 * 16);
    for (let f = 0; f < 800; f++) if (Math.floor(f / 20) % 2 === 0) map.fill(255, f * 16, (f + 1) * 16);
    await fetch(`/api/admin/tracks/${i}/rhythm`, { method: 'PUT', body: map });
  }, id);
  await p.goto('http://127.0.0.1:8787'); await p.waitForSelector('.card');
  await p.locator('.card', { hasText: 'QulfSinov' }).first().click(); await p.waitForSelector('.player.show'); await p.waitForTimeout(2500);
  const art = () => p.evaluate(() => navigator.mediaSession.metadata?.artwork[0]?.src || '');
  const shown = await art();
  assert.ok(shown.endsWith('/icon-512.png'), `visible page keeps the plain icon, got ${shown}`);
  await p.evaluate(() => (window as any).__hide(true));
  const seen = new Set<string>();
  for (let i = 0; i < 16; i++) { await p.waitForTimeout(500); seen.add(await art()); }
  assert.deepEqual([...seen], [shown], `lock screen must hold one still image, got ${seen.size}: ${[...seen].join(', ')}`);
  const meta = await p.evaluate(() => ({ t: navigator.mediaSession.metadata?.title, a: navigator.mediaSession.metadata?.artist }));
  assert.deepEqual(meta, { t: 'QulfSinov', a: 'LS' });
  console.log('ok lock screen keeps one plain image through the whole beat map');

  const isPaused = () => p.evaluate(() => (window as any).__a.paused);
  const cmd = (n: string) => p.evaluate(c => (window as any).__ms[c](), n);
  await cmd('pause'); await p.waitForTimeout(300); assert.equal(await isPaused(), true);
  await cmd('pause'); await p.waitForTimeout(300); assert.equal(await isPaused(), true, 'a repeated pause must stay paused');
  const stoppedAt = await p.evaluate(() => (window as any).__a.currentTime);
  await cmd('play'); await p.waitForTimeout(800); assert.equal(await isPaused(), false, 'play after pause must resume');
  await cmd('play'); await p.waitForTimeout(300); assert.equal(await isPaused(), false, 'a repeated play must keep playing');
  assert.ok(await p.evaluate(() => (window as any).__a.currentTime) >= stoppedAt, 'must continue, not restart');
  assert.equal(await p.evaluate(() => navigator.mediaSession.playbackState), 'playing');
  assert.equal(await art(), shown, 'controls do not restart the artwork');
  console.log('ok lock screen pause and play are exact, repeats are harmless');
  assert.deepEqual(errs, []);
  console.log('ok hidden playback keeps the title and the still image');
} finally {
  await p.evaluate(i => fetch(`/api/admin/tracks/${i}`, { method: 'DELETE' }), id);
  await b.close();
}
