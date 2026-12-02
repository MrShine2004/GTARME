'use strict';

const { difficulty } = require('./dist/survival-scenarios.js');
const { toWorld } = require('./dist/room-geometry.js');
const { blockSize, residentsIn } = require('./survival-demography.cjs');

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function hash(value, seed = 0) {
  let result = seed;
  for (const char of value) result = Math.imul(result ^ char.charCodeAt(0), 16777619);
  return result >>> 0;
}

function supplyCount(room, key, base) {
  const expected = base * difficulty[room.level].supplies;
  return Math.floor(expected) + Number(hash(key, room.seed) / 0x100000000 < expected % 1);
}
const coordinates = (area, actor) => {
  const building = area.byBuilding.get(actor.inside);
  return building ? toWorld(building, actor.x, actor.y) : actor;
};

function drySegment(area, from, to) {
  const length = distance(from, to);
  if (area.wall(from.x, from.y, Math.atan2(to.y - from.y, to.x - from.x), length) !== null) return false;
  const steps = Math.max(1, Math.ceil(length / 2.5));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (!area.dry(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t)) return false;
  }
  return true;
}

function detour(area, route) {
  for (let start = 3; start + 9 < route.length; start += 6) {
    const end = Math.min(route.length - 3, start + 10);
    const a = route[start], b = route[end];
    const span = distance(a, b);
    if (span < 28) continue;
    const nx = (a.y - b.y) / span, ny = (b.x - a.x) / span;
    for (const offset of [27, -27, 16, -16]) {
      const first = { x: a.x + (b.x - a.x) * 0.2 + nx * offset, y: a.y + (b.y - a.y) * 0.2 + ny * offset };
      const second = { x: a.x + (b.x - a.x) * 0.72 + nx * offset, y: a.y + (b.y - a.y) * 0.72 + ny * offset };
      if (!drySegment(area, a, first) || !drySegment(area, first, second) || !drySegment(area, second, b)) continue;
      return [...route.slice(0, start + 1), first, second, ...route.slice(end)];
    }
  }
  return null;
}

const migrationRoutes = new WeakMap();
function hordeRoutes(area) {
  let routes = migrationRoutes.get(area);
  if (!routes) {
    const roads = area.corridors.filter((route) => route.length >= 16 &&
      route.every((point, i) => !i || drySegment(area, route[i - 1], point)));
    routes = { roads, crossCountry: roads.map((route) => detour(area, route)).filter(Boolean) };
    migrationRoutes.set(area, routes);
  }
  return routes;
}

function seedPopulation(room, { indoor = true } = {}) {
  const { area } = room;
  hordeRoutes(area);
  const { left, right, top, bottom } = area.box;
  const size = Math.sqrt((right - left) * (bottom - top)) / 460;
  const cover = Math.min(1.55, 1 + (size - 1) * 0.35);
  const count = Math.min(160, Math.ceil((4 + area.population ** 0.28 * 2) * cover));
  const rooms = area.buildings.filter(({ door }) => distance(area.origin, door) > 33);
  const roads = area.corridors.flatMap((route) => route.filter((_, i) => i % 4 === 0));
  const candidates = [];
  for (let i = 0; i < rooms.length; i++) {
    const building = rooms[i];
    const { door, width, height } = building;
    if (indoor && i % 2 === 0) candidates.push({ x: width / 2, y: height / 2, inside: building.id });
    const yard = { x: door.x + door.nx * 4, y: door.y + door.ny * 4 };
    if (area.dry(yard.x, yard.y)) candidates.push({ ...yard, inside: null });
    const corner = { x: door.x + door.ny * 6, y: door.y - door.nx * 6 };
    if (area.dry(corner.x, corner.y)) candidates.push({ ...corner, inside: null });
  }
  for (const point of roads) {
    if (distance(area.origin, point) > 32) candidates.push({ ...point, inside: null });
  }
  const sorted = candidates.map((point, index) => ({
    point, order: Math.sin(index * 18.276 + room.seed),
  })).sort((a, b) => a.order - b.order);
  const used = [];
  for (const { point } of sorted) {
    const position = coordinates(area, point);
    if (used.some((other) => distance(position, other) < 3.5)) continue;
    used.push(position);
    room.zombies.push({ ...point, home: point, id: ++room.serial, angle: (room.serial * 2.4) % (Math.PI * 2),
      health: room.serial % 3 ? 1 : 2, attack: 0, resident: true });
    if (used.length >= count) break;
  }
  room.initialResidents = room.zombies.length;
}

function routesAround(area, focus, away, seed) {
  const roads = [], crossCountry = [];
  const nearby = area.nearRoads(focus, 420).filter(({ length, bridge }) => !bridge && length >= 90 ** 2);
  for (const road of nearby.slice().sort((a, b) => hash(String(a.id), seed) - hash(String(b.id), seed)).slice(0, 22)) {
    const dx = focus.x - road.x, dy = focus.y - road.y;
    const center = Math.max(0, Math.min(1, (dx * road.dx + dy * road.dy) / road.length));
    const span = 180 / Math.sqrt(road.length);
    const left = Math.max(0, center - span), right = Math.min(1, center + span);
    for (const [from, to] of [[left, right], [right, left]]) {
      const count = Math.ceil(Math.min(360, Math.abs(to - from) * Math.sqrt(road.length)) / 6);
      const route = [];
      for (let i = 0; i <= count; i++) {
        const t = from + (to - from) * i / Math.max(1, count);
        const point = { x: road.x + t * road.dx, y: road.y + t * road.dy };
        if (!route.length && (!away(point) || distance(point, focus) > 445 || !area.dry(point.x, point.y))) continue;
        if (route.length && !drySegment(area, route.at(-1), point)) break;
        route.push(point);
      }
      if (route.length < 16) continue;
      roads.push(route);
      const alternate = detour(area, route);
      if (alternate) crossCountry.push(alternate);
      if (roads.length >= 6) return { roads, crossCountry };
    }
  }
  // In fields or forests a clear corridor need not follow a road.
  for (let i = 0; i < 12 && crossCountry.length < 3; i++) {
    const angle = i * Math.PI / 6 + (seed % 628) * 0.01;
    const nx = Math.cos(angle), ny = Math.sin(angle);
    const route = [245, 206, 166, 126, 85].map((radius) => ({ x: focus.x + nx * radius, y: focus.y + ny * radius }));
    if (away(route[0]) && route.every((point, index) => !index || drySegment(area, route[index - 1], point))) crossCountry.push(route);
  }
  return { roads, crossCountry };
}

function migrations(room, living, now) {
  const { area, level } = room;
  const positions = living.map((member) => coordinates(area, member));
  for (const kind of ['wanderer', 'horde']) {
    const time = kind === 'horde' ? 'nextHorde' : 'nextWanderer';
    if (now < room[time]) continue;
    room[time] = now + 16000;
    const active = room.zombies.filter((z) => z.migration === kind);
    if (active.length >= (kind === 'horde' ? 9 : 2)) continue;
    const away = (at) => positions.every((point) => distance(point, at) > 88);
    const focal = positions.filter((point) => !active.some((actor) => distance(actor, point) < 450));
    if (!focal.length) continue;
    const focus = focal[(room.migrationIndex || 0) % focal.length];
    const local = area.nearRoads && (distance(focus, area.origin) > 475 || active.length) ?
      routesAround(area, focus, away, room.seed + room.serial) : hordeRoutes(area);
    const { roads, crossCountry } = local;
    const offRoad = crossCountry.filter((route) => away(route[0]));
    const driveways = roads.filter((route) => away(route[0]));
    const eligible = offRoad.length && ((room.migrationIndex || 0) % 3 !== 2 || !driveways.length) ? offRoad : driveways;
    if (!eligible.length) continue;
    const route = eligible[(room.seed + room.serial) % eligible.length];
    const intensity = difficulty[level].alert;
    const count = kind === 'horde' ? Math.min(9 - active.length, Math.round(5 * intensity)) : 1;
    for (let i = 0; i < count; i++) {
      const index = Math.floor(i / 3);
      const start = route[index];
      const heading = Math.atan2(route[index + 1].y - start.y, route[index + 1].x - start.x);
      const across = (i % 3 - 1) * 1.7;
      const x = start.x - Math.sin(heading) * across;
      const y = start.y + Math.cos(heading) * across;
      let site = { x, y };
      if (kind === 'wanderer') {
        const clearings = [-11, 11, -7, 7].map((offset) => ({
          x: start.x - Math.sin(heading) * offset, y: start.y + Math.cos(heading) * offset,
        }));
        site = clearings.find((p) => away(p) && drySegment(area, start, p)) || site;
      }
      if (!area.dry(site.x, site.y) || !away(site)) continue;
      room.zombies.push({ ...site, home: site, id: ++room.serial, angle: heading, inside: null, health: kind === 'horde' ? 2 : 1,
        attack: 0, migration: kind, ...(kind === 'horde' ? { route, waypoint: index + 1 } : {}), expires: now + 480000 });
    }
    if (kind === 'horde') room.migrationIndex = (room.migrationIndex || 0) + 1;
    room[time] = now + (kind === 'horde' ? 345000 : 165000) / intensity;
  }
}

function streamResidents(room, positions) {
  const area = room.area;
  const { left, right, top, bottom } = room.settled;
  const outsideStart = ({ x, y }) => x < left || x > right || y < top || y > bottom;
  for (const actor of room.zombies) {
    if (actor.block && actor.health <= 0) {
      const roster = actor.roster || actor.block;
      room.clearedBlocks.set(roster, (room.clearedBlocks.get(roster) || 0) | (1 << actor.slot));
    }
  }
  const nearby = new Set();
  for (const point of positions) {
    if (point.x >= left + 100 && point.x <= right - 100 && point.y >= top + 100 && point.y <= bottom - 100) continue;
    for (let x = Math.floor((point.x - 115) / blockSize); x <= Math.floor((point.x + 115) / blockSize); x++) {
      for (let y = Math.floor((point.y - 115) / blockSize); y <= Math.floor((point.y + 115) / blockSize); y++) {
        if (x >= 0 && y >= 0 && x * blockSize < area.box.right && y * blockSize < area.box.bottom) nearby.add(`${x}:${y}`);
      }
    }
  }
  room.zombies = room.zombies.filter((actor) => !actor.block || nearby.has(actor.block) ||
    actor.health > 0 && positions.some((point) => distance(point, coordinates(area, actor)) < 140));
  for (const block of room.openedBlocks) {
    if (!nearby.has(block) && !room.zombies.some((actor) => actor.block === block)) room.openedBlocks.delete(block);
  }
  for (const block of nearby) {
    if (room.openedBlocks.has(block)) continue;
    room.openedBlocks.add(block);
    const [col, row] = block.split(':').map(Number);
    const x = col * blockSize, y = row * blockSize;
    const view = { left: x, top: y, right: x + blockSize, bottom: y + blockSize };
    const buildings = area.nearbyShapes(view).sort((a, b) => hash(a.key, room.seed) - hash(b.key, room.seed));
    const quota = residentsIn(area, col, row, block) ?? Math.min(12, Math.round(Math.sqrt(buildings.length) * 1.5));
    if (!quota) continue;
    const safe = (at) => outsideStart(at) && Math.floor(at.x / blockSize) === col && Math.floor(at.y / blockSize) === row;
    const choices = buildings.flatMap((shape) => [
      { shape, x: shape.bounds.left - 2, y: (shape.bounds.top + shape.bounds.bottom) / 2 },
      { x: (shape.bounds.left + shape.bounds.right) / 2, y: shape.bounds.bottom + 2 },
    ]);
    const homes = [];
    for (const { x: px, y: py, shape } of choices) {
      if (homes.length >= 12) break;
      const point = { x: px, y: py, inside: null };
      if (!safe(point) || !area.dry(point.x, point.y)) continue;
      if (homes.some((home) => distance(coordinates(area, home), point) < 2.5)) continue;
      const interior = shape && homes.length % 4 === 2 && area.interior(shape);
      const home = interior && safe(interior.door) ? { x: interior.width / 2, y: interior.height * 0.55, inside: interior.id } : point;
      homes.push(home);
    }
    if (!homes.length) continue;
    let roster, wave = 0, first = 0;
    while (first < quota) {
      roster = wave ? `${block}:${wave}` : block;
      const size = Math.min(homes.length, quota - first);
      const killed = room.clearedBlocks.get(roster) || 0;
      if ((killed & ((1 << size) - 1)) !== (1 << size) - 1) {
        for (let index = 0; index < size; index++) {
          if (killed & (1 << index)) continue;
          const home = homes[(index + wave * 5) % homes.length];
          const id = -((row * 2048 + col) * 16 + index + 1 + wave * 2 ** 25);
          room.zombies.push({ ...home, id, block, roster, slot: index, resident: true, home,
            angle: (hash(block, index) % 628) / 100, health: index % 3 ? 1 : 2, attack: 0 });
        }
        break;
      }
      first += size;
      wave++;
    }
  }
}

module.exports = { seedPopulation, migrations, coordinates, drySegment, streamResidents, supplyCount, hash };
