'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../dist/world-actors.js'), 'utf8');

function skiSession({ blocked = () => false, snow = 1, surface = 'grass' } = {}) {
  const element = () => ({ append() {}, addEventListener() {}, setAttribute() {} });
  const input = new Set();
  const notices = [];
  const site = { type: 'skis', id: 'test-skis', name: 'Test piste', x: 50, y: 50, angle: 0 };
  const { window } = vm.runInNewContext(`${source}\n({window});`, {
    window: { WorldActorSites: [site] },
    document: { createElement: element, querySelector: element },
  });
  const actors = window.WorldActors.create({
    district: { width: 100, height: 100, spawn: { x: 10, y: 10, angle: 0 } },
    action: (name) => input.has(name), blocked, onNotice: (notice) => notices.push(notice),
    surfaceAt: () => surface, weather: () => ({ snow }),
  });
  assert(actors.interact(site));
  return {
    actors, skier: actors.active, notices,
    step(frames, ...actions) {
      input.clear();
      for (const action of actions) input.add(action);
      for (let i = 0; i < frames; i++) actors.update(1 / 60);
    },
  };
}

test('skis pivot when stationary, reverse and glide when the push ends', () => {
  const { skier, step } = skiSession();
  step(24, 'right');
  assert(skier.angle > 0.4);
  assert.equal(skier.x, 50);
  assert.equal(skier.y, 50);
  step(60, 'down');
  const beforeCoast = skier.speed;
  assert(beforeCoast < -1);
  assert(skier.x < 50 && skier.y < 50);
  step(15);
  assert(skier.speed < -0.5 && skier.speed > beforeCoast);
  step(100, 'brake');
  assert.equal(skier.speed, 0);
});

test('skis can back away from a wall and recover on clear ground', () => {
  const { actors, skier, step, notices } = skiSession({ blocked: (x) => x >= 54 });
  step(180, 'up');
  assert(skier.x > 53.5 && skier.x < 54);
  assert(skier.speed < 0.3);
  const atWall = skier.x;
  step(60, 'down');
  assert(skier.x < atWall - 0.5);
  step(180, 'up');
  assert(actors.recoverSkis());
  assert(skier.x < 53 && skier.speed === 0);
  assert.match(notices.at(-1), /свободный участок/);
  step(24, 'left');
  step(60, 'down');
  assert(skier.speed < 0);
});

test('skis glide faster on snow than on bare asphalt', () => {
  const snow = skiSession();
  const asphalt = skiSession({ snow: 0, surface: 'asphalt' });
  snow.step(140, 'up');
  asphalt.step(140, 'up');
  assert(snow.skier.speed > asphalt.skier.speed * 2);
});

test('a tracked ski site follows server availability when stocked and occupied', () => {
  const { actors } = skiSession();
  actors.travel();
  actors.setFleet([]);
  const origin = { x: 49, y: 49 };
  assert.equal(actors.markTransport('skis', origin).available, false);
  const free = { id: 'network-skis', siteId: 'test-skis', type: 'skis', x: 50, y: 51, angle: 0, driver: null };
  actors.setFleet([free]);
  assert.equal(actors.markedTransport.site.id, free.id);
  assert.equal(actors.markedTransport.available, true);
  actors.setFleet([{ ...free, driver: 'friend' }]);
  assert.equal(actors.markedTransport.site.id, 'test-skis');
  assert.equal(actors.markedTransport.available, false);
});
