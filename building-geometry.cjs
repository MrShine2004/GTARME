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
    result = records.filter(({ layer }) => layer === 'buildings').map(({ id, geometry }) => ({
      id, rings: geo.ringsOf(geometry), bounds: geo.boundsOf(geometry.points),
    }));
  }
  chunks.set(filename, result);
  if (chunks.size > 24) chunks.delete(chunks.keys().next().value);
  return result;
}

function* buildingsIn(box) {
  const seen = new Set();
  for (const { filename, region } of geo.filesIn(manifest, box)) {
    for (const building of readBuildings(filename)) {
      const { id, bounds } = building;
      if (bounds.left > box.right || bounds.right < box.left || bounds.top > box.bottom || bounds.bottom < box.top) continue;
      const key = `${region}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      yield { ...building, key };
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
