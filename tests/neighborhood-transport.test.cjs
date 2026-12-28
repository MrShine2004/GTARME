'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const Fleet = require('../fleet.cjs');
const { shotBlocked } = require('../building-geometry.cjs');
const sites = require('../dist/neighborhood-transport.js');
const utilitySites = require('../dist/utility-transport.js');
const { WinterTransport } = require('../dist/winter-transport.js');

function mount(type, surface, conditions = {}, blocked = () => false) {
  const site = { type, id: 'shared', name: 'Test', x: 200, y: 200, angle: 0 };
  const element = () => ({ append() {}, addEventListener() {}, setAttribute() {} });
  const window = { WinterTransport, DrivePhysics: require('../dist/driving-physics.js') };
  vm.runInNewContext(fs.readFileSync(require.resolve('../dist/world-actors.js'), 'utf8'), {
    window, document: { createElement: element, querySelector: element },
  });
  let keys = [];
  const actors = window.WorldActors.create({
    district: { width: 1000, height: 1000, spawn: { x: 12, y: 12, angle: 0 } },
    blocked, onNotice() {}, action: (name) => keys.includes(name), surfaceAt: () => surface,
    weather: () => conditions, snowDepthAt: () => conditions.snowDepth || 0,
  });
  actors.setFleet([site]);
  assert(actors.mountShared(site.id));
  return { actors, drive(seconds, ...pressed) {
    keys = pressed;
    for (let i = 0; i < seconds * 60; i++) actors.update(1 / 60);
  } };
}

function ride(type, surface, conditions) {
  const { actors, drive } = mount(type, surface, conditions);
  drive(9, 'up');
  const speed = actors.active.speed;
  const initialY = actors.active.y;
  drive(0.5, 'up', 'right');
  assert(actors.active.y > initialY);
  drive(12, 'brake');
  assert.equal(actors.active.speed, 0);
  const pedestrian = {};
  assert(actors.exit(pedestrian));
  assert(Number.isFinite(pedestrian.x));
  assert.equal(actors.active, null);
  return speed;
}

test('a van coasts without power, can brake and needs a restart to reverse', () => {
  const { actors, drive } = mount('van','asphalt');
  drive(4,'up');
  const speed = actors.active.speed;
  actors.active.engineOff = true;
  drive(1,'up');
  assert(actors.active.speed > 0 && actors.active.speed < speed);
  drive(3,'down');
  assert.equal(actors.active.speed,0);
  actors.active.engineOff = false;
  drive(1,'down');
  assert(actors.active.speed < 0);
});

test('motorcycles steer, brake, and dismount, with distinct road and dirt speeds', () => {
  const scooter = ride('scooter', 'asphalt');
  const enduro = ride('motorcycle', 'asphalt');
  assert(enduro > scooter);
  assert(ride('motorcycle', 'dirt') / enduro > ride('scooter', 'dirt') / scooter);
  assert(ride('scooter', 'asphalt', { snow: 1 }) < scooter);
});

test('utility vehicles have terrain-specific handling and can back away from a wall', () => {
  const roadVan = ride('van', 'asphalt');
  const roadTractor = ride('tractor', 'asphalt');
  assert(roadVan > roadTractor);
  assert(ride('tractor', 'dirt') / roadTractor > ride('van', 'dirt') / roadVan);
  for (const type of ['van', 'tractor']) {
    const { actors, drive } = mount(type, 'gravel', {}, (x) => x >= 215);
    drive(10, 'up');
    assert.equal(actors.active.speed, 0);
    assert(actors.active.x < 213);
    const stop = actors.active.x;
    drive(2, 'down');
    assert(actors.active.speed < 0);
    assert(actors.active.x < stop - 1);
    drive(3, 'brake');
    assert(actors.exit({}));
  }
});

test('snowmobile reaches trail speed and tracked carrier keeps traction in deep snow', () => {
  const trail = { snow: 0.9, snowDepth: 0.16 };
  const deep = { snow: 0.9, snowDepth: 0.85 };
  assert(ride('snowmobile', 'grass', trail) > ride('snowmobile', 'asphalt', {}) * 2);
  assert(ride('snowcat', 'grass', deep) > ride('tractor', 'grass', deep) * 1.8);
  for (const type of Object.keys(WinterTransport.types)) {
    const { actors, drive } = mount(type, 'grass', deep, x => x >= 220);
    drive(6, 'up');
    const stop = actors.active.x;
    assert.equal(actors.active.speed, 0);
    drive(2, 'down');
    assert(actors.active.x < stop - 1);
    assert(actors.active.speed < 0);
    drive(3, 'brake');
    assert(actors.exit({}));
  }
});

test('aircraft does not stop midair and lands onto a forward ground roll', () => {
  const { actors, drive } = mount('plane', 'asphalt');
  drive(6, 'up');
  const start = actors.active.x;
  assert(actors.active.altitude > 20);
  drive(3, 'down');
  assert(actors.active.altitude > 1);
  assert(actors.active.speed >= 19);
  assert(actors.active.x > start + 45);
  for (let frame = 0; frame < 6 * 60 && actors.active.altitude; frame++) drive(1 / 60, 'down');
  assert.equal(actors.active.altitude, 0);
  assert(actors.active.speed > 17);
  const landed = actors.active.x;
  drive(1, 'brake');
  assert(actors.active.x > landed);
  drive(4, 'brake');
  assert.equal(actors.active.speed, 0);
});

test('natural sites cover cities and villages and share unique, unobstructed positions', () => {
  const fleet = new Fleet();
  assert.equal(new Set(fleet.sites.map(({ id }) => id)).size, fleet.sites.length);
  assert(sites.some(({ type, name }) => type === 'scooter' && name.startsWith('Йошкар-Ола')));
  assert(sites.some(({ type, name }) => type === 'scooter' && name.startsWith('Козьмодемьянск')));
  assert(sites.some(({ type, context }) => type === 'car' && context === 'parking'));
  assert(sites.some(({ type, context }) => type === 'bicycle' && context === 'village'));
  assert(utilitySites.some(({ type, context }) => type === 'van' && context === 'industrial'));
  assert(utilitySites.some(({ type, context }) => type === 'tractor' && context === 'farmyard'));
  assert(utilitySites.some(({ type, context }) => type === 'tractor' && context === 'farmland'));
  for (const site of [...sites, ...utilitySites]) {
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
