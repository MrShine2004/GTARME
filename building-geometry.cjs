'use strict';

const fs = require('node:fs');
const path = require('node:path');
const geo = require('./dist/geography.js');
const manifest = require('./dist/geography-regions.js');

const chunks = new Map();

function readBuildings(filename) {
  let result = chunks.get(filename);
  if (result) chunks.delete(filename);
  else {
    const records = JSON.parse(fs.readFileSync(path.join(__dirname, 'dist', filename), 'utf8'));
    result = new Map();
    for (const { id, layer, geometry } of records) {
      if (layer !== 'buildings') continue;
      const building = { id, rings: geo.ringsOf(geometry), bounds: geo.boundsOf(geometry.points), kind: geometry.kind };
      const { left, right, top, bottom } = building.bounds;
      for (let x = Math.floor(left / 128); x <= Math.floor(right / 128); x++) {
        for (let y = Math.floor(top / 128); y <= Math.floor(bottom / 128); y++) {
          const key = `${x}:${y}`;
          if (!result.has(key)) result.set(key, []);
          result.get(key).push(building);
        }
      }
    }
  }
  chunks.set(filename, result);
  if (chunks.size > 24) chunks.delete(chunks.keys().next().value);
  return result;
}

function* buildingsIn(box) {
  const seen = new Set();
  for (const { filename, region } of geo.filesIn(manifest, box)) {
    const cells = readBuildings(filename);
    for (let x = Math.floor(box.left / 128); x <= Math.floor(box.right / 128); x++) {
      for (let y = Math.floor(box.top / 128); y <= Math.floor(box.bottom / 128); y++) {
        for (const building of cells.get(`${x}:${y}`) || []) {
          const { id, bounds } = building;
          if (bounds.left > box.right || bounds.right < box.left || bounds.top > box.bottom || bounds.bottom < box.top) continue;
          const key = `${region}:${id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          yield { ...building, key };
        }
      }
    }
  }
}

function shotBlocked(x, y, angle, range) {
  const dx = Math.cos(angle), dy = Math.sin(angle);
  const endX = x + dx * range, endY = y + dy * range;
  const box = { left: Math.min(x, endX), right: Math.max(x, endX), top: Math.min(y, endY), bottom: Math.max(y, endY) };
  let nearest = null;
  for (const { rings } of buildingsIn(box)) {
    const hit = geo.rayBuilding(rings, x, y, dx, dy, nearest ?? range);
    if (hit !== null) nearest = hit;
  }
  return nearest;
}

module.exports = { shotBlocked, buildingsIn };
