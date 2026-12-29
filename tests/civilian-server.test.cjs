'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { buildingAt, shotBlocked } = require('../building-geometry.cjs');
const { district, isWater } = require('../world-geography.cjs');
const { nearestActor } = require('../actor-targeting.cjs');

const range = 28;
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function planShot(actors, observer, sheltered) {
  for (const target of actors) {
    if (target.health <= 0 || target.role === 'security') continue;
    for (const distance of [4, 7, 12, 16, 21, 26]) {
      for (let variant = 0; variant < 24; variant++) {
        const angle = variant * Math.PI / 12;
        const dx = Math.cos(angle), dy = Math.sin(angle);
        const point = { x: target.x - dx * distance, y: target.y - dy * distance, angle };
        if (gap(point, observer) < 3 || buildingAt(point.x, point.y) || isWater(point.x, point.y)) continue;
        const wall = shotBlocked(point.x, point.y, angle, range);
        if (sheltered ? wall === null || distance - wall < 2 : wall !== null && wall <= distance + 0.8) continue;
        const reach = Math.min(distance + 0.7, wall ?? range);
        if (nearestActor(point, dx, dy, reach, [observer], 1.2, () => true).target) continue;
        const hit = nearestActor(point, dx, dy, reach, actors, 0.63, ({ health }) => health > 0).target;
        if (sheltered ? hit !== null : hit !== target) continue;
        return { point, target, wall };
      }
    }
  }
  return null;
}

test('HTTP weapons share ammo, injuries, reactions and witness calls across clients', { timeout: 40000 }, async (t) => {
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

  const place = district.settlements.find(({ name, kind }) => name === 'Козьмодемьянск' && kind === 'town');
  const player = (x) => ({ id: randomUUID(), sessionToken: randomBytes(24).toString('hex'),
    x, y: place.y, angle: 0, mode: 'foot', model: 'vaz' });
  const shooter = player(place.x), observer = player(place.x + 0.3);
  async function state(actor, extra = {}) {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...actor, ...extra }),
      signal: AbortSignal.any([t.signal, AbortSignal.timeout(5000)]),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  async function eventually(callback, label, timeout = 4800) {
    const until = Date.now() + timeout;
    for (;;) {
      const result = await callback();
      if (result) return result;
      if (Date.now() >= until) assert.fail(label);
      await delay(80, undefined, { signal: t.signal });
    }
  }

  const initial = await state(shooter);
  assert.equal(initial.combat.weapon, 'pistol');
  assert.equal(initial.combat.rounds, 8);
  const places = initial.combatSupplies.points;
  const supply = places.find((point) => point.area === 'Козьмодемьянск');
  assert(supply && !buildingAt(supply.x, supply.y) && !isWater(supply.x, supply.y));
  assert.equal((await state(shooter, { supplyMap: 1 })).combatSupplies, undefined);
  const { shot, visible } = await eventually(async () => {
    const one = await state(shooter);
    const two = await state(observer);
    const shot = planShot(two.pedestrians || [], observer, false);
    const visible = one.pedestrians?.find(({ id }) => id === shot?.target.id);
    return visible && shot && { shot, visible };
  }, 'both clients get the same civilian actor at the mapped location');
  assert.equal(visible.role, shot.target.role);
  assert.equal(visible.health, visible.maxHealth);
  assert(gap(visible, shot.target) < 2, 'the same position advances between the two snapshots');
  assert(shot.target.phase === 'walking' || shot.target.phase === 'waiting');

  Object.assign(shooter, shot.point);
  const fire = (point, count) => state(shooter, { ...point, combatCommand: { id: `fire-${count}`, action: 'fire' } });
  const response = await fire(shot.point, 1);
  const [fired] = response.shots.filter(({ weapon }) => weapon === 'pistol');
  assert(fired && fired.length < 28);
  assert.equal(fired.sound, 'pistol');
  assert.equal(fired.sourceId, shooter.id);
  assert.equal(response.combat.rounds, 7);
  assert.equal((await fire(shot.point, 1)).combat.rounds, 7, 'duplicate fire leaves ammo untouched');
  const injured = response.pedestrians.find(({ id }) => id === shot.target.id);
  assert.equal(injured.health, injured.maxHealth - 1);
  assert.equal(injured.phase, 'fleeing');
  const mirrored = (await state(observer)).pedestrians.find(({ id }) => id === injured.id);
  assert.deepEqual([mirrored.health, mirrored.phase], [injured.health, injured.phase]);

  const callView = await eventually(async () => {
    const one = await state(shooter);
    const two = await state(observer);
    const call = one.policeCalls.find((entry) => gap(entry, shot.point) <= 12);
    const mirrored = two.policeCalls.find(({ id }) => id === call?.id);
    return call && mirrored && { call, mirrored, wanted: one.wanted, witnessWanted: two.wanted };
  }, 'the witness call reaches both network clients');
  assert.deepEqual([callView.call.x, callView.call.y, callView.call.area], [callView.mirrored.x, callView.mirrored.y, callView.mirrored.area]);
  assert.equal(callView.wanted?.area, callView.call.area, 'the player who fired has a wanted status');
  assert.equal(typeof callView.wanted.stage, 'string');
  assert(!callView.witnessWanted, 'the bystander is excluded from the wanted status');

  const blocked = await eventually(async () => {
    const nearby = await state(observer);
    return planShot(nearby.pedestrians, observer, true);
  }, 'a nearby civilian can be observed from the other side of a real wall');
  const stopped = await fire(blocked.point, 2);
  const clip = stopped.shots.find(({ weapon }) => weapon === 'pistol');
  assert(clip && Math.abs(clip.length - blocked.wall) < 1);
  assert.equal(stopped.combat.rounds, 6);
  assert.equal(stopped.pedestrians.find(({ id }) => id === blocked.target.id).health, blocked.target.health);

  const reload = await state(shooter, { combatCommand: { id: 'relock', action: 'reload' } });
  assert.equal(reload.combat.reloading, true);
  assert.equal(reload.combat.rounds, 6);
  assert.equal((await fire(blocked.point, 3)).combat.rounds, 6);
  const full = await eventually(async () => {
    const { combat } = await state(shooter);
    return !combat.reloading && combat;
  }, 'the server finishes reloading after the delay');
  assert.equal(full.rounds, 8);
  assert.equal(full.ammo, 22);
  const far = places.find((point) => gap(point, shooter) > 2000);
  const rejected = await state(shooter, { combatCommand: { id: 'resupply-far', action: 'resupply', item: far.id } });
  assert.equal(rejected.combat.ammo, 22);
  assert.match(rejected.combat.ack.message, /Подойдите к пункту/);
  const resupply = { id: 'resupply-near', action: 'resupply', item: supply.id };
  const resupplied = await state({ ...shooter, x: supply.x, y: supply.y }, { combatCommand: resupply });
  assert.equal(resupplied.combat.ammo, 24);
  assert.equal(resupplied.combat.canRefill, false);
  assert.equal((await state(shooter, { combatCommand: resupply })).combat.ammo, 24);
  assert.equal((await state(observer)).combat.ammo, 24);
  const bat = await state(shooter, { combatCommand: { id: 'bat', action: 'equip', item: 'bat' } });
  assert.equal(bat.combat.weapon, 'bat');
  assert(bat.players.some(({ id, held }) => id === shooter.id && held === 'bat'));

  const explorer = await state(observer, { exploring: true });
  assert.equal(explorer.exploration, true);
  assert(!explorer.pedestrians?.length && !explorer.policeCalls?.length && !explorer.combat && !explorer.combatSupplies);

  const driver = { ...player(supply.x), y: supply.y, mode: 'car' };
  const attacker = player(supply.x);
  for (let index = 1; index <= 5; index++) {
    const scene = await state(driver);
    const occupant = scene.players.find(({ id }) => id === driver.id);
    assert.equal(occupant.mode, 'car');
    assert(occupant.vehicleId);
    const line = planShot([occupant, ...scene.pedestrians], { x: 0, y: 0 }, false);
    assert.equal(line?.target.id, driver.id);
    const report = await state({ ...attacker, ...line.point }, { combatCommand: { id: `cabin-${index}`, action: 'fire' } });
    const victim = report.players.find(({ id }) => id === driver.id);
    assert(Math.abs(victim.health - Math.max(0, 3 - index * 0.65)) < 1e-6);
    if (index < 5) await delay(330, undefined, { signal: t.signal });
  }
  const down = await state(driver);
  assert.equal(down.players.find(({ id }) => id === driver.id).health, 0);
  assert(down.vehicles.every((vehicle) => vehicle.driver !== driver.id));
});
