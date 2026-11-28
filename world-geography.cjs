'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const geo = require('./dist/geography.js');
const waterIce = require('./dist/water-ice.js');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'dist/district-data.js'), 'utf8'), context);
const { DistrictData: district } = context.window;
const regional = require('./dist/neighbor-geography.js');
for (const layer of ['roads', 'water', 'settlements']) district[layer].push(...regional[layer]);

const rowSize = 128;
function indexWaterRing(ring) {
  if (ring.length < 48) return (x, y) => geo.containsRing(ring, x, y);
  // A horizontal ray can only cross edges whose vertical span covers its row.
  const rows = new Map();
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if (ay === by) continue;
    const first = Math.floor(Math.min(ay, by) / rowSize);
    const last = Math.floor(Math.max(ay, by) / rowSize);
    for (let row = first; row <= last; row++) {
      let edges = rows.get(row);
      if (!edges) rows.set(row, edges = []);
      edges.push(ax, ay, bx, by);
    }
  }
  return (x, y) => {
    const edges = rows.get(Math.floor(y / rowSize));
    if (!edges) return false;
    let inside = false;
    for (let i = 0; i < edges.length; i += 4) {
      const ax = edges[i], ay = edges[i + 1], bx = edges[i + 2], by = edges[i + 3];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  };
}

const water = district.water.map((shape) => {
  const rings = geo.ringsOf(shape);
  const [outer, ...holes] = rings.map(indexWaterRing);
  const bounds = geo.boundsOf(rings[0]);
  return { rings, bounds, canFreeze: waterIce.suitable(rings[0], bounds, shape.kind),
    contains: (x, y) => outer(x, y) && !holes.some((ring) => ring(x, y)) };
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

function waterAt(x, y) {
  const nearby = buckets.get(`${Math.floor(x / size)}:${Math.floor(y / size)}`) || [];
  return nearby.find(({ bounds: b, contains }) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom && contains(x, y));
}

const isWater = (x, y) => Boolean(waterAt(x, y));
const frozenAt = (x, y, weather) => weather?.waterFreeze >= 0.2 ? waterIce.stage(waterAt(x, y), weather) : 0;

module.exports = { district, water, waterAt, frozenAt, isWater };
