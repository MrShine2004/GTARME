'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const window = {};
const context = vm.createContext({ window });
for (const file of ['car-models.js', 'driving-physics.js', 'traffic.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../dist', file), 'utf8'), context);
}
const { resolveMotion, vehicleContact } = window.DrivePhysics;
const model = window.DriveCars.models.vaz;
const wall = ({ x }) => x > 0 ? { nx: -1, ny: 0, depth: x } : null;

test('Octavia turns under power on snowy asphalt and ice still lengthens braking', () => {
  const { step, gripFor } = window.DrivePhysics;
  const model = window.DriveCars.models.octavia;
  const dry = { wet: 0, snow: 0, ice: 0 };
  const snow = { ...dry, snow: 1 };
  const ice = { ...dry, ice: 1 };
  const run = (weather, throttle, turn, seconds, assist = 'balanced') => {
    const pose = { x: 0, y: 0, angle: 0, speed: 60 / 3.6, drift: 0, yawRate: 0, steering: 0, accel: 0 };
    for (let i = 0; i < seconds * 100; i++) {
      Object.assign(pose, step(pose, model, 0.01, () => 'asphalt', weather, { throttle, turn, metersPerUnit: 1, assist }));
      if (throttle < 0 && pose.speed < 0.15) break;
    }
    return pose;
  };
  assert(gripFor('asphalt', dry) > gripFor('asphalt', { ...dry, wet: 1 }));
  assert(gripFor('asphalt', snow) > gripFor('asphalt', ice));
  assert(run(snow, -1, 0, 25).x > run(dry, -1, 0, 25).x * 2);
  assert(run(ice, -1, 0, 25).x > run(snow, -1, 0, 25).x * 2);
  assert(run(snow, 1, 1, 1).angle > 0.04);
  assert(run(snow, 1, 1, 1).angle > run(snow, 1, 1, 1, 'realistic').angle);
});

function move(car, dt, contactAt = wall) {
  const { speed, drift, angle } = car;
  const next = { ...car, x: car.x + (speed * Math.cos(angle) - drift * Math.sin(angle)) * dt,
    y: car.y + (speed * Math.sin(angle) + drift * Math.cos(angle)) * dt };
  return resolveMotion(car, next, model, dt, 1, contactAt);
}

test('grazing a wall keeps tangential speed and allows a clean exit', () => {
  let car = { x: -0.05, y: 0, angle: 0, speed: 2, drift: 12, yawRate: 0, accel: 0 };
  for (let step = 0; step < 50; step++) {
    const result = move(car, 0.012);
    assert(result.pose.x <= 0);
    assert(Math.abs(result.pose.speed) < 2.001);
    assert(result.pose.drift > 11.5);
    car = result.pose;
  }
  assert(car.y > 6);
  const away = move({ ...car, speed: -2 }, 0.012);
  assert(away.pose.x < car.x);
});

test('a fast direct collision reaches the near side of the wall and rebounds only once', () => {
  const car = { x: -0.55, y: 0, angle: 0, speed: 27, drift: 0, yawRate: 0.2, accel: 0 };
  const strip = ({ x }) => x > 0 && x < 0.4 ? { nx: -1, ny: 0, depth: x } : null;
  const hit = move(car, 0.048, strip);
  assert(hit.impact >= 26);
  assert(hit.pose.x > car.x && hit.pose.x <= 0);
  assert(hit.pose.speed < 0 && hit.pose.speed > -2);
  const after = move(hit.pose, 0.012, strip);
  assert.equal(after.impact, 0);
  assert(after.pose.x < hit.pose.x);
});

test('existing NPC overlap clears, while a heavier NPC increases the impact', () => {
  const other = { x: 0, y: 0, angle: Math.PI / 5 };
  const contact = (pose) => vehicleContact(pose, model, other, model);
  let car = { x: -1.5, y: 0, angle: 0, speed: 0, drift: 0, yawRate: 0, accel: 0 };
  assert(contact(car));
  for (let step = 0; step < 20 && contact(car); step++) car = move(car, 0.012, contact).pose;
  assert.equal(contact(car), null);
  const dash = { x: -0.1, y: 0, angle: 0, speed: 12, drift: 0, yawRate: 0, accel: 0 };
  const light = move(dash, 0.012, (pose) => { const hit = wall(pose); return hit && { ...hit, mass: 750 }; });
  const heavy = move(dash, 0.012, (pose) => { const hit = wall(pose); return hit && { ...hit, mass: 2100 }; });
  assert(light.impact < heavy.impact);
});

test('traffic holds before crossing the player footprint and resumes after the player leaves', () => {
  const segment = { x: 0, y: 0, endX: 100, endY: 0, dx: 100, dy: 0, length: 100,
    road: { paving: 'asphalt', width: 8 } };
  const traffic = window.RoadTraffic.create([segment], () => [], () => true);
  const npc = { x: 20, y: 2, angle: 0, segment, forward: true, progress: 20, speed: 14, style: 1, model: 'vaz' };
  traffic.vehicles.push(npc);
  const player = { x: 23.93, y: 3.3, angle: 0 };
  assert.equal(vehicleContact(npc, model, player, model), null);
  for (let step = 0; step < 20; step++) {
    traffic.update(0.035, player, undefined, model);
    assert.equal(vehicleContact(npc, model, player, model), null);
  }
  assert(npc.x < player.x);
  const stoppedAt = npc.x;
  player.y = 7;
  for (let step = 0; step < 20; step++) traffic.update(0.035, player, undefined, model);
  assert(npc.x > stoppedAt);
});
