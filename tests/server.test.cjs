'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const test = require('node:test');

test('Node serves the game and exchanges snapshots between two players', { timeout: 15000 }, async (t) => {
  const env = { ...process.env };
  delete env.PORT;
  const root = path.resolve(__dirname, '..');
  const server = spawn(process.execPath, ['serve-lan.cjs', '127.0.0.1', '0'], { cwd: root, env });
  t.after(() => server.kill());
  let errorOutput = '';
  server.stderr.on('data', (chunk) => { errorOutput += chunk; });
  const base = await new Promise((resolve, reject) => {
    let output = '';
    server.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (match) resolve(match[0]);
    });
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error(`Server exited (${code}): ${errorOutput}`)));
    t.signal.addEventListener('abort', () => reject(t.signal.reason), { once: true });
  });

  const request = (route, options) => fetch(new URL(route, base), { ...options, signal: AbortSignal.timeout(3500) });
  const health = await request('/healthz');
  assert.equal(health.status, 200);
  assert.equal(await health.text(), 'ok');
  for (const [route, type] of [['/', 'text/html'], ['/advanced.html', 'text/html'], ['/game.js', 'text/javascript'], ['/district-data.js', 'text/javascript'], ['/district-satellite.webp', 'image/webp']]) {
    const response = await request(route, { method: 'HEAD' });
    assert.equal(response.status, 200, route);
    assert(response.headers.get('content-type')?.startsWith(type), route);
  }
  assert.equal((await request('/missing.js')).status, 404);

  const initial = await request('/multiplayer');
  assert.deepEqual((await initial.json()).players, []);
  const player = (x) => ({ id: randomUUID(), x, y: 500, angle: 0, mode: 'car', model: 'vaz' });
  async function sync(state) {
    const response = await request('/multiplayer', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state),
    });
    assert.equal(response.status, 200);
    return (await response.json()).players;
  }
  const first = player(500);
  const second = player(510);
  assert.deepEqual((await sync(first)).map(({ id }) => id), [first.id]);
  const otherView = await sync(second);
  assert.equal(otherView.find(({ id }) => id === first.id)?.x, first.x);
  assert.equal(otherView.length, 2);
  const firstView = await sync({ ...first, x: 504 });
  assert.equal(firstView.find(({ id }) => id === second.id)?.x, second.x);
  assert.equal(firstView.find(({ id }) => id === first.id)?.x, 504);
  await sync({ ...first, nitroActive: true });
  assert.equal((await sync(second)).find(({ id }) => id === first.id)?.nitroActive, true);
  for (const state of [
    { mode: 'foot', nitroActive: true },
    { mode: 'transport', transport: 'skis', nitroActive: true },
    { nitroActive: 'true' },
    { nitroActive: false },
  ]) {
    await sync({ ...first, ...state });
    assert.equal((await sync(second)).find(({ id }) => id === first.id)?.nitroActive, false);
  }
});
