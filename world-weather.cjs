'use strict';

const { cell, fetchWeather, refreshInterval } = require('./dist/weather.js');
const { world } = require('./dist/geography.js');

function create(district, { load = fetchWeather, wallTime = Date.now } = {}) {
  const grid = world(district);
  const cache = new Map();
  let running = 0;
  let nextRequest = 0;
  return function conditionsAt(x, y, now = wallTime()) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 ||
        x > district.width || y > district.height) return null;
    const { lat, lon } = grid.toGeo(x, y);
    const region = cell(lat, lon);
    const { key } = region;
    let entry = cache.get(key);
    if (!entry && cache.size < 48) {
      entry = { due: 0, weather: null };
      cache.set(key, entry);
    }
    if (entry) {
      cache.delete(key);
      cache.set(key, entry);
    } else if (running < 3 && now >= nextRequest) {
      for (const [oldKey, old] of cache) {
        if (old.running) continue;
        cache.delete(oldKey);
        break;
      }
      entry = { due: 0, weather: null };
      cache.set(key, entry);
    }
    if (entry && !entry.running && now >= entry.due && running < 3 && now >= nextRequest) {
      nextRequest = now + 1000;
      entry.running = true;
      running++;
      Promise.resolve().then(() => load(region)).then((weather) => {
        entry.observed = wallTime();
        entry.weather = weather;
        entry.due = entry.observed + refreshInterval;
      }).catch(() => {
        entry.due = wallTime() + 120000;
      }).finally(() => {
        entry.running = false;
        running--;
      });
    }
    if (!entry?.weather) return null;
    const age = now - entry.observed;
    const weather = age > 4 * 60 * 60 * 1000 && entry.weather.waterFreeze ?
      { ...entry.weather, waterFreeze: 0 } : entry.weather;
    return { key, observed: entry.observed, weather, stale: age >= refreshInterval };
  };
}

module.exports = { create };
