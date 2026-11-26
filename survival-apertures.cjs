'use strict';

const { containsBuilding } = require('./dist/geography.js');
const { toLocal, toWorld } = require('./dist/room-geometry.js');

function addWindows(building, dry) {
  const { width, height, scale, rings, id } = building;
  const windowWidth = Math.min(1.20 / scale, width * 0.16);
  const windows = [];
  for (const fraction of [0.19, 0.81]) {
    const x = width * fraction;
    if ((Math.abs(x - width / 2) - windowWidth / 2) * scale < 0.93) continue;
    const onWall = [-0.5, 0, 0.5].every((offset) => {
      const edge = x + offset * windowWidth;
      const inside = toWorld(building, edge, height - 0.28 / scale);
      const outside = toWorld(building, edge, height + 0.48 / scale);
      return containsBuilding(rings, inside.x, inside.y) && dry(outside.x, outside.y);
    });
    if (!onWall) continue;
    const point = toWorld(building, x, height);
    windows.push({ id: `${id}:window:${windows.length}`, x, width: windowWidth, worldX: point.x, worldY: point.y });
  }
  return windows;
}

function canSeeAcross(building, a, b, { doorOpen, openWindows }, visible) {
  const inside = a.inside ? a : b;
  const outside = a.inside ? b : a;
  if (inside.inside !== building.id || outside.inside || inside.y >= building.height) return false;
  const from = toLocal(building, outside.x, outside.y);
  if (from.y <= building.height) return false;
  const t = (building.height - inside.y) / (from.y - inside.y);
  const x = inside.x + (from.x - inside.x) * t;
  const door = building.door;
  const throughDoor = doorOpen && Math.abs(x - building.width / 2) <= 0.74 / building.scale &&
    Math.hypot(door.x - outside.x, door.y - outside.y) <= 5;
  const throughWindow = !throughDoor && openWindows?.size && (building.windows || []).some((window) =>
    openWindows.has(window.id) && Math.abs(x - window.x) <= window.width / 2 &&
    Math.hypot(window.worldX - outside.x, window.worldY - outside.y) <= 8.5);
  if (!throughDoor && !throughWindow) return false;
  // Trace each half in its own coordinate system. Clip the inside end to the
  // walkable side of the facade so window visibility cannot become a passage.
  const nearY = Math.max(inside.y, building.height - 0.36);
  const nearT = (nearY - inside.y) / (from.y - inside.y);
  const insideEdge = { x: inside.x + (from.x - inside.x) * nearT, y: nearY, inside: building.id };
  const outsideEdge = toWorld(building, x, building.height + 0.03 / building.scale);
  return visible(inside, insideEdge) && visible(outside, { ...outsideEdge, inside: null });
}

module.exports = { addWindows, canSeeAcross };
