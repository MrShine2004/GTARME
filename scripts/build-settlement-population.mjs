import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extractPbf } from './pbf-region.mjs';

const require = createRequire(import.meta.url);
const { district } = require('../world-geography.cjs');
const grid = require('../dist/geography.js').world(district);
const { west, east, south, north } = district.geoBounds;
const [source = 'outputs/region-mari-el.pbf'] = process.argv.slice(2);
const { elements, snapshot } = extractPbf(source,
  (lat, lon) => lat >= south && lat <= north && lon >= west && lon <= east,
  (type, tags) => type === 'node' && /^(city|town|village|hamlet|isolated_dwelling)$/.test(tags.place) &&
    /^[1-9][0-9]*$/.test(tags.population || ''));

const places = [];
const seen = new Set();
for (const place of district.settlements) {
  let match, distance = 420;
  for (const entry of elements) {
    if (entry.tags.place !== place.kind || (entry.tags.name !== place.name && entry.tags['name:ru'] !== place.name)) continue;
    const at = grid.toWorld(entry.lon, entry.lat);
    const gap = Math.hypot(at.x - place.x, at.y - place.y);
    if (gap >= distance) continue;
    distance = gap;
    match = entry;
  }
  if (!match || seen.has(match.id)) continue;
  seen.add(match.id);
  places.push([place.x, place.y, Number(match.tags.population), match.id]);
}
writeFileSync('settlement-population.json', '{\n  "snapshot": ' + JSON.stringify(snapshot) + ',\n  "places": [\n' +
  places.map((place) => '    ' + JSON.stringify(place)).join(',\n') + '\n  ]\n}\n');
console.log(`Population data matched to ${places.length} settlements.`);
