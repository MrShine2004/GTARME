'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');

test('HTTP battle sessions share a match, admit authenticated reconnects and name a winner', { timeout: 45000 }, async (t) => {
  const env = { ...process.env };
  delete env.PORT;
  delete env.SURVIVAL_SAVE_FILE;
  const server = spawn(process.execPath, ['serve-lan.cjs', '127.0.0.1', '0'], { cwd: path.resolve(__dirname, '..'), env });
  t.after(() => server.kill());
  let output = '', errors = '';
  const base = await new Promise((resolve, reject) => {
    server.stdout.on('data', (chunk) => {
      output += chunk;
      const url = output.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (url) resolve(url[0]);
    });
    server.stderr.on('data', (chunk) => { errors += chunk; });
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error(`Server exited with ${code}: ${errors}`)));
    t.signal.addEventListener('abort', () => reject(t.signal.reason), { once: true });
  });
  const endpoint = new URL('/multiplayer', base);
  const startup = AbortSignal.any([t.signal, AbortSignal.timeout(25000)]);
  let status;
  do {
    const response = await fetch(endpoint, { signal: startup });
    status = response.status;
    await response.body?.cancel();
    if (status === 503) await delay(100, undefined, { signal: startup });
  } while (status === 503);
  assert.equal(status, 200);

  const player = () => ({
    id: randomUUID(), sessionToken: randomBytes(24).toString('hex'),
    x: 650, y: 500, angle: 0, mode: 'foot', model: 'vaz',
  });
  const host = player(), guest = player(), stranger = player(), publicGuest = player(), normal = player();
  const command = (action, payload = {}) => ({ id: randomUUID(), action, ...payload });
  const post = (actor, survivalCommand) => fetch(endpoint, { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...actor, survivalCommand }),
    signal: AbortSignal.any([t.signal, AbortSignal.timeout(8000)]),
  });
  async function state(actor, survivalCommand) {
    const response = await post(actor, survivalCommand);
    assert.equal(response.status, 200);
    return response.json();
  }

  host.name='Север';
  const created = await state(host, command('battle-create', { format: 'solo' }));
  assert.match(created.battle.code, /^[a-f\d]{8}$/);
  assert.equal(created.battle.phase, 'lobby');
  assert.equal(created.battle.host, host.id);
  assert.equal(created.battle.publicRoom, false);
  assert(!created.survival);
  const { code } = created.battle;
  const joined = await state(guest, command('battle-join', { code }));
  assert.equal(joined.battle.code, code);
  assert.equal(joined.battle.participants.find(p=>p.id===host.id).name,'Север');
  assert.deepEqual(joined.battle.participants.map(({ id }) => id), [host.id, guest.id]);
  const waiting = await state(host, command('battle-start'));
  assert.equal(waiting.battle.phase, 'lobby');
  assert.equal(waiting.battleError, 'not-ready');

  const climate={weather:'snow',time:'night',season:'winter'};
  assert.deepEqual(created.battle.climate,{weather:'live',time:'live',season:'live'});
  assert.equal((await state(guest,command('battle-climate',{climate}))).battleError,'invalid');
  await state(guest,command('battle-ready'));
  const changed=await state(host,command('battle-climate',{climate}));
  assert.deepEqual(changed.battle.climate,climate);
  assert(!changed.battle.participants.some(p=>p.ready));
  assert.deepEqual((await state(guest)).battle.climate,climate);
  const ready = command('battle-ready');
  assert((await state(host, ready)).battle.participants[0].ready);
  assert((await state(host, ready)).battle.participants[0].ready, 'retried readiness applies once');
  await state(guest, command('battle-ready'));
  const active = await state(host, command('battle-start'));
  assert.equal(active.survival.battle.code, code);
  assert.equal(active.survival.battle.phase, 'active');
  assert(active.battle.current.radius > active.battle.next.radius);
  assert.deepEqual(active.survival.battle.climate,climate);
  await state(host,command('battle-climate',{climate:{time:'day'}}));
  const guestView = await state(guest);
  assert.deepEqual(guestView.survival.battle.climate,climate);
  assert.equal(guestView.survival.battle.code, code);
  assert.deepEqual(guestView.battle.current, active.battle.current);
  assert.deepEqual(active.battle.flight, guestView.battle.flight);
  assert.equal(active.survival.self.airborne, 'plane');
  assert.equal(guestView.survival.self.airborne, 'plane');
  assert.equal((await state(stranger, command('battle-join', { code }))).battleError, 'started');

  const publicLobby = await state(stranger, command('battle-quick', { format: 'duo' }));
  assert.equal(publicLobby.battle.publicRoom, true);
  assert.notEqual(publicLobby.battle.code, code);
  const publicJoined = await state(publicGuest, command('battle-quick', { format: 'duo' }));
  assert.equal(publicJoined.battle.code, publicLobby.battle.code);
  assert.deepEqual(publicJoined.battle.participants.map(({ id }) => id), [stranger.id, publicGuest.id]);
  const ordinary = await state(normal);
  assert.equal(ordinary.players.some(({ id }) => [host, guest, stranger, publicGuest].some((actor) => actor.id === id)), false);
  const wrongMode = await state(normal, command('join', { code }));
  assert(!wrongMode.battle && !wrongMode.survival);
  assert.equal(wrongMode.survivalError, 'missing');

  // The battle reconnect window outlasts the normal five-second network presence.
  await delay(5500, undefined, { signal: t.signal });
  const wrongToken = await post({ ...guest, sessionToken: randomBytes(24).toString('hex') });
  assert.equal(wrongToken.status, 403);
  await wrongToken.body?.cancel();
  const resumed = await state(guest);
  assert.equal(resumed.battle.code, code);
  assert.equal(resumed.survival.self.id, guest.id);
  assert.equal(resumed.survival.self.airborne, 'plane');
  assert.notDeepEqual(resumed.survival.mapFocus, guestView.survival.mapFocus);
  assert((await state(host)).battle.participants.some(({ id }) => id === guest.id));
  const falling = await state(guest, command('jump'));
  assert.equal(falling.survival.self.airborne, 'fall');
  const descending = await state(guest, command('parachute'));
  assert.equal(descending.survival.self.airborne, 'chute');
  const seenFromPlane = await state(host);
  assert.equal(seenFromPlane.survival.team.find(actor => actor.id === guest.id)?.airborne, 'chute');

  const gone = await state(guest, command('leave'));
  assert(!gone.battle && !gone.survival);
  let result = await state(host);
  for (let attempt = 0; result.battle.phase !== 'finished' && attempt < 30; attempt++) {
    await delay(50, undefined, { signal: t.signal });
    result = await state(host);
  }
  assert.equal(result.battle.phase, 'finished');
  assert.deepEqual(result.battle.winner.ids, [host.id]);
  assert.equal(result.survival.battle.phase, 'finished');
  assert.equal((await state(publicGuest)).battle.phase, 'lobby');
  await state(stranger, command('battle-ready'));
  await state(publicGuest, command('battle-ready'));
  let pairMatch = (await state(stranger)).battle;
  for (let attempt = 0; pairMatch.phase === 'lobby' && attempt < 30; attempt++) {
    await delay(50, undefined, { signal: t.signal });
    pairMatch = (await state(stranger)).battle;
  }
  assert.equal(pairMatch.phase, 'active');
  assert.equal(pairMatch.format, 'duo');
  assert.notEqual(pairMatch.yourTeam, (await state(publicGuest)).battle.yourTeam);
  const replay=await state(host,command('battle-rematch'));
  assert.equal(replay.battle.code,code);
  assert.equal(replay.battle.phase,'lobby');
  await state(guest,command('battle-join',{code}));
  await state(guest,command('battle-ready'));
  await state(host,command('battle-ready'));
  const replayStart=await state(host,command('battle-start'));
  assert.equal(replayStart.battle.phase,'active');
  assert.equal(replayStart.battle.arena,result.battle.arena);
  await state(guest,command('leave'));
  const left = await state(host, command('leave'));
  assert(!left.battle && !left.survival);

  const practiceLobby = await state(host, command('battle-quick'));
  assert.equal(practiceLobby.battle.participants.length, 1);
  const practice = await state(host, command('battle-practice'));
  assert.equal(practice.battle.phase, 'active');
  assert.equal(practice.battle.practice, true);
  assert.equal(practice.battle.publicRoom, false);
  assert(practice.battle.practiceRemainingMs > 119000);
  assert.equal((await state(guest, command('battle-join', { code: practice.battle.code }))).battleError, 'started');
  const afterPractice = await state(host, command('leave'));
  assert(!afterPractice.battle && !afterPractice.survival);
});
