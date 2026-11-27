'use strict';

const { district, isWater } = require('./world-geography.cjs');
const { buildingsIn } = require('./building-geometry.cjs');
const geo = require('./dist/geography.js');
const { toWorld } = require('./dist/room-geometry.js');
const { locations } = require('./dist/survival-scenarios.js');
const { pavement } = require('./dist/traffic.js');
const { addWindows } = require('./survival-apertures.cjs');

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// OpenStreetMap place nodes from outputs/region-mari-el.pbf, snapshot 2026-11-18.
const population = { kozmo: 20682, yoshkar: 285219, yelasy: 555 };
const regionSize = { kozmo: 520, yoshkar: 600, yelasy: 440 };
const interiorCapacity = { kozmo: 152, yoshkar: 184, yelasy: 136 };
const grid = geo.world(district);
const around = (x, y, range = 0) => ({ left: x - range, right: x + range, top: y - range, bottom: y + range });
const overlaps = (a, b) => a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
const contains = (box, x, y) => x > box.left && x < box.right && y > box.top && y < box.bottom;

function indexByBounds(entries, boundsOf, size) {
  const cells = new Map();
  for (const entry of entries) {
    const { left, right, top, bottom } = boundsOf(entry);
    for (let x = Math.floor(left / size); x <= Math.floor(right / size); x++) {
      for (let y = Math.floor(top / size); y <= Math.floor(bottom / size); y++) {
        const key = `${x}:${y}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(entry);
      }
    }
  }
  return (box) => {
    const x1 = Math.floor(box.left / size), x2 = Math.floor(box.right / size);
    const y1 = Math.floor(box.top / size), y2 = Math.floor(box.bottom / size);
    if (x1 === x2 && y1 === y2) return cells.get(`${x1}:${y1}`) || [];
    const nearby = new Set();
    for (let x = x1; x <= x2; x++) {
      for (let y = y1; y <= y2; y++) {
        for (const entry of cells.get(`${x}:${y}`) || []) nearby.add(entry);
      }
    }
    return [...nearby];
  };
}

const templates = [
  { name: 'Укрытие', width: 10, height: 8, stores: [{ x: 2, y: 2, label: 'Шкаф', ammo: 17, kits: 1, jacket: 1 }, { x: 7, y: 2, label: 'Кухонный шкаф', boards: 2, food: 2, water: 1, knife: 1 }] },
  { name: 'Охотничий склад', width: 12, height: 9, stores: [{ x: 2, y: 2, label: 'Оружейный ящик', ammo: 26, shells: 6, shotgun: 1 }, { x: 9, y: 3, label: 'Аптечка и припасы', kits: 3, food: 2, water: 2 }] },
  { name: 'Мастерская', width: 11, height: 8, stores: [{ x: 2, y: 3, label: 'Верстак', hammer: 1, scrap: 3, boards: 2 }, { x: 8, y: 2, label: 'Стеллаж', fuel: 1, scrap: 2 }] },
];

function createArea(location, place) {
  const center = location.id === 'kozmo' ? district.spawn : place;
  const box = around(center.x, center.y, regionSize[location.id]);
  const formerBounds = around(center.x, center.y, 230);
  const shapes = [...buildingsIn(box)];
  const nearbyShapes = indexByBounds(shapes, (entry) => entry.bounds, 54);

  function wall(x, y, angle = 0, range = 0) {
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const ex = x + dx * range, ey = y + dy * range;
    const crossed = { left: Math.min(x, ex), right: Math.max(x, ex), top: Math.min(y, ey), bottom: Math.max(y, ey) };
    let nearest = null;
    for (const { rings, bounds } of nearbyShapes(crossed)) {
      if (!overlaps(crossed, bounds)) continue;
      const hit = geo.rayBuilding(rings, x, y, dx, dy, nearest ?? range);
      if (hit !== null) nearest = hit;
    }
    return nearest;
  }

  function buildingAt(x, y) {
    const point = around(x, y);
    return nearbyShapes(point).find(({ rings, bounds }) => overlaps(point, bounds) && geo.containsBuilding(rings, x, y));
  }

  const dry = (x, y) => contains(box, x, y) && !isWater(x, y) && !buildingAt(x, y);
  const formerDry = (x, y) => contains(formerBounds, x, y) && dry(x, y);
  const origin = center === district.spawn ? center : roadside(center, dry);
  if (!origin) return null;
  const buildings = [];
  const ordered = shapes.slice().sort((a, b) => Math.hypot(a.bounds.left - origin.x, a.bounds.top - origin.y) -
    Math.hypot(b.bounds.left - origin.x, b.bounds.top - origin.y));
  const installed = new Set();
  const sectors = new Map();
  for (const shape of ordered.filter(({ bounds }) => overlaps(formerBounds, bounds))) {
    const room = fitInterior(shape, formerDry, 195, 11);
    if (room) {
      installed.add(room.id);
      buildings.push(room);
    }
  }
  for (const shape of ordered) {
    if (buildings.length >= interiorCapacity[location.id]) break;
    if (installed.has(shape.key)) continue;
    const { left, top } = shape.bounds;
    const sector = `${Math.floor((left - box.left) / 100)}:${Math.floor((top - box.top) / 100)}`;
    if ((sectors.get(sector) || 0) >= 4) continue;
    const room = fitInterior(shape, dry, Infinity, 195);
    if (!room) continue;
    buildings.push(room);
    sectors.set(sector, (sectors.get(sector) || 0) + 1);
  }

  function fitInterior(shape, walkable, maxRange, minRange) {
    const ring = shape.rings[0];
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
      const length = Math.hypot(bx - ax, by - ay);
      if (length < 3) continue;
      const cx = (ax + bx) / 2, cy = (ay + by) / 2;
      const clearDoor = [-1, 1].map((side) => {
        const nx = side * (by - ay) / length, ny = side * (ax - bx) / length;
        return { x: cx + nx * 1.8, y: cy + ny * 1.8, nx, ny, wallX: cx, wallY: cy };
      }).find(({ x, y, nx, ny }) => walkable(x, y) && walkable(x + nx * 1.5, y + ny * 1.5) &&
        geo.containsBuilding(shape.rings, cx - nx * 0.55, cy - ny * 0.55));
      if (!clearDoor || distance(origin, clearDoor) < minRange || distance(origin, clearDoor) > maxRange ||
          buildings.some((building) => distance(building.door, clearDoor) < 10)) continue;
      if (!buildings.length && wall(origin.x, origin.y,
        Math.atan2(clearDoor.y - origin.y, clearDoor.x - origin.x), distance(origin, clearDoor)) !== null) continue;
      const template = templates[buildings.length % templates.length];
      const room = { id: shape.key, door: clearDoor, ...template, rings: shape.rings };
      for (const scale of [1.15, 1, 0.85, 0.7, 0.55, 0.45]) {
        if (template.width * scale > length - 0.2) continue;
        room.scale = scale;
        if (![0.08, room.width / 2, room.width - 0.08].every((x) =>
          [0.08, room.height / 2, room.height - 0.08].every((y) => {
            const point = toWorld(room, x, y);
            return geo.containsBuilding(shape.rings, point.x, point.y);
          }))) continue;
        room.windows = addWindows(room, walkable);
        return room;
      }
    }
    return null;
  }

  const byBuilding = new Map(buildings.map((building) => [building.id, building]));
  const nearDoors = indexByBounds(buildings, ({ door }) => around(door.wallX, door.wallY, 7), 54);
  const localRoutes = corridors(formerBounds, formerDry);
  const outerRoutes = corridors(box, dry);
  const roadSurface = classifyRoads([...localRoutes, ...outerRoutes]);
  return { id: location.id, label: location.label, layout: location.id + '-facades-3', population: population[location.id],
    origin, box, formerBounds, shapes, buildings,
    geo: grid.toGeo(origin.x, origin.y), byBuilding, wall, dry, buildingAt, nearbyShapes, nearDoors, roadSurface,
    corridors: [...localRoutes, ...outerRoutes] };
}

function classifyRoads(routes) {
  const segments = routes.flatMap((route) => route.slice(1).map((point, i) => {
    const a = route[i], padding = route.width / 2 + 0.5;
    return { a, dx: point.x - a.x, dy: point.y - a.y, padding, material: route.material,
      bounds: { left: Math.min(a.x, point.x) - padding, right: Math.max(a.x, point.x) + padding,
        top: Math.min(a.y, point.y) - padding, bottom: Math.max(a.y, point.y) + padding } };
  }));
  const nearby = indexByBounds(segments, ({ bounds }) => bounds, 32);
  return (x, y) => {
    let nearest = Infinity, surface = 'grass';
    const point = around(x, y);
    for (const { a, dx, dy, padding, material, bounds } of nearby(point)) {
      if (!overlaps(bounds, point)) continue;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
      const offset = Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
      if (offset > padding || offset >= nearest) continue;
      nearest = offset;
      surface = material;
    }
    return surface;
  };
}

function corridors(box, dry) {
  const routes = [];
  const { left, right, top, bottom } = box;
  for (const road of district.roads) {
    if (road.kind.endsWith('_link') || road.kind === 'motorway') continue;
    let route = [];
    function finish() {
      if (route.length >= 9) {
        route.material = pavement(road);
        route.width = road.width || 4;
        routes.push(route);
      }
      route = [];
    }
    for (let i = 1; i < road.points.length; i++) {
      const [ax, ay] = road.points[i - 1], [bx, by] = road.points[i];
      if (Math.min(ax, bx) > right || Math.max(ax, bx) < left || Math.min(ay, by) > bottom || Math.max(ay, by) < top) {
        finish();
        continue;
      }
      const length = Math.hypot(bx - ax, by - ay);
      const count = Math.max(1, Math.ceil(length / 6));
      for (let n = 0; n <= count; n++) {
        const point = { x: ax + (bx - ax) * n / count, y: ay + (by - ay) * n / count };
        if (dry(point.x, point.y)) {
          if (!route.length || distance(route.at(-1), point) > 1) route.push(point);
        } else finish();
      }
    }
    finish();
  }
  function entrance(point) {
    return Math.min(point.x - left, right - point.x, point.y - top, bottom - point.y);
  }
  return routes.map((route) => entrance(route[0]) > entrance(route.at(-1)) ? route.reverse() : route)
    .sort((a, b) => entrance(a[0]) - entrance(b[0]) || b.length - a.length).slice(0, 24);
}

function roadside(center, dry) {
  let best, nearest = 130;
  for (const road of district.roads) {
    if (!['residential', 'service', 'tertiary', 'living_street', 'unclassified'].includes(road.kind)) continue;
    for (let i = 1; i < road.points.length; i++) {
      const [ax, ay] = road.points[i - 1], [bx, by] = road.points[i];
      if (Math.min(ax, bx) > center.x + nearest || Math.max(ax, bx) < center.x - nearest ||
          Math.min(ay, by) > center.y + nearest || Math.max(ay, by) < center.y - nearest) continue;
      const dx = bx - ax, dy = by - ay;
      const span = dx * dx + dy * dy;
      if (!span) continue;
      const t = Math.max(0, Math.min(1, ((center.x - ax) * dx + (center.y - ay) * dy) / span));
      const candidate = { x: ax + dx * t, y: ay + dy * t };
      const offset = distance(candidate, center);
      if (offset >= nearest || !dry(candidate.x, candidate.y)) continue;
      nearest = offset;
      best = { ...candidate, angle: Math.atan2(dy, dx) };
    }
  }
  return best;
}

const areas = new Map();
function areaFor(id) {
  const location = locations.find((entry) => entry.id === id);
  if (!location) return null;
  if (areas.has(id)) return areas.get(id);
  const place = district.settlements.find(({ name }) => name === location.label);
  const area = place && createArea(location, place);
  const covered = area?.buildings.length ? area : null;
  areas.set(id, covered);
  return covered;
}

module.exports = { areaFor };
