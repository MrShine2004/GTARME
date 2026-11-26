import { writeFileSync } from 'node:fs';
import { extractPbf } from './pbf-region.mjs';
import world from '../world-geography.cjs';
import geo from '../dist/geography.js';

const { district } = world;
const { west, east, north, south } = district.geoBounds;
const grid = geo.world(district);
const usedStops = new Set([1752570650, 13245583263, 1752576488, 369811983, 364338362, 355265790]);
const classify = (tag) => tag.amenity === 'police' ? 'police' :
  tag.highway === 'bus_stop' || (tag.public_transport === 'platform' && tag.bus === 'yes') ? 'stop' : null;
const { snapshot, elements } = extractPbf(process.argv[2] || 'outputs/region-mari-el.pbf',
  (lat, lon) => lat >= south && lat <= north && lon >= west && lon <= east,
  (type, tags, id) => type !== 'relation' && (classify(tags) === 'police' || usedStops.has(id) && classify(tags) === 'stop') &&
    tags.disused !== 'yes' && tags.access !== 'no');
const anchors = elements.map(({ id, type, tags, lat, lon, geometry }) => {
  const points = type === 'node' ? [{ lat, lon }] : geometry;
  const center = points.reduce((result, point) => ({ lon: result.lon + point.lon / points.length,
    lat: result.lat + point.lat / points.length }), { lat: 0, lon: 0 });
  const { x, y } = grid.toWorld(center.lon, center.lat);
  const kind = classify(tags);
  return { id: `${type}/${id}`, kind, name: tags['name:ru'] || tags.name || (kind === 'police' ? 'Отдел полиции' : 'Остановка'),
    x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
});
writeFileSync(new URL('../service-anchors.json', import.meta.url),
  `{\n  "source": "OpenStreetMap",\n  "snapshot": "${snapshot}",\n  "anchors": [\n    ${anchors.map((item) => JSON.stringify(item)).join(',\n    ')}\n  ]\n}\n`);
console.log(anchors.reduce((counts, { kind }) => ({ ...counts, [kind]: (counts[kind] || 0) + 1 }), {}));
