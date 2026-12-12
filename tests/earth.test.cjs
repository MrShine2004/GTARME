'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { advance, visibleTiles, footprint } = require('../dist/earth-view.js');
const { district } = require('../world-geography.cjs');
const { layout } = require('../dist/landmark-regions.js');

test('all playable regions use the same footprint and marker rules', () => {
  const { regions } = layout(district);
  for (const place of [{ bounds: district.geoBounds }, ...regions]) {
    assert.equal(footprint(place, 3, 1), null);
    const box = footprint(place, 3000, 1000);
    assert(box && box.width > 11 && box.height > 11);
    assert.equal(box.lon, (place.bounds.west + place.bounds.east) / 2);
    assert.equal(box.lat, (place.bounds.north + place.bounds.south) / 2);
  }
});

test('the same flight can cross the antimeridian and the poles', () => {
  const east = advance({ lon: 179.9, lat: 0, heading: 90 }, 30000);
  assert(east.lon < -179 && east.lon > -180);
  assert(Math.abs(east.lat) < 1e-8);
  const north = advance({ lon: 17, lat: 89.9, heading: 0 }, 30000);
  assert(north.lat < 89.9 && Math.abs(north.lon + 163) < 1e-6);
  assert(Math.abs(north.heading) > 179);
});

test('NASA tiles use their documented WGS84 grid, including partial polar and eastern tiles', () => {
  const tiles = visibleTiles(-180, 90, 180, -90, 1);
  assert.equal(tiles.length, 6);
  assert.deepEqual(tiles.at(-1), { key: '1/1/2', west: 108, north: -54, span: 144, width: 72, height: 36 });
  const sydney = visibleTiles(151.1, -33.8, 151.3, -34, 7);
  assert(sydney.some(({ west, north, span }) => west <= 151.22 && west + span > 151.22 && north >= -33.87 && north - span < -33.87));
});
