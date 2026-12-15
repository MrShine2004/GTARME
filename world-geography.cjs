'use strict';

const fs = require('node:fs');
const path = require('node:path');
const geo = require('./dist/geography.js');
const waterIce = require('./dist/water-ice.js');
const landmarkRegions = require('./dist/landmark-regions.js');
const source = (name) => fs.readFileSync(path.join(__dirname, 'dist', name), 'utf8');

const edges = require('./dist/edge-client.js');
function* edgeFeatures(layer) {
  const files = layer === 'water' ? edges.waterFiles : Object.values(edges.regions[0].tiles);
  const seen = new Set();
  for (const file of files) {
    for (const record of JSON.parse(source(file))) {
      if (record.layer !== layer || seen.has(record.id)) continue;
      seen.add(record.id);
      yield record.geometry;
    }
  }
}

function valueEnd(text, start) {
  let nesting = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      while (++i < text.length && text[i] !== '"') if (text[i] === '\\') i++;
    } else if (char === '[' || char === '{') nesting++;
    else if (char === ']' || char === '}') {
      if (--nesting === 0) return i + 1;
    } else if (!nesting && char === ',') return i;
  }
  throw new Error('Incomplete geographic data');
}

function districtStart(text, field) {
  const marker = new RegExp(`^  ${field}:\\s*`, 'm').exec(text);
  if (!marker) throw new Error(`Missing district field: ${field}`);
  return marker.index + marker[0].length;
}

function districtField(text, field) {
  const start = districtStart(text, field);
  return JSON.parse(text.slice(start, valueEnd(text, start)));
}

function neighborFields(text, fields) {
  const data = text.indexOf('const data = {') + 'const data = {'.length;
  if (data < 'const data = {'.length) throw new Error('Missing neighboring geography');
  const result = {};
  let index = data;
  while (text[index] !== '}' && index < text.length) {
    const field = /^\s*"([a-zA-Z]+)"\s*:\s*/.exec(text.slice(index, index + 80));
    if (!field) throw new Error('Invalid neighboring geography field');
    const start = index + field[0].length;
    const end = valueEnd(text, start);
    if (fields.includes(field[1])) result[field[1]] = JSON.parse(text.slice(start, end));
    index = end;
    if (text[index] === ',') index++;
  }
  return result;
}

function loadDistrict() {
  let primary = source('district-data.js');
  const district = Object.fromEntries(['width', 'height', 'metersPerUnit', 'geoBounds', 'spawn', 'water', 'settlements']
    .map((field) => [field, districtField(primary, field)]));
  primary = null;
  const regional = neighborFields(source('neighbor-geography.js'), ['water', 'settlements']);
  for (const layer of ['water', 'settlements']) for (const value of regional[layer]) district[layer].push(value);
  Object.assign(district, require('./dist/volga-regions.js').extent);
  const locations = landmarkRegions.layout(district);
  Object.assign(district, { locations, width: locations.width });
  district.settlements.push(...edges.settlements);
  district.water.push(...edges.sharedWater);
  for (const ring of edgeFeatures('water')) district.water.push(ring);
  const volga = neighborFields(source('volga-geography.js'), ['water', 'settlements']);
  for (const layer of ['water', 'settlements']) for (const value of volga[layer]) district[layer].push(value);
  for (const region of locations.regions) {
    district.settlements.push({ x: region.x, y: region.y, name: region.name, kind: 'town' });
    for (const { layer, geometry } of landmarkNetwork(region.id)) if (layer === 'water') district.water.push(geometry);
  }
  return district;
}

const landmarkNetwork = (id) => JSON.parse(source(`landmark-${id}-network.json`));

function* roadSources() {
  const primary = source('district-data.js');
  yield { text: primary, start: districtStart(primary, 'roads') };
  for (const name of ['neighbor-geography.js', 'volga-geography.js']) {
    const text = source(name);
    const marker = 'const data = {"roads":';
    const index = text.indexOf(marker);
    if (index < 0) throw new Error(`Missing roads in ${name}`);
    yield { text, start: index + marker.length };
  }
}

function roadCapacity() {
  let points = edges.capacity;
  for (const { text, start } of roadSources()) {
    const end = valueEnd(text, start);
    for (let i = start; i < end; i++) {
      if (text[i] === '[' && (text[i + 1] === '-' || (text[i + 1] >= '0' && text[i + 1] <= '9'))) points++;
    }
  }
  for (const { id } of district.locations.regions) {
    for (const { layer, geometry } of landmarkNetwork(id)) if (layer === 'roads') points += geometry.points.length;
  }
  return points;
}

function* rawRoads() {
  for (const { text, start } of roadSources()) {
    for (let i = start + 1; i < text.length;) {
      if (/\s|,/.test(text[i])) { i++; continue; }
      if (text[i] === ']') break;
      const end = valueEnd(text, i);
      yield JSON.parse(text.slice(i, end));
      i = end;
    }
  }
  for (const { id } of district.locations.regions) {
    for (const { layer, geometry } of landmarkNetwork(id)) if (layer === 'roads') yield geometry;
  }
  yield* edgeFeatures('roads');
}

const reversedRoads = new Set(require('./road-directions.json'));
function* readRoads(correctDirection = true) {
  for (const road of rawRoads()) {
    if (correctDirection && road.oneway) {
      const points = road.points;
      if (reversedRoads.has(points.length+'|'+points[0]+'|'+points.at(-1))) points.reverse();
    }
    yield road;
  }
}
const district = loadDistrict();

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

module.exports = { district, readRoads, roadCapacity, water, waterAt, frozenAt, isWater };
