import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { extractPbf } from './pbf-region.mjs';
import { newWaterBodies } from './deduplicate-neighbor-water.mjs';
import geography from '../dist/geography.js';
import { scopeVolga } from './scope-volga-geography.mjs';
import { buildNetwork, buildVolgaClient } from './build-volga-client.mjs';

const edge = process.argv[2] === '--edges';
const [chuvashia, mariEl, ...adjoining] = process.argv.slice(2);
if (!chuvashia || !mariEl) throw new Error('Pass the Chuvashia and Mari El PBF files, then any RU-NIZ=file, RU-KIR=file or RU-TA=file');
const adjacentRegions = { 'RU-NIZ': 'nizhny-novgorod', 'RU-KIR': 'kirov', 'RU-TA': 'tatarstan' };
const extractions = new Map();
for (const entry of adjoining) {
  const separator = entry.indexOf('=');
  const code = entry.slice(0, separator), filename = entry.slice(separator + 1);
  if (separator < 0 || !Object.hasOwn(adjacentRegions, code) || !filename || extractions.has(code)) {
    throw new Error(`Invalid adjoining PBF: ${entry}`);
  }
  extractions.set(code, filename);
}
const context = { window: {} };
vm.runInNewContext(fs.readFileSync('dist/district-data.js', 'utf8'), context);
const district = context.window.DistrictData;
const grid = geography.world(district);
const adjacentDetails = edge || process.env.GTA7MP_VOLGA_ADD_ADJACENT === '1';
const previous = edge || process.env.GTA7MP_EXPAND_VOLGA === '1' ? district.geoBounds : null;
if (adjacentDetails && !previous) throw new Error('Adjacent detail requires GTA7MP_EXPAND_VOLGA=1');
const bbox = previous ? { ...district.geoBounds, east: 54.45, south: 53.73 } : district.geoBounds;
const [maxX, maxY] = Object.values(grid.toWorld(bbox.east, bbox.south)).map(Math.ceil);
const oldNeighbor = previous ? JSON.parse(fs.readFileSync('dist/neighbor-geography.js', 'utf8').match(/const data = (.*);/)[1]) : null;
const baseVolga = adjacentDetails ? JSON.parse(fs.readFileSync('dist/volga-geography.js', 'utf8').match(/const data = (.*);/)[1]) : null;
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
const cellSize = edge ? 4096 : 8192;
const buildingsByTile = new Map();

function add(region, layer, id, geometry, points) {
  if (edge && priorIds.has(id)) return;
  if (edge && layer === 'buildings') {
    const [x,y] = centerOf(points);
    if (legacy.some(test => test(x,y))) return;
  }
  const { left, top, right, bottom } = geography.boundsOf(points);
  for (let x = Math.floor((left - 15) / cellSize); x <= Math.floor((right + 15) / cellSize); x++) {
    for (let y = Math.floor((top - 15) / cellSize); y <= Math.floor((bottom + 15) / cellSize); y++) {
      const name = `geo-${previous ? 'volga-' : ''}${region.id}-${x}_${y}.json`;
      const key = `${x}:${y}`;
      region.tiles[key] = name;
      if (layer === 'buildings') {
        if (!buildingsByTile.has(region.id)) buildingsByTile.set(region.id, new Set());
        buildingsByTile.get(region.id).add(key);
      }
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
const landmark = (tags) => (tags.name || tags['name:ru']) &&
  (['attraction', 'museum', 'viewpoint'].includes(tags.tourism) || ['hospital', 'university', 'theatre', 'bus_station', 'townhall'].includes(tags.amenity) ||
    tags.railway === 'station' || tags.aeroway === 'aerodrome' || tags.historic === 'monument');
const isHouse = (tags) => tags.building && !['no', 'demolished', 'construction'].includes(tags.building);
const wantsDetail = (type, tags) => (type === 'node' && places.has(tags.place)) || address(tags) || landmark(tags) ||
  (type !== 'node' && (isHouse(tags) || isWater(tags) || (type === 'way' && isRoad(tags))));
const isWater = (tags) => tags.natural === 'water' || tags.waterway === 'riverbank' || tags.landuse === 'reservoir';
const isRoad = (tags) => Object.hasOwn(widths, tags.highway?.replace(/_link$/, '')) &&
  tags.access !== 'no' && !['construction', 'proposed'].includes(tags.highway);
const chuv = adjacentDetails ? null : extractPbf(chuvashia, inside, previous ? wantsDetail : (type, tags) => type === 'node'
  ? address(tags) || places.has(tags.place) : (type === 'way' && isRoad(tags)) || isWater(tags) || Boolean(tags.building) || address(tags));
const oldAddresses = previous ? null : extractPbf(mariEl, inside, (type, tags) => type !== 'relation' && address(tags));
const roadGeometry = [], waterGeometry = [], settlements = [];
const placesByName = new Map();
function addPlace(place, imported) {
  const key = place.name.normalize('NFC').trim().toLocaleLowerCase('ru-RU').replaceAll('ё', 'е');
  const existing = placesByName.get(key) || [];
  if (existing.some(({ x, y }) => Math.hypot(x - place.x, y - place.y) <= 350)) return;
  existing.push(place);
  placesByName.set(key, existing);
  if (imported) settlements.push(place);
}
for (const place of district.settlements) addPlace(place, false);
for (const place of oldNeighbor?.settlements || []) addPlace(place, false);
for (const place of baseVolga?.settlements || []) addPlace(place, false);
const chuvash = !adjacentDetails && boundsOfRegion({ ...bbox, ...(previous ? { east: 48.45, south: 54.55, north: 56.42 } : { east: 48.6, north: 56.42 }) }, 'chuvash', 'RU-CU', chuv.snapshot);
const mariAddresses = oldNeighbor?.regions.find(({ id }) => id === 'mari-addresses') ||
  { ...boundsOfRegion(bbox, 'mari-addresses', 'RU-ME', oldAddresses.snapshot), decorationOnly: true };
const visible = ([x, y]) => x >= -30 && y >= -30 && x <= maxX + 30 && y <= maxY + 30;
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

function extractRoad(tags, geometry) {
  const kind = tags.highway;
  const road = { kind, width: widths[kind.replace(/_link$/, '')], name: tags.name || undefined, surface: tags.surface || undefined,
    lit: ['yes', 'no'].includes(tags.lit) ? tags.lit : undefined,
    oneway: ['yes', '1', '-1'].includes(tags.oneway) || undefined, bridge: tags.bridge && tags.bridge !== 'no' || undefined,
    tunnel: tags.tunnel && tags.tunnel !== 'no' || undefined };
  const result = [];
  let points = [];
  for (const point of (tags.oneway === '-1' ? geometry.slice().reverse() : geometry).map(position)) {
    if (visible(point)) points.push(point);
    else if (points.length) {
      if (points.length > 1) result.push({ ...road, points });
      points = [];
    }
  }
  if (points.length > 1) result.push({ ...road, points });
  return result;
}

function extractRings({ type, geometry, members }) {
  if (type === 'way') return { outer: rings([geometry]), inner: [] };
  if (type !== 'relation') return { outer: [], inner: [] };
  const memberRings = (isHole) => rings(members.filter(({ role }) => (role === 'inner') === isHole).map((member) => member.geometry));
  return { outer: memberRings(false), inner: memberRings(true) };
}

function importDetail(source, region) {
  for (const element of source.elements) {
    const { type, id, tags, geometry, members } = element;
    const uid = `osm-${type}-${id}`;
    if (type === 'node' && places.has(tags.place) && tags.name) {
      const [x, y] = position(element);
      addPlace({ name: tags.name, kind: tags.place, x, y, population: Number(tags.population) || undefined }, true);
    }
    if (type === 'way' && isRoad(tags) && (adjacentDetails || !localWays.has(tags.highway) || (previous ? Boolean(tags.name) : usefulRoad(tags, geometry)))) {
      const roads = extractRoad({ ...tags, name: tags.name || tags.ref }, geometry);
      if (!previous) roadGeometry.push(...roads);
      else if (edge) {
        for (const road of roads) {
          const key = lineKey(road);
          if (!seenLines.has(key) && (road.kind !== 'service' || !minorService.has(tags.service))) {
            seenLines.add(key);
            roadGeometry.push(road);
          }
        }
      } else for (const road of roads) {
        let points = [];
        for (let i = 1; i < road.points.length; i++) {
          const a = road.points[i - 1], b = road.points[i];
          const added = adjacentDetails && localWays.has(road.kind) ||
            [a, b].some((point) => { const p = grid.toGeo(...point); return !inside(p.lat, p.lon, previous); });
          if (added) {
            if (!points.length) points.push(a);
            points.push(b);
          } else if (points.length) {
            roadGeometry.push({ ...road, points });
            points = [];
          }
        }
        if (points.length) roadGeometry.push({ ...road, points });
      }
    }
    if (previous && (address(tags) || landmark(tags))) {
      const line = geometry || members?.find(({ geometry }) => geometry?.length)?.geometry;
      const point = type === 'node' ? position(element) : line && centerOf(line.map(position));
      if (point && visible(point)) {
        if (address(tags)) add(region, 'addresses', `addr-${uid}`, { label: address(tags), point }, [point]);
        if (landmark(tags)) add(region, 'addresses', `poi-${uid}`, { label: tags.name || tags['name:ru'], point, landmark: true }, [point]);
      }
    }
    const house = isHouse(tags);
    if (!house && !isWater(tags)) continue;
    if (!previous && house && !(geometry || members?.find(({ geometry: points }) => points?.length)?.geometry)?.some(({ lat, lon }) => inside(lat, lon, city))) continue;
    const { outer, inner } = extractRings(element);
    for (const [index, points] of outer.entries()) {
      if (!visible(centerOf(points))) continue;
      const holes = inner.filter((ring) => geography.containsRing(points, ...ring[0]));
      const shape = { points, holes: holes.length ? holes : undefined, kind: house ? tags.building : tags.water || 'water', name: tags.name,
        roof: tags['roof:shape'],
        levels: Number.parseFloat(tags['building:levels']) || undefined };
      if (house) add(region, 'buildings', `${uid}-${index}`, shape, points);
      else if (usefulWater(points, shape.kind)) waterGeometry.push({ ...shape,
        points: simplifyRing(points), holes: holes.length ? holes.map(simplifyRing) : undefined });
    }
  }
}
const regions = adjacentDetails ? [] : previous ? [chuvash] : [chuvash, mariAddresses];
if (!adjacentDetails) importDetail(chuv, chuvash);
const priorIds = new Set(), seenLines = new Set(), legacy = [];
function lineKey({ points }) {
  return [points[0].join(':'),points.at(-1).join(':')].sort().join('|');
}
if (edge) {
  // One district-wide snapshot fills gaps irrespective of administrative borders.
  for (const r of [...contextRegions(), ...baseVolga.regions]) {
    const byCell = new Map();
    for (const [cell,name] of Object.entries(r.tiles)) {
      const old = [];
      for (const row of JSON.parse(fs.readFileSync(path.join('dist', name),'utf8'))) {
        if (row.id.startsWith('buildings-')) old.push(geography.indexPolygon(geography.ringsOf(row.geometry)));
        else if (['buildings','addresses'].includes(row.layer)) priorIds.add(row.id.replace(/^addr-(?!osm-)/,'addr-osm-'));
      }
      if (old.length) byCell.set(cell,old);
    }
    if (byCell.size) legacy.push((x,y) => byCell.get(Math.floor(x/r.cellSize)+':'+Math.floor(y/r.cellSize))?.some(test=>test(x,y)));
  }
  function contextRegions() {
    const base = JSON.parse(fs.readFileSync('dist/geography-regions.js','utf8').match(/const data = (.*);/)[1]);
    return [...base.regions,...oldNeighbor.regions.filter(r=>r.decorationOnly)];
  }
  for (const source of [district,oldNeighbor,baseVolga]) for (const road of source.roads) seenLines.add(lineKey(road));
  const region = boundsOfRegion(bbox,'edges','',null);
  region.source.extract = 'https://download.geofabrik.de/russia/volga-fed-district.html';
  const batch = [];
  function flush() { importDetail({elements:batch}, region); batch.length=0; }
  console.log('Prior records',priorIds.size,seenLines.size);
  const { snapshot } = extractPbf(mariEl, inside, wantsDetail, {
    retainNode: (lat,lon) => lat >= bbox.south-0.2 && lat <= bbox.north+0.2 && lon >= bbox.west-0.2 && lon <= bbox.east+0.2,
    onElement(element) {
      batch.push(element);
      if (batch.length === 8192) flush();
    },
  });
  flush();
  region.source.snapshot = snapshot;
  regions.push(region);
  console.log('Edge snapshot',snapshot,roadGeometry.length,waterGeometry.length,chunks.size);
} else if (adjacentDetails) {
  for (const [code, filename] of extractions) {
    if (code === 'RU-TA') continue;
    const extracted = extractPbf(filename, inside, wantsDetail);
    const region = boundsOfRegion(bbox, adjacentRegions[code], code, extracted.snapshot);
    importDetail(extracted, region);
    regions.push(region);
  }
  if (!regions.length) throw new Error('Provide RU-NIZ or RU-KIR extracts');
} else if (previous) {
  const filename = extractions.get('RU-TA');
  if (!filename) throw new Error('The Volga expansion requires RU-TA');
  const tatar = extractPbf(filename, inside, wantsDetail);
  const region = boundsOfRegion({ ...bbox, west: 47.02, north: 56.72, south: 53.73 }, 'tatarstan', 'RU-TA', tatar.snapshot);
  importDetail(tatar, region);
  regions.push(region);
}

const corridors = [...(oldNeighbor?.corridors || [])];
if (!previous && extractions.size) {
  const arterial = (tags) => isRoad(tags) && !localWays.has(tags.highway);
  const regionalWater = (tags) => isWater(tags) && (broadWater.has(tags.water) || tags.name || tags.waterway === 'riverbank');
  function roadKey({ points, kind }) {
    const [a, b] = [points[0].join(':'), points.at(-1).join(':')].sort();
    const { left, top, right, bottom } = geography.boundsOf(points);
    return `${kind}:${a}:${b}:${left}:${top}:${right}:${bottom}`;
  }
  const seenRoads = new Set([...district.roads, ...roadGeometry].map(roadKey));

  for (const [code, filename] of extractions) {
    const { elements, snapshot } = extractPbf(filename, inside, (type, tags) => type === 'node'
      ? places.has(tags.place) && Boolean(tags.name) : (type === 'way' && arterial(tags)) || regionalWater(tags));
    const old = { roads: roadGeometry.length, water: waterGeometry.length, settlements: settlements.length };
    for (const element of elements) {
      const { type, tags, geometry } = element;
      if (type === 'node') {
        const [x, y] = position(element);
        addPlace({ x, y, name: tags.name, kind: tags.place, population: Number(tags.population) || undefined }, true);
      } else if (type === 'way' && arterial(tags)) {
        for (const road of extractRoad({ ...tags, name: tags.name || tags.ref?.replaceAll(';', ' / ') }, geometry)) {
          const key = roadKey(road);
          if (seenRoads.has(key)) continue;
          seenRoads.add(key);
          roadGeometry.push(road);
        }
      } else if (regionalWater(tags)) {
        const { outer, inner } = extractRings(element);
        for (const points of outer) {
          if (!visible(centerOf(points))) continue;
          const holes = inner.filter((ring) => geography.containsRing(points, ...ring[0])).map(simplifyRing);
          waterGeometry.push({ points: simplifyRing(points), holes: holes.length ? holes : undefined,
            kind: tags.water || (tags.waterway === 'riverbank' ? 'river' : 'water') });
        }
      }
    }
    corridors.push({ id: adjacentRegions[code], snapshot, extract: `https://www.osmlab.ru/regions/${code}.pbf`,
      roads: roadGeometry.length - old.roads, water: waterGeometry.length - old.water, settlements: settlements.length - old.settlements });
    console.log(JSON.stringify(corridors.at(-1)));
  }
}

for (const [source, region] of previous ? [] : [[chuv, chuvash], [oldAddresses, mariAddresses]]) {
  for (const element of source.elements) {
    const label = address(element.tags);
    if (!label || element.type === 'relation') continue;
    const point = element.type === 'node' ? position(element) : centerOf(element.geometry.map(position));
    if (!visible(point)) continue;
    add(region, 'addresses', `addr-${element.type}-${element.id}`, { label, point }, [point]);
  }
}

for (const region of regions) {
  if (buildingsByTile.has(region.id)) region.buildingTiles = [...buildingsByTile.get(region.id)].sort();
}
if (chuvash) chuvash.buildingBounds = previous ? chuvash.bounds : city;

// Keep exact shared vertices so thinning curves never breaks OSM road junctions.
priorIds.clear(); seenLines.clear();
const found = new Set(), junctions = new Set();
for (const { points } of roadGeometry) {
  for (const point of points) {
    const key = point.join(':');
    if (found.has(key)) junctions.add(key);
    else found.add(key);
  }
}
for (const road of roadGeometry) road.points = simplify(road.points, 0.85, junctions);
found.clear(); junctions.clear();

if (baseVolga && regions.some(region => baseVolga.regions.some(base => base.id === region.id))) {
  throw new Error('Regenerate the base Volga layer before importing adjacent detail again');
}
const mapped = [...district.water, ...(oldNeighbor?.water || []), ...(baseVolga?.water || [])];
const oldRings = new Set(mapped.map(shape=>geography.ringsOf(shape)[0][0].join(':')));
const addedWater = newWaterBodies(mapped, edge ? waterGeometry.filter(shape=>!oldRings.has(shape.points[0].join(':'))) : waterGeometry);
if (edge) {
  const destination = process.env.GTA7MP_GEO_DEST || 'dist';
  fs.mkdirSync(destination,{recursive:true});
  for (const [name, records] of chunks) fs.writeFileSync(path.join(destination, name), JSON.stringify(records));
  const network = buildNetwork(destination,'edge',{ roads: roadGeometry, water: addedWater, settlements, regions });
  console.log(JSON.stringify({network,water:addedWater.length,settlements:settlements.length,details:chunks.size}));
  process.exit(0);
}
const corner = grid.toGeo(maxX, maxY);
const data = { roads: [...baseVolga?.roads || [], ...roadGeometry], water: [...baseVolga?.water || [], ...addedWater],
  settlements: [...baseVolga?.settlements || [], ...settlements], regions: [...baseVolga?.regions || [], ...regions],
  ...(previous ? { extent: { width: maxX, height: maxY, geoBounds: { ...bbox, east: corner.lon, south: corner.lat } } } :
    corridors.length ? { corridors } : {}) };
const destination = process.env.GTA7MP_GEO_DEST || 'dist';
fs.mkdirSync(destination, { recursive: true });
fs.writeFileSync(path.join(destination, previous ? 'volga-geography.js' : 'neighbor-geography.js'), `'use strict';\n{\n  const data = ${JSON.stringify(data)};\n  if (typeof module === 'object' && module.exports) module.exports = data;\n  else window.${previous ? 'VolgaGeography' : 'NeighborGeography'} = data;\n}\n`);
if (previous) fs.writeFileSync(path.join(destination, 'volga-regions.js'), `'use strict';\n{\n  const data = ${JSON.stringify({ regions: data.regions, extent: data.extent })};\n  if (typeof module === 'object' && module.exports) module.exports = data;\n  else window.VolgaRegions = data;\n}\n`);
for (const [name, records] of chunks) fs.writeFileSync(path.join(destination, name), JSON.stringify(records));
if (previous) {
  if (baseVolga && path.resolve(destination) !== path.resolve('dist')) {
    for (const name of new Set(baseVolga.regions.flatMap(region => Object.values(region.tiles)))) {
      fs.copyFileSync(path.join('dist', name), path.join(destination, name));
    }
  }
  scopeVolga(destination);
  buildVolgaClient(destination);
}
console.log(JSON.stringify({ roads: roadGeometry.length, water: addedWater.length, settlements: settlements.length,
  buildings: [...chunks.values()].reduce((total, records) => total + records.filter(({ layer }) => layer === 'buildings').length, 0),
  chunks: chunks.size, snapshot: chuv?.snapshot || regions.map(region => region.source.snapshot) }));
