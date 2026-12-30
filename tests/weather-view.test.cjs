'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { decode, stormClearing } = require('../dist/weather.js');
const { daylight, moonlight, previewTime, seasonAt, seasonTime, lighting, create, clock, formatTime } = require('../dist/weather-view.js');
const elevation = require('../dist/world-elevation.js');
const environment = require('../dist/environment-view.js');
const night = require('../dist/night-scene.js');
const physics = require('../dist/driving-physics.js');
const { models } = require('../dist/car-models.js');
const { world } = require('../dist/geography.js');
const { district } = require('../world-geography.cjs');
const worldWeather = require('../world-weather.cjs');
const surface = require('../dist/surface-weather.js');
const sight = require('../dist/world-sight.js');

test('the shared clock advances at real speed and slews through changing network delays', () => {
  const midnight = Date.UTC(2026, 11, 20, 21);
  const running = clock(midnight - 30000, 0);
  running.observe(midnight, 100, 200);
  assert.equal(running.now(200), midnight + 50);
  assert.equal(formatTime(running.now(200)), '00:00');
  const followingDay = running.now(200 + 86400000);
  assert.equal(followingDay - running.now(200), 86400000);
  assert.equal(formatTime(followingDay), '00:00');
  const before = running.now(299);
  running.observe(midnight - 200, 230, 300);
  assert(Math.abs(running.now(300) - before) < 15);
  assert.equal(running.now(1300) - running.now(300), 1000);
});

test('distant destinations use their local times and seasons', () => {
  const date = Date.UTC(2026, 11, 8, 12);
  assert.equal(formatTime(date, 'Australia/Sydney'), '23:00');
  assert.equal(formatTime(date, 'America/New_York'), '07:00');
  assert.equal(seasonAt(date, -33), 'green');
  assert.equal(seasonAt(date, 40), 'winter');
  assert.equal(seasonAt(date, 1.28), 'green');
  assert.equal(seasonAt(seasonTime(date, 'winter', -33), -33), 'winter');
});

test('nearby players share one weather request and keep its last sample during outages', async () => {
  let now = 10_000;
  let calls = 0;
  const weather = decode({ temperature_2m: 6, weather_code: 3, wind_speed_10m: 2, wind_direction_10m: 0, cloud_cover: 51 });
  const conditions = worldWeather.create({
    width: 10000, height: 10000, geoBounds: { north: 57, south: 56, west: 46, east: 47 },
  }, { wallTime: () => now, load: async () => {
    if (calls++) throw new Error('Weather service offline');
    return weather;
  } });
  const flush = () => new Promise(setImmediate);
  assert.equal(conditions(0, 0), null);
  assert.equal(conditions(1, 1), null);
  await flush();
  assert.equal(calls, 1);
  assert.deepEqual(conditions(0, 0), conditions(1, 1));
  assert.equal(conditions(1, 1).weather.cloudVisual, 0.51);
  now += 15 * 60 * 1000;
  assert.equal(conditions(0, 0).stale, true);
  await flush();
  assert.equal(conditions(0, 0).weather, weather);
  assert.equal(conditions(-100, 0), null);
  assert.equal(calls, 2);
});

test('daylight follows the coordinates and season using the same UTC time', () => {
  const summer = Date.UTC(2026, 5, 21, 8, 50);
  assert.equal(daylight(summer, 56.63, 47.89).night, 0);
  assert(daylight(summer + 12 * 3600000, 56.63, 47.89).night > 0.9);
  assert.equal(daylight(Date.UTC(2026, 11, 21, 20, 50), 56.63, 47.89).night, 1);
  const sameTime = Date.UTC(2026, 2, 21, 3);
  assert(daylight(sameTime, 56.63, 47.89).night < daylight(sameTime, 56.63, 0).night);
});

test('exploration dawn and dusk follow the actual solar altitude in winter and summer', () => {
  const lat = 56.63, lon = 47.89;
  for (const month of [5, 11]) {
    const time = Date.UTC(2026, month, 20, 10);
    const dawn = daylight(previewTime(time, 'dawn', lat, lon), lat, lon);
    const dusk = daylight(previewTime(time, 'dusk', lat, lon), lat, lon);
    assert(Math.abs(dawn.altitude - 2) < 0.3 && Math.abs(dusk.altitude - 2) < 0.3);
    assert(!dawn.descending && dusk.descending);
    assert(dawn.east > 0 && dusk.east < 0);
  }
  assert.equal(seasonAt(Date.UTC(2026, 1, 28, 22)), 'spring');
  assert.equal(seasonAt(Date.UTC(2026, 4, 5)), 'spring');
});

test('season preview retains local time and changes the solar arc across all four seasons', () => {
  const time = Date.UTC(2026, 11, 3, 8, 48), lat = 56.63, lon = 47.89;
  const positions = Object.fromEntries(['winter', 'spring', 'green', 'autumn'].map((season) => {
    const date = seasonTime(time, season);
    assert.equal(seasonAt(date), season);
    assert.equal(formatTime(date), formatTime(time));
    return [season, daylight(previewTime(date, 'day', lat, lon), lat, lon).altitude];
  }));
  assert(positions.winter > 8 && positions.winter < 12);
  assert(positions.spring > 30 && positions.spring < 37);
  assert(positions.autumn > 30 && positions.autumn < 37);
  assert(positions.green > 55 && positions.green < 59);
});

test('clouds block natural light while strengthening skyglow where there is artificial radiance', () => {
  const lat = 56.63, lon = 47.89;
  const full = moonlight(Date.UTC(2026, 0, 3, 20, 45), lat, lon);
  const newMoon = moonlight(Date.UTC(2026, 0, 18, 20, 45), lat, lon);
  assert(full.fraction > 0.95 && full.altitude > 35 && full.intensity > 0.7);
  assert(newMoon.fraction < 0.06 && newMoon.intensity < 0.03);
  const midnight = daylight(Date.UTC(2026, 0, 3, 20, 45), lat, lon);
  const noon = daylight(Date.UTC(2026, 0, 3, 8, 45), lat, lon);
  assert.equal(lighting({}, noon).urbanGlow, 0);
  assert.equal(lighting({}, midnight).direct, 0);
  const clear = lighting({}, midnight, full.intensity);
  const snow = lighting({ snow: 0.9 }, midnight, full.intensity);
  const opaque = lighting({ lowCloudVisual: 1, fogVisual: 0.8 }, midnight, full.intensity);
  assert(snow.darkness < clear.darkness && opaque.darkness > clear.darkness);
  assert(opaque.urbanGlow > clear.urbanGlow);
  assert.equal(environment.radianceGlow(0) * opaque.urbanGlow, 0);
  assert(lighting({ stormVisual: 1, lowCloudVisual: 1 }, noon).direct < lighting({}, noon).direct / 6);
});

test('regional DEM and VIIRS samples are aligned at real geographical control points', () => {
  const projection = world(district);
  const dem = elevation.grid(require('../dist/elevation-data.js'), projection).sample;
  const viirs = elevation.grid(require('../dist/night-radiance-data.js'), projection).sample;
  const at = (sample, lon, lat) => { const { x, y } = projection.toWorld(lon, lat); return sample(x, y); };
  const volga = at(dem, 46.58, 56.35);
  assert(volga > 57 && volga < 78);
  assert(at(dem, 46.50, 56.22) > volga + 35);
  assert(at(dem, 47.89, 56.63) > 70);
  assert(at(dem, 47.25, 56.14) > 65);
  for (const lon of [45.60421018709827, 50.22252422206878]) for (const lat of [55.81867705719446, 57.35364119379083]) {
    assert(Number.isFinite(at(dem, lon, lat)));
  }
  assert.equal(at(dem, 55, 54), null);
  assert(at(viirs, 47.89, 56.63) > at(viirs, 48.45, 57.14) + 4);
  assert(at(viirs, 47.25, 56.14) > at(viirs, 48.45, 57.14) + 4);
});

test('the same terrain slope opposes climbing and aids descent without inclining frozen water', () => {
  const slope = elevation.grade((x, _y) => x * 0.07, 1);
  assert(Math.abs(slope(300, 60).x - 0.07) < 1e-10);
  const car = { x: 0, y: 0, speed: 12, drift: 0, yawRate: 0, accel: 0, steering: 0 };
  const move = (angle, grade, surface = 'asphalt') => physics.step({ ...car, angle }, models.vaz2107, 0.016,
    () => surface, {}, { throttle: 0.5, turn: 0, metersPerUnit: 1, grade }).speed;
  assert(move(0, slope) < move(0));
  assert(move(Math.PI, slope) > move(Math.PI));
  assert.equal(move(0, slope, 'lakeIce'), move(0, null, 'lakeIce'));
  assert.equal(physics.step({ ...car, speed: 0, angle: 0 }, models.vaz2107, 0.016, () => 'asphalt', {},
    { throttle: 0, turn: 0, metersPerUnit: 1, grade: slope }).x, 0);
});

test('terrain contours follow altitude, and the car pitch and roll follow the facing direction', () => {
  const lines = environment.contours((x) => 90 + x / 2, { left: 0, top: 0, right: 60, bottom: 60 }, 15);
  assert.deepEqual([...new Set(lines.map(({ level }) => level))], [100, 110, 120]);
  assert(lines.every(({ level, from, to }) => from[0] === 2 * (level - 90) && to[0] === from[0]));
  const east = environment.vehicleTilt({ x: 0.1, y: 0 }, 0);
  const west = environment.vehicleTilt({ x: 0.1, y: 0 }, Math.PI);
  const south = environment.vehicleTilt({ x: 0.1, y: 0 }, Math.PI / 2);
  assert(east.pitch > 0.09 && west.pitch < -0.09);
  assert(Math.abs(south.pitch) < 1e-8 && south.roll < -0.09);
});

test('headlights reveal the road up to a wall and building windows spill outward', () => {
  const beam = { x: 0, y: 0, angle: 0, half: 0.4, range: 40 };
  const wall = [[12, -12, 0, 24]];
  const free = night.beamPath(beam, []);
  const blocked = night.beamPath(beam, wall);
  assert(free[12][0] > 39);
  assert(blocked.every(([x]) => x <= 12 + 1e-9));
  const outside=Array.from({length:24},(_,i)=>[-10,i,2,1]);
  assert.deepEqual(night.beamPath(beam,[...outside,...wall]),blocked);
  assert.deepEqual(night.beamPath(beam,outside),free);
  const room = [[[-5, -4], [5, -4], [5, 4], [-5, 4]]];
  const inside = (_, x, y) => Math.abs(x) < 5 && Math.abs(y) < 4;
  const windows = night.facadeWindows({ width: 10, height: 8 }, room, inside);
  assert(windows.length >= 4);
  for (const window of windows) {
    assert(!inside(room, window.x, window.y));
    assert(inside(room, window.x - Math.cos(window.angle), window.y - Math.sin(window.angle)));
  }
  assert(require('../dist/street-lamps.js').length > 3000);
});

test('street headlight pools clip against walls, stay world anchored and invalidate on switches',()=>{
  let queries=0;
  const points=[];
  const pen=new Proxy({
    createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
    lineTo:(x,y)=>points.push([x,y])
  },{get:(obj,key)=>obj[key]||(()=>{})});
  const scene=night.create({canvas:()=>({getContext:()=>pen}),walls:()=>{
    queries++;
    return [[12,-50,0,100]];
  }});
  const cam={x:0,y:0,span:50};
  const lamps=Array.from({length:10},(_,i)=>({x:0,y:i,angle:0,range:60,half:.35,owner:i,power:1}));
  const a=scene.roadBeams(cam,lamps,0,true,1);
  assert.equal(queries,3);
  assert.equal(a.image.width,160);
  assert(points.length>30 && points.every(([x])=>x<=12+1e-6));
  assert.equal(scene.roadBeams({...cam,x:4},lamps,200,true,1),a);
  assert.equal(queries,3);
  const b=scene.roadBeams(cam,lamps.slice(1),201,true,1);
  assert(b.revision>a.revision && !b.lights.includes(lamps[0]));
  assert.equal(scene.roadBeams(cam,[],202,true,1),null);
  const c=scene.roadBeams(cam,lamps,203,false,1);
  assert.equal(c.lights.length,6);
  assert.equal(c.image.width,256);
  assert.notEqual(scene.roadBeams(cam,lamps,204,false,2).revision,c.revision);
  assert.equal(scene.roadBeams({...cam,span:500},lamps,220,false,2),null);
});

test('urban sky brightens the ground between fixtures while a dark grid cell stays dark', () => {
  assert.equal(environment.urbanAmbient(0), 0);
  assert.equal(environment.urbanAmbient(0.12), 0);
  assert(environment.urbanAmbient(80) > 0.56);
  assert(environment.urbanAmbient(7) < environment.urbanAmbient(80) / 2);
});

test('simulated lamps keep their street spacing and the light fades gradually at long range', () => {
  const first = [...night.streetLampOffsets(0, 40, 28)].map(({ offset }) => offset);
  const rest = [...night.streetLampOffsets(40, 48, 28)].map(({ offset }) => offset + 40);
  assert.deepEqual([...first, ...rest], [14, 42, 70]);
  assert(night.lightFalloff(15 / 40, 0.47) > 0.45);
  assert(night.lightFalloff(50 / 85, 0.58) > 0.35);
  assert(night.lightFalloff(0.6, 0.58) > night.lightFalloff(0.95, 0.58));
  assert(night.lightFalloff(0.99, 0.58) < 0.005);
  assert.equal(night.lightFalloff(1, 0.58), 0);
});

test('a recent thunderstorm followed by openings in the low cloud gives more colorful dusk', () => {
  const sample = { time: [0, 3600, 7200, 10800, 14400], weather_code: [3, 95, 80, 2, 1], cloud_cover: [100, 98, 72, 36, 15] };
  const decodeSky = (code, total, low, high) => decode({ temperature_2m: 12, weather_code: code, wind_speed_10m: 2,
    wind_direction_10m: 0, cloud_cover: total, cloud_cover_low: low, cloud_cover_high: high });
  const open = decodeSky(2, 36, 15, 55);
  const storm = decodeSky(95, 98, 85, 63);
  const fade = stormClearing(sample, open, 9000);
  assert(fade > 0.5);
  assert.equal(stormClearing(sample, storm, 9000), 0);
  assert.equal(stormClearing(sample, open, 18500), 0);
  const dusk = { night: 0.48, twilight: 0.95, descending: true, east: -1, north: 0 };
  const clearSunset = lighting(open, dusk);
  const afterStorm = lighting({ ...open, stormClearing: fade }, dusk);
  const covered = lighting(storm, dusk);
  assert(afterStorm.warmth > clearSunset.warmth);
  assert(afterStorm.afterglow > clearSunset.afterglow * 2);
  assert(covered.darkness > afterStorm.darkness && covered.warmth < afterStorm.warmth / 3);
  assert.equal(lighting({ ...open, stormClearing: fade }, { ...dusk, twilight: 0 }).afterglow, 0);
});

test('dusk renders a directional gradient even with precipitation visuals disabled', () => {
  const bands = [], fills = [];
  const noop = () => {};
  const ctx = { save: noop, restore: noop, setTransform: noop, fillRect() { fills.push(this.fillStyle); },
    createLinearGradient(...orientation) {
      const stops = [];
      bands.push({ orientation, stops });
      return { addColorStop: (at, color) => stops.push([at, color]) };
    } };
  const frame = { width: 1200, height: 700, ratio: 1, dt: 0.016 };
  create().paint(ctx, frame, { cloudVisual: 0.45, lowCloudVisual: 0.15, highCloudVisual: 0.61, stormClearing: 0.95 },
    { night: 0.4, twilight: 1, descending: true, east: -1, north: 0 }, 0);
  assert.equal(bands.length, 1);
  assert(bands[0].orientation[0] < bands[0].orientation[2]);
  assert.match(bands[0].stops[0][1], /^rgba\(255,137,78,0\.\d+\)$/);
  assert.match(bands[0].stops.at(-1)[1], /^rgba\(176,112,171,0\.\d+\)$/);
  assert(fills.length >= 3);
});

test('visibility rays stop at walls and pass through a deliberately opened aperture', () => {
  const ring = sight.rectangle(5, 0, 1, 5);
  const observer = { x: 5, y: 0, angle: 0, range: 14 };
  assert.deepEqual(sight.trace(observer, sight.walls([ring]))[0], [6, 0]);
  const open = sight.walls([ring], [{ x: 6, y: 0, tx: 0, ty: 1, half: 0.6 }]);
  assert.deepEqual(sight.trace(observer, open)[0], [19, 0]);
  assert.deepEqual(sight.trace({ ...observer, y: 1 }, open)[0], [6, 1]);
  const obscured = sight.trace({ ...observer, angle: Math.PI, cone: 0.6, close: 3 }, []);
  assert.deepEqual(obscured[0], [8, 0]);
});

test('the nearest cabinet is painted after the shadow, without repainting an obstacle behind it', () => {
  const painted = [];
  const noop = () => {};
  const ctx = { save: noop, restore: noop, beginPath: noop, rect: noop, moveTo: noop, lineTo: noop,
    closePath: noop, arc: noop, clip() { painted.push('clip'); }, fill() { painted.push('shadow'); } };
  const cabinet = { paint() { painted.push('cabinet'); }, label() { painted.push('label'); } };
  const hidden = { paint() { assert.fail('the cabinet blocks the rear object'); } };
  const edges = [
    ...sight.walls([sight.rectangle(3, 0, 0.5, 2)], [], cabinet),
    ...sight.walls([sight.rectangle(7, 0, 0.5, 0.6)], [], hidden),
  ];
  const observer = { x: 0, y: 0, angle: 0, range: 10 };
  assert.deepEqual(sight.trace(observer, edges)[0], [2.5, 0]);
  const mask = sight.create();
  const bounds = { left: -10, top: -10, right: 10, bottom: 10 };
  mask.paint(ctx, bounds, observer, 0, 1, () => edges);
  assert.deepEqual(painted, ['shadow', 'shadow', 'clip', 'cabinet', 'label']);
  assert(mask.contains({ x: 2.4, y: 0 }));
  assert(!mask.contains({ x: 3, y: 0 }), 'the cosmetic fade does not expose the area behind a solid surface');
  assert(mask.contains({ x: -5, y: -0.02 }), 'angle wrap does not erroneously cover the visible area');
  mask.paint(ctx, bounds, observer, 300, 1, () => assert.fail('an unchanged scene should reuse the mask'));
});

test('switching from 3D visibility to a 2D mask uses the latest rays without a second wall query', () => {
  const mask = sight.create();
  const eye = { x: 0, y: 0, range: 10 };
  const box = { left: -12, top: -12, right: 12, bottom: 12 };
  const paints = [], outlines = [];
  const noop = () => {};
  const ctx = { save: noop, restore: noop, beginPath: noop, rect: noop, lineTo: noop,
    closePath: noop, arc: noop, clip: noop, fill: noop, moveTo(x, y) { if (x > 0) outlines.push([x, y]); } };
  const panels = [2, 4, 6].map(x => [x, -2, 0, 4, { paint() { paints.push(x); } }]);
  const noQuery = () => assert.fail('an unchanged scene should not cast again on a view switch');
  mask.update(eye, 0, 1, () => [panels[0]]);
  assert(!mask.contains({ x: 3, y: 0 }));
  mask.update(eye, 50, 2, () => [panels[1]]);
  assert(mask.contains({ x: 3, y: 0 }));
  assert(!mask.contains({ x: 5, y: 0 }));
  mask.paint(ctx, box, eye, 51, 2, noQuery);
  mask.shade(ctx, box);
  mask.update(eye, 100, 3, () => [panels[2]]);
  assert(mask.contains({ x: 5, y: 0 }));
  mask.paint(ctx, box, eye, 101, 3, noQuery);
  assert.deepEqual(paints, [4, 4, 6]);
  assert.deepEqual(outlines, [[4, 0], [5.2, 0], [4, 0], [5.2, 0], [6, 0], [7.2, 0]]);
  const hits = [];
  const polygon = sight.trace(eye, panels, hits);
  assert.equal(hits.length, polygon.length);
  assert.deepEqual(hits[0], [0, panels[0][4]]);
});

test('actor visibility follows the same real aperture and beam as the softened mask', () => {
  const mask = sight.create();
  const observer = { x: 0, y: 0, angle: 0, range: 4, beamRange: 12 };
  const ring = sight.rectangle(3, 0, 0.5, 2);
  mask.update(observer, 0, 'closed', () => sight.walls([ring]));
  assert(!mask.contains({ x: 7, y: 0 }));
  mask.update(observer, 100, 'open', () => sight.walls([ring], [
    { x: 2.5, y: 0, tx: 0, ty: 1, half: 0.6 }, { x: 3.5, y: 0, tx: 0, ty: 1, half: 0.6 },
  ]));
  assert(mask.contains({ x: 7, y: 0 }));
  assert(!mask.contains({ x: 0, y: 7 }));
  assert(!mask.contains({ x: 5, y: 1.5 }));
});

test('a forward beam extends the visible radius without lighting the sides or penetrating walls', () => {
  const eye = { x: 0, y: 0, angle: 0, range: 4, beamRange: 9 };
  const boundary = sight.trace(eye, []);
  assert.deepEqual(boundary[0], [9, 0]);
  assert(boundary.some(([x, y]) => Math.abs(x) < 1e-8 && Math.abs(y - 4) < 1e-8));
  const wall = sight.walls([sight.rectangle(6, 0, 0.5, 3)]);
  assert.deepEqual(sight.trace(eye, wall)[0], [5.5, 0]);
  const mask=sight.create();
  mask.update(eye, 10, 'same', ()=>[]);
  assert(mask.contains({x:6,y:3}));
  mask.update({...eye,beamCos:Math.cos(0.35)}, 12, 'same', ()=>[]);
  assert(!mask.contains({x:6,y:3}));
  assert(mask.contains({x:6,y:1}));
});

test('two distant players get independent weather on the same server', async () => {
  let now = 150000;
  const conditions = worldWeather.create({
    width: 10000, height: 10000, geoBounds: { north: 57, south: 56, west: 46, east: 47 },
  }, { wallTime: () => now, load: async ({ longitude }) => ({ temperature: longitude < 46.5 ? 2 : 7 }) });
  conditions(200, 500);
  await new Promise(setImmediate);
  now += 1001;
  conditions(9800, 500);
  await new Promise(setImmediate);
  assert.equal(conditions(200, 500).weather.temperature, 2);
  assert.equal(conditions(9800, 500).weather.temperature, 7);
});

test('surface cover is anchored to world coordinates and thaws into slush before drying', () => {
  const ground = surface.create({
    ground: (x) => x < 16 ? 'asphalt' : 'dirt',
    clear: (x) => x < 56,
    sheltered: (x) => x > 16 ? 1 : 0,
    elevation: () => 100,
  });
  const drawn = [];
  let stamp;
  const ctx = { save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo(x, y) { stamp = [x, y]; },
    lineTo() {}, ellipse(x, y) { stamp = [x, y]; }, fill() { drawn.push([this.fillStyle, ...stamp]); }, stroke() {} };
  ground.update(1, 10, 10, { temperature: -7, snow: 1, wet: 1, ice: 0.9 });
  function capture(box) {
    drawn.length = 0;
    ground.paint(ctx, box);
    return drawn.slice();
  }
  const first = capture({ left: 0, top: 0, right: 45, bottom: 30 });
  const second = capture({ left: 8, top: 8, right: 45, bottom: 30 });
  for (const color of ['#e5edef', '#466675', '#9dd9eb', '#f1f7fb']) assert(first.some(([ink]) => ink === color));
  assert(second.every((stamp) => first.some((original) => original.join() === stamp.join())));
  assert(first.every(([, x]) => x <= 56));
  assert(ground.at(28, 12).snow > 0.2);
  for (let i = 0; i < 32; i++) ground.update(1, 10, 10, { temperature: 7, snow: 0 });
  const thaw = capture({ left: 0, top: 0, right: 45, bottom: 30 });
  assert(thaw.some(([color]) => color === '#afb7b7'));
  for (let i = 0; i < 600; i++) ground.update(1, 10, 10, { temperature: 9 });
  assert.deepEqual(capture({ left: 0, top: 0, right: 45, bottom: 30 }), []);
  const dem = { columns: 2, rows: 2, heights: [0, 8, 4, 12] };
  assert.equal(surface.elevationAt(dem, { left: 10, top: 20, width: 2, height: 2 }, 11, 21), 6);
});

test('turning off continuous snow keeps local drifts and physical cover', () => {
  const ground = surface.create({ ground: () => 'grass', clear: () => true, sheltered: () => 1, elevation: () => 50 });
  const painted = new Set();
  const ignore = () => {};
  const ctx = { save: ignore, restore: ignore, beginPath: ignore, closePath: ignore, moveTo: ignore, lineTo: ignore, ellipse: ignore,
    fill() { painted.add(this.fillStyle); }, stroke: ignore };
  ground.update(1, 0, 0, { temperature: -8, snow: 1 });
  const box = { left: -50, top: -50, right: 50, bottom: 50 };
  ground.paint(ctx, box, 0);
  assert(painted.has('#f1f7fb'), 'snow drifts remain visible');
  assert(!painted.has('#e5edef'), 'continuous cover is hidden');
  assert(ground.at(5, 10).snow > 0.15, 'the physical snow state is unchanged');
  ground.update(600, 0, 0, { temperature: -8, snow: 1, snowDepth: 0.4 });
  let deepest = 0;
  for (let x = -20; x <= 20; x++) for (let y = -20; y <= 20; y++) {
    const depth = ground.snowHeightAt(x, y);
    assert.equal(depth, ground.at(x, y).snowDepth);
    deepest = Math.max(deepest, depth);
  }
  assert(deepest > 0.5 && deepest <= 1.7, 'sheltered snow banks rise above the regional depth');
  ground.update(600, 0, 0, { temperature: 12, snow: 0, snowDepth: 0 });
  assert.equal(ground.snowHeightAt(5, 10), 0, 'snow depth melts away as the weather warms');
});

test('snow and dampness use joined terrain tiles with less snow on pavement and no cover inside obstacles', () => {
  const drawn = [];
  const canvas = () => {
    const tile = {};
    tile.getContext = () => ({
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (image) => { tile.image = image; },
    });
    return tile;
  };
  const ground = surface.create({ canvas, elevation: () => null, sheltered: () => 0,
    ground: (x) => x < 30 ? 'asphalt' : 'grass', clear: (x) => x < 80 });
  ground.update(1, 0, 0, { temperature: -6, wet: 0.3, snow: 1 });
  const ignore = () => {};
  ground.paint({ save: ignore, restore: ignore, beginPath: ignore, moveTo: ignore, lineTo: ignore, fill: ignore,
    stroke: ignore, closePath: ignore, drawImage: (tile, x, y, w, h) => drawn.push({ tile, x, y, w, h }) },
  { left: 2, top: 3, right: 90, bottom: 90 });
  assert.equal(drawn.length, 2);
  const snow = drawn[1];
  const alpha = (col) => snow.tile.image.data[col * 4 + 3];
  assert(alpha(12) < alpha(31));
  assert.equal(alpha(60), 0);
  assert.deepEqual([snow.x, snow.y, snow.w, snow.h], [0, 0, 96, 96]);
});

test('weather textures are baked over multiple frames and nearby invalidation keeps distant tiles', () => {
  let now = 0;
  const canvas = () => ({ getContext() { return {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
  }; } });
  const ground = surface.create({ canvas, workBudgetMs: 3, clock: () => now,
    ground: () => 'grass', sheltered: () => 0, elevation: () => null, clear: () => { now += 1 / 64; return true; } });
  const ignore = () => {};
  const drawn = [];
  const ctx = { save: ignore, restore: ignore, beginPath: ignore, moveTo: ignore, lineTo: ignore, fill: ignore,
    stroke: ignore, closePath: ignore, drawImage: (tile, x) => drawn.push({ tile, x }) };
  const box = { left: 2, top: 3, right: 145, bottom: 90 };
  ground.update(1, 0, 0, { temperature: -6, wet: 0, snow: 1 });
  ground.paint(ctx, box);
  assert.equal(drawn.length, 0, 'the renderer does not synchronously bake visible textures');
  for (let frame = 0; frame < 45; frame++) ground.paint(ctx, box);
  const distantTexture = drawn.find(({ x }) => x === 96)?.tile;
  assert(distantTexture, 'incremental work makes the texture available');
  ground.invalidate({ left: 7, top: 8, right: 11, bottom: 12 });
  drawn.length = 0;
  ground.paint(ctx, box);
  assert.deepEqual(drawn, [{ tile: distantTexture, x: 96 }]);
});

test('falling snow differs from snow cover, and rain, snow and fog reach the renderer', () => {
  const conditions = (code, extra = {}) => decode({
    temperature_2m: 0, weather_code: code, wind_speed_10m: 2, wind_direction_10m: 0, ...extra,
  });
  assert.equal(conditions(0, { snow_depth: 0.1 }).snowVisual, 0);
  assert(conditions(0, { snow_depth: 0.1 }).snow > 0);
  assert.match(conditions(0, { snow_depth: 0.1 }).label, /^Ясно/);
  assert.match(conditions(61, { snow_depth: 0.1 }).label, /^Дождь/);
  assert.match(conditions(85).label, /^Снег/);
  assert(conditions(85).snowVisual > 0);
  const frame = { width: 1280, height: 720, ratio: 1, dt: 0.2 };
  const sun = { night: 0, twilight: 0 };
  function draw(conditions, reduced, density = 1) {
    const effects = { drops: 0, flakes: 0, fog: 0 };
    const ignore = () => {};
    const ctx = { save: ignore, restore: ignore, setTransform: ignore, fillRect: ignore, beginPath: ignore,
      moveTo: ignore, lineTo: () => effects.drops++, arc: () => effects.flakes++, stroke: ignore, fill: ignore,
      createRadialGradient: () => { effects.fog++; return { addColorStop: ignore }; } };
    create(reduced).paint(ctx, frame, conditions, sun, 1, density);
    return effects;
  }
  assert(draw(conditions(63, { rain: 1 })).drops > 0);
  assert(draw(conditions(73, { snowfall: 1 })).flakes > 0);
  const downpour = conditions(63, { rain: 1 });
  assert(draw(downpour, false, 0.4).drops < draw(downpour, false).drops / 2);
  assert.equal(draw(conditions(48)).fog, 1);
  assert.equal(draw(conditions(63, { rain: 1 }), true).drops, 0);
});
test('landform sampling distinguishes gullies, crests and a uniform slope', () => {
  const { landform } = require('../dist/environment-view.js');
  assert(landform(x => x * x / 1000, 0, 0).eastProfile < -10);
  assert(landform((x, y) => 100 - (x * x + y * y) / 1000, 0, 0).northProfile > 10);
  const slope = landform(x => 100 + x / 8, 0, 0);
  assert.equal(slope.eastProfile, 0);
  assert(slope.shade > 0.08);
  assert.equal(landform(x => x < 0 ? null : 100, 0, 0), null);
});
test('local festivities use the actual calendar, regional motifs and live-time switch', () => {
  const {at} = require('../dist/festivals.js');
  const layout = require('../dist/landmark-regions.js').layout(require('../dist/volga-regions.js').extent);
  const local = (id,date,live=true) => at(Date.parse(date),[layout.primary,...layout.regions].find(r=>r.id===id),live);
  for (const location of [layout.primary,...layout.regions]) {
    assert(local(location.id,'2026-12-24T11:00Z').colors.length>=3,location.id);
    assert(local(location.id,'2026-12-24T11:00Z').firColors.length>=3,location.id);
    assert.equal(local(location.id,'2026-12-24T11:00Z',false),null);
  }
  assert.equal(local('volga','2026-12-14T01:00Z').shape,'tree');
  assert.equal(local('volga','2026-12-09T20:59Z'),null);
  assert.equal(local('volga','2026-12-09T21:00Z').firTheme,'fir');
  assert.equal(local('volga','2027-01-14T20:59Z').firTheme,'fir');
  assert.equal(local('volga','2027-01-14T21:00Z'),null);
  assert.equal(local('paris','2027-01-07T22:59Z').firTheme,'gold');
  assert.equal(local('paris','2027-01-07T23:00Z'),null);
  assert.equal(local('volga','2027-02-14T11:00Z').firColors,undefined);
  assert.equal(local('sydney','2026-12-09T15:00Z').kind,'summer');
  assert.equal(local('new-york','2026-12-09T15:00Z'),null);
  assert.equal(local('kyoto','2027-04-04T12:00Z').kind,'sakura');
  assert.equal(local('samarkand','2027-03-21T12:00Z').kind,'navruz');
  assert.equal(local('singapore','2026-02-17T06:00Z').kind,'lunar');
  assert.equal(local('rio','2026-02-16T12:00Z').kind,'carnival');
  assert.equal(local('paris','2027-07-14T19:00Z').kind,'navy');
  assert.equal(local('new-york','2027-10-31T12:00Z').kind,'pumpkin');
});
