'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const Fleet = require('../fleet.cjs');
const { shotBlocked } = require('../building-geometry.cjs');
const sites = require('../dist/neighborhood-transport.js');

function ride(type, surface, conditions = {}) {
  const site = { type, id: 'shared', name: 'Test', x: 200, y: 200, angle: 0 };
  const element = () => ({ append() {}, addEventListener() {}, setAttribute() {} });
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../dist/world-actors.js'), 'utf8'), {
    window, document: { createElement: element, querySelector: element },
  });
  let keys = ['up'];
  const actors = window.WorldActors.create({
    district: { width: 1000, height: 1000, spawn: { x: 12, y: 12, angle: 0 } },
    blocked: () => false, onNotice() {}, action: (name) => keys.includes(name), surfaceAt: () => surface,
    weather: () => conditions,
  });
  actors.setFleet([site]);
  assert(actors.mountShared(site.id));
  for (let i = 0; i < 540; i++) actors.update(1 / 60);
  const speed = actors.active.speed;
  const initialY = actors.active.y;
  keys = ['up', 'right'];
  for (let i = 0; i < 30; i++) actors.update(1 / 60);
  assert(actors.active.y > initialY);
  keys = ['brake'];
  for (let i = 0; i < 720; i++) actors.update(1 / 60);
  assert.equal(actors.active.speed, 0);
  const pedestrian = {};
  assert(actors.exit(pedestrian));
  assert(Number.isFinite(pedestrian.x));
  assert.equal(actors.active, null);
  return speed;
}

test('motorcycles steer, brake, and dismount, with distinct road and dirt speeds', () => {
  const scooter = ride('scooter', 'asphalt');
  const enduro = ride('motorcycle', 'asphalt');
  assert(enduro > scooter);
  assert(ride('motorcycle', 'dirt') / enduro > ride('scooter', 'dirt') / scooter);
  assert(ride('scooter', 'asphalt', { snow: 1 }) < scooter);
});

test('natural sites cover cities and villages and share unique, unobstructed positions', () => {
  const fleet = new Fleet();
  assert.equal(new Set(fleet.sites.map(({ id }) => id)).size, fleet.sites.length);
  assert(sites.some(({ type, name }) => type === 'scooter' && name.startsWith('Йошкар-Ола')));
  assert(sites.some(({ type, name }) => type === 'scooter' && name.startsWith('Козьмодемьянск')));
  assert(sites.some(({ type, context }) => type === 'car' && context === 'parking'));
  assert(sites.some(({ type, context }) => type === 'bicycle' && context === 'village'));
  for (const site of sites) {
    assert(fleet.inWorld(site));
    assert.equal(shotBlocked(site.x, site.y, 0, 0), null, site.id);
  }
});

test('local stock serves separated players inside an old regional cell and expires when abandoned', () => {
  const points = [100, 3500].map((x, index) => ({ id: `scooter-${index}`, x, y: 200, type: 'scooter', angle: 0 }));
  const fleet = new Fleet({ sites: points, idleMs: 2000 });
  const players = new Map(points.map(({ x, y, angle }, index) => [index, { x: x + 3, y, angle }]));
  fleet.tick(players, 0);
  assert.equal(fleet.snapshot().vehicles.length, 2);
  fleet.tick(players, 1000);
  assert.equal(fleet.snapshot().vehicles.length, 2);
  fleet.tick(new Map(), 3000);
  assert.equal(fleet.snapshot().vehicles.length, 0);
  fleet.tick(new Map(), 6000);
  assert.equal(fleet.cooldown.size, 0);
});
