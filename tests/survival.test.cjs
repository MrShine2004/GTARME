'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Survival = require('../survival.cjs');
const { buildingsIn } = require('../building-geometry.cjs');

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
  for (const actor of [a, b]) Object.assign(actor, door);
  assert.equal(request('alpha', 'use').self.inside, building.id);
  assert.equal(request('beta', 'use').self.inside, building.id);
  for (const actor of [a, b]) Object.assign(actor, { x: 2, y: 3.3 });
  assert.equal(request('alpha', 'use').self.ammo, 29);
  assert.equal(request('beta', 'use').self.ammo, 12);
  Object.assign(a, { x: 7, y: 3.3 });
  assert.equal(request('alpha', 'use').self.boards, 2);
  Object.assign(a, { x: 5, y: 7.1 });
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
        const state = request('alpha', 'fire', {}, -Math.PI / 2);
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
