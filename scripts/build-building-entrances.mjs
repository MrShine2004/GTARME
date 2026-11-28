import fs from 'node:fs';
import { extractPbf } from './pbf-region.mjs';
import land from '../world-geography.cjs';
import shapes from '../building-geometry.cjs';
import geography from '../dist/geography.js';

const extracts = process.argv.slice(2);
if (!extracts.length) throw new Error('Usage: node scripts/build-building-entrances.mjs <OpenStreetMap .pbf> [...]');
const { district } = land;
const grid = geography.world(district);
const { north, south, west, east } = district.geoBounds;
const bounds = (lat, lon) => lat <= north && lat >= south && lon >= west && lon <= east;
const priorities = new Map([['main', 0], ['home', 1], ['staircase', 2], ['yes', 3], ['secondary', 4]]);
const walls = new Map();
const snapshots = [];
const tolerance = 0.55;

function distanceToWall([x, y], ring) {
  let nearest = Infinity;
  for (let index = 0; index < ring.length; index++) {
    const [ax, ay] = ring[index];
    const [bx, by] = ring[(index + 1) % ring.length];
    const dx = bx - ax, dy = by - ay;
    const length = dx * dx + dy * dy;
    if (!length) continue;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length));
    nearest = Math.min(nearest, Math.hypot(ax + t * dx - x, ay + t * dy - y));
  }
  return nearest;
}

const used = new Set();
for (const filename of extracts) {
  const { elements, snapshot } = extractPbf(filename, bounds, (type, tags) => type === 'node' &&
    priorities.has(tags.entrance) && !['no', 'emergency', 'delivery'].includes(tags.access) &&
    (!tags.level || tags.level.split(';').some((level) => Number(level) === 0)), { onlyNodes: true });
  snapshots.push(snapshot);
  for (const { id, lat, lon, tags } of elements) {
    if (used.has(id)) continue;
    used.add(id);
    const { x, y } = grid.toWorld(lon, lat);
    const around = { left: x - tolerance, right: x + tolerance, top: y - tolerance, bottom: y + tolerance };
    const candidates = [...shapes.buildingsIn(around)].map(({ key, rings }) => ({ key, gap: distanceToWall([x, y], rings[0]) }))
      .filter(({ gap }) => gap <= tolerance).sort((a, b) => a.gap - b.gap);
    const [nearest, next] = candidates;
    if (!nearest || next && next.gap - nearest.gap < 0.12) continue;
    if (!walls.has(nearest.key)) walls.set(nearest.key, []);
    walls.get(nearest.key).push([Math.round(x * 100) / 100, Math.round(y * 100) / 100, id, tags.entrance]);
  }
  console.log({ snapshot, mappedEntrances: elements.length });
}

const buildings = [...walls.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([id, entries]) => [id,
  entries.sort((a, b) => priorities.get(a[3]) - priorities.get(b[3]) || a[2] - b[2]).slice(0, 5)]);
const rows = buildings.map(([id, entries]) => `    ${JSON.stringify(id)}: ${JSON.stringify(entries)}`);
fs.writeFileSync('building-entrances.json', `{
  "source": "OpenStreetMap contributors",
  "license": "ODbL-1.0",
  "attribution": "https://www.openstreetmap.org/copyright",
  "snapshots": ${JSON.stringify(snapshots)},
  "buildings": {
${rows.join(',\n')}
  }
}
`);
console.log({ buildings: walls.size, associatedEntrances: buildings.reduce((sum, [, entries]) => sum + entries.length, 0) });
