import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { extractPbf } from './pbf-region.mjs';
import geo from '../dist/geography.js';
import buildings from '../building-geometry.cjs';

const window = {};
runInNewContext(readFileSync(new URL('../dist/district-data.js', import.meta.url), 'utf8'), { window });
const district = window.DistrictData;
const bounds = district.geoBounds;
const grid = geo.world(district);
const utility = process.argv[3] === 'utility';
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const round = (n) => Math.round(n * 10) / 10;
const cell = (x, y, size) => `${Math.floor(x / size)}:${Math.floor(y / size)}`;
const water = district.water.map((shape) => {
  const rings = geo.ringsOf(shape);
  return { rings, bounds: geo.boundsOf(rings[0]) };
});

function clear(x, y, angle, length, width) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  for (const along of [-length, 0, length]) for (const across of [-width, 0, width]) {
    const px = x + along * cos - across * sin, py = y + along * sin + across * cos;
    if (px < 5 || py < 5 || px > district.width - 5 || py > district.height - 5) return false;
    if (water.some(({ rings, bounds }) => px >= bounds.left && px <= bounds.right &&
        py >= bounds.top && py <= bounds.bottom && geo.containsBuilding(rings, px, py))) return false;
    if (buildings.shotBlocked(px, py, 0, 0) !== null) return false;
  }
  return true;
}

const roads = new Map();
for (const road of district.roads) {
  if (road.bridge || !/^(residential|living_street|service|unclassified|track)$/.test(road.kind)) continue;
  for (let index = 1; index < road.points.length; index++) {
    const [ax, ay] = road.points[index - 1], [bx, by] = road.points[index];
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 7) continue;
    const parts = Math.ceil(length / 28);
    for (let part = 0; part < parts; part++) {
      const fraction = (part + 0.5) / parts;
      const x = ax + (bx - ax) * fraction, y = ay + (by - ay) * fraction;
      const key = cell(x, y, 200);
      if (!roads.has(key)) roads.set(key, []);
      roads.get(key).push({ x, y, angle: Math.atan2(by - ay, bx - ax), width: road.width, kind: road.kind });
    }
  }
}

function nearbyRoads({ x, y }, range, kinds) {
  const points = [];
  for (let cx = Math.floor((x - range) / 200); cx <= Math.floor((x + range) / 200); cx++) {
    for (let cy = Math.floor((y - range) / 200); cy <= Math.floor((y + range) / 200); cy++) {
      for (const road of roads.get(`${cx}:${cy}`) || []) {
        if (kinds.includes(road.kind) && distance(road, { x, y }) <= range) points.push(road);
      }
    }
  }
  return points.sort((a, b) => distance(a, { x, y }) - distance(b, { x, y }));
}

const urban = ['residential', 'living_street', 'service'];
const rural = [...urban, 'unclassified', 'track'];
const categoryOf = (t) => utility ? /^(industrial|farmyard|farmland)$/.test(t.landuse) ? t.landuse : null :
  t.amenity === 'parking' && !t.parking?.match(/underground|multi-storey/) ? 'parking' :
  t.amenity === 'marketplace' ? 'market' : null;
const { snapshot, elements } = extractPbf(process.argv[2] || 'outputs/region-mari-el.pbf',
  (lat, lon) => lat >= bounds.south && lat <= bounds.north && lon >= bounds.west && lon <= bounds.east,
  (type, t) => type !== 'relation' && !/^(private|no|military)$/.test(t.access) &&
    t.disused !== 'yes' && t.abandoned !== 'yes' && !!categoryOf(t));
const infrastructure = elements.flatMap((element) => {
  const points = (element.type === 'node' ? [element] : element.geometry).map(({ lat, lon }) => grid.toWorld(lon, lat));
  if (!points.length) return [];
  const [x, y] = points.reduce(([x, y], point) => [x + point.x / points.length, y + point.y / points.length], [0, 0]);
  const anchor = `${element.type}/${element.id}`, category = categoryOf(element.tags);
  if (!utility || points.length < 2) return [{ x, y, anchor, category }];
  // Large fields and industrial sites often have an access road only along an edge.
  const opportunities = [{ x, y, anchor, category }];
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1], b = points[index];
    const steps = Math.ceil(distance(a, b) / 110);
    for (let step = 0; step < steps; step++) {
      const fraction = step / steps;
      opportunities.push({ x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction, anchor, category });
    }
  }
  return opportunities;
});
const places = district.settlements.filter(({ kind }) => /^(city|town|village|hamlet)$/.test(kind));
const closestPlace = (point) => places.reduce((best, place) =>
  !best || distance(place, point) < distance(best, point) ? place : best, null);
const sites = [];
const require = createRequire(import.meta.url);
const occupied = [...require('../fleet-sites.json').sites, ...require('../dist/water-transport.js')];
if (utility) occupied.push(...require('../dist/neighborhood-transport.js'));
const groups = new Set();

function add(type, anchor, roads, overhang, halfWidth, spacing) {
  const tag = anchor.category;
  const area = `${type}:${cell(anchor.x, anchor.y, spacing)}`;
  if (groups.has(area)) return;
  for (const road of roads.slice(0, 12)) {
    for (const side of [-1, 1]) {
      const offset = road.width / 2 + halfWidth + 1.15;
      const x = round(road.x - Math.sin(road.angle) * offset * side);
      const y = round(road.y + Math.cos(road.angle) * offset * side);
      if (occupied.some((point) => distance(point, { x, y }) < 12) ||
          !clear(x, y, road.angle, overhang, halfWidth + 0.55)) continue;
      const place = anchor.name ? anchor : closestPlace(anchor);
      const labels = { parking: 'у парковки', market: 'у рынка', home: 'жилой квартал', village: 'сельская улица',
        industrial: 'у промзоны', farmyard: 'у хозяйства', farmland: 'у поля' };
      sites.push({ id: `${type}-${sites.length + 1}`, type, name: `${place.name} · ${labels[tag]}`,
        x, y, angle: round(road.angle * 100) / 100, context: tag, source: anchor.anchor || place.name });
      groups.add(area);
      occupied.push({ x, y });
      return;
    }
  }
}

if (utility) {
  const serviced = new Set();
  for (const anchor of [...infrastructure].sort((a, b) => Number(b.category === 'farmyard') - Number(a.category === 'farmyard'))) {
    if (serviced.has(anchor.anchor)) continue;
    const count = sites.length;
    if (anchor.category === 'industrial') {
      add('van', anchor, nearbyRoads(anchor, 80, ['service', 'unclassified']), 2.9, 1.15, 1700);
    } else {
      add('tractor', anchor, nearbyRoads(anchor, 80, ['track', 'service', 'unclassified']), 2.55, 1.3, 4300);
    }
    if (sites.length > count) serviced.add(anchor.anchor);
  }
} else {
  for (const anchor of infrastructure) {
    add('scooter', anchor, nearbyRoads(anchor, 85, urban), 1.1, 0.4, 720);
    if (anchor.category === 'parking') add('car', anchor, nearbyRoads(anchor, 65, urban), 2.6, 1.1, 1450);
  }
  for (const place of places) {
    const ruralPlace = /village|hamlet/.test(place.kind);
    const anchor = { ...place, category: ruralPlace ? 'village' : 'home' };
    add(ruralPlace ? 'motorcycle' : 'scooter', anchor,
      nearbyRoads(place, ruralPlace ? 500 : 420, ruralPlace ? rural : urban), 1.3, 0.72, ruralPlace ? 2700 : 950);
    if (ruralPlace) add('bicycle', anchor, nearbyRoads(place, 280, urban), 1, 0.33, 2900);
  }
}

const basename = utility ? 'utility-transport' : 'neighborhood-transport';
const exportName = utility ? 'UtilityTransportSites' : 'NeighborhoodTransportSites';
const payload = sites.map((site) => JSON.stringify(site)).join(',\n  ');
writeFileSync(new URL(`../dist/${basename}.js`, import.meta.url),
  `'use strict';\n// Generated by scripts/build-neighborhood-transport.mjs from OpenStreetMap ${snapshot}.\nconst ${exportName} = [\n  ${payload}\n];\nif (typeof module === 'object' && module.exports) module.exports = ${exportName};\nelse window.${exportName} = ${exportName};\n`);
console.log(sites.reduce((counts, { type }) => ({ ...counts, [type]: (counts[type] || 0) + 1 }), {}));
