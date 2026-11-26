'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Survival = require('../survival.cjs');
const { buildingsIn } = require('../building-geometry.cjs');
const { toWorld, rotation } = require('../dist/room-geometry.js');

test('regional starts use real covered streets and preserve the host difficulty', () => {
  const service = new Survival();
  const join = (id, action, region, level, code) => service.sync(id, {
    survivalCommand: { id, action, region, level, code },
  }, 10000, true);
  const city = join('city', 'create', 'yoshkar', 'hard');
  const town = join('town', 'join', 'kozmo', 'normal');
  const village = join('village', 'join', 'yelasy', 'easy');
  assert.deepEqual([city.location, town.location, village.location], ['Йошкар-Ола', 'Козьмодемьянск', 'Еласы']);
  const guest = join('guest', 'join', 'yelasy', 'easy', city.code);
  assert.equal(guest.level, 'hard');
  assert.equal(guest.layout, city.layout);
  assert.deepEqual(guest.origin, city.origin);
  assert.equal(guest.team.length, 2);
  assert.equal(village.team.length, 1);
  assert.equal(join('bad', 'create', 'uncovered', 'normal'), null);
  for (const state of [city, town, village]) {
    assert(state.buildings.length >= 25);
    const { x, y } = state.origin;
    assert(x > state.bounds.left && x < state.bounds.right);
    assert(y > state.bounds.top && y < state.bounds.bottom);
    const room = service.membership.get(state.self.id);
    assert(room.area.dry(x, y));
  }
  assert(city.next < town.next && town.next < village.next);
});

test('survival items are shared, use real slots and affect stamina, injuries and cold exposure', () => {
  const service = new Survival(() => ({ weather: { temperature: -7, windSpeed: 5 } }));
  let now = 10000;
  let serial = 0;
  const send = (id, action, options = {}) => service.sync(id, { survivalCommand: { id: String(++serial), action, ...options } }, now, true);
  const joined = send('first', 'create');
  send('second', 'join', { code: joined.code });
  const room = service.membership.get('first');
  const a = room.members.get('first'), b = room.members.get('second');
  assert.equal(send('first', 'give', { item: 'water' }).self.inventory.water, undefined);
  assert.equal(send('second', 'use-item', { item: 'water' }).self.inventory.water, 1);
  assert.equal(send('second', 'use-item', { item: 'food' }).self.needs.fed, 100);
  assert.equal(send('second', 'use-item', { item: 'hammer' }).self.inventory.hammer, undefined);
  const home = joined.buildings[0];
  Object.assign(a, { x: 2, y: 3.3, inside: home.id });
  assert.equal(send('first', 'use').self.inventory.jacket, 1);
  assert.equal(send('first', 'use-item', { item: 'jacket' }).self.coat, true);
  const outside = { ...joined.origin, inside: null };
  Object.assign(a, outside);
  Object.assign(b, outside);
  now += 100;
  a.last = b.last = now;
  a.move = { x: 1, y: 0, run: true };
  service.tick(now);
  assert(a.needs.warmth > b.needs.warmth);
  assert(a.needs.stamina < b.needs.stamina);
  assert(a.needs.thirst < joined.self.needs.thirst);
  assert.equal(send('first', 'drop', { item: 'jacket' }).self.coat, false);
  assert.equal(send('second', 'use').self.inventory.jacket, 1);
  Object.assign(a, { health: 2, boards: 1, food: 1, jacket: 1, water: 1, shells: 1 });
  a.needs.wounds = 1;
  assert.equal(send('first', 'use-item', { item: 'kits' }).self.needs.wounds, 0);
  a.kits = 1;
  assert.equal(Object.keys(service.snapshot(room, a).self.inventory).length, 8);
  const workshop = joined.buildings.find(({ name }) => name === 'Мастерская');
  Object.assign(a, { x: 2, y: 4.2, inside: workshop.id });
  assert.equal(send('first', 'use').self.inventory.hammer, undefined, 'a new stack requires an empty slot');
  a.food = a.water = a.boards = a.jacket = 0;
  assert.equal(send('first', 'use').self.inventory.hammer, 1);
  Object.assign(a, { x: workshop.width / 2, y: workshop.height - 0.9 });
  assert.equal(send('first', 'fortify').fortifications[workshop.id], 4);
});

test('guns require the right ammunition and melee condition remains with transferred gear', () => {
  const service = new Survival();
  let now = 10000;
  let serial = 0;
  const send = (id, action, options = {}, angle = 0, elapsed = 0) => service.sync(id, {
    survivalCommand: { id: String(++serial), action, ...options }, survivalMove: { angle },
  }, now += elapsed, true);
  const joined = send('first', 'create');
  send('second', 'join', { code: joined.code });
  const room = service.membership.get('first');
  const a = room.members.get('first'), b = room.members.get('second');
  const store = joined.buildings.find(({ name }) => name === 'Охотничий склад');
  Object.assign(a, { x: 2, y: 3.3, inside: store.id });
  assert.equal(send('first', 'use').self.inventory.shotgun, 1);
  send('first', 'use-item', { item: 'shotgun' });
  const target = { id: 800, x: 6, y: 5, health: 2, inside: store.id };
  room.zombies.push(target);
  Object.assign(a, { x: 6, y: 7 });
  const heading = rotation(store) - Math.PI / 2;
  assert.equal(send('first', 'fire', {}, heading).shots.length, 0);
  assert.equal(send('first', 'reload').self.reloading, true);
  assert.equal(send('first', 'fire', {}, heading, 1000).shots.length, 0);
  const fired = send('first', 'fire', {}, heading, 700);
  assert.equal(fired.shots.length, 5);
  assert.equal(fired.self.equipment.shotgun.rounds, 1);
  assert.equal(fired.self.inventory.shells, 4);
  assert.equal(fired.self.inventory.ammo, 38);
  assert.equal(target.health, 0);
  const behindCrate = { id: 802, x: 2, y: 0.8, health: 2, inside: store.id };
  room.zombies.push(behindCrate);
  Object.assign(a, { x: 2, y: 4, inside: store.id });
  const blocked = send('first', 'fire', {}, heading, 800);
  assert(blocked.shots.slice(-5).every(({ length }) => length < 2.2));
  assert.equal(behindCrate.health, 2);
  Object.assign(a, { x: 6, y: 7, inside: store.id });
  send('first', 'reload');
  now += 1700;
  Object.assign(b, { x: 6.5, y: 7, inside: store.id });
  assert.equal(send('first', 'give', { item: 'shotgun' }).self.weapon, null);
  assert.equal(service.sync('second', {}, now, true).self.equipment.shotgun.rounds, 2);
  const home = joined.buildings[0];
  Object.assign(a, { x: 7, y: 3.3, inside: home.id });
  assert.equal(send('first', 'use').self.inventory.knife, 1);
  send('first', 'use-item', { item: 'knife' });
  const other = { id: 801, x: 5, y: 4.4, health: 2, inside: home.id };
  room.zombies.push(other);
  Object.assign(a, { x: 5, y: 5 });
  assert.equal(send('first', 'fire', {}, rotation(home) - Math.PI / 2, 1000).self.equipment.knife.condition, 94);
  assert.equal(other.health, 1.25);
  assert.equal(send('first', 'drop', { item: 'knife' }).self.weapon, null);
  Object.assign(b, { x: 5, y: 5, inside: home.id });
  assert.equal(send('second', 'use').self.equipment.knife.condition, 94);
});

test('players share a real-map shelter, scarce supplies, barricades and an ongoing siege', () => {
  const service = new Survival();
  let serial = 0;
  let now = 10000;
  const request = (id, action, options = {}, angle = 0) => service.sync(id, {
    survivalCommand: { id: String(++serial), action, ...options }, survivalMove: { angle },
  }, now += 400, true);
  const first = request('alpha', 'create');
  const second = request('beta', 'join', { code: first.code });
  assert.equal(second.team.length, 2);
  const building = first.buildings[0], door = building.door;
  assert([...buildingsIn({ left: door.x - 20, right: door.x + 20, top: door.y - 20, bottom: door.y + 20 })]
    .some(({ key }) => key === building.id));
  const room = service.membership.get('alpha');
  const a = room.members.get('alpha'), b = room.members.get('beta');
  for (const actor of [a, b]) {
    Object.assign(actor, door);
    for (let i = 0; i < 12; i++) Survival.walk(actor, -door.nx * 0.2, -door.ny * 0.2);
    assert.equal(actor.inside, building.id);
    const position = toWorld(building, actor.x, actor.y);
    assert(Math.hypot(position.x - door.x, position.y - door.y) < 2.5);
  }
  const outsider = { ...toWorld(building, 1, building.height + 0.5), inside: null };
  for (let i = 0; i < 8; i++) Survival.walk(outsider, -door.nx * 0.2, -door.ny * 0.2);
  assert.equal(outsider.inside, null);
  const exiting = { x: building.width / 2, y: building.height - 0.6, inside: building.id };
  for (let i = 0; i < 8; i++) Survival.walk(exiting, door.nx * 0.2, door.ny * 0.2);
  assert.equal(exiting.inside, null);
  const blocked = { ...door, inside: null };
  for (let i = 0; i < 15; i++) Survival.walk(blocked, -door.nx * 0.2, -door.ny * 0.2, new Set([building.id]));
  assert.equal(blocked.inside, null);
  const observer = { id: 'doorway-observer', ...toWorld(building, building.width / 2, building.height + 0.5), inside: null };
  Object.assign(b, { x: building.width / 2, y: building.height - 0.9 });
  assert(service.snapshot(room, observer).visible.includes(b.id));
  room.closed.add(building.id);
  assert(!service.snapshot(room, observer).visible.includes(b.id));
  room.closed.delete(building.id);
  for (const actor of [a, b]) Object.assign(actor, { x: 2, y: 3.3 });
  assert.equal(request('alpha', 'use').self.ammo, 29);
  assert.equal(request('beta', 'use').self.ammo, 12);
  assert.equal(request('alpha', 'give', { item: 'ammo' }).self.ammo, 28);
  assert.equal(service.sync('beta', {}, now, true).self.ammo, 13);
  assert.equal(request('alpha', 'drop', { item: 'ammo' }).self.ammo, 27);
  assert.equal(request('beta', 'use').self.ammo, 14);
  assert.equal(service.sync('alpha', {}, now, true).ground.length, 0);
  Object.assign(a, { x: 7, y: 3.3 });
  assert.equal(request('alpha', 'use').self.boards, 2);
  Object.assign(a, { x: 5, y: 7.1 });
  assert(request('alpha', 'door').closed.includes(building.id));
  assert(!request('alpha', 'door').closed.includes(building.id));
  assert.equal(request('alpha', 'fortify').fortifications[building.id], 3);
  Object.assign(b, { x: 5, y: 6.5, health: 0 });
  assert.equal(request('alpha', 'use').team.find((m) => m.id === 'beta').health, 2);

  for (let wave = 1; wave <= 3; wave++) {
    now = room.next;
    service.tick(now);
    assert.equal(room.wave, wave);
    assert(room.zombies.length >= 5);
    for (const zombie of room.zombies) {
      Object.assign(zombie, door, { inside: null });
      service.tick(now += 1601);
      if (wave === 1 && room.boards.get(building.id) > 0) {
        for (let i = 0; i < 3; i++) service.tick(now += 1601);
      }
      // Arrange one clear encounter at a time; all damage goes through real firing commands.
      Object.assign(zombie, { x: 5.9, y: 5.1, inside: building.id });
      Object.assign(a, { x: 5.9, y: 7.1 });
      for (let attempt = 0; zombie.health > 0 && attempt < 3; attempt++) {
        if (!a.gear.pistol.rounds) {
          assert(request('alpha', 'reload').self.reloading);
          now += 1100;
        }
        const state = request('alpha', 'fire', {}, rotation(building) - Math.PI / 2);
        assert(state.shots.length > 0, 'ammo is available and each shot is visible');
      }
      assert.equal(zombie.health, 0);
      // Allow the inventory outcome to remain independent of wave size in this test.
      a.ammo += 2;
      a.health = 3;
      b.health = 2;
    }
    service.tick(now += 80);
  }
  assert.equal(room.phase, 'prepare');
  service.tick(now = room.next);
  assert.equal(room.wave, 4);
  assert.equal(room.phase, 'wave');
  a.health = 0;
  b.health = 0;
  service.tick(now += 80);
  assert.equal(service.sync('alpha', {}, now, true).phase, 'lost');
});
