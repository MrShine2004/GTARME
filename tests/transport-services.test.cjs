'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Fleet = require('../fleet.cjs');
const NpcTransport = require('../npc-transport.cjs');
const TransportServices = require('../transport-services.cjs');
const { isWater } = require('../world-geography.cjs');
const { shotBlocked } = require('../building-geometry.cjs');
const { exitPositions } = require('../dist/vehicle-seats.js');

test('shuttles board at mapped stops and drive both ways; delivery checks vehicle, parking and destination', () => {
  const clear = ({ x, y }) => !isWater(x, y) && shotBlocked(x, y, 0, 0) === null;
  const fleet = new Fleet({ exitClear: clear });
  const services = new TransportServices(new NpcTransport(fleet));
  assert.equal(services.lines.length, 2);
  const line = services.lines[0], start = line.stops[0];
  const foot = { x: start.x + 3.2, y: start.y, angle: 0, mode: 'foot', health: 3 };
  services.update([foot], [], 100, 0.1);
  const { vehicle } = services.active.get(line.id);
  let serial = 0;
  const request = (id, action, actor, options) => fleet.sync(id, { ...actor }, {
    vehicleCommand: { id: String(++serial), vehicleId: vehicle.id, action, ...options },
  }, actor, 200);
  request('a', 'board', foot, { seat: 1 });
  request('b', 'board', foot, { seat: 2 });
  assert.equal(fleet.snapshot('b', foot).vehicles.find((v) => v.id === vehicle.id).seats[2], 'b');
  const seen = new Set();
  let checkedMoving = false, released = false;
  for (let now = 200; now < 370000; now += 100) {
    services.update([foot], [], now, 0.1);
    if (vehicle.speed > 3 && !checkedMoving) {
      checkedMoving = true;
      assert.equal(fleet.present('a', foot).x, fleet.present('b', foot).x);
      request('a', 'release', foot, { exit: exitPositions(vehicle)[0] });
      assert.equal(fleet.replies.get('a').status, 'unavailable');
    }
    if (vehicle.service.atStop) {
      seen.add(vehicle.service.atStop + services.active.get(line.id).direction);
      const exit = exitPositions(vehicle).find(clear);
      if (checkedMoving && !released && exit) {
        request('a', 'release', foot, { exit });
        assert.equal(fleet.replies.get('a').status, 'released');
        released = true;
      }
    }
  }
  assert(checkedMoving && released);
  for (const stop of line.stops) assert(seen.has(stop.name + 1));
  assert(seen.has(start.name + -1));

  assert(services.cargo.length >= 1);
  const order = services.cargo[0];
  const driver = { ...order.pickup, health: 3, mode: 'foot' };
  fleet.spawn(order.pickup, 100);
  const van = [...fleet.vehicles.values()].find((v) => v.siteId === order.pickup.id);
  fleet.sync('courier', { ...driver }, { vehicleCommand: { id: 'claim', action: 'claim', vehicleId: van.id } }, driver, 200);
  function cargo(action, id = action) {
    services.sync('courier', { serviceCommand: { id, action, order: order.id } }, 300, false);
    return services.snapshot('courier', driver).serviceAck.status;
  }
  assert.equal(cargo('pickup'), 'loaded');
  assert.equal(cargo('deliver'), 'unavailable');
  Object.assign(van, { x: order.drop.x, y: order.drop.y, speed: 5 });
  assert.equal(cargo('deliver', 'fast'), 'unavailable');
  van.speed = 0;
  assert.equal(cargo('deliver', 'stopped'), 'delivered');
  cargo('deliver', 'stopped');
  assert.equal(services.snapshot('courier', driver).delivered, 1);
});
