import geo from '../dist/geography.js';

const size = 4096;
const samples = 23;
const cellKey = (x, y) => `${x}:${y}`;

export function newWaterBodies(existing, candidates) {
  const cells = new Map();
  function index(rings, bounds) {
    const body = { rings, bounds };
    for (let x = Math.floor(bounds.left / size); x <= Math.floor(bounds.right / size); x++) {
      for (let y = Math.floor(bounds.top / size); y <= Math.floor(bounds.bottom / size); y++) {
        const key = cellKey(x, y);
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(body);
      }
    }
  }
  for (const water of existing) {
    const rings = geo.ringsOf(water);
    index(rings, geo.boundsOf(rings[0]));
  }
  const contains = (x, y) => (cells.get(cellKey(Math.floor(x / size), Math.floor(y / size))) || []).some(({ rings, bounds }) =>
    x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom && geo.containsBuilding(rings, x, y));

  // A near-identical extract may move the shoreline across an established boat exit.
  // Keep the first representation if its water already covers almost the whole body.
  function alreadyMapped(rings, bounds) {
    let count = 0, overlap = 0;
    const stepX = (bounds.right - bounds.left) / samples, stepY = (bounds.bottom - bounds.top) / samples;
    for (let col = 0; col < samples; col++) {
      for (let row = 0; row < samples; row++) {
        const x = bounds.left + (col + 0.5) * stepX, y = bounds.top + (row + 0.5) * stepY;
        if (!geo.containsBuilding(rings, x, y)) continue;
        count++;
        if (contains(x, y)) overlap++;
      }
    }
    return count >= 8 && overlap / count >= 0.975;
  }

  return candidates.filter((water) => {
    const rings = geo.ringsOf(water);
    const bounds = geo.boundsOf(rings[0]);
    if (alreadyMapped(rings, bounds)) return false;
    index(rings, bounds);
    return true;
  });
}
