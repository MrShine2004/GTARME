'use strict';

const { district, isWater, frozenAt } = require('./world-geography.cjs');
const { buildingsIn, shotBlocked, buildingAt } = require('./building-geometry.cjs');
const { containsBuilding, world } = require('./dist/geography.js');
const { toWorld, toLocal } = require('./dist/room-geometry.js');
const { pavement } = require('./dist/traffic.js');
const { addWindows } = require('./survival-apertures.cjs');
const { buildings: mappedEntrances } = require('./building-entrances.json');

const box = { left: 0, top: 0, right: district.width, bottom: district.height };
const grid = world(district);
const roomCache = new Map();
const profiles = {
  home: { name: 'Жилой дом', stores: [
    ['Холодильник', { food: 2, water: 2 }], ['Шкаф', { jacket: 1, kits: 1 }],
    ['Кухонная тумба', { food: 1, knife: 1 }], ['Полка', { water: 1, kits: 1 }],
  ] },
  work: { name: 'Хозяйственное здание', stores: [
    ['Верстак', { hammer: 1, scrap: 2 }], ['Стеллаж', { boards: 2 }], ['Ящик', { fuel: 1, scrap: 1 }],
  ] },
  shops: { name: 'Торговое здание', stores: [
    ['Полки', { food: 3, water: 2 }], ['Холодильник', { food: 2, water: 3 }], ['Ящики', { boards: 2 }],
  ] },
  clinic: { name: 'Медпункт', stores: [
    ['Аптечный шкаф', { kits: 4 }], ['Стеллаж', { kits: 2, water: 2 }], ['Шкаф', { jacket: 1, kits: 1 }],
  ] },
};

// [Preferred container index, rarity divisor, item, stack size].
const additionalLoot = new Map([
  [profiles.home, [[0, 5, 'snacks', 1], [1, 11, 'thermos', 1], [1, 13, 'raincoat', 1],
    [2, 17, 'flashlight', 1], [1, 37, 'backpack', 1]]],
  [profiles.work, [[0, 5, 'crowbar', 1], [1, 8, 'flashlight', 1], [2, 11, 'raincoat', 1]]],
  [profiles.shops, [[0, 3, 'snacks', 2], [1, 7, 'thermos', 1], [1, 5, 'raincoat', 1],
    [2, 10, 'backpack', 1], [2, 13, 'flashlight', 1]]],
  [profiles.clinic, [[0, 2, 'bandage', 2], [1, 7, 'thermos', 1]]],
]);

const weaponLoot = new Map([
  [profiles.home, [[1, 6, 'bat', 1], [1, 19, 'hatchet', 1], [2, 26, 'spear', 1],
    [1, 30, 'bolts', 4], [1, 47, 'rifleRounds', 5]]],
  [profiles.work, [[0, 3, 'hatchet', 1], [1, 8, 'spear', 1], [2, 11, 'bolts', 4], [2, 32, 'rifleRounds', 5]]],
  [profiles.shops, [[2, 9, 'bat', 1], [2, 13, 'hatchet', 1], [2, 14, 'bolts', 4], [2, 24, 'rifleRounds', 6]]],
]);

// Cumulative weights out of 144. One uncommon weapon and a small reserve per cabinet.
const weaponCabinets = [
  [4, 'revolver', 'ammo', 8],
  [7, 'crossbow', 'bolts', 5],
  [9, 'pumpShotgun', 'shells', 6],
  [11, 'carbine', 'rifleRounds', 8],
];

function addWeaponLoot(stores, profile, houseSeed) {
  const loot = weaponLoot.get(profile);
  if (!loot) return;
  const mixed = Math.imul(houseSeed ^ (houseSeed >>> 16), 0x45d9f3b);
  const seed = (mixed ^ (mixed >>> 16)) >>> 0;
  for (const [index, divisor, item, count] of loot) {
    if (stores[index] && seed % divisor === 1) stores[index][item] = count;
  }
  const cabinet = stores[1];
  if (profile !== profiles.home || !cabinet || cabinet.pistol || stores[2]?.shotgun) return;
  const roll = seed % 144;
  const cache = weaponCabinets.find(([limit]) => roll < limit);
  if (!cache) return;
  const [, weapon, ammo, count] = cache;
  Object.assign(cabinet, { label: 'Шкаф с оружием', [weapon]: 1, [ammo]: Math.max(cabinet[ammo] || 0, count) });
}

function roads() {
  const cells = new Map();
  const segments = [];
  for (const road of district.roads) {
    const width = Math.max(1, road.width || 4) / 2;
    for (let i = 1; i < road.points.length; i++) {
      const [x, y] = road.points[i - 1], [tx, ty] = road.points[i];
      const dx = tx - x, dy = ty - y, length = dx * dx + dy * dy;
      if (!length) continue;
      const segment = { id: segments.length, x, y, dx, dy, length, width, bridge: road.bridge,
        material: pavement(road), kind: road.kind, name: road.name };
      segments.push(segment);
      for (let col = Math.floor((Math.min(x, tx) - width) / 128); col <= Math.floor((Math.max(x, tx) + width) / 128); col++) {
        for (let row = Math.floor((Math.min(y, ty) - width) / 128); row <= Math.floor((Math.max(y, ty) + width) / 128); row++) {
          const key = `${col}:${row}`;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(segment);
        }
      }
    }
  }
  function at(x, y, bridgeOnly = false) {
    let nearest = Infinity, material;
    for (const road of cells.get(`${Math.floor(x / 128)}:${Math.floor(y / 128)}`) || []) {
      if (bridgeOnly && !road.bridge) continue;
      const rx = x - road.x, ry = y - road.y;
      const t = Math.max(0, Math.min(1, (rx * road.dx + ry * road.dy) / road.length));
      const offset = Math.hypot(rx - t * road.dx, ry - t * road.dy);
      if (offset <= road.width && offset < nearest) {
        nearest = offset;
        material = road.material;
      }
    }
    return material;
  }
  at.nearby = ({ x, y }, radius) => {
    const result = new Set();
    for (let col = Math.floor((x - radius) / 128); col <= Math.floor((x + radius) / 128); col++) {
      for (let row = Math.floor((y - radius) / 128); row <= Math.floor((y + radius) / 128); row++) {
        for (const road of cells.get(`${col}:${row}`) || []) result.add(road);
      }
    }
    return [...result];
  };
  at.byId = (id) => segments[id];
  return at;
}

let roadAt;
const dry = (x, y) => x > 0 && y > 0 && x < box.right && y < box.bottom &&
  (!isWater(x, y) || Boolean(roadAt(x, y, true))) && !buildingAt(x, y);
const permitsIce = (x, y, weather, minStage) => x > 0 && y > 0 && x < box.right && y < box.bottom &&
  frozenAt(x, y, weather) >= minStage && !buildingAt(x, y);

function spawnAt(point) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
      point.x < 0 || point.x > box.right || point.y < 0 || point.y > box.bottom) return null;
  roadAt ||= roads();
  const safe = (x, y) => dry(x, y) && dry(x - 0.6, y) && dry(x + 0.6, y) && dry(x, y - 0.6) && dry(x, y + 0.6);
  if (safe(point.x, point.y)) return { x: point.x, y: point.y, angle: 0 };
  // Snap short distances off roofs, riverbanks and other obstacles.
  for (const radius of [2, 5, 10, 18, 30, 48, 72, 110, 165]) {
    for (let sector = 0; sector < 24; sector++) {
      const angle = sector * Math.PI / 12;
      const x = point.x + Math.cos(angle) * radius;
      const y = point.y + Math.sin(angle) * radius;
      if (safe(x, y)) return { x, y, angle };
    }
  }
  return null;
}

function roomRectangle(room) {
  const left = 0.035, top = 0.035, right = room.width - left, bottom = room.height - top;
  const samples = [[left, top], [right, top], [left, bottom], [right, bottom]];
  if (!samples.every(([x, y]) => {
    const p = toWorld(room, x, y);
    return containsBuilding(room.rings, p.x, p.y);
  })) return false;
  // Reject wall segments or holes that cut through an otherwise valid rectangle.
  return !room.rings.some((ring) => ring.some(([x, y], i) => {
    const a = toLocal(room, x, y), b = toLocal(room, ...ring[(i + 1) % ring.length]);
    const dx = b.x - a.x, dy = b.y - a.y;
    let lo = 0, hi = 1;
    for (const [origin, delta, min, max] of [[a.x, dx, left, right], [a.y, dy, top, bottom]]) {
      if (Math.abs(delta) < 1e-7) {
        if (origin < min || origin > max) return false;
        continue;
      }
      const t1 = (min - origin) / delta, t2 = (max - origin) / delta;
      lo = Math.max(lo, Math.min(t1, t2));
      hi = Math.min(hi, Math.max(t1, t2));
      if (lo > hi) return false;
    }
    return true;
  }));
}

function doorOn(rings, x, y, nx, ny) {
  if (!containsBuilding(rings, x - 0.25 * nx, y - 0.25 * ny) ||
      !dry(x + 0.8 * nx, y + 0.8 * ny) || !dry(x + 1.5 * nx, y + 1.5 * ny)) return null;
  return { x: x + 1.5 * nx, y: y + 1.5 * ny, wallX: x, wallY: y, nx, ny };
}

function mappedRoom(shape, room) {
  const entries = mappedEntrances[shape.key];
  if (!entries) return room;
  const ring = shape.rings[0];
  for (const [x, y, nodeId] of entries) {
    const walls = [];
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
      const dx = bx - ax, dy = by - ay, length = Math.hypot(dx, dy);
      if (length < 0.05) continue;
      const fraction = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (length * length)));
      const wallX = ax + fraction * dx, wallY = ay + fraction * dy;
      const offset = Math.hypot(wallX - x, wallY - y);
      if (offset <= 0.57) walls.push({ wallX, wallY, nx: dy / length, ny: -dx / length, offset });
    }
    walls.sort((a, b) => a.offset - b.offset);
    for (const { wallX, wallY, nx, ny } of walls) {
      const door = doorOn(room.rings, wallX, wallY, nx, ny) || doorOn(room.rings, wallX, wallY, -nx, -ny);
      if (!door) continue;
      const fits = [-0.55, 0.55].every((along) => {
        const x = wallX + along * door.ny, y = wallY - along * door.nx;
        return containsBuilding(room.rings, x - 0.18 * door.nx, y - 0.18 * door.ny) &&
          dry(x + 0.7 * door.nx, y + 0.7 * door.ny);
      });
      if (!fits) continue;
      // Keep the local layout and loot keys stable when an existing house moves to a mapped facade.
      for (const scale of [1, 0.9, 0.8, 0.7, 0.6, 0.5]) {
        if (Math.min(room.width, room.height) * scale < 1.52) break;
        const candidate = { ...room, door: { ...door, source: 'osm', nodeId }, scale };
        if (roomRectangle(candidate)) return candidate;
      }
    }
  }
  return room;
}

function generate(shape, id) {
  const { rings, kind } = shape;
  const ring = rings[0];
  const edges = ring.slice(1).map(([x, y], i) => {
    const [ax, ay] = ring[i];
    return { x: (x + ax) / 2, y: (y + ay) / 2, dx: x - ax, dy: y - ay, length: Math.hypot(x - ax, y - ay) };
  }).sort((a, b) => b.length - a.length);
  const profile = /hospital|clinic|health/.test(kind) ? profiles.clinic : /retail|supermarket|commercial|kiosk/.test(kind) ? profiles.shops :
    /garage|shed|barn|farm|industrial|warehouse|service|storage/.test(kind) ? profiles.work : profiles.home;
  let best = null;
  for (const edge of edges.slice(0, 14)) {
    if (edge.length < 1.7) break;
    for (const sign of [-1, 1]) {
      const nx = sign * edge.dy / edge.length, ny = -sign * edge.dx / edge.length;
      const door = doorOn(rings, edge.x, edge.y, nx, ny);
      if (!door) continue;
      const maxWidth = Math.min(30, edge.length - 0.12);
      for (const width of [maxWidth, maxWidth * 0.66, maxWidth * 0.42, 1.52]) {
        if (width < 1.5) continue;
        const heightLimit = Math.min(25, Math.hypot(shape.bounds.right - shape.bounds.left, shape.bounds.bottom - shape.bounds.top));
        let low = 0, high = heightLimit;
        for (let step = 0; step < 8; step++) {
          const height = (low + high) / 2;
          if (roomRectangle({ door, width, height, scale: 1, rings })) low = height;
          else high = height;
        }
        if (low < 1.55 || best && best.width * best.height >= width * low) continue;
        best = { id, door, width, height: low, scale: 1, rings, name: profile.name, stores: [], windows: [] };
      }
    }
    if (best && best.width * best.height >= 26) break;
  }
  if (!best) return null;
  best = mappedRoom(shape, best);
  best.windows = addWindows(best, dry);
  const { width, height } = best;
  const furniture = [];
  for (let x = 1; x <= width - 0.9; x += 2.1) furniture.push([x, 0.85]);
  for (let y = 3; y <= height - 1.8; y += 2.2) {
    furniture.push([width - 0.95, y]);
    if (width > 3.8) furniture.push([0.95, y]);
  }
  if (height >= 2.8 && width >= 2.75) {
    const count = Math.min(furniture.length, 9, Math.max(1, Math.round(Math.sqrt(width * height) / 2.2)));
    for (let i = 0; i < count; i++) {
      const [x, y] = furniture[Math.floor(i * furniture.length / count)];
      const [label, items] = profile.stores[i % profile.stores.length];
      best.stores.push({ x, y, label, ...items });
    }
    const houseSeed = [...shape.key].reduce((hash, char) => (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0, 0);
    if (profile === profiles.home && count >= 3 && houseSeed % 23 === 0) {
      const cabinet = best.stores[2];
      Object.assign(cabinet, { label: 'Охотничий шкаф', shotgun: 1, shells: 4, ammo: 6 });
    } else if (profile === profiles.home && count >= 2 && houseSeed % 19 === 0) {
      Object.assign(best.stores[1], { pistol: 1, ammo: 8 });
    }
    if (profile === profiles.home && count >= 4 && houseSeed % 9 === 0) best.stores[3].binoculars = 1;
    for (const [index, divisor, item, stack] of additionalLoot.get(profile)) {
      if (houseSeed % divisor === 0) best.stores[Math.min(index, count - 1)][item] = stack;
    }
    if (profile === profiles.home && houseSeed % 23 === 8) best.stores[0].bandage = 1;
    addWeaponLoot(best.stores, profile, houseSeed);
  }
  return best;
}

function worldRoom(shape) {
  const x = Math.floor(shape.bounds.left / 128), y = Math.floor(shape.bounds.top / 128);
  const id = `w:${x}:${y}:${shape.key}`;
  if (!roomCache.has(id)) {
    roomCache.set(id, generate(shape, id));
    if (roomCache.size > 2048) roomCache.delete(roomCache.keys().next().value);
  }
  return roomCache.get(id);
}

function get(id) {
  if (typeof id !== 'string') return undefined;
  const match = /^w:(-?\d+):(-?\d+):([\w:-]{1,100})$/.exec(id);
  if (!match) return undefined;
  if (roomCache.has(id)) return roomCache.get(id);
  const x = Number(match[1]) * 128, y = Number(match[2]) * 128;
  if (x < -128 || y < -128 || x > box.right || y > box.bottom) return undefined;
  for (const shape of buildingsIn({ left: x, top: y, right: x + 128, bottom: y + 128 })) {
    if (shape.key === match[3] && Math.floor(shape.bounds.left / 128) * 128 === x &&
        Math.floor(shape.bounds.top / 128) * 128 === y) return worldRoom(shape);
  }
  return undefined;
}

function onWorld(start) {
  roadAt ||= roads();
  const nearDoors = (view) => [...buildingsIn(view)].map(worldRoom).filter(Boolean);
  return { ...start, layout: 'shared-map-2', box, buildingAt, dry, permitsIce,
    latLon: grid.toGeo, nearbyShapes: (view) => [...buildingsIn(view)], wall: shotBlocked, nearDoors, interior: worldRoom,
    byBuilding: { get, has: (id) => Boolean(get(id)) }, roadSurface: (x, y) => roadAt(x, y) || 'grass',
    nearRoads: roadAt.nearby, roadById: roadAt.byId };
}

module.exports = { onWorld, spawnAt };
