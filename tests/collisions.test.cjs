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

test('a late correction retains bounded travel along or away from a contact', () => {
  const { rebaseCorrection } = window.DrivePhysics;
  const sent = { x: 10, y: 10 };
  const correction = { x: 9, y: 10, speed: 0, drift: 0 };
  const intoWall = rebaseCorrection(sent, { x: 11, y: 10.3 }, correction);
  assert.equal(intoWall.x, 9);
  assert(intoWall.y > 10 && intoWall.y < 10.3);
  assert(rebaseCorrection(sent, { x: 9.1, y: 10 }, correction).x < 9);
  assert.equal(rebaseCorrection(sent, sent, { ...correction, x: -40 }).x, -40);
});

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

function runVaz(weather, seconds, controls = {}, initial = {}) {
  const { step } = window.DrivePhysics;
  const model = window.DriveCars.models.vaz2107;
  const pose = { x: 0, y: 0, angle: 0, speed: 0, drift: 0, yawRate: 0, steering: 0, accel: 0, ...initial };
  for (let i = 0; i < seconds * 100; i++) {
    Object.assign(pose, step(pose, model, 0.01, () => 'asphalt', weather,
      { throttle: 1, turn: 0, metersPerUnit: 1, ...controls }));
  }
  return pose;
}

test('the VAZ-2107 starts normally on snow and still struggles on exposed ice', () => {
  const packed = { temperature: -5, snow: 1, wet: 0 };
  const frozen = { ...packed, wet: 0.15, ice: 1 };
  assert(runVaz(packed, 7).speed * 3.6 > 30);
  assert(runVaz(frozen, 7).speed * 3.6 < 17);
  assert(runVaz(frozen, 26).speed * 3.6 > 30);
});

test('snow depth changes acceleration, cornering and braking at independent wheel contacts', () => {
  const { step, snowResistance } = window.DrivePhysics;
  const snow = snowDepth => ({ temperature: -5, snow: 0.6, snowDepth });
  const shallow = () => snow(0.055), deep = () => snow(0.52);
  const run = (surfaceConditions, initialSpeed, throttle, turn = 0, duration = 1.8) => {
    const pose = { x: 0, y: 0, angle: 0, speed: initialSpeed, drift: 0, yawRate: 0, steering: 0, accel: 0 };
    for (let i = 0; i < duration * 100; i++) {
      Object.assign(pose, step(pose, window.DriveCars.models.vaz2107, 0.01, () => 'asphalt', {},
        { throttle, turn, metersPerUnit: 1, assist: 'realistic', surfaceConditions }));
      if (initialSpeed > 0 && throttle < 0 && pose.speed < 0.15) break;
    }
    return pose;
  };
  assert(run(shallow, 0, 1).speed > run(deep, 0, 1).speed);
  assert(run(deep, 0, -1).speed < -0.5);
  assert(run(deep, 9, -1).x > run(shallow, 9, -1).x);
  assert(run(shallow, 10, 0, 0.8, 0.65).angle > run(deep, 10, 0, 0.8, 0.65).angle);
  const left = run((x, y) => y < 0 ? deep() : shallow(), 7, 0);
  const right = run((x, y) => y > 0 ? deep() : shallow(), 7, 0);
  assert(left.angle < -0.01 && right.angle > 0.01);
  assert(snowResistance(0.4, 0.22) < snowResistance(0.4, 0.14));
});

test('arcade snaps to the steering input without turning a stationary car', () => {
  const weather = { snow: 1 };
  const basic = runVaz(weather, 0.15, { turn: 1 }, { speed: 8 });
  const arcade = runVaz(weather, 0.15, { turn: 1, assist: 'arcade' }, { speed: 8 });
  assert(arcade.angle > basic.angle * 3);
  assert(arcade.steering > basic.steering);
  assert.equal(runVaz(weather, 0.15, { throttle: 0, turn: 1, assist: 'arcade' }).angle, 0);
});

test('manual gears separate reverse, neutral, propulsion and braking', () => {
  const idle = runVaz({}, 2, { manualGear: 0 });
  assert.equal(idle.speed, 0);
  assert.equal(idle.gear, 0);
  const reverse = runVaz({}, 2, { manualGear: -1 });
  assert(reverse.speed < -1 && reverse.x < -1);
  const first = runVaz({}, 17, { manualGear: 1 });
  const second = runVaz({}, 17, { manualGear: 2 }, first);
  assert(first.speed > 6 && first.speed * 3.6 < 39);
  assert(second.speed > first.speed * 1.2);
  const braked = runVaz({}, 2, { manualGear: 1, throttle: -1 }, { speed: 8 });
  assert.equal(braked.speed, 0);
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

test('20, 30 and 60 rendered frames per second produce equal acceleration, corner and braking paths', () => {
  function simulate(fps) {
    const pose={x:0,y:0,angle:0,speed:0,drift:0,accel:0,yawRate:0,steering:0};
    const results=[];
    let remainder=0;
    for(const controls of [{throttle:1,turn:0},{throttle:0.65,turn:0.4},{throttle:-1,turn:0}]) {
      for(let f=0;f<3*fps;f++) {
        const batch=window.DrivePhysics.simulationSteps(1/fps,remainder);
        remainder=batch.remainder;
        for(let i=0;i<batch.steps;i++) Object.assign(pose,window.DrivePhysics.step(
          pose,model,1/120,()=>'asphalt',{ice:0,wet:0,snow:0},{...controls,metersPerUnit:1,assist:'balanced'}));
      }
      results.push([pose.x,pose.y,pose.angle,pose.speed]);
    }
    return results;
  }
  assert.deepEqual(simulate(20),simulate(60));
  assert.deepEqual(simulate(30),simulate(60));
});

function cornering({car='octavia',hz=120,kmh=60,turn=1,weather={},throttle=1,seconds=1,release=false}={}) {
  const pose={x:0,y:0,speed:kmh/3.6,angle:0,steering:0,drift:0,accel:0,yawRate:0};
  let peakSlip=0;
  for(let i=0;i<hz*seconds;i++) {
    const input={metersPerUnit:1,turn:release&&i>=hz?0:turn,throttle,assist:'balanced'};
    Object.assign(pose,window.DrivePhysics.step(pose,window.DriveCars.models[car],1/hz,()=> 'asphalt',weather,input));
    if(pose.speed<.14 && throttle<0)break;
    if(pose.speed>=3)peakSlip=Math.max(peakSlip,Math.abs(Math.atan2(pose.drift,pose.speed)));
  }
  return {...pose,peakSlip};
}

test('steering responds under power, with less lateral grip as the road gets slippery',()=>{
  for(const hz of [50,120]){
    const results=[{},{wet:1},{snow:1},{snow:1,ice:1}].map(weather=>{
      const drive=cornering({weather,hz});
      const coast=cornering({weather,hz,throttle:0});
      assert(drive.y>.8*coast.y);
      assert(Math.abs(drive.y+cornering({weather,hz,turn:-1}).y)<1e-6);
      assert(drive.tyreSlip>0);
      return drive.y;
    });
    const [dry,wet,snow,ice]=results;
    assert(dry>2.3 && dry<4.2 && dry>wet && wet>snow && snow>.9 && snow>ice && ice>0);
    assert.equal(cornering({hz,turn:0}).tyreSlip,0);
    assert.equal(cornering({hz,kmh:0,throttle:0}).angle,0);
  }
});

test('front, rear and all-wheel drive settle after steering release and stay stable under braking',()=>{
  for(const car of ['octavia','vaz2107','niva'])for(const hz of [50,120]){
    for(const weather of [{},{wet:1},{snow:1},{ice:1}]) {
      const pose=cornering({car,hz,weather,release:true,seconds:3});
      assert(Math.abs(pose.yawRate)<.04 && Math.abs(pose.drift)<.35,car);
    }
    const braking=cornering({car,hz,kmh:120,throttle:-1,seconds:5});
    assert(braking.peakSlip<.21,car);
  }
  const stop=cornering({hz:100,turn:0,throttle:-1,seconds:4});
  assert(Math.abs(stop.x-15.72)<.1);
});
