'use strict';

const { difficulty } = require('./dist/survival-scenarios.js');
const { toWorld } = require('./dist/room-geometry.js');

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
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

function seedPopulation(room) {
  const { area, level } = room;
  hordeRoutes(area);
  const { left, right, top, bottom } = area.box;
  const size = Math.sqrt((right - left) * (bottom - top)) / 460;
  const cover = Math.min(1.55, 1 + (size - 1) * 0.35);
  const count = Math.min(160, Math.ceil((4 + area.population ** 0.28 * 2) * difficulty[level].density * cover));
  const rooms = area.buildings.filter(({ door }) => distance(area.origin, door) > 33);
  const roads = area.corridors.flatMap((route) => route.filter((_, i) => i % 4 === 0));
  const candidates = [];
  for (let i = 0; i < rooms.length; i++) {
    const building = rooms[i];
    const { door, width, height } = building;
    if (i % 2 === 0) candidates.push({ x: width / 2, y: height / 2, inside: building.id });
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

function migrations(room, living, now) {
  const { area, level } = room;
  const positions = living.map((member) => coordinates(area, member));
  for (const kind of ['wanderer', 'horde']) {
    const time = kind === 'horde' ? 'nextHorde' : 'nextWanderer';
    if (now < room[time]) continue;
    room[time] = now + 16000;
    if (room.zombies.some((z) => z.migration === kind)) continue;
    const away = (at) => positions.every((point) => distance(point, at) > 88);
    const { roads, crossCountry } = kind === 'horde' ? hordeRoutes(area) : { roads: area.corridors, crossCountry: [] };
    const offRoad = crossCountry.filter((route) => away(route[0]));
    const eligible = offRoad.length && (room.migrationIndex || 0) % 3 !== 2 ? offRoad :
      roads.filter((route) => away(route[0]));
    if (!eligible.length) continue;
    const route = eligible[(room.seed + room.serial) % eligible.length];
    const intensity = difficulty[level].alert;
    const count = kind === 'horde' ? Math.round(5 * intensity) : 1;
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

module.exports = { seedPopulation, migrations, coordinates, drySegment };
