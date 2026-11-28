'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Survival = require('../survival.cjs');

test('battle uses existing weapons, respects walls and removes eliminated players', () => {
  const simulation = new Survival();
  let now = 10_000, serial = 0;
  const send = (id, action, options = {}) => simulation.sync(id, {
    sessionToken: id, survivalMove: { angle: 0 },
    ...(action ? { survivalCommand: { id: String(++serial), action, ...options } } : {}),
  }, now, true);
  send('red', 'battle-create', { format: 'duo' });
  const room = simulation.membership.get('red');
  for (const id of ['partner', 'blue']) send(id, 'battle-join', { code: room.code });
  for (const id of room.members.keys()) send(id, 'battle-ready');
  const match = send('red', 'battle-start');
  assert.equal(match.battle.phase, 'active');
  assert.equal(match.zombies.length, 0);
  assert.deepEqual(match.self.inventory, {});
  const [red, partner, blue] = room.members.values();
  let wall = 2;
  room.area = { ...room.area, wall: () => wall };
  Object.assign(red, { pistol: 1, weapon: 'pistol' });
  red.gear.pistol = { rounds: 4, condition: 100 };
  Object.assign(partner, { x: red.x + 1.5, y: red.y });
  Object.assign(blue, { x: red.x + 4, y: red.y, kits: 1 });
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
  assert(room.ground.some(({ item, count }) => item === 'kits' && count === 1));
  assert.equal(send('blue').battle.spectator.id, 'red');
  simulation.tick(now);
  const result = send('red');
  assert.equal(result.battle.phase, 'finished');
  assert.deepEqual(result.battle.winner.ids, ['red', 'partner']);
  assert.match(send('blue', 'heal').self.ack.message, /Матч завершён/);
});
