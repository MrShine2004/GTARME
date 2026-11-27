'use strict';

const { places } = require('./settlement-population.json');

const blockSize = 256;
const searchCell = 2048;
const placesByCell = new Map();
const budgets = new Map();
for (const [x, y, population, id] of places) {
  const radius = Math.max(240, Math.min(6900, Math.sqrt(population) * 12));
  const place = { x, y, population, id, radius };
  const covered = radius + blockSize;
  for (let col = Math.floor((x - covered) / searchCell); col <= Math.floor((x + covered) / searchCell); col++) {
    for (let row = Math.floor((y - covered) / searchCell); row <= Math.floor((y + covered) / searchCell); row++) {
      const key = `${col}:${row}`;
      if (!placesByCell.has(key)) placesByCell.set(key, []);
      placesByCell.get(key).push(place);
    }
  }
}

function allocation(area, place) {
  if (budgets.has(place.id)) return budgets.get(place.id);
  const { x, y, radius, population } = place;
  const weights = new Map();
  for (const { bounds } of area.nearbyShapes({ left: x - radius, right: x + radius, top: y - radius, bottom: y + radius })) {
    const cx = (bounds.left + bounds.right) / 2;
    const cy = (bounds.top + bounds.bottom) / 2;
    if (Math.hypot(cx - x, cy - y) > radius) continue;
    const key = `${Math.floor(cx / blockSize)}:${Math.floor(cy / blockSize)}`;
    const size = Math.sqrt((bounds.right - bounds.left) * (bounds.bottom - bounds.top));
    weights.set(key, (weights.get(key) || 0) + Math.max(2, Math.min(35, Math.round(size))));
  }
  if (!weights.size) weights.set(`${Math.floor(x / blockSize)}:${Math.floor(y / blockSize)}`, 1);
  const scale = population / [...weights.values()].reduce((sum, weight) => sum + weight, 0);
  let partition = 0, allocated = 0;
  const result = new Map();
  for (const key of [...weights.keys()].sort()) {
    partition += weights.get(key);
    const next = Math.round(partition * scale);
    result.set(key, next - allocated);
    allocated = next;
  }
  budgets.set(place.id, result);
  return result;
}

function residentsIn(area, col, row, key) {
  const x = (col + 0.5) * blockSize;
  const y = (row + 0.5) * blockSize;
  let count;
  for (const place of placesByCell.get(`${Math.floor(x / searchCell)}:${Math.floor(y / searchCell)}`) || []) {
    if (Math.hypot(place.x - x, place.y - y) > place.radius + 182) continue;
    const quota = allocation(area, place).get(key);
    if (quota !== undefined) count = (count || 0) + quota;
  }
  return count;
}

module.exports = { blockSize, residentsIn };
