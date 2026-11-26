'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Survival = require('../survival.cjs');
const { buildingsIn } = require('../building-geometry.cjs');
const { toWorld, rotation } = require('../dist/room-geometry.js');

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
      while (zombie.health > 0) {
        const state = request('alpha', 'fire', {}, rotation(building) - Math.PI / 2);
        assert(state.shots.length > 0, 'ammo is available and each shot is visible');
      }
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
