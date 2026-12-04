'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Survival = require('../survival.cjs');
const { isWater } = require('../world-geography.cjs');

test('a solo player gets a practice loadout and can actually hit the wave', () => {
  const simulation = new Survival();
  const now = 10_000;
  const send = (action) => simulation.sync('solo', { sessionToken: 'solo', survivalMove: { angle: 0 },
    survivalCommand: { id: action, action } }, now, true);
  const match = send('battle-practice');
  assert.equal(match.battle.practice, true);
  assert.equal(match.battle.phase, 'active');
  assert.deepEqual(match.self.inventory, { pistol: 1, ammo: 16, kits: 1 });
  const room = simulation.membership.get('solo');
  const player = room.members.get('solo');
  assert.equal(room.zombies.length, 4);
  for (const zombie of room.zombies) {
    assert(!isWater(zombie.x, zombie.y) && room.area.dry(zombie.x, zombie.y));
    const gap = Math.hypot(zombie.x - player.x, zombie.y - player.y);
    assert(gap >= 24);
    assert(zombie.trail.until - now >= gap * 500, 'the wave has time to approach its initial lead');
  }
  for (const [wave, offset] of [[2, 34_000], [3, 74_000]]) {
    simulation.battleSessions.practiceWave(room, now + offset - 1);
    assert.equal(room.battle.wave, wave - 1);
    simulation.battleSessions.practiceWave(room, now + offset);
    assert.equal(room.battle.wave, wave);
  }
  const zombie = room.zombies[0];
  const rounds = player.gear.pistol.rounds;
  room.area = { ...room.area, wall: () => null };
  Object.assign(zombie, { x: player.x + 3, y: player.y });
  send('fire');
  assert.equal(player.gear.pistol.rounds, rounds - 1);
  assert.equal(zombie.health, 0);
});

test('battle uses existing weapons, respects walls and removes eliminated players', () => {
  const simulation = new Survival();
  let now = 10_000, serial = 0;
  const send = (id, action, options = {}) => simulation.sync(id, {
    sessionToken: id, survivalMove: { angle: 0 },
    ...(action ? { survivalCommand: { id: String(++serial), action, ...options } } : {}),
  }, now, true);
  send('red', 'battle-create', { format: 'duo', region: 'yoshkar' });
  const room = simulation.membership.get('red');
  for (const id of ['partner', 'blue']) send(id, 'battle-join', { code: room.code });
  const { initial } = require('../battle-rules.cjs').arenaFor(3, () => 0.5, 'yoshkar');
  send('red', 'battle-spawn', { spawn: initial });
  assert.equal(simulation.battleSessions.snapshot(room, 'red', now).spawnSelected, true);
  for (const id of room.members.keys()) send(id, 'battle-ready');
  const match = send('red', 'battle-start');
  assert.equal(match.battle.phase, 'active');
  assert.equal(match.battle.region, 'yoshkar');
  assert.equal(match.battle.arena, 'Йошкар-Ола');
  assert.equal(match.zombies.length, 0);
  assert.deepEqual(match.self.inventory, {});
  const [red, partner, blue] = room.members.values();
  assert.equal(match.self.airborne, 'plane');
  assert.equal(match.self.altitude, room.battle.flight.height);
  assert.equal(send('red', 'inspect').self.airborne, 'fall');
  assert.equal(send('red', 'inspect').self.airborne, 'chute');
  assert(room.battleCaches.length > 3);
  assert.equal(room.ground.length, 0);
  Object.assign(red, room.battle.arena.spawns[0]);
  red.drop.height = 0.1;
  require('../battle-drop.cjs').step(room, red, now, 0.1);
  assert.equal(red.drop, undefined);
  assert.equal(send('red').self.altitude, undefined);
  assert(room.area.dry(red.x, red.y));
  for (const [index, member] of [...room.members.values()].entries()) {
    delete member.drop;
    Object.assign(member, room.battle.arena.spawns[index]);
  }
  let wall = 2;
  room.area = { ...room.area, wall: (_x, _y, _angle, range) => range >= 2 ? wall : null };
  Object.assign(red, { pistol: 1, weapon: 'pistol' });
  red.gear.pistol = { rounds: 4, condition: 100 };
  Object.assign(partner, { x: red.x + 1.5, y: red.y });
  Object.assign(blue, { x: red.x + 4, y: red.y, kits: 1 });
  simulation.battleDamage(room, partner, 4, now);
  assert(partner.downedUntil > now);
  assert.equal(room.stock.get('equipment:partner'), undefined);
  assert.match(send('red', 'inspect').self.ack.message, /Поднимаете/);
  now += 4000;
  red.last = now;
  simulation.tickBattlePlayers(room, now);
  assert.equal(partner.downedUntil, undefined);
  assert.equal(partner.health, 1);
  partner.health = 3;
  send('red', 'fire');
  assert.equal(blue.health, 3);
  assert.equal(red.gear.pistol.rounds, 3);
  wall = null;
  for (let i = 0; i < 3; i++) {
    now += 700;
    send('red', 'fire');
  }
  assert.equal(partner.health, 3, 'team members do not take friendly fire');
  assert.equal(blue.health, 0);
  assert.equal(room.stock.get('equipment:blue').kits, 1);
  assert.equal(send('blue').battle.spectator.id, 'red');
  Object.assign(red, { x: blue.x - 1, y: blue.y });
  const equipment = send('red', 'inspect').container;
  assert.equal(equipment.label, 'Снаряжение выбывшего');
  send('red', 'loot', { container: equipment.key, item: 'kits', count: 1 });
  assert.equal(red.kits, 1);
  simulation.tick(now);
  const result = send('red');
  assert.equal(result.battle.phase, 'finished');
  assert.deepEqual(result.battle.winner.ids, ['red', 'partner']);
  assert.match(send('blue', 'heal').self.ack.message, /Матч завершён/);
});

test('the flight scales with the arena and early canopy trades speed for time aloft', () => {
  const { flightFor, planePosition, step } = require('../battle-drop.cjs');
  const small = flightFor({ initial: { x: 600, y: 600, radius: 200 } }, 1000, () => 0.5);
  const large = flightFor({ initial: { x: 600, y: 600, radius: 400 } }, 1000, () => 0.5);
  assert(large.height > small.height);
  assert.deepEqual(planePosition(small, (small.started + small.ends) / 2), { x: 600, y: 600 });
  const room = { area: { box: { left: 0, right: 1000, top: 0, bottom: 1000 } }, battle: { flight: small } };
  const member = (stage) => ({ x: 500, y: 500, last: 1000, drop: { stage, height: small.height }, move: { x: 1, y: 0 } });
  const fall = member('fall'), chute = member('chute');
  step(room, fall, 1000, 0.1);
  step(room, chute, 1000, 0.1);
  assert(fall.x > chute.x && fall.drop.height < chute.drop.height);
});
