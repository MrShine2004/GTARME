'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const Fleet = require('../fleet.cjs');

function ride(type, surface) {
  const window = { WorldActorSites: [{ type, id: 'bike', name: 'Park', x: 100, y: 100, angle: 0 }] };
  const element = () => ({ append() {}, addEventListener() {}, setAttribute() {} });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/world-actors.js'), 'utf8'), {
    window, document: { createElement: element, querySelector: element },
  });
  let key = 'up';
  const actors = window.WorldActors.create({
    district: { width: 1000, height: 1000, spawn: { x: 12, y: 12, angle: 0 } },
    blocked: () => false, onNotice() {}, action: (name) => name === key, surfaceAt: () => surface,
  });
  assert(actors.interact({ x: 99, y: 100 }));
  for (let i = 0; i < 300; i++) actors.update(1 / 60);
  const speed = actors.active.speed;
  key = 'down';
  for (let i = 0; i < 150; i++) actors.update(1 / 60);
  assert.equal(actors.active.speed, 0);
  return speed;
}

test('mountain bikes keep more speed on dirt while city bicycles are faster on asphalt', () => {
  assert(ride('mountainbike', 'dirt') > ride('bicycle', 'dirt'));
  assert(ride('bicycle', 'asphalt') > ride('mountainbike', 'asphalt'));
});

test('the fleet makes a mapped park mountain bike available to a nearby player', () => {
  const fleet = new Fleet();
  const mountain = fleet.sites.filter((site) => site.type === 'mountainbike');
  assert.equal(mountain.length, 13);
  const site = mountain[0];
  fleet.tick(new Map([['player', { x: site.x + 4, y: site.y, angle: 0 }]]), 0);
  const vehicle = fleet.snapshot().vehicles.find(({ siteId }) => siteId === site.id);
  assert.equal(vehicle.type, 'mountainbike');
  assert.equal(vehicle.driver, null);
});
