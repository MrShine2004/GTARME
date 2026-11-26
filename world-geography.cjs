'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const geo = require('./dist/geography.js');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'dist/district-data.js'), 'utf8'), context);
const { DistrictData: district } = context.window;

const water = district.water.map((shape) => {
  const rings = geo.ringsOf(shape);
  return { rings, bounds: geo.boundsOf(rings[0]) };
});
const buckets = new Map();
const size = 1000;
for (const body of water) {
  const { left, top, right, bottom } = body.bounds;
  for (let x = Math.floor(left / size); x <= Math.floor(right / size); x++) {
    for (let y = Math.floor(top / size); y <= Math.floor(bottom / size); y++) {
      const key = `${x}:${y}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(body);
    }
  }
}

function isWater(x, y) {
  const nearby = buckets.get(`${Math.floor(x / size)}:${Math.floor(y / size)}`) || [];
  return nearby.some(({ bounds: b, rings }) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom &&
    geo.containsBuilding(rings, x, y));
}

module.exports = { district, water, isWater };
