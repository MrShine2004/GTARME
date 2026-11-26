'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { decode } = require('../dist/weather.js');
const { daylight, create } = require('../dist/weather-view.js');

test('daylight follows the coordinates and season using the same UTC time', () => {
  const summer = Date.UTC(2026, 5, 21, 8, 50);
  assert.equal(daylight(summer, 56.63, 47.89).night, 0);
  assert(daylight(summer + 12 * 3600000, 56.63, 47.89).night > 0.9);
  assert.equal(daylight(Date.UTC(2026, 11, 21, 20, 50), 56.63, 47.89).night, 1);
  const sameTime = Date.UTC(2026, 2, 21, 3);
  assert(daylight(sameTime, 56.63, 47.89).night < daylight(sameTime, 56.63, 0).night);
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
