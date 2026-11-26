'use strict';

const { difficulty } = require('./dist/survival-scenarios.js');
const { toWorld } = require('./dist/room-geometry.js');

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const coordinates = (area, actor) => {
  const building = area.byBuilding.get(actor.inside);
  return building ? toWorld(building, actor.x, actor.y) : actor;
};

function seedPopulation(room) {
  const { area, level } = room;
  const count = Math.ceil((4 + area.population ** 0.28 * 2) * difficulty[level].density);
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
    room.zombies.push({ ...point, id: ++room.serial, angle: (room.serial * 2.4) % (Math.PI * 2),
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
    const routes = area.corridors.filter((route) => route.length >= (kind === 'horde' ? 16 : 9))
      .filter((route) => positions.every((point) => distance(point, route[0]) > 88));
    const route = routes[(room.seed + room.serial) % routes.length];
    if (!route) continue;
    const intensity = difficulty[level].alert;
    const count = kind === 'horde' ? Math.round(5 * intensity) : 1;
    for (let i = 0; i < count; i++) {
      const index = Math.floor(i / 3);
      const start = route[index];
      const heading = Math.atan2(route[index + 1].y - start.y, route[index + 1].x - start.x);
      const across = (i % 3 - 1) * 1.7;
      const x = start.x - Math.sin(heading) * across;
      const y = start.y + Math.cos(heading) * across;
      if (!area.dry(x, y)) continue;
      room.zombies.push({ id: ++room.serial, x, y, angle: heading, inside: null, health: kind === 'horde' ? 2 : 1,
        attack: 0, migration: kind, route, waypoint: index + 1, expires: now + 480000 });
    }
    room[time] = now + (kind === 'horde' ? 345000 : 165000) / intensity;
  }
}

module.exports = { seedPopulation, migrations, coordinates };
