'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Fleet = require('../fleet.cjs');
const NpcTransport = require('../npc-transport.cjs');
const { isWater } = require('../world-geography.cjs');
const { shotBlocked } = require('../building-geometry.cjs');
const { advance } = require('../route-motion.cjs');

test('NPC aircraft use real landing sites and skis require snow', () => {
  const fleet = new Fleet({ exitClear: ({ x, y }) => !isWater(x, y) && shotBlocked(x, y, 0, 0) === null });
  let snow = 0;
  const npc = new NpcTransport(fleet, () => ({ snowVisual: snow }));
  for (const type of ['plane', 'helicopter']) {
    const site = fleet.sitesByType.get(type).find((entry) => require('../npc-flight.cjs').flightRoute(fleet, entry));
    assert(site, type);
    const vehicle = fleet.spawn(site, 0);
    npc.outing(vehicle, 0);
    const run = npc.outings.get(vehicle.id);
    assert(run?.flight);
    assert.equal(run.points.at(-1).altitude, 0);
    let now = 10000;
    for (; now < 50000 && vehicle.altitude < 2; now += 100) advance(vehicle, run, now, 0.1, []);
    assert(vehicle.altitude >= 2);
    for (; now < 900000 && !run.done; now += 100) advance(vehicle, run, now, 0.1, []);
    assert(run.done);
    assert.equal(vehicle.altitude, 0);
    assert.equal(vehicle.speed, 0);
    npc.outings.delete(vehicle.id);
    fleet.vehicles.delete(vehicle.id);
  }
  const ski = fleet.sitesByType.get('skis').some((site) => {
    const vehicle = fleet.spawn(site, 0);
    snow = 0;
    npc.outing(vehicle, 0);
    assert.equal(npc.outings.has(vehicle.id), false);
    snow = 0.5;
    npc.outing(vehicle, 0);
    return npc.outings.has(vehicle.id);
  });
  assert(ski);
});

test('NPC interaction reuses mapped specialty vehicles and checks range, timing and competing requests', () => {
  const mapped = [...require('../dist/neighborhood-transport.js'), ...require('../dist/utility-transport.js'),
    ...require('../dist/river-transport.js')];
  const types = ['bicycle', 'scooter', 'motorcycle', 'van', 'tractor', 'motorboat', 'kayak'];
  const sites = types.map((type) => mapped.find((site) => site.type === type));
  const fleet = new Fleet({ sites, exitClear: (point) => !isWater(point.x, point.y) });
  const npc = new NpcTransport(fleet);
  fleet.npc = npc;
  const poseAt = (site) => ({ x: site.shoreX ?? site.x + 3, y: site.shoreY ?? site.y, angle: site.angle, mode: 'foot', health: 3 });
  const players = new Map([['a', poseAt(sites[0])]]);
  const attack = (id, vehicle, who, now, previous = who) => fleet.sync(id, { ...who }, {
    vehicleCommand: { id: `take-${now}-${id}`, action: 'takeover', vehicleId: vehicle.id },
  }, previous, now);

  for (const [index, site] of sites.entries()) {
    const now = index * 10000 + 100;
    const who = poseAt(site);
    players.set('a', who);
    fleet.spawn(site, now);
    const vehicle = [...fleet.vehicles.values()].find((v) => v.siteId === site.id);
    // A lone player vehicle remains available. An explicitly staffed vehicle is still usable.
    npc.update(players, now + 5000);
    assert.equal(vehicle.npcDriver, undefined, site.type);
    npc.attach(vehicle);
    const previousDriver = vehicle.npcDriver;
    attack('b', vehicle, { ...who, x: who.x + 100 }, now + 5001);
    assert.equal(fleet.replies.get('b').status, 'unavailable');
    const defensive = site.type === 'van' || site.type === 'tractor' || site.type === 'motorboat';
    if (defensive) {
      attack('a', vehicle, who, now + 5001);
      assert.equal(fleet.replies.get('a').status, 'resisted');
      assert.equal(vehicle.driver, previousDriver);
    }
    attack('a', vehicle, who, now + 5002);
    assert.equal(fleet.replies.get('a').status, 'pending');
    attack('b', vehicle, who, now + 5003);
    assert.equal(fleet.replies.get('b').status, 'unavailable');
    npc.resolve(now + 5300, players);
    assert.equal(vehicle.driver, previousDriver);
    npc.resolve(now + 6400, players);
    assert.equal(vehicle.driver, 'a');
    assert.equal(fleet.replies.get('a').status, 'claimed');
    const protest = npc.snapshot(who).find(({ id }) => id === previousDriver);
    assert.equal(protest.phase, 'protest');
    npc.react(now + 8100, 0.12);
    assert.equal(npc.snapshot(who).find(({ id }) => id === previousDriver).phase, 'flee');
    npc.react(now + 11500, 0.12);
    if (defensive) {
      assert.equal(npc.snapshot(who).find(({ id }) => id === previousDriver).phase, 'reported');
    }
    fleet.disconnect('a', now + 12000);
    fleet.vehicles.delete(vehicle.id);
  }
});

test('working vehicles follow checked road or water routes and publish the same motion to both observers', () => {
  const clear = (p) => !isWater(p.x, p.y) && shotBlocked(p.x, p.y, 0, 0) === null;
  const fleet = new Fleet({ exitClear: clear });
  const npc = new NpcTransport(fleet);
  for (const type of ['van', 'tractor', 'motorboat', 'kayak']) {
    let route, vehicle, origin;
    for (const site of fleet.sitesByType.get(type).slice(0, 15)) {
      fleet.spawn(site, 1);
      vehicle = [...fleet.vehicles.values()].at(-1);
      npc.attach(vehicle);
      npc.outing(vehicle, 1);
      route = npc.outings.get(vehicle.id);
      if (route) { origin = site; break; }
    }
    assert(route, type);
    const water = type === 'motorboat' || type === 'kayak';
    for (let time = 11000; time <= 26000; time += 100) {
      advance(vehicle, route, time, 0.1, []);
      assert(water ? isWater(vehicle.x, vehicle.y) : clear(vehicle), type);
    }
    assert(Math.hypot(vehicle.x - origin.x, vehicle.y - origin.y) > 10, type);
    const visible = (id) => fleet.snapshot(id, origin).vehicles.find((v) => v.id === vehicle.id);
    assert.deepEqual(visible('a'), visible('b'));
  }
});

test('an abandoned takeover attempt leaves the NPC in control', () => {
  const site = { id: 'local-bike', type: 'bicycle', name: 'Test', x: 300, y: 300, angle: 0 };
  const fleet = new Fleet({ sites: [site] });
  const npc = new NpcTransport(fleet);
  fleet.npc = npc;
  const player = { x: 302, y: 300, angle: 0, mode: 'foot', health: 3 };
  fleet.spawn(site, 100);
  const [vehicle] = fleet.vehicles.values();
  npc.attach(vehicle);
  fleet.sync('a', { ...player }, { vehicleCommand: { id: 'start', action: 'takeover', vehicleId: vehicle.id } }, player, 800);
  assert.equal(fleet.replies.get('a').status, 'pending');
  const drivers = new Map([['a', { ...player, x: 409 }]]);
  npc.resolve(1500, drivers);
  assert.equal(vehicle.driver, vehicle.npcDriver);
  assert.equal(fleet.replies.get('a').status, 'unavailable');
  assert.equal(npc.snapshot(player).length, 0);
});
