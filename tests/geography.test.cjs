'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const geo = require('../dist/geography.js');

const grid = geo.world({
  width: 283773, height: 170922,
  geoBounds: { west: 45.60421018709827, south: 55.81867705719446, east: 50.22252422206878, north: 57.35364119379083 },
});
const close = (a, b, tolerance = 1e-6) => assert(Math.abs(a - b) < tolerance, `${a} vs ${b}`);

test('Kozmodemyansk and Yoshkar-Ola retain their existing game coordinates', () => {
  for (const [lon, lat, x, y] of [
    [46.546286164123224, 56.332435001281425, 57886, 113713.8],
    [47.88688016708554, 56.6315555268365, 140259, 80406],
    [45.60421018709827, 57.35364119379083, 0, 0],
  ]) {
    const point = grid.toWorld(lon, lat);
    close(point.x, x); close(point.y, y);
    const roundTrip = grid.toGeo(point.x, point.y);
    close(roundTrip.lon, lon); close(roundTrip.lat, lat);
  }
});

test('a regional raster is clipped to its own coverage, including its pixel centers', () => {
  const source = { crs: 'EPSG:4326', west: 45.848, east: 46.846, north: 56.65, south: 56.02 };
  const box = geo.rasterBounds(grid, source);
  assert(box.left > 10000 && box.top > 70000 && box.width < 65000 && box.height < 75000);
  const sample = grid.toGeo(box.left + box.width * 0.37, box.top + box.height * 0.62);
  close(sample.lon, source.west + 0.37 * (source.east - source.west));
  close(sample.lat, source.north - 0.62 * (source.north - source.south));
  assert(grid.toWorld(47.8868, 56.6315).x > box.left + box.width);
  assert.throws(() => geo.rasterBounds(grid, { ...source, crs: 'EPSG:32638' }), /reprojected/);
});
