((root) => {
  'use strict';

  function toWorld(room, x, y) {
    const { door, width, height, scale } = room;
    return { x: door.wallX + scale * ((x - width / 2) * door.ny + (y - height) * door.nx),
      y: door.wallY + scale * (-(x - width / 2) * door.nx + (y - height) * door.ny) };
  }

  function toLocal(room, x, y) {
    const { door, width, height, scale } = room;
    const dx = x - door.wallX, dy = y - door.wallY;
    return { x: width / 2 + (dx * door.ny - dy * door.nx) / scale,
      y: height + (dx * door.nx + dy * door.ny) / scale };
  }

  const rotation = ({ door }) => Math.atan2(-door.nx, door.ny);
  const api = { toWorld, toLocal, rotation };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RoomGeometry = api;
})(typeof window === 'object' ? window : globalThis);
