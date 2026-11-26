'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { areaFor } = require('../survival-areas.cjs');
const { createTransport, interactVehicle, riding, tickTransport, exitFor } = require('../survival-transport.cjs');
const { models } = require('../dist/car-models.js');
const { district } = require('../world-geography.cjs');
const { boardingRange } = require('../dist/vehicle-seats.js');

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function randomSequence(values) {
  let index = 0;
  return () => values[index++] ?? 0.5;
}

function player(id, { x, y, angle }) {
  return { id, x, y, angle, health: 3, last: 0, move: { x: 0, y: 0, brake: false },
    scrap: 2, fuel: 1, gear: { hammer: { condition: 80 } } };
}

test('each real settlement has accessible, bounded and model-diverse transport', () => {
  for (const id of ['kozmo', 'yoshkar', 'yelasy']) {
    const area = areaFor(id);
    for (const choice of [0.03, 0.48, 0.97]) {
      const fleet = createTransport(area, 0, { random: () => choice });
      const vehicles = [...fleet.vehicles.values()];
      const cars = vehicles.filter((vehicle) => vehicle.type === 'car');
      const near = vehicles.find(({ siteId }) => siteId === `survival:${id}:0`);
      assert.equal(vehicles.length, id === 'yoshkar' ? 6 : 5);
      assert.equal(new Set(cars.map(({ model }) => model)).size, cars.length);
      assert(cars.every(({ model }) => models[model]));
      assert(vehicles.some((vehicle) => vehicle.type === 'van'));
      assert(!vehicles.some(({ x, y }) => !area.dry(x, y)));
      assert(vehicles.every((vehicle) => exitFor(area, fleet, vehicle)));
      assert(distance(near, area.origin) <= 50, id);
      assert(!near.ramp && !near.cage);
      assert(vehicles.filter(({ ramp, cage }) => ramp || cage).length <= 1);
      assert(vehicles.filter(({ ramp, cage }) => ramp || cage).every((v) =>
        distance(v, area.origin) > 65 && (v.type === 'van' || ['niva', 'duster'].includes(v.model))));
    }
  }
});

test('bumper, cage, and combined equipment come from room generation and cannot be installed by players', () => {
  const area = areaFor('kozmo');
  for (const [variant, expected] of [[0.2, [true, false]], [0.6, [false, true]], [0.95, [true, true]]]) {
    const fleet = createTransport(area, 0, { random: randomSequence([0.5, 0.5, 0.5, 0.5, 0.3, 0.25, variant]) });
    const equipped = [...fleet.vehicles.values()].find(({ ramp, cage }) => ramp || cage);
    assert(equipped);
    assert.deepEqual([equipped.ramp, equipped.cage], expected);
    const member = player('first', equipped);
    const room = { area, fleet, members: new Map([[member.id, member]]) };
    interactVehicle(room, member, 'ramp', equipped.id, null, 0);
    interactVehicle(room, member, 'cage', equipped.id, null, 0);
    assert.equal(member.scrap, 2);
    assert.deepEqual([equipped.ramp, equipped.cage], expected);
    equipped.condition = 50;
    interactVehicle(room, member, 'repair', equipped.id, null, 1);
    assert.equal(equipped.condition, 80);
    assert.equal(member.scrap, 1);
    assert.equal(member.gear.hammer.condition, 76);
    equipped.fuel = 40;
    interactVehicle(room, member, 'refuel', equipped.id, null, 2);
    assert.equal(equipped.fuel, 68);
    assert.equal(member.fuel, 0);
    assert.deepEqual([equipped.ramp, equipped.cage], expected);
  }
});

test('normal seats remain shared and movement, fuel, and mass-based contacts run on the server', () => {
  const realArea = areaFor('kozmo');
  const fleet = createTransport(realArea, 0, { random: () => 0.5 });
  const vehicle = [...fleet.vehicles.values()][0];
  const { x, y } = vehicle;
  fleet.vehicles = new Map([[vehicle.id, vehicle]]);
  vehicle.angle = 0;
  const road = Object.assign([{ x: x - 100, y }, { x: x + 100, y }], { width: 12, material: 'asphalt' });
  const area = { box: { left: x - 110, top: y - 110, right: x + 110, bottom: y + 110 },
    corridors: [road], shapes: [], wall: () => null, dry: () => true };
  const driver = player('driver', vehicle);
  const rider = player('rider', vehicle);
  const infected = { x: x + 16, y, health: 3 };
  const shelterResident = { x: x + 17, y, inside: 'room', health: 3 };
  const room = { area, fleet, members: new Map([[driver.id, driver], [rider.id, rider]]), zombies: [infected, shelterResident] };
  interactVehicle(room, driver, 'claim', vehicle.id, null, 1);
  interactVehicle(room, rider, 'claim', vehicle.id, null, 2);
  assert.equal(vehicle.driver, driver.id);
  assert(!riding(fleet, rider.id));
  interactVehicle(room, rider, 'board', vehicle.id, 1, 3);
  assert.equal(riding(fleet, rider.id), vehicle);
  assert.deepEqual(fleet.snapshot(driver.id, driver).vehicles[0].seats.slice(0, 2), [driver.id, rider.id]);
  tickTransport(room, null, 4, 0.08);
  const fuelBefore = vehicle.fuel, conditionBefore = vehicle.condition;
  driver.move.y = -1;
  for (let tick = 5; tick <= 88; tick++) {
    driver.last = tick * 80;
    tickTransport(room, { wet: 0.1 }, driver.last, 0.08);
  }
  assert(vehicle.x > x + 17);
  assert(Number.isFinite(vehicle.speed) && Number.isFinite(vehicle.motion.steering));
  assert.equal(rider.x, vehicle.x);
  assert.equal(shelterResident.health, 3);
  assert(infected.health < 3);
  assert(vehicle.fuel < fuelBefore);
  assert(vehicle.condition < conditionBefore);
  assert(distance(vehicle, driver) < boardingRange(vehicle));
  assert(district.metersPerUnit > 0);
});

test('the found bumper absorbs a frontal collision and leaves rear impacts fully exposed', () => {
  const realArea = areaFor('kozmo');
  function impact(front, ramp) {
    const fleet = createTransport(realArea, 0, { random: () => 0.5 });
    const vehicle = [...fleet.vehicles.values()][0];
    const { x, y } = vehicle;
    const spacing = models[vehicle.model].lengthM * 0.47 / district.metersPerUnit + 0.3;
    fleet.vehicles = new Map([[vehicle.id, vehicle]]);
    Object.assign(vehicle, { angle: 0, ramp, condition: 100, driver: 'driver', speed: 10 });
    vehicle.motion.speed = front ? 10 : -10;
    const driver = player('driver', vehicle);
    fleet.byDriver.set(driver.id, vehicle);
    const left = front ? x - 100 : x - spacing;
    const right = front ? x + spacing : x + 100;
    const area = { box: { left, right, top: y - 100, bottom: y + 100 },
      corridors: [], shapes: [], dry: (px) => left < px && px < right };
    tickTransport({ area, fleet, members: new Map([[driver.id, driver]]), zombies: [] }, null, 1, 0.1);
    return vehicle.condition;
  }
  assert(impact(true, true) > impact(true, false) + 2);
  assert(Math.abs(impact(false, true) - impact(false, false)) < 0.02);
});
