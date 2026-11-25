import fs from 'node:fs';
import vm from 'node:vm';
import { extractPbf } from './pbf-region.mjs';
import geo from '../dist/geography.js';

const [baseFile, pbfFile, parkedFile] = process.argv.slice(2);
if (!baseFile || !pbfFile) throw new Error('Pass the original district-data.js and OSM PBF');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(baseFile, 'utf8'), context);
const district = context.window.DistrictData;
const grid = geo.world(district);
const region = {
  id: 'mari-el', crs: 'EPSG:4326', bounds: district.geoBounds,
  cellSize: 8192, tiles: {},
};
const city = { west: 47.68, south: 56.49, east: 48.13, north: 56.77 };
const cityContains = (lat, lon) => lat >= city.south && lat <= city.north && lon >= city.west && lon <= city.east;
const key = ([x, y]) => `${x},${y}`;

function project(points) {
  return points.map(({ lat, lon }) => {
    const { x, y } = grid.toWorld(lon, lat);
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  });
}

function closedRings(paths) {
  const remaining = paths.filter((ring) => ring.length >= 2);
  const result = [];
  while (remaining.length) {
    const ring = remaining.pop().slice();
    while (key(ring[0]) !== key(ring.at(-1))) {
      const index = remaining.findIndex((r) => key(r[0]) === key(ring.at(-1)) || key(r.at(-1)) === key(ring.at(-1)));
      if (index < 0) break;
      const [next] = remaining.splice(index, 1);
      ring.push(...(key(next[0]) === key(ring.at(-1)) ? next : next.slice().reverse()).slice(1));
    }
    if (ring.length > 3 && key(ring[0]) === key(ring.at(-1))) result.push(ring.slice(0, -1));
  }
  return result;
}

const { elements, snapshot } = extractPbf(pbfFile, cityContains, (type, tags) =>
  type !== 'node' && Boolean(tags.building) && !['no', 'demolished'].includes(tags.building));
const additional = [];
for (const element of elements) {
  const { tags, type } = element;
  const rings = (role) => closedRings(element.members
    .filter((m) => m.type === 'way' && m.geometry && (m.role || 'outer') === role)
    .map((m) => project(m.geometry)));
  const outer = type === 'way' ? closedRings([project(element.geometry)]) : rings('outer');
  const inner = type === 'way' ? [] : rings('inner');
  for (const [index, points] of outer.entries()) {
    const { left, top, right, bottom } = geo.boundsOf(points);
    const center = grid.toGeo((left + right) / 2, (top + bottom) / 2);
    if (!cityContains(center.lat, center.lon)) continue;
    const holes = inner.filter((ring) => geo.containsRing(points, ...ring[0]));
    const levels = Number.parseFloat(tags['building:levels']);
    additional.push({
      id: `osm-${type}-${element.id}-${index}`, points, ...(holes.length ? { holes } : {}),
      ...(tags.building !== 'yes' ? { kind: tags.building } : {}),
      ...(Number.isFinite(levels) ? { levels } : {}),
      ...(tags['roof:shape'] ? { roof: tags['roof:shape'] } : {}),
    });
  }
}

const cells = new Map();
function add(layer, feature, index, points) {
  if (!points?.length) return;
  const record = { id: feature.id || `${layer}-${index}`, layer, geometry: feature };
  const { left, top, right, bottom } = geo.boundsOf(points);
  for (let row = Math.floor((top - 20) / region.cellSize); row <= Math.floor((bottom + 20) / region.cellSize); row++) {
    for (let column = Math.floor((left - 20) / region.cellSize); column <= Math.floor((right + 20) / region.cellSize); column++) {
      const cell = `${column}:${row}`;
      if (!cells.has(cell)) cells.set(cell, []);
      cells.get(cell).push(record);
    }
  }
}
const layers = ['buildings', 'fields', 'forests', 'parks', 'streams'];
district.overviewForests = district.forests.map((shape) => {
  const points = geo.ringsOf(shape)[0];
  const { left, top, right, bottom } = geo.boundsOf(points);
  return Math.max(right - left, bottom - top) >= 1600 ? points.filter((_, i) => i % Math.max(1, Math.floor(points.length / 90)) === 0) : null;
}).filter((points) => points?.length >= 3);
for (const layer of layers) {
  const features = layer === 'buildings' ? [...district[layer], ...additional] : district[layer];
  features.forEach((feature, i) => add(layer, feature, i, geo.ringsOf(feature)[0]));
  delete district[layer];
}
function parkedCars() {
  if (parkedFile) return JSON.parse(fs.readFileSync(parkedFile, 'utf8'));
  const props = new Map();
  for (const filename of fs.readdirSync('dist').filter((name) => /^geo-mari-el-.*\.json$/.test(name))) {
    for (const { layer, id, geometry } of JSON.parse(fs.readFileSync(`dist/${filename}`))) {
      if (layer === 'props') props.set(Number(id.slice('props-'.length)), geometry);
    }
  }
  if (!props.size) throw new Error('Pass the original parked-car export when no regional chunks are available');
  return [...props.entries()].sort(([a], [b]) => a - b).map(([, feature]) => feature);
}

parkedCars().forEach((feature, i) => add('props', feature, i, [[feature.x, feature.y]]));
for (const [cell, features] of cells) {
  const filename = `geo-mari-el-${cell.replace(':', '_')}.json`;
  region.tiles[cell] = filename;
  fs.writeFileSync(`dist/${filename}`, JSON.stringify(features));
}
const header = fs.readFileSync(baseFile, 'utf8').split('window.DistrictData')[0];
const format = (items) => Array.isArray(items) && items.length ? `[\n${items.map((item) => `    ${JSON.stringify(item)}`).join(',\n')}\n  ]` : JSON.stringify(items);
fs.writeFileSync('dist/district-data.js', `${header}window.DistrictData = {\n${Object.entries(district).map(([k,v]) => `  ${k}: ${format(v)}`).join(',\n')}\n};\n`);
const manifest = { regions: [{ ...region, source: district.source, snapshot, city, cityBuildings: additional.length }] };
fs.writeFileSync('dist/geography-regions.js', `'use strict';\n{\n  const data = ${JSON.stringify(manifest)};\n  if (typeof module === 'object' && module.exports) module.exports = data;\n  else window.GeographyRegions = data;\n}\n`);
console.log({ cityBuildings: additional.length, cells: cells.size, snapshot });
