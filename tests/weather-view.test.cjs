'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { decode } = require('../dist/weather.js');
const { daylight, create } = require('../dist/weather-view.js');
const surface = require('../dist/surface-weather.js');

test('daylight follows the coordinates and season using the same UTC time', () => {
  const summer = Date.UTC(2026, 5, 21, 8, 50);
  assert.equal(daylight(summer, 56.63, 47.89).night, 0);
  assert(daylight(summer + 12 * 3600000, 56.63, 47.89).night > 0.9);
  assert.equal(daylight(Date.UTC(2026, 11, 21, 20, 50), 56.63, 47.89).night, 1);
  const sameTime = Date.UTC(2026, 2, 21, 3);
  assert(daylight(sameTime, 56.63, 47.89).night < daylight(sameTime, 56.63, 0).night);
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
    lineTo() {}, fill() { drawn.push([this.fillStyle, ...stamp]); }, stroke() {} };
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

test('falling snow differs from snow cover, and rain, snow and fog reach the renderer', () => {
  const conditions = (code, extra = {}) => decode({
    temperature_2m: 0, weather_code: code, wind_speed_10m: 2, wind_direction_10m: 0, ...extra,
  });
  assert.equal(conditions(0, { snow_depth: 0.1 }).snowVisual, 0);
  assert(conditions(0, { snow_depth: 0.1 }).snow > 0);
  assert(conditions(85).snowVisual > 0);
  const frame = { width: 1280, height: 720, ratio: 1, dt: 0.2 };
  const sun = { night: 0, twilight: 0 };
  function draw(conditions, reduced) {
    const effects = { drops: 0, flakes: 0, fog: 0 };
    const ignore = () => {};
    const ctx = { save: ignore, restore: ignore, setTransform: ignore, fillRect: ignore, beginPath: ignore,
      moveTo: ignore, lineTo: () => effects.drops++, arc: () => effects.flakes++, stroke: ignore, fill: ignore,
      createRadialGradient: () => { effects.fog++; return { addColorStop: ignore }; } };
    create(reduced).paint(ctx, frame, conditions, sun);
    return effects;
  }
  assert(draw(conditions(63, { rain: 1 })).drops > 0);
  assert(draw(conditions(73, { snowfall: 1 })).flakes > 0);
  assert.equal(draw(conditions(48)).fog, 1);
  assert.equal(draw(conditions(63, { rain: 1 }), true).drops, 0);
});
