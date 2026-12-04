import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import geo from '../dist/geography.js';

function districtOutline() {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync('dist/district-data.js', 'utf8'), context);
  const rows = new Map();
  for (const ring of context.window.DistrictData.boundary) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], b = ring[i];
      if (a[1] === b[1]) continue;
      for (let y = Math.floor(Math.min(a[1], b[1]) / 1024); y <= Math.floor(Math.max(a[1], b[1]) / 1024); y++) {
        if (!rows.has(y)) rows.set(y, []);
        rows.get(y).push([a, b]);
      }
    }
  }
  return ([x, y]) => {
    let inside = false;
    for (const [[ax, ay], [bx, by]] of rows.get(Math.floor(y / 1024)) || []) {
      if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
    }
    return inside;
  };
}

export function scopeVolga(destination) {
  const filepath = path.join(destination, 'volga-geography.js');
  const original = fs.readFileSync(filepath, 'utf8');
  const data = JSON.parse(original.match(/const data = (.*);/)[1]);
  const insideMari = districtOutline();
  function center(points) {
    const { left, right, top, bottom } = geo.boundsOf(points);
    return [(left + right) / 2, (top + bottom) / 2];
  }
  const owners = new Map();
  let trimmed = 0;
  // Regional extracts include objects across their borders. Retain the legacy data in Mari El,
  // and keep a single representation for OSM buildings duplicated across the two new extracts.
  for (const region of data.regions) {
    region.buildingTiles = [];
    for (const [cell, filename] of Object.entries(region.tiles)) {
      const file = path.join(destination, filename);
      const records = JSON.parse(fs.readFileSync(file, 'utf8'));
      const retained = records.filter(({ id, layer, geometry }) => {
        if (insideMari(geometry.point || center(geometry.points))) return false;
        if (layer !== 'buildings') return true;
        if (!owners.has(id)) owners.set(id, region.id);
        return owners.get(id) === region.id;
      });
      if (retained.some(({ layer }) => layer === 'buildings')) region.buildingTiles.push(cell);
      trimmed += records.length - retained.length;
      if (records.length !== retained.length) fs.writeFileSync(file, JSON.stringify(retained));
    }
    region.buildingTiles.sort();
  }
  data.water = data.water.filter(({ points }) => !insideMari(center(points)));
  data.settlements = data.settlements.filter(({ x, y }) => !insideMari([x, y]));
  fs.writeFileSync(filepath, original.replace(/const data = .*;/, () => `const data = ${JSON.stringify(data)};`));
  const manifest = path.join(destination, 'volga-regions.js');
  fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace(/const data = .*;/,
    () => `const data = ${JSON.stringify({ regions: data.regions, extent: data.extent })};`));
  console.log(JSON.stringify({ trimmed, uniqueBuildings: owners.size }));
}
