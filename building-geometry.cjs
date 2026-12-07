'use strict';

const fs = require('node:fs');
const path = require('node:path');
const geo = require('./dist/geography.js');
const manifest = require('./dist/geography-regions.js');

const size = 128;
const empty = [];
const chunks = new Map();
const collisionRegions = manifest.regions.filter((region) => !region.decorationOnly).map((region) => ({
  ...region,
  tiles: region.buildingTiles ? Object.fromEntries(region.buildingTiles.map((key) => [key, region.tiles[key]])) : region.tiles,
}));
const layout = collisionRegions[0];
const originX = layout?.originX || 0, originY = layout?.originY || 0;
const cellSize = layout?.cellSize;
const sharedGrid = cellSize % size === 0 && originX % size === 0 && originY % size === 0 &&
  collisionRegions.every((region) => region.cellSize === cellSize && ((region.originX || 0) - originX) % cellSize === 0 &&
    ((region.originY || 0) - originY) % cellSize === 0);
const filesByTile = new Map();
if (sharedGrid) {
  for (const { id, tiles, originX: x = 0, originY: y = 0 } of collisionRegions) {
    for (const [key, filename] of Object.entries(tiles)) {
      const [col, row] = key.split(':').map(Number);
      const worldCell = `${col + (x - originX) / cellSize}:${row + (y - originY) / cellSize}`;
      if (!filesByTile.has(worldCell)) filesByTile.set(worldCell, []);
      filesByTile.get(worldCell).push({ filename, region: id });
    }
  }
}
const within = (bounds, box) => bounds.left <= box.right && bounds.right >= box.left &&
  bounds.top <= box.bottom && bounds.bottom >= box.top;

function readBuildings(filename, regionId) {
  const cacheKey = `${regionId}:${filename}`;
  const cached = chunks.get(cacheKey);
  const now = Date.now();
  if (cached) {
    if (now - cached.touched >= 1000) {
      cached.touched = now;
      chunks.delete(cacheKey);
      chunks.set(cacheKey, cached);
    }
    return cached.cells;
  }
  const result = new Map();
  {
    const records = JSON.parse(fs.readFileSync(path.join(__dirname, 'dist', filename), 'utf8'));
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
  chunks.set(cacheKey, { cells: result, touched: now });
  if (chunks.size > 24) chunks.delete(chunks.keys().next().value);
  return result;
}

function* buildingsIn(box) {
  const minX = Math.floor(box.left / size), maxX = Math.floor(box.right / size);
  const minY = Math.floor(box.top / size), maxY = Math.floor(box.bottom / size);
  if (sharedGrid) {
    const tileX = Math.floor((box.left - originX) / cellSize), tileY = Math.floor((box.top - originY) / cellSize);
    if (tileX === Math.floor((box.right - originX) / cellSize) && tileY === Math.floor((box.bottom - originY) / cellSize)) {
      const files = filesByTile.get(`${tileX}:${tileY}`);
      if (!files) return;
      const seen = new Set();
      for (const { filename, region } of files) {
        const cells = readBuildings(filename, region);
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
      return;
    }
  }
  const seen = new Set();
  for (const { filename, region: regionId } of geo.filesIn({ regions: collisionRegions }, box)) {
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
