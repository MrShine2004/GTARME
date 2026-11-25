'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const sandbox = { window: {} };
for (const file of ['district-data.js', 'world-actors-data.js']) {
  vm.runInNewContext(fs.readFileSync(path.join(root, 'dist', file), 'utf8'), sandbox, { filename: file });
}
const { DistrictData: district, WorldActorSites: mapped } = sandbox.window;

function rings(shape) {
  if (shape.points) return [shape.points, ...(shape.holes || [])];
  if (shape.rings) return shape.rings;
  return Array.isArray(shape[0]?.[0]) ? shape : [shape];
}

const { regions } = require('../dist/geography-regions.js');
const buildings = new Map();
for (const region of regions) for (const filename of Object.values(region.tiles)) {
  const records = JSON.parse(fs.readFileSync(path.join(root, 'dist', filename), 'utf8'));
  for (const record of records) if (record.layer === 'buildings') buildings.set(`${region.id}:${record.id}`, record.geometry);
}
const obstacles = [...district.water, ...buildings.values()].map((shape) => {
  const geometry = rings(shape);
  if (!geometry[0]?.length) return null;
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of geometry[0]) {
    bounds[0] = Math.min(bounds[0], x); bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x); bounds[3] = Math.max(bounds[3], y);
  }
  return { geometry, bounds };
}).filter(Boolean);

function blocked(x, y) {
  if (x < 5 || y < 5 || x > district.width - 5 || y > district.height - 5) return true;
  for (const { geometry, bounds } of obstacles) {
    if (x < bounds[0] || y < bounds[1] || x > bounds[2] || y > bounds[3]) continue;
    let inside = false;
    for (const ring of geometry) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, ay] = ring[i];
        const [bx, by] = ring[j];
        if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
      }
    }
    if (inside) return true;
  }
  return false;
}

function clear(x, y, radius) {
  return [[0, 0], [radius, 0], [-radius, 0], [0, radius], [0, -radius],
    [radius * 0.7, radius * 0.7], [-radius * 0.7, radius * 0.7], [radius * 0.7, -radius * 0.7], [-radius * 0.7, -radius * 0.7]]
    .every(([dx, dy]) => !blocked(x + dx, y + dy));
}

const sites = [];
const rejected = [];
for (const site of mapped.filter(({ type }) => type !== 'guide' && type !== 'vendor')) {
  const radius = site.type === 'plane' || site.type === 'helicopter' ? 4 : 1.5;
  const angle = site.angle ?? 0;
  let found = false;
  for (const offset of [0, 2, 4, 7, 12, 22, 37]) {
    if (found) break;
    for (let i = 0; i < (offset ? 12 : 1); i++) {
      const x = Math.round((site.x + Math.cos(angle + i * Math.PI / 6) * offset) * 10) / 10;
      const y = Math.round((site.y + Math.sin(angle + i * Math.PI / 6) * offset) * 10) / 10;
      if (!clear(x, y, radius)) continue;
      sites.push({ id: site.id, type: site.type, name: site.name, x, y, angle });
      found = true;
      break;
    }
  }
  if (!found) rejected.push(site.id);
}

// Candidate shoulders near the existing settlements, separate from decorative parked cars.
const settlements = district.settlements.filter(({ kind }) => ['city', 'town', 'village'].includes(kind))
  .sort((a, b) => (a.kind === 'city' ? 0 : a.kind === 'town' ? 1 : 2) - (b.kind === 'city' ? 0 : b.kind === 'town' ? 1 : 2));
const roadSamples = [];
for (const road of district.roads) {
  if (!(road.width >= 5) || road.bridge || /motorway|trunk|track/.test(road.kind)) continue;
  for (let i = 1; i < road.points.length; i++) {
    const [ax, ay] = road.points[i - 1];
    const [bx, by] = road.points[i];
    if (Math.hypot(bx - ax, by - ay) < 12) continue;
    roadSamples.push({ x: (ax + bx) / 2, y: (ay + by) / 2, angle: Math.atan2(by - ay, bx - ax), width: road.width });
  }
}
const carSites = [];
for (const place of [{ ...district.spawn, name: 'Козьмодемьянск' }, ...settlements]) {
  if (carSites.some((site) => Math.hypot(site.x - place.x, site.y - place.y) < 5500)) continue;
  const samples = roadSamples.filter((point) => Math.abs(point.x - place.x) < 350 && Math.abs(point.y - place.y) < 350)
    .sort((a, b) => Math.hypot(a.x - place.x, a.y - place.y) - Math.hypot(b.x - place.x, b.y - place.y));
  for (const sample of samples) {
    const offset = sample.width / 2 + 3;
    const candidate = [-1, 1].map((side) => ({
      x: Math.round(sample.x - Math.sin(sample.angle) * offset * side),
      y: Math.round(sample.y + Math.cos(sample.angle) * offset * side),
    })).find(({ x, y }) => clear(x, y, 2.7));
    if (!candidate) continue;
    const id = `car-site-${carSites.length + 1}`;
    carSites.push({ id, type: 'car', name: place.name, ...candidate, angle: sample.angle });
    break;
  }
  if (carSites.length >= 32) break;
}
fs.writeFileSync(path.join(root, 'fleet-sites.json'), JSON.stringify({ width: district.width, height: district.height, sites: [...sites, ...carSites] }, null, 2) + '\n');
console.log({ mapped: mapped.length, usableMapped: sites.length, rejected, carSites: carSites.length });
