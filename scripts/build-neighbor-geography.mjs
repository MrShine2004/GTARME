import fs from 'node:fs';
import vm from 'node:vm';
import { extractPbf } from './pbf-region.mjs';
import geography from '../dist/geography.js';

const [chuvashia, mariEl] = process.argv.slice(2);
if (!chuvashia || !mariEl) throw new Error('Pass an OSM PBF for Chuvashia and one for Mari El');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync('dist/district-data.js', 'utf8'), context);
const district = context.window.DistrictData;
const grid = geography.world(district);
const bbox = district.geoBounds;
const inside = (lat, lon, b = bbox) => lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east;
const position = ({ lat, lon }) => {
  const { x, y } = grid.toWorld(lon, lat);
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
};
const city = { west: 47.05, south: 56, east: 47.57, north: 56.22 };
const places = new Set(['city', 'town', 'village', 'hamlet']);
const widths = { motorway: 12, trunk: 11, primary: 10, secondary: 8.8, tertiary: 7, residential: 6, unclassified: 5.4,
  living_street: 5.2, service: 4, track: 3.5, path: 1.6, footway: 1.8, pedestrian: 3, cycleway: 2.3 };
const localWays = new Set(['service', 'track', 'path', 'footway', 'cycleway', 'pedestrian']);
const minorService = new Set(['driveway', 'parking_aisle', 'drive-through']);
const broadWater = new Set(['river', 'reservoir', 'lake', 'oxbow']);
const chunks = new Map();
const cellSize = 8192;
const buildingsByTile = new Set();

function add(region, layer, id, geometry, points) {
  const { left, top, right, bottom } = geography.boundsOf(points);
  for (let x = Math.floor((left - 15) / cellSize); x <= Math.floor((right + 15) / cellSize); x++) {
    for (let y = Math.floor((top - 15) / cellSize); y <= Math.floor((bottom + 15) / cellSize); y++) {
      const name = `geo-${region.id}-${x}_${y}.json`;
      const key = `${x}:${y}`;
      region.tiles[key] = name;
      if (layer === 'buildings') buildingsByTile.add(key);
      if (!chunks.has(name)) chunks.set(name, []);
      chunks.get(name).push({ id, layer, geometry });
    }
  }
}

function rings(paths) {
  const queue = paths.filter((points) => points?.length >= 2).map((points) => points.map(position));
  const key = ([x, y]) => `${x}:${y}`;
  const result = [];
  while (queue.length) {
    const ring = queue.pop();
    while (key(ring[0]) !== key(ring.at(-1))) {
      const end = key(ring.at(-1));
      const next = queue.findIndex((points) => key(points[0]) === end || key(points.at(-1)) === end);
      if (next < 0) break;
      const [remaining] = queue.splice(next, 1);
      if (key(remaining.at(-1)) === end) remaining.reverse();
      ring.push(...remaining.slice(1));
    }
    if (ring.length >= 4 && key(ring[0]) === key(ring.at(-1))) result.push(ring.slice(0, -1));
  }
  return result;
}

function boundsOfRegion(box, id, code, snapshot) {
  return { id, crs: 'EPSG:4326', bounds: box, cellSize, tiles: {}, source: {
    data: 'OpenStreetMap', copyright: 'https://www.openstreetmap.org/copyright',
    license: 'https://opendatacommons.org/licenses/odbl/1-0/', extract: `https://www.osmlab.ru/regions/${code}.pbf`, snapshot,
  } };
}

const address = (tags) => tags['addr:housenumber']?.trim().slice(0, 22);
const isWater = (tags) => tags.natural === 'water' || tags.waterway === 'riverbank' || tags.landuse === 'reservoir';
const isRoad = (tags) => Object.hasOwn(widths, tags.highway?.replace(/_link$/, '')) &&
  tags.access !== 'no' && !['construction', 'proposed'].includes(tags.highway);
const chuv = extractPbf(chuvashia, (lat, lon) => inside(lat, lon), (type, tags) => type === 'node'
  ? address(tags) || places.has(tags.place) : (type === 'way' && isRoad(tags)) || isWater(tags) || Boolean(tags.building) || address(tags));
const oldAddresses = extractPbf(mariEl, (lat, lon) => inside(lat, lon), (type, tags) => type !== 'relation' && address(tags));
const roadGeometry = [], waterGeometry = [], settlements = [];
const chuvash = boundsOfRegion({ ...bbox, east: 48.6, north: 56.42 }, 'chuvash', 'RU-CU', chuv.snapshot);
const mariAddresses = { ...boundsOfRegion(bbox, 'mari-addresses', 'RU-ME', oldAddresses.snapshot), decorationOnly: true };
const visible = ([x, y]) => x >= -30 && y >= -30 && x <= district.width + 30 && y <= district.height + 30;
const centerOf = (points) => {
  const { left, top, right, bottom } = geography.boundsOf(points);
  return [(left + right) / 2, (top + bottom) / 2];
};

function usefulRoad(tags, geometry) {
  if (!localWays.has(tags.highway)) return true;
  if (!geometry.some(({ lat, lon }) => inside(lat, lon, city))) return false;
  if (tags.name || tags.highway === 'cycleway' || tags.highway === 'pedestrian') return true;
  if (tags.highway === 'service' && minorService.has(tags.service)) return false;
  if (tags.highway === 'footway' && tags.footway === 'crossing') return true;
  if (tags.highway === 'footway' || tags.highway === 'path') return false;
  // Keep service and unpaved connections that span a block rather than every driveway.
  const points = geometry.map(position);
  const { left, top, bottom, right } = geography.boundsOf(points);
  return Math.hypot(right - left, bottom - top) >= (tags.highway === 'track' ? 98 : 40);
}

function usefulWater(points, kind) {
  if (broadWater.has(kind)) return true;
  const center = grid.toGeo(...centerOf(points));
  if (inside(center.lat, center.lon, city)) return true;
  // Small backyard ponds outside the detailed area are nonessential geometry.
  let doubledArea = 0;
  const [originX, originY] = points[0];
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[j], [bx, by] = points[i];
    doubledArea += (ax - originX) * (by - originY) - (ay - originY) * (bx - originX);
  }
  return Math.abs(doubledArea) >= 5000;
}

function simplify(points, tolerance, junctions = new Set()) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  const ranges = [];
  let start = 0;
  keep[0] = 1;
  for (let i = 1; i < points.length; i++) {
    if (i !== points.length - 1 && !junctions.has(points[i].join(':'))) continue;
    keep[i] = 1;
    if (i > start + 1) ranges.push([start, i]);
    start = i;
  }
  const threshold = tolerance ** 2;
  while (ranges.length) {
    const [first, last] = ranges.pop();
    const [x, y] = points[first];
    const dx = points[last][0] - x, dy = points[last][1] - y;
    const length = dx ** 2 + dy ** 2;
    let furthest = threshold, split = -1;
    for (let i = first + 1; i < last; i++) {
      const px = points[i][0] - x, py = points[i][1] - y;
      const fraction = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
      const distance = (px - dx * fraction) ** 2 + (py - dy * fraction) ** 2;
      if (distance > furthest) { furthest = distance; split = i; }
    }
    if (split >= 0) {
      keep[split] = 1;
      if (split > first + 1) ranges.push([first, split]);
      if (last > split + 1) ranges.push([split, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function simplifyRing(points) {
  if (points.length <= 8) return points;
  const half = Math.ceil(points.length / 2);
  const first = simplify(points.slice(0, half + 1), 1.4).slice(0, -1);
  const second = simplify([...points.slice(half), points[0]], 1.4).slice(0, -1);
  return first.length + second.length >= 3 ? [...first, ...second] : points;
}

for (const element of chuv.elements) {
  const { type, id, tags, geometry, members } = element;
  const uid = `osm-${type}-${id}`;
  if (type === 'node' && places.has(tags.place) && tags.name) {
    const [x, y] = position(element);
    settlements.push({ name: tags.name, kind: tags.place, x, y, population: Number(tags.population) || undefined });
  }
  if (type === 'way' && isRoad(tags) && usefulRoad(tags, geometry)) {
    const kind = tags.highway;
    const road = { kind, width: widths[kind.replace(/_link$/, '')], name: tags.name || undefined, surface: tags.surface || undefined,
      oneway: ['yes', '1', '-1'].includes(tags.oneway) || undefined, bridge: tags.bridge && tags.bridge !== 'no' || undefined,
      tunnel: tags.tunnel && tags.tunnel !== 'no' || undefined };
    let points = [];
    for (const point of geometry.map(position)) {
      if (visible(point)) points.push(point);
      else if (points.length) {
        if (points.length > 1) roadGeometry.push({ ...road, points });
        points = [];
      }
    }
    if (points.length > 1) roadGeometry.push({ ...road, points });
  }
  const house = tags.building && !['no', 'demolished', 'construction'].includes(tags.building);
  if (!house && !isWater(tags)) continue;
  if (house && !(geometry || members?.find(({ geometry: points }) => points?.length)?.geometry)?.some(({ lat, lon }) => inside(lat, lon, city))) continue;
  const outer = type === 'way' ? rings([geometry]) : type === 'relation' ? rings(members.filter(({ role }) => role !== 'inner').map((m) => m.geometry)) : [];
  const inner = type === 'relation' ? rings(members.filter(({ role }) => role === 'inner').map((m) => m.geometry)) : [];
  for (const [index, points] of outer.entries()) {
    if (!visible(centerOf(points))) continue;
    const holes = inner.filter((ring) => geography.containsRing(points, ...ring[0]));
    const shape = { points, holes: holes.length ? holes : undefined, kind: house ? tags.building : tags.water || 'water',
      levels: Number.parseFloat(tags['building:levels']) || undefined };
    if (house) add(chuvash, 'buildings', `${uid}-${index}`, shape, points);
    else if (usefulWater(points, shape.kind)) waterGeometry.push({ ...shape,
      points: simplifyRing(points), holes: holes.length ? holes.map(simplifyRing) : undefined });
  }
}

for (const [source, region] of [[chuv, chuvash], [oldAddresses, mariAddresses]]) {
  for (const element of source.elements) {
    const label = address(element.tags);
    if (!label || element.type === 'relation') continue;
    const point = element.type === 'node' ? position(element) : centerOf(element.geometry.map(position));
    if (!visible(point)) continue;
    add(region, 'addresses', `addr-${element.type}-${element.id}`, { label, point }, [point]);
  }
}

chuvash.buildingTiles = [...buildingsByTile].sort();
chuvash.buildingBounds = city;

// Keep exact shared vertices so thinning curves never breaks OSM road junctions.
const found = new Set(), junctions = new Set();
for (const { points } of roadGeometry) {
  for (const point of points) {
    const key = point.join(':');
    if (found.has(key)) junctions.add(key);
    else found.add(key);
  }
}
for (const road of roadGeometry) road.points = simplify(road.points, 0.85, junctions);

const data = { roads: roadGeometry, water: waterGeometry, settlements, regions: [chuvash, mariAddresses] };
fs.writeFileSync('dist/neighbor-geography.js', `'use strict';\n{\n  const data = ${JSON.stringify(data)};\n  if (typeof module === 'object' && module.exports) module.exports = data;\n  else window.NeighborGeography = data;\n}\n`);
for (const [name, records] of chunks) fs.writeFileSync(`dist/${name}`, JSON.stringify(records));
console.log(JSON.stringify({ roads: roadGeometry.length, water: waterGeometry.length, settlements: settlements.length,
  buildings: [...chunks.values()].flat().filter(({ layer }) => layer === 'buildings').length,
  chunks: chunks.size, snapshot: chuv.snapshot }));
