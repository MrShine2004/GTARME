'use strict';

const { createHash } = require('node:crypto');
const Fleet = require('./fleet.cjs');
const { emit } = require('./survival-sound.cjs');
const { district } = require('./world-geography.cjs');
const { gradeAt, heightAt } = require('./world-environment.cjs');
const { models } = require('./dist/car-models.js');
const physics = require('./dist/driving-physics.js');
const surfaceWeather = require('./dist/surface-weather.js');
const { moveBody } = require('./dist/vehicle-contacts.js');
const { containsBuilding } = require('./dist/geography.js');
const { boardingRange, capacity, exitPositions } = require('./dist/vehicle-seats.js');
const parking = [...require('./dist/neighborhood-transport.js'), ...require('./dist/utility-transport.js')]
  .filter(({ type }) => type === 'car' || type === 'van');

const meters = district.metersPerUnit || 1;
const neutral = { wet: 0, snow: 0, ice: 0 };
const groundWeatherByArea = new WeakMap();

function weatherSurfaceFor(area, key) {
  let surface = groundWeatherByArea.get(key);
  if (!surface) {
    surface = surfaceWeather.create({
      ground: (x, y) => surfaceAt(area, x, y),
      clear: area.dry,
      elevation: heightAt,
      sheltered: (x, y) => area.nearbyShapes?.({ left: x - 5, right: x + 5, top: y - 5, bottom: y + 5 })
        .some(({ bounds }) => x >= bounds.left - 5 && x <= bounds.right + 5 &&
          y >= bounds.top - 5 && y <= bounds.bottom + 5) ? 1 : 0.18,
    });
    groundWeatherByArea.set(key, surface);
  }
  return surface;
}
const van = { massKg: 2020, lengthM: 5.4, widthM: 2.0, wheelbaseM: 3.2, trackM: 1.67, drive: 'rwd',
  powerKw: 77, torqueNm: 230, topSpeedKph: 110, zeroTo100Seconds: 24, groundClearanceM: 0.18 };
const localCars = {
  kozmo: ['granta', 'vaz2107', 'logan', 'vaz', 'niva', 'duster', 'focus'],
  yoshkar: ['rio', 'solaris', 'vesta', 'polo', 'logan', 'octavia', 'duster', 'focus'],
  yelasy: ['niva', 'vaz2107', 'vaz2109', 'granta', 'logan', 'duster'],
};
const utilityCars = new Set(['niva', 'duster']);
const worldCars = ['vaz2107', 'vaz2109', 'niva', 'granta', 'vesta', 'duster', 'logan', 'focus', 'rio', 'solaris', 'octavia'];
const districtCell = 512;
const loadRange = 320;
const keepRange = 950;
const roadsideMargin = 24;
const parkingCells = new Map();
for (const [index, point] of parking.entries()) {
  const key = `${Math.floor(point.x / districtCell)}:${Math.floor(point.y / districtCell)}`;
  if (!parkingCells.has(key)) parkingCells.set(key, []);
  parkingCells.get(key).push(index);
}
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const modelOf = (vehicle) => vehicle.type === 'van' ? van : models[vehicle.model];
const stopped = () => ({ speed: 0, drift: 0, accel: 0, yawRate: 0, steering: 0 });
const geometry = (area, pose, model, weather) => {
  const cos = Math.cos(pose.angle), sin = Math.sin(pose.angle);
  for (const along of [-0.47, 0, 0.47]) for (const cross of [-0.47, 0, 0.47]) {
    const dx = along * model.lengthM / meters, dy = cross * model.widthM / meters;
    const x = pose.x + cos * dx - sin * dy, y = pose.y + sin * dx + cos * dy;
    if (area.dry(x, y) || weather?.waterFreeze >= 0.78 && area.permitsIce?.(x, y, weather, 3)) continue;
    const building = area.buildingAt ? area.buildingAt(x, y) :
      area.shapes.find(({ bounds: b, rings }) => x >= b.left && x <= b.right &&
        y >= b.top && y <= b.bottom && containsBuilding(rings, x, y));
    if (building) {
      const normal = physics.polygonNormal(building.rings, x, y);
      if (normal) return normal;
    }
    const { left, right, top, bottom } = area.box;
    if (x <= left || x >= right) return { nx: x <= left ? 1 : -1, ny: 0, depth: Math.max(left - x, x - right, 0.02) };
    if (y <= top || y >= bottom) return { nx: 0, ny: y <= top ? 1 : -1, depth: Math.max(top - y, y - bottom, 0.02) };
    const longitudinal = -Math.sign(along) || 0;
    const lateral = -Math.sign(cross) || 0;
    const length = Math.hypot(longitudinal, lateral);
    return { nx: length ? (longitudinal * cos - lateral * sin) / length : -cos,
      ny: length ? (longitudinal * sin + lateral * cos) / length : -sin, depth: 0.2 };
  }
  return null;
};

function clearApproach(area, from, to) {
  const range = distance(from, to);
  if (range < 0.01) return true;
  if (area.wall(from.x, from.y, Math.atan2(to.y - from.y, to.x - from.x), range) !== null) return false;
  const samples = Math.ceil(range / 2);
  for (let i = 1; i <= samples; i++) {
    if (!area.dry(from.x + (to.x - from.x) * i / samples, from.y + (to.y - from.y) * i / samples)) return false;
  }
  return true;
}

function viableSite(area, site, model) {
  if (geometry(area, site, model) || area.buildings.some(({ door }) => distance(door, site) < model.lengthM / meters + 1.2)) return false;
  const cos = Math.cos(site.angle), sin = Math.sin(site.angle);
  const manoeuvre = [-1, 1].some((sign) => [2, 4].every((m) =>
    !geometry(area, { ...site, x: site.x + sign * cos * m, y: site.y + sign * sin * m }, model)));
  return manoeuvre && exitPositions(site).some((point) => clearApproach(area, site, point));
}

function roadsideCandidates(area) {
  const candidates = [];
  for (const route of area.corridors) {
    for (let i = 1; i < route.length - 1; i += 2) {
      const point = route[i], next = route[i + 1];
      const angle = Math.atan2(next.y - point.y, next.x - point.x);
      for (const side of [-1, 1]) {
        const off = side * (route.width / 2 + 1.55);
        candidates.push({ x: point.x - Math.sin(angle) * off, y: point.y + Math.cos(angle) * off,
          angle: side > 0 ? angle : angle + Math.PI, name: `${area.label} · у дороги`, context: 'roadside' });
      }
    }
  }
  return candidates;
}

function choose(random, values) {
  return values[Math.floor(random() * values.length)];
}

function readySites(area, random) {
  const roadside = roadsideCandidates(area);
  const available = [...(localCars[area.id] || localCars.kozmo)];
  const sites = [];
  // Nearer cars are ordinary street traffic. More useful finds are spread across the district.
  const spots = [
    { type: 'car', min: 5, max: 70, preferred: 14 },
    { type: 'car', min: 28, max: 140, preferred: 66 },
    { type: 'car', min: 62, max: 190, preferred: 124 },
    { type: 'van', min: 65, max: 256, preferred: 158 },
    { type: 'car', min: 95, max: 290, preferred: 204, utility: true },
    ...(area.id === 'yoshkar' ? [{ type: 'car', min: 110, max: 298, preferred: 244 }] : []),
  ];
  for (const [index, spot] of spots.entries()) {
    const pool = available.filter((id) => spot.utility === true ? utilityCars.has(id) : !utilityCars.has(id));
    const model = spot.type === 'car' ? choose(random, pool.length ? pool : available) : undefined;
    const spec = spot.type === 'van' ? van : models[model];
    const candidates = [...parking.filter((site) => site.type === spot.type), ...roadside].map((site) => {
      const away = distance(site, area.origin);
      const workshop = spot.type === 'van' && area.buildings.some((building) =>
        building.name === 'Мастерская' && distance(site, building.door) < 24);
      const score = Math.abs(spot.preferred - away) - (site.source ? 28 : 0) - (workshop ? 14 : 0);
      return { site: { ...site, type: spot.type, model }, away, score };
    }).filter(({ site, away }) => away >= spot.min && away <= spot.max && sites.every((other) => distance(site, other) >= 24));
    candidates.sort((a, b) => a.score - b.score);
    const candidate = candidates.find(({ site }) => viableSite(area, site, spec) &&
      (index !== 0 || clearApproach(area, area.origin, site)));
    if (!candidate) continue;
    const { site } = candidate;
    sites.push({ ...site, id: `survival:${area.id}:${index}`, findIndex: index });
    if (model) available.splice(available.indexOf(model), 1);
  }
  return sites;
}

function createTransport(area, now, { random = Math.random } = {}) {
  const sites = readySites(area, random);
  const fleet = new Fleet({ sites, width: district.width, height: district.height, exitClear: (p) => area.dry(p.x, p.y) });
  fleet.discovered = new Map();
  fleet.loadedCells = new Set();
  for (const site of sites) fleet.spawn(site, now);
  const candidates = sites.filter(({ type, model, findIndex }) => findIndex >= 3 && (type === 'van' || utilityCars.has(model)));
  const equipped = candidates.length && random() < 0.78 ? choose(random, candidates) : null;
  const equipment = equipped ? random() : 1;
  for (const vehicle of fleet.vehicles.values()) {
    const site = fleet.siteById.get(vehicle.siteId);
    const ramp = site === equipped && (equipment < 0.45 || equipment >= 0.84);
    const cage = site === equipped && equipment >= 0.45;
    Object.assign(vehicle, { model: site.model, context: site.context, ramp, cage,
      condition: site.findIndex === 0 ? 82 + Math.round(random() * 12) : 55 + Math.round(random() * 38),
      fuel: site.findIndex === 0 ? 40 + Math.round(random() * 17) : 17 + Math.round(random() * 37),
      color: vehicle.color || '#a9c6c3', motion: stopped() });
  }
  return fleet;
}

function worldSite(area, id) {
  if (typeof id !== 'string') return null;
  const park = /^survival:parking:(\d{1,5})$/.exec(id);
  if (park) {
    const entry = parking[Number(park[1])];
    return entry ? { ...entry, id } : null;
  }
  const match = /^survival:road:(\d{1,7}):([1-3]):([01])$/.exec(id);
  if (!match) return null;
  const road = area.roadById?.(Number(match[1]));
  if (!road || road.bridge || /motorway|trunk|_link/.test(road.kind)) return null;
  const angle = Math.atan2(road.dy, road.dx);
  const side = match[3] === '1' ? 1 : -1;
  const t = Number(match[2]) / 4;
  const offset = side * (road.width + 1.7);
  return { id, type: 'car', x: road.x + t * road.dx - Math.sin(angle) * offset,
    y: road.y + t * road.dy + Math.cos(angle) * offset, angle: angle + (side === 1 ? 0 : Math.PI),
    context: 'roadside', name: road.name || 'У дороги' };
}

function seedSite(room, id) {
  let hash = room.seed;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function districtSites(room, col, row, key) {
  const { area, fleet } = room;
  const left = col * districtCell, top = row * districtCell;
  const center = { x: left + districtCell / 2, y: top + districtCell / 2 };
  const sites = (parkingCells.get(key) || []).map((index) => worldSite(area, `survival:parking:${index}`));
  const roads = area.nearRoads(center, districtCell / 2);
  const hasTrackParking = seedSite(room, key) % 3 === 0;
  for (const { id, bridge, kind, length } of roads) {
    if (bridge || /motorway|trunk|_link/.test(kind) || length < 20 ** 2) continue;
    if (kind === 'track' && !hasTrackParking) continue;
    for (const spot of [1, 2, 3]) for (const side of [0, 1]) {
      const site = worldSite(area, `survival:road:${id}:${spot}:${side}`);
      if (site.x > left + roadsideMargin && site.x < left + districtCell - roadsideMargin &&
          site.y > top + roadsideMargin && site.y < top + districtCell - roadsideMargin) sites.push(site);
    }
  }
  const ranked = sites.map((site) => {
    const seed = seedSite(room, site.id);
    return { site, seed, score: distance(site, center) + (site.context === 'roadside' ? 260 : 0) + seed % 85 };
  }).sort((a, b) => a.score - b.score || a.site.id.localeCompare(b.site.id));
  const selected = [];
  const outdoorArea = { ...area, buildings: [] };
  for (const { site, seed } of ranked.slice(0, 32)) {
    if (selected.some((other) => distance(other, site) < 50) ||
        fleet.sites.some((other) => distance(other, site) < 22)) continue;
    const model = worldCars[seed % worldCars.length];
    if (!viableSite(outdoorArea, site, site.type === 'van' ? van : models[model])) continue;
    selected.push({ ...site, model, seed });
    if (selected.length >= (parkingCells.has(key) ? 2 : 1)) break;
  }
  return selected;
}

function initialVehicleId(room, siteId) {
  const digest = createHash('sha256').update(`${room.code}:${room.started}:${room.seed}:${siteId}`).digest('hex');
  return [digest.slice(0, 8), digest.slice(8, 12), '4' + digest.slice(13, 16),
    '8' + digest.slice(17, 20), digest.slice(20, 32)].join('-');
}

function loadTransport(room, positions, now) {
  const { area, fleet } = room;
  if (!area.nearRoads || now < (fleet.nextWorldLoad || 0) || !positions.length) return;
  fleet.nextWorldLoad = now + 2400;
  const close = (vehicle) => positions.some((point) =>
    Math.abs(point.x - vehicle.x) < keepRange && Math.abs(point.y - vehicle.y) < keepRange);
  const cells = new Set();
  for (const { x, y } of positions) {
    for (let col = Math.max(0, Math.floor((x - loadRange) / districtCell)); col <= Math.floor((x + loadRange) / districtCell); col++) {
      for (let row = Math.max(0, Math.floor((y - loadRange) / districtCell)); row <= Math.floor((y + loadRange) / districtCell); row++) {
        cells.add(`${col}:${row}`);
      }
    }
  }
  // An untouched car can be reconstructed. Interacted-with cars keep their exact state when unloaded.
  for (const [id, vehicle] of fleet.vehicles) {
    if (vehicle.driver || Object.keys(vehicle.passengers).length || fleet.siteById.has(vehicle.siteId) || close(vehicle)) continue;
    fleet.vehicles.delete(id);
  }
  for (const vehicle of fleet.discovered.values()) {
    if (!fleet.vehicles.has(vehicle.id) && close(vehicle)) fleet.vehicles.set(vehicle.id, vehicle);
  }
  for (const key of cells) {
    if (fleet.loadedCells.has(key)) continue;
    const [col, row] = key.split(':').map(Number);
    for (const site of districtSites(room, col, row, key)) {
      if (fleet.discovered.has(site.id) || room.allowsTransport && !room.allowsTransport(site)) continue;
      const id = initialVehicleId(room, site.id);
      if (fleet.vehicles.has(id)) continue;
      const { seed, model } = site;
      const mods = site.type === 'van' || utilityCars.has(model) ? (seed >>> 9) % 16 : 15;
      const vehicle = fleet.spawn(site, now, id);
      Object.assign(vehicle, { model: site.type === 'car' ? model : undefined, color: '#89988c', context: site.context,
        fuel: 19 + seed % 41, condition: 52 + seed % 44, ramp: mods < 3, cage: mods >= 2 && mods < 5, motion: stopped() });
    }
  }
  fleet.loadedCells = cells;
}

function rememberVehicle(fleet, vehicle) {
  if (!fleet.siteById.has(vehicle.siteId)) fleet.discovered.set(vehicle.siteId, vehicle);
}

function riding(fleet, id) {
  return fleet.drivenBy(id) || fleet.byPassenger.get(id)?.vehicle;
}

function exitFor(area, fleet, vehicle) {
  return exitPositions(vehicle).find((point) => clearApproach(area, vehicle, point) &&
    [...fleet.vehicles.values()].every((other) => {
      const model = modelOf(other);
      return !physics.boxContact(point.x, point.y, other, model.lengthM / (2 * meters) + 0.5, model.widthM / (2 * meters) + 0.5);
    }));
}

function interactVehicle(room, member, action, vehicleId, seat, now) {
  const { area, fleet } = room;
  const ride = riding(fleet, member.id);
  if (member.inside || member.health <= 0) return '';
  const nearest = [...fleet.vehicles.values()].filter((v) => distance(v, member) <= boardingRange(v) && clearApproach(area, member, v))
    .sort((a, b) => distance(a, member) - distance(b, member))[0];
  const target = vehicleId ? fleet.vehicles.get(vehicleId) : ride || nearest;
  if (!target || distance(target, member) > boardingRange(target)) return '';
  if (target !== ride && !clearApproach(area, member, target)) return '';
  if (target.speed > 1.05 && action !== 'access') return 'Сначала остановите машину.';
  if(action==='alarm' && !room.battle){
    if(ride || target.driver || target.locked || Object.keys(target.passengers).length) return 'Нужна открытая пустая машина.';
    if(target.alarmUntil>now) return 'Таймер уже установлен.';
    if(target.condition<10 || target.alarmCooldown>now) return 'Аккумулятор разряжен или повреждён.';
    if(!member.scrap) return 'Нужен металлолом для контакта.';
    member.scrap--;
    target.alarmAt=now+12000;
    target.alarmUntil=now+32000;
    target.alarmCooldown=now+180000;
    emit(room,member,'repair',now,7);
    return 'Через 12 с зазвучит сирена. Уходите с линии обзора.';
  }
  if (action === 'repair' || action === 'refuel') {
    if (target.driver && target.driver !== member.id) return 'Работы может выполнять только водитель или игрок у свободной машины.';
    if (action === 'refuel') {
      if (!member.fuel || target.fuel >= 92) return 'Нужна канистра и место в баке.';
      member.fuel--;
      target.fuel = Math.min(100, target.fuel + 28);
      emit(room, member, 'fuel', now, 10);
      member.using = { item: 'fuel', until: now + 720 };
      rememberVehicle(fleet, target);
      return 'Топливо добавлено.';
    }
    if (!member.gear?.hammer?.condition) return 'Нужен исправный молоток.';
    if (!member.scrap) return 'Нужен металлолом.';
    if (target.condition >= 99) return 'Машина исправна.';
    member.scrap--;
    member.gear.hammer.condition = Math.max(0, member.gear.hammer.condition - 4);
    target.condition = Math.min(100, target.condition + 30);
    emit(room, member, 'repair', now, 16);
    member.using = { item: 'hammer', until: now + 720 };
    rememberVehicle(fleet, target);
    return 'Машина отремонтирована.';
  }
  if (action === 'quick') {
    if (ride) action = 'release';
    else if (!target.driver) action = 'claim';
    else {
      action = 'board';
      seat = Array.from({ length: capacity(target) - 1 }, (_, index) => index + 1)
        .find((place) => !target.passengers[place]);
    }
  }
  if (!['claim', 'board', 'release', 'access', 'take-wheel', 'handoff'].includes(action)) return '';
  const exit = action === 'release' && exitFor(area, fleet, target);
  if (action === 'release' && (!exit || ride !== target)) return 'Рядом нет безопасного места для выхода.';
  const player = { ...member, mode: ride ? 'car' : 'foot' };
  const result = fleet.command(member.id, player, { vehicleCommand: { action, vehicleId: target.id, exit, seat } }, player, now, false);
  if (result === 'released') {
    Object.assign(member, exit);
    member.seatBrake = true;
    if (!target.driver) target.motion = stopped();
    return 'Вы вышли из транспорта.';
  }
  if (['claimed', 'transferred', 'boarded'].includes(result)) {
    rememberVehicle(fleet, target);
    Object.assign(member, { x: target.x, y: target.y, angle: target.angle, inside: null, seatBrake: true });
    const driver = result === 'transferred' && room.members.get(target.driver);
    if (driver) driver.seatBrake = true;
    return result === 'boarded' ? 'Вы сели пассажиром.' : result === 'transferred' ? 'Управление передано.' : 'Вы за рулём.';
  }
  if (result === 'updated') return target.locked ? 'Посадка закрыта.' : 'Посадка открыта.';
  return 'Место недоступно.';
}

function surfaceAt(area, x, y, weather) {
  if (weather?.waterFreeze >= 0.78 && area.permitsIce?.(x, y, weather, 3) && !area.dry(x, y)) return 'lakeIce';
  if (area.roadSurface) return area.roadSurface(x, y);
  for (const route of area.corridors) {
    const halfWidth = route.width / 2 + 0.5;
    for (let n = 1; n < route.length; n++) {
      const a = route[n - 1], b = route[n];
      if (x < Math.min(a.x, b.x) - halfWidth || x > Math.max(a.x, b.x) + halfWidth ||
          y < Math.min(a.y, b.y) - halfWidth || y > Math.max(a.y, b.y) + halfWidth) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const u = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx ** 2 + dy ** 2)));
      if (Math.hypot(x - a.x - u * dx, y - a.y - u * dy) < halfWidth) return route.material;
    }
  }
  return 'grass';
}

function vehicleCabin(room, member) {
  const vehicle = room.fleet.vehicles.get(member.vehicle);
  return vehicle?.type === 'car' || vehicle?.type === 'van';
}

function runOver(room, vehicle, model, from, to, now, onImpact) {
  if (distance(from, to) < 0.008) return;
  const check = (actor, infected) => {
    if (actor.inside || actor.vehicle || actor.drop || !infected && actor.health <= 0) return;
    const contact = moveBody(from, to, model, actor, meters, (point) => room.area.dry(point.x, point.y));
    if (!contact) return;
    if (contact.moved) Object.assign(actor, contact.moved);
    Object.assign(to, contact.moved ? contact.pose : from);
    to.speed *= contact.factor;
    to.drift *= contact.factor;
    if (actor.health <= 0 || actor.impactAt > now || contact.damage < 0.1) return;
    const bumper = vehicle.ramp && contact.frontal;
    const damage = contact.damage * (bumper ? 1.32 : 1);
    actor.impactAt = now + 650;
    if (infected) actor.health = Math.max(0, actor.health - damage);
    else onImpact(actor, damage, vehicle.driver);
    vehicle.condition = Math.max(0, vehicle.condition - damage * (bumper ? 0.75 : 2.2));
  };
  for (const infected of room.zombies) check(infected, true);
  for (const member of room.members.values()) {
    if (member.id !== vehicle.driver && !Object.values(vehicle.passengers).includes(member.id)) check(member, false);
  }
}

function tickTransport(room, conditions, now, dt, localConditions = () => conditions, onImpact = () => {}) {
  if (!dt) return;
  const { area, fleet, members } = room;
  const updatedClimate = new Set();
  for (const v of fleet.byDriver.values()) {
    const driver = members.get(v.driver);
    if (!driver) continue;
    const local = localConditions(v);
    const weather = local ? { ...neutral, ...local } : neutral;
    const groundWeather = Number.isFinite(weather.temperature) ? weatherSurfaceFor(area,room.battle || area) : null;
    if (groundWeather) {
      const zone = surfaceWeather.regionKey(v.x, v.y);
      groundWeather.update(updatedClimate.has(zone) ? 0 : dt, v.x, v.y, weather);
      updatedClimate.add(zone);
    }
    if (area.permitsIce) {
      if (area.dry(v.x, v.y)) v.lastIceShore = { x: v.x, y: v.y, angle: v.angle };
      else if (v.lastIceShore && !area.permitsIce(v.x, v.y, weather, 3)) {
        Object.assign(v, v.lastIceShore, { speed: 0, motion: stopped() });
        v.lastIceShore = null;
      }
    }
    const base = modelOf(v);
    const model = { ...base, massKg: base.massKg + (v.ramp ? 95 : 0) + (v.cage ? 64 : 0),
      powerKw: base.powerKw * (0.58 + v.condition * 0.0042) };
    const current = { ...v.motion, x: v.x, y: v.y, angle: v.angle };
    const live = driver.health > 0 && now - driver.last <= 550;
    const { x, y, brake, manualGear } = live ? driver.move : { x: 0, y: 0, brake: true };
    if (!x && !y) driver.seatBrake = false;
    const throttle = !v.engineOff && !brake && !driver.seatBrake && (v.fuel > 0 && v.condition > 0 || manualGear != null && y > 0) ? -y : 0;
    const input = { throttle, brake: brake || driver.seatBrake || v.condition <= 0 || Boolean(v.engineOff && y > 0), turn: x * (v.ramp ? 0.87 : 1),
      metersPerUnit: meters, manualGear, grade: gradeAt, surfaceConditions: groundWeather?.at };
    const count = Math.ceil(dt / 0.02), step = dt / count;
    let pose = current;
    let collision;
    const contact = (p) => {
      const obstacle = geometry(area, p, model, weather);
      if (obstacle) {
        collision ||= obstacle;
        return obstacle;
      }
      for (const other of fleet.vehicles.values()) {
        if (other === v || Math.abs(p.x - other.x) > 8 || Math.abs(p.y - other.y) > 8) continue;
        const overlap = physics.vehicleContact(p, model, other, modelOf(other), meters);
        if (overlap) {
          collision ||= overlap;
          return overlap;
        }
      }
      return null;
    };
    for (let i = 0; i < count; i++) {
      const next = physics.step(pose, model, step, (a, b) => surfaceAt(area, a, b, weather), weather, input);
      collision = null;
      const result = physics.resolveMotion(pose, next, model, step, meters, contact);
      if (result.impact > 2) {
        const frontal = collision && next.speed > 0 && Math.cos(pose.angle) * collision.nx + Math.sin(pose.angle) * collision.ny < -0.55;
        v.condition = Math.max(0, v.condition - (result.impact - 2) * (v.ramp && frontal ? 0.6 : 1));
      }
      runOver(room, v, model, pose, result.pose, now, onImpact);
      pose = { ...result.pose, steering: pose.steering };
    }
    if (manualGear == null ? throttle !== 0 : throttle > 0 && manualGear !== 0) {
      v.fuel = Math.max(0, v.fuel - dt * (0.026 + Math.abs(pose.speed) * 0.004) * model.massKg / 1200);
    }
    Object.assign(v, { x: pose.x, y: pose.y, angle: pose.angle, speed: Math.hypot(pose.speed, pose.drift), motion: pose });
    for (const id of [v.driver, ...Object.values(v.passengers)]) {
      const actor = members.get(id);
      if (actor) Object.assign(actor, { x: v.x, y: v.y, angle: v.angle, inside: null });
    }
  }
}

module.exports = { createTransport, interactVehicle, riding, tickTransport, loadTransport, worldSite, exitFor, stopped, vehicleCabin };
