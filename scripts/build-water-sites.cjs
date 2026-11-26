'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const geo = require('../dist/geography.js');
const { shotBlocked } = require('../building-geometry.cjs');
const dist = path.join(__dirname, '../dist');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(dist, 'district-data.js'), 'utf8'), context);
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

module.exports = { district, isWater };

if (require.main === module) buildJetSkiSites();

function buildJetSkiSites() {
  const offsets = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
  const radial = Array.from({ length: 24 }, (_, index) => [Math.cos(index * Math.PI / 12), Math.sin(index * Math.PI / 12)]);
  const sites = [];
  for (const [route, { name, points }] of district.ferries.entries()) {
    for (const [bank, endpoint] of [points[0], points.at(-1)].entries()) {
      const [originX, originY] = endpoint;
      const shoreline = water.filter(({ bounds: b }) => originX >= b.left - 100 && originX <= b.right + 100 &&
        originY >= b.top - 100 && originY <= b.bottom + 100);
      if (!shoreline.length) continue;
      const next = bank ? points.at(-2) : points[1];
      const course = Math.atan2(next[1] - originY, next[0] - originX);
      let found;
      for (const radius of [10, 14, 18, 24, 32, 42, 56, 75, 95]) {
        for (const [dx, dy] of radial) {
          // Leave the ferry's own path clear.
          if (Math.abs((dy * Math.cos(course) - dx * Math.sin(course)) * radius) < 7) continue;
          const x = Math.round((originX + dx * radius) * 10) / 10;
          const y = Math.round((originY + dy * radius) * 10) / 10;
          if (!offsets.every(([ox, oy]) => isWater(x + 1.1 * ox, y + 1.1 * oy))) continue;
          for (const [sx, sy] of radial) {
            const shoreX = Math.round((x + sx * 5.5) * 10) / 10;
            const shoreY = Math.round((y + sy * 5.5) * 10) / 10;
            if (!offsets.every(([ox, oy]) => !isWater(shoreX + ox, shoreY + oy) &&
                shotBlocked(shoreX + ox, shoreY + oy, 0, 0) === null)) continue;
            if (!isWater(x - sx * 10, y - sy * 10)) continue;
            found = { id: `jetski-ferry-${route}-${bank}`, type: 'jetski', name, x, y,
              angle: Math.atan2(-sy, -sx), shoreX, shoreY };
            break;
          }
          if (found) break;
        }
        if (found) break;
      }
      if (found) sites.push(found);
    }
  }

  if (!sites.length) throw new Error('No accessible watercraft sites along the mapped ferry routes');
  fs.writeFileSync(path.join(dist, 'water-transport.js'), `'use strict';\nconst waterTransportSites = ${JSON.stringify(sites, null, 2)};\n` +
    'if (typeof module === "object" && module.exports) module.exports = waterTransportSites;\n' +
    'else window.WaterTransportSites = waterTransportSites;\n');
}
