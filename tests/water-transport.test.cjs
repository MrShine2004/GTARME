'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const Fleet = require('../fleet.cjs');
const sites = require('../dist/water-transport.js');

function waterSession() {
  const window = { WaterTransportSites: [{ id: 'dock', name: 'Dock', type: 'jetski', x: 50, y: 54, angle: Math.PI / 2, shoreX: 50, shoreY: 48.5 }] };
  const element = () => ({ append() {}, addEventListener() {}, setAttribute() {} });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/world-actors.js'), 'utf8'), {
    window, document: { createElement: element, querySelector: element },
  });
  const input = new Set();
  const isWater = (x, y) => y >= 50;
  const actors = window.WorldActors.create({
    district: { width: 100, height: 100, spawn: { x: 12, y: 10, angle: 0 } },
    blocked: isWater, isWater, onNotice() {}, action: (name) => input.has(name),
  });
  const pedestrian = { x: 50, y: 48.5, angle: 0 };
  assert(actors.interact(pedestrian));
  function step(frames, ...keys) {
    input.clear();
    keys.forEach((key) => input.add(key));
    for (let i = 0; i < frames; i++) actors.update(1 / 60);
  }
  return { actors, pedestrian, step };
}

test('the jet ski can launch from shore, cannot be left offshore, and reverses to a dry exit', () => {
  const { actors, pedestrian, step } = waterSession();
  const craft = actors.active;
  step(160, 'up');
  assert(craft.y > 62);
  step(180, 'brake');
  assert.equal(actors.exit(pedestrian), false);
  step(600, 'down');
  assert(craft.y >= 50.62 && craft.y < 51);
  step(50, 'brake');
  assert(actors.exit(pedestrian));
  assert(pedestrian.y < 50);
});

test('a shore-side player can claim a shared jet ski and return it for respawn', () => {
  assert.equal(sites.length, 8);
  const [site] = sites;
  const fleet = new Fleet();
  const player = { x: site.shoreX, y: site.shoreY, angle: site.angle, mode: 'foot', health: 3 };
  fleet.tick(new Map([['driver', player]]), 0);
  const craft = fleet.snapshot().vehicles.find((vehicle) => vehicle.siteId === site.id);
  assert(craft);
  assert.equal(craft.shoreX, player.x);
  const claim = { vehicleCommand: { id: 'claim', action: 'claim', vehicleId: craft.id } };
  fleet.sync('driver', { ...player }, claim, player, 50, false);
  fleet.sync('other', { ...player }, claim, player, 60, false);
  assert.equal(fleet.snapshot('other').vehicleAck.status, 'unavailable');
  assert.equal(fleet.snapshot('driver').vehicleAck.status, 'claimed');
  fleet.sync('driver', { ...player }, { vehicleCommand: { id: 'return', action: 'return', vehicleId: craft.id } }, player, 80, false);
  assert(!fleet.snapshot().vehicles.some((vehicle) => vehicle.id === craft.id));
});
