'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const Fleet = require('../fleet.cjs');
const sites = require('../dist/water-transport.js');
const riverSites = require('../dist/river-transport.js');
const { isWater: mappedWater } = require('../scripts/build-water-sites.cjs');
const { water, frozenAt } = require('../world-geography.cjs');
const { strength } = require('../dist/water-ice.js');
const Survival = require('../survival.cjs');
const { containsBuilding } = require('../dist/geography.js');

test('sustained cold freezes water, one cold hour does not and accumulated heat thaws it', () => {
  const now = Math.floor(Date.UTC(2026, 11, 28, 10) / 1000);
  const last = Array.from({ length: 288 }, (_, index) => now - (288 - index) * 3600);
  const sample = (temperature_2m, time = last) => strength({ time, temperature_2m }, now);
  assert.equal(sample(last.map((_, i) => i === 287 ? -12 : 3)), 0.011);
  assert.equal(sample(last.map(() => -6)), 1);
  assert.equal(sample(last.map((_, i) => i < 210 ? -6 : 12)), 0);
  assert.equal(sample(last.map(() => -6), last.map((hour, i) => i < 285 ? hour : hour + 3600)), 0);
});

test('a mapped pond allows survivors on firm ice and thaw returns them to shore', () => {
  const shore = { x: 59468, y: 112592.6 };
  const pond = { x: 59488, y: 112592.6 };
  let weather = { waterFreeze: 0.52, temperature: -6 };
  const service = new Survival(() => ({ weather }));
  const time = 60000;
  assert(service.sync('skater', { survivalCommand: { id: 'join', action: 'join', spawn: shore } }, time, true));
  const room = service.membership.get('skater');
  const member = room.members.get('skater');
  assert.equal(frozenAt(pond.x, pond.y, { waterFreeze: 0.3 }), 1);
  assert.equal(frozenAt(pond.x, pond.y, weather), 2);
  assert.equal(frozenAt(pond.x, pond.y, { waterFreeze: 1 }), 3);
  assert(sites.every(({ x, y }) => frozenAt(x, y, { waterFreeze: 1 }) === 0), 'main mapped launches remain liquid');
  assert(room.area.dry(member.x, member.y));
  service.tick(time + 33);
  for (let n = 0; n < 50; n++) Survival.walk(member, 0.4, 0, room.closed, room.area, weather);
  assert(member.x > 59480 && !room.area.dry(member.x, member.y));
  weather = { waterFreeze: 0, temperature: 5 };
  service.tick(time + 66);
  assert(room.area.dry(member.x, member.y));
  assert.equal(member.x, shore.x);
});

test('indexed water agrees with source contours at riverbanks and islands', () => {
  const largest = water.slice().sort((a, b) => b.rings[0].length - a.rings[0].length).slice(0, 5);
  assert(largest.some(({ rings }) => rings.length > 1));
  for (const { rings } of largest) {
    for (const ring of rings.slice(0, 4)) {
      for (let i = 0; i < ring.length; i += Math.ceil(ring.length / 8)) {
        const [x, y] = ring[i];
        for (const offset of [-0.4, 0, 0.4]) {
          const px = x + offset, py = y + offset;
          const expected = water.some(({ bounds: b, rings: polygon }) => px >= b.left && px <= b.right &&
            py >= b.top && py <= b.bottom && containsBuilding(polygon, px, py));
          assert.equal(mappedWater(px, py), expected, `${px}, ${py}`);
        }
      }
    }
  }
});

function waterSession(type = 'jetski') {
  const window = { WaterTransportSites: [{ id: 'dock', name: 'Dock', type, x: 50, y: 54, angle: Math.PI / 2, shoreX: 50, shoreY: 48.5 }] };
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

test('motorboats and kayaks stay afloat, run at distinct speeds and require a reachable shore to exit', () => {
  const speeds = [];
  for (const type of ['motorboat', 'kayak']) {
    const { actors, pedestrian, step } = waterSession(type);
    const craft = actors.active;
    step(240, 'up');
    speeds.push(craft.speed);
    assert(craft.y > 62);
    step(180, 'brake');
    assert.equal(actors.exit(pedestrian), false);
    step(1500, 'down');
    assert(craft.y >= 51.5 && craft.y < 52);
    step(90, 'brake');
    assert(actors.exit(pedestrian));
    assert(pedestrian.y < 50);
  }
  assert(speeds[0] > speeds[1]);
});

test('mapped river launches are reachable, and boats are replenished after a disconnect offshore', () => {
  assert(riverSites.some((site) => site.type === 'kayak'));
  assert(riverSites.some((site) => site.type === 'motorboat'));
  assert(riverSites.every((site) => site.source && mappedWater(site.x, site.y) &&
    !mappedWater(site.shoreX, site.shoreY) && Math.hypot(site.x - site.shoreX, site.y - site.shoreY) < 8));
  for (const type of ['motorboat', 'kayak']) {
    const site = riverSites.find((site) => site.type === type);
    const fleet = new Fleet({ sites: [site] });
    const player = { x: site.shoreX, y: site.shoreY, angle: site.angle, mode: 'foot', health: 3 };
    const visitors = new Map([['watcher', player]]);
    fleet.tick(visitors, 0);
    const [craft] = fleet.snapshot().vehicles;
    fleet.sync('captain', { ...player }, { vehicleCommand: { id: 'claim', action: 'claim', vehicleId: craft.id } }, player, 50);
    assert.equal(fleet.snapshot('captain').vehicleAck.status, 'claimed');
    const underway = { ...player, x: site.x + 20 * Math.cos(site.angle), y: site.y + 20 * Math.sin(site.angle),
      mode: 'transport', altitude: 0 };
    fleet.sync('captain', underway, { vehicleId: craft.id }, player, 100);
    fleet.disconnect('captain', 200);
    assert.equal(fleet.snapshot().vehicles.length, 0);
    fleet.tick(visitors, 3000);
    const [replacement] = fleet.snapshot().vehicles;
    assert.notEqual(replacement.id, craft.id);
    assert.equal(replacement.siteId, site.id);
  }
});
