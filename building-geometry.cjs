'use strict';

const fs = require('node:fs');
const path = require('node:path');
const geo = require('./dist/geography.js');
const manifest = require('./dist/geography-regions.js');

const size = 128;
const empty = [];
const chunks = new Map();
const localCells = new Map();
const region = manifest.regions.length === 1 ? manifest.regions[0] : null;
// Only a single aligned tile grid lets one small cell identify its source file.
const fixedGrid = region && region.cellSize % size === 0 &&
  (region.originX || 0) % size === 0 && (region.originY || 0) % size === 0;
const within = (bounds, box) => bounds.left <= box.right && bounds.right >= box.left &&
  bounds.top <= box.bottom && bounds.bottom >= box.top;

function readBuildings(filename, regionId) {
  const cacheKey = `${regionId}:${filename}`;
  let result = chunks.get(cacheKey);
  if (result) chunks.delete(cacheKey);
  else {
    const records = JSON.parse(fs.readFileSync(path.join(__dirname, 'dist', filename), 'utf8'));
    result = new Map();
    for (const { id, layer, geometry } of records) {
      if (layer !== 'buildings') continue;
      const building = { id, key: `${regionId}:${id}`, rings: geo.ringsOf(geometry),
        bounds: geo.boundsOf(geometry.points), kind: geometry.kind };
      const { left, right, top, bottom } = building.bounds;
      for (let x = Math.floor(left / size); x <= Math.floor(right / size); x++) {
        for (let y = Math.floor(top / size); y <= Math.floor(bottom / size); y++) {
          const key = `${x}:${y}`;
          if (!result.has(key)) result.set(key, []);
          result.get(key).push(building);
        }
      }
    }
  }
  chunks.set(cacheKey, result);
  if (chunks.size > 24) chunks.delete(chunks.keys().next().value);
  return result;
}

function localCell(filename, x, y) {
  const key = `${x}:${y}`;
  let cell = localCells.get(key);
  if (!cell) {
    cell = readBuildings(filename, region.id).get(key) || empty;
    localCells.set(key, cell);
    if (localCells.size > 8192) localCells.delete(localCells.keys().next().value);
  }
  return cell;
}

function* buildingsIn(box) {
  const minX = Math.floor(box.left / size), maxX = Math.floor(box.right / size);
  const minY = Math.floor(box.top / size), maxY = Math.floor(box.bottom / size);
  if (fixedGrid) {
    const { cellSize, originX = 0, originY = 0 } = region;
    const tileX = Math.floor((box.left - originX) / cellSize), tileY = Math.floor((box.top - originY) / cellSize);
    if (tileX === Math.floor((box.right - originX) / cellSize) && tileY === Math.floor((box.bottom - originY) / cellSize)) {
      const filename = region.tiles[`${tileX}:${tileY}`];
      if (!filename) return;
      const seen = new Set();
      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          for (const building of localCell(filename, x, y)) {
            if (!within(building.bounds, box) || seen.has(building.key)) continue;
            seen.add(building.key);
            yield building;
          }
        }
      }
      return;
    }
  }
  const seen = new Set();
  for (const { filename, region: regionId } of geo.filesIn(manifest, box)) {
    const cells = readBuildings(filename, regionId);
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (const building of cells.get(`${x}:${y}`) || empty) {
          if (!within(building.bounds, box) || seen.has(building.key)) continue;
          seen.add(building.key);
          yield building;
        }
      }
    }
  }
}

function buildingAt(x, y) {
  for (const building of buildingsIn({ left: x, top: y, right: x, bottom: y })) {
    if (geo.containsBuilding(building.rings, x, y)) return building;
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

module.exports = { shotBlocked, buildingsIn, buildingAt };
