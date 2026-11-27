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
  assert.deepEqual(fleet.snapshot().vehicles.map((vehicle) => vehicle.siteId), ['too-close']);
  for (let i = 0; i < 4; i++) players.set(`p${i}`, { x: 1000, y: 1000, angle: 0 });
  fleet.tick(players, 1000);
  assert.deepEqual(fleet.snapshot().vehicles.map((vehicle) => vehicle.siteId), ['too-close', 'b']);
  players.set('distant', { x: 45500, y: 1000, angle: 0 });
  fleet.tick(players, 2000);
  assert(fleet.snapshot().vehicles.some((vehicle) => vehicle.siteId === 'far'));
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
});
