'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Survival = require('../survival.cjs');

function field() {
  const service = new Survival();
  let now = 100000;
  let serial = 0;
  const sync = (id, action, move = {}, parameters = {}) => service.sync(id, {
    ...(action ? { survivalCommand: { id: `combat-${++serial}`, action, ...parameters } } : {}),
    survivalMove: { angle: 0, ...move },
  }, now, true);
  sync('first', 'join');
  sync('second', 'join');
  const room = service.membership.get('first');
  const first = room.members.get('first'), second = room.members.get('second');
  let barrier = Infinity;
  const origin = { x: first.x, y: first.y };
  room.area = { ...room.area, dry: () => true, nearDoors: () => [], nearbyShapes: () => [],
    wall(x, y, angle, limit) {
      const hit = (barrier - x) / Math.cos(angle);
      return hit >= 0 && hit <= limit ? hit : null;
    } };
  room.zombies = [];
  room.nextPopulation = Infinity;
  room.nextHorde = Infinity;
  room.nextWanderer = Infinity;
  const step = (length, move = {}) => {
    for (const finish = now + length; now < finish;) {
      now += Math.min(33, finish - now);
      sync('first', null, move);
      sync('second');
      service.tick(now);
    }
  };
  return { service, room, first, second, origin, sync, step, setBarrier: (at) => { barrier = at; } };
}

test('an infected winds up before a hit, and a timed dodge creates an uninjured melee opening', () => {
  const { room, first, second, origin, sync, step } = field();
  Object.assign(second, { x: origin.x, y: origin.y + 7 });
  const infected = { id: 201, ...origin, x: origin.x + 0.92, inside: null, angle: Math.PI, health: 2 };
  room.zombies.push(infected);

  step(80);
  const before = sync('first');
  assert.equal(before.zombies.find(({ id }) => id === infected.id)?.windup, true);
  assert(before.sounds.some(({ kind }) => kind === 'zombie-swipe'));
  assert.equal(first.health, 3);
  sync('first', 'dodge', { x: -1 });
  step(450);
  assert(first.x < origin.x - 1.35, 'the server moves the dodging player out of reach');
  assert.equal(first.health, 3);
  assert.equal(first.needs.wounds, 0);
  assert(first.needs.stamina < 93);

  Object.assign(first, origin);
  first.bat = 1;
  first.gear.bat = { rounds: 0, condition: 100 };
  first.weapon = 'bat';
  sync('first', 'fire');
  step(550);
  sync('first', 'fire');
  assert.equal(infected.health, 0);
  assert.equal(first.health, 3);
});

test('a thrown melee item is shared and recoverable, while a wall prevents damage', () => {
  const { room, first, second, origin, sync, step, setBarrier } = field();
  const infected = { id: 202, ...origin, x: origin.x + 4.4, inside: null, angle: Math.PI, health: 2 };
  room.zombies.push(infected);
  first.hatchet = 1;
  first.gear.hatchet = { rounds: 0, condition: 95 };
  first.weapon = 'hatchet';

  setBarrier(origin.x + 2.4);
  const blocked = sync('first', 'throw');
  assert.equal(blocked.shots[0].projectile, 'thrown');
  assert(blocked.shots[0].length < 2.5);
  assert.equal(infected.health, 2);
  assert.equal(first.hatchet, 0);
  assert.equal(room.ground.length, 1);
  const [pile] = room.ground;
  assert(pile.x < origin.x + 2.4);
  assert(pile.gear.condition < 95);
  step(165);

  Object.assign(second, { x: pile.x, y: pile.y });
  const collection = sync('second', 'use');
  assert.equal(collection.self.inventory.hatchet, 1);
  assert.equal(collection.self.equipment.hatchet.condition, pile.gear.condition);
  assert.equal(room.ground.length, 0);
  sync('second', 'equip', {}, { item: 'hatchet' });
  setBarrier(Infinity);
  step(80);
  const thrown = sync('second', 'throw');
  assert(thrown.shots.some(({ projectile }) => projectile === 'thrown'));
  assert(infected.health < 2);
  assert.equal(second.hatchet, 0);
  assert.equal(room.ground.length, 1);
});

test('throwing a knife drops the equipped copy and preserves the condition of its spare', () => {
  const { room, first, second, sync, step } = field();
  Object.assign(first, { knife: 2, weapon: 'knife' });
  first.gear.knife = { rounds: 0, condition: 61 };
  first.spareGear = { knife: [{ rounds: 0, condition: 90 }] };

  const thrown = sync('first', 'throw');
  assert.equal(thrown.self.inventory.knife, 1);
  assert.equal(thrown.self.weapon, 'knife');
  assert.equal(thrown.self.equipment.knife.condition, 90);
  const [pile] = room.ground;
  assert.equal(pile.gear.condition, 52);
  step(165);
  Object.assign(second, { x: pile.x, y: pile.y });
  assert.equal(sync('second', 'use').self.equipment.knife.condition, 52);
});

test('a zombie swing damages an intact enclosed car before it can hurt a survivor', () => {
  const { service, room, first, origin } = field();
  room.fleet.vehicles.set('cabin', { id: 'cabin', type: 'car', ...origin, condition: 100 });
  first.vehicle = 'cabin';
  const infected = { id: 203, ...origin, x: origin.x + 1.6, inside: null, angle: Math.PI, health: 2 };
  service.attackByZombie(room, infected, first, 101000);
  service.finishZombieSwing(room, infected, 101600);
  assert.equal(first.health, 3);
  assert(room.fleet.vehicles.get('cabin').condition < 100);

  room.fleet.vehicles.get('cabin').type = 'bicycle';
  service.attackByZombie(room, infected, first, 103000);
  service.finishZombieSwing(room, infected, 103600);
  assert.equal(first.health, 2);
});
