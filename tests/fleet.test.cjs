'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Fleet = require('../fleet.cjs');
const { sites } = require('../fleet-sites.json');

test('all 81 existing transport sites are present and valid alongside public car sites', () => {
  const fleet = new Fleet();
  assert.equal(sites.filter(({ type }) => type !== 'car').length, 81);
  assert.equal(sites.filter(({ type }) => type === 'car').length, 32);
  assert.equal(new Set(sites.map(({ id }) => id)).size, sites.length);
  assert(sites.every((site) => fleet.inWorld(site)));
});

test('restocking follows regional demand and separates aircraft', () => {
  const fleet = new Fleet({ sites: [
    { id: 'a', type: 'plane', x: 950, y: 1000, angle: 0 },
    { id: 'too-close', type: 'plane', x: 980, y: 1000, angle: 0 },
    { id: 'b', type: 'plane', x: 1500, y: 1000, angle: 0 },
    { id: 'far', type: 'plane', x: 45000, y: 1000, angle: 0 },
  ] });
  const players = new Map([['a', { x: 1000, y: 1000, angle: 0 }]]);
  fleet.tick(players, 0);
  assert.deepEqual(fleet.snapshot().vehicles.map((vehicle) => vehicle.siteId), ['too-close', 'b']);
  for (let i = 0; i < 4; i++) players.set(`p${i}`, { x: 1000, y: 1000, angle: 0 });
  fleet.tick(players, 1000);
  assert.deepEqual(fleet.snapshot().vehicles.map((vehicle) => vehicle.siteId), ['too-close', 'b']);
  players.set('distant', { x: 45500, y: 1000, angle: 0 });
  fleet.tick(players, 2000);
  assert(fleet.snapshot().vehicles.some((vehicle) => vehicle.siteId === 'far'));
});

test('a mapped parking cluster stocks more than two cars without overlapping placements', () => {
  const sites = Array.from({ length: 8 }, (_, index) => ({ id: String(index), type: 'car', x: 1000 + index * 13, y: 1000, angle: 0 }));
  const fleet = new Fleet({ sites });
  fleet.tick(new Map([['one', { x: 1000, y: 985, angle: 0 }]]), 0);
  const vehicles = fleet.snapshot().vehicles;
  assert.equal(vehicles.length, 8);
  assert.equal(new Set(vehicles.map(({ siteId }) => siteId)).size, vehicles.length);
});

test('occupied boats and abandoned boats away from berths do not prevent local replenishment', () => {
  const sites = [1000, 1040, 1080].map((x) => ({ id: String(x), type: 'motorboat', x, y: 1000,
    angle: 0, shoreX: x, shoreY: 995 }));
  const fleet = new Fleet({ sites });
  const players = new Map([['one', { x: 1000, y: 995, angle: 0 }]]);
  fleet.tick(players, 0);
  const [npcBoat, playerBoat] = [...fleet.vehicles.values()];
  assert(npcBoat && playerBoat && npcBoat.siteId !== playerBoat.siteId);
  Object.assign(npcBoat, { x: 1140, driver: 'npc' });
  Object.assign(playerBoat, { x: 1210, driver: 'one' });
  fleet.tick(players, 1000);
  const free = [...fleet.vehicles.values()].filter((vehicle) => fleet.availableAtSite(vehicle));
  assert.equal(free.length, 3);
  assert(free.some(({ siteId }) => siteId === '1080'));
  assert.equal(npcBoat.driver, 'npc');
  assert.equal(playerBoat.driver, 'one');
  free[0].y += 18;
  fleet.tick(players, 2000);
  assert.equal([...fleet.vehicles.values()].filter((vehicle) => fleet.availableAtSite(vehicle)).length, 3);
});

test('an occupied aircraft survives cleanup and is replaced after a disconnect in flight', () => {
  const site = { id: 'airport', type: 'plane', x: 1000, y: 1000, angle: 0 };
  const fleet = new Fleet({ sites: [site], idleMs: 2000 });
  const foot = { x: 1004, y: 1000, angle: 0, mode: 'foot', health: 3 };
  const players = new Map([['one', foot]]);
  fleet.tick(players, 0);
  const [first] = fleet.snapshot().vehicles;
  fleet.sync('one', { ...foot }, { vehicleCommand: { id: 'claim', action: 'claim', vehicleId: first.id } }, foot, 100, false);
  fleet.sync('one', { ...foot, mode: 'transport', altitude: 50, x: 5000 }, { vehicleId: first.id }, foot, 200, false);
  fleet.tick(players, 3000);
  assert.equal(fleet.snapshot().vehicles.find((v) => v.id === first.id)?.driver, 'one');
  fleet.disconnect('one', 3100);
  assert(!fleet.snapshot().vehicles.some((v) => v.id === first.id));
  fleet.tick(players, 6000);
  assert(fleet.snapshot().vehicles.some((v) => v.id !== first.id && v.siteId === site.id && v.altitude === 0 && v.driver === null));
  players.clear();
  fleet.tick(players, 9000);
  assert.deepEqual(fleet.snapshot().vehicles, []);
});

test('an absent owner does not grant a passenger the steering wheel of a private car', () => {
  const fleet = new Fleet({ sites: [] });
  const driver = { x: 100, y: 100, angle: 0, mode: 'car', model: 'vaz', health: 3 };
  const foot = { ...driver, x: 103, mode: 'foot' };
  fleet.sync('owner', { ...driver }, {}, null, 100);
  const vehicle = fleet.snapshot('owner').vehicles.find(({ owner }) => owner === 'owner');
  function send(id, action, player, options = {}) {
    fleet.sync('guest', { ...player }, { vehicleId: id === 'board' ? null : vehicle.id,
      vehicleCommand: { id, action, vehicleId: vehicle.id, ...options } }, foot, 200);
    return fleet.snapshot('guest').vehicleAck.status;
  }
  assert.equal(send('board', 'board', foot, { seat: 1 }), 'boarded');
  fleet.disconnect('owner', 300);
  const riding = { ...foot, mode: 'passenger' };
  assert.equal(fleet.present('guest', riding).vehicleId, vehicle.id);
  assert.equal(send('take', 'take-wheel', riding), 'unavailable');
  assert.equal(send('leave', 'release', riding, { exit: { x: 100, y: 103.2, angle: 0 } }), 'released');
  fleet.tick(new Map(), 1000);
  assert(!fleet.snapshot('guest').vehicles.some(({ id }) => id === vehicle.id));
});

test('a nearby vehicle snapshot keeps the driver and passenger attached to their ride', () => {
  const fleet = new Fleet({ sites: [] });
  const driver = { x: 100, y: 100, angle: 0, mode: 'car', model: 'vaz', health: 3 };
  const foot = { ...driver, x: 103, mode: 'foot' };
  fleet.sync('owner', { ...driver }, {}, null, 100);
  const [vehicle] = fleet.snapshot('owner').vehicles;
  fleet.sync('guest', { ...foot }, { vehicleCommand: {
    id: 'board', action: 'board', vehicleId: vehicle.id, seat: 1,
  } }, foot, 200);
  const far = { x: 250, y: 100 };
  assert.deepEqual(fleet.snapshot('other', far, 100).vehicles, []);
  assert(fleet.snapshot('other', far).vehicles.some(({ id }) => id === vehicle.id));
  for (const rider of ['owner', 'guest']) {
    const ride = fleet.snapshot(rider, far, 100).vehicles.find(({ id }) => id === vehicle.id);
    assert.deepEqual(ride?.seats.slice(0, 2), ['owner', 'guest']);
  }
  fleet.sync('owner', { ...driver, headlightsOff: true, engineOff: true }, {}, driver, 300);
  assert.equal(fleet.present('owner', driver).engineOff, true);
  assert.equal(fleet.present('guest', foot).engineOff, true);
  assert.equal(fleet.present('owner', driver).headlightsOff, true);
  assert.equal(fleet.present('guest', foot).headlightsOff, true);
  assert.equal(fleet.snapshot('other').vehicles.find(({ id }) => id === vehicle.id).headlightsOff, true);
  fleet.sync('owner', { ...driver, headlightsOff: false }, {}, driver, 400);
  assert.equal(fleet.present('guest', foot).headlightsOff, false);
});

test('a driven shared car stops before another occupied car even if a packet crosses it', () => {
  const sites = [100, 112].map((x, index) => ({ id: `shared-${index}`, x, y: 100, angle: 0, type: 'car' }));
  const fleet = new Fleet({ sites });
  const [moving, blocking] = sites.map((site) => fleet.spawn(site, 0));
  [moving, blocking].forEach((vehicle, index) => {
    const foot = { x: vehicle.x, y: vehicle.y + 1.2, angle: 0, mode: 'foot', health: 3,
      model: 'vaz2107', carX: vehicle.x, carY: 115, carAngle: 0 };
    const id = `driver-${index}`;
    fleet.sync(id, { ...foot }, { vehicleCommand: { id: `claim-${index}`, action: 'claim', vehicleId: vehicle.id } }, foot, 100, false);
    assert.equal(fleet.snapshot(id).vehicleAck.status, 'claimed');
  });

  const packet = { x: 122, y: 100, angle: 0, mode: 'car', health: 3 };
  fleet.sync('driver-0', packet, { vehicleId: moving.id }, packet, 950, false);
  assert(moving.x > 100 && moving.x < 109, `the front car was passed: ${moving.x}`);
  assert.equal(packet.vehicleCorrection?.vehicleId, moving.id);
  assert.equal(packet.vehicleCorrection.x, moving.x);
  assert(blocking.x === 112 && blocking.driver === 'driver-1');
  const observer = fleet.snapshot('driver-1', blocking).vehicles.find(({ id }) => id === moving.id);
  assert.equal(observer.x, moving.x);
  assert.equal(observer.driver, 'driver-0');
});
