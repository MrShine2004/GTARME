'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { difficulty, locations } = require('./dist/survival-scenarios.js');
const { items, carry, itemWeight, stackLimit, outerwear, setCopies, gearList, compactGear } = require('./survival-inventory.cjs');
const { models } = require('./dist/car-models.js');
const { stopped, riding, exitFor, worldSite } = require('./survival-transport.cjs');
const { drySegment } = require('./survival-population.cjs');

const maxRooms = 24;
const maxBytes = 4 * 1024 * 1024;
const maxZombies = 192;
const maxRoute = 240;
const integer = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const finite = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
const delay = (deadline, now, max) => Math.min(max, Math.max(0, deadline - now || 0));
const limit = (value, size) => Array.isArray(value) ? value.slice(0, size) : [];

function roomMetadata(data, now) {
  if (!data || typeof data !== 'object' || typeof data.code !== 'string' ||
      !locations.some(({ id }) => id === data.region) || typeof data.level !== 'string' || !Object.hasOwn(difficulty, data.level) ||
      typeof data.publicRoom !== 'boolean' || !integer(data.seed, 65535) || !integer(data.started, now) ||
      !integer(data.initialResidents, maxZombies) || !['zombies', 'stock', 'searched', 'closed', 'ground', 'boards', 'vehicles']
        .every((key) => Array.isArray(data[key]))) return null;
  const publicCode = data.region === 'kozmo' && data.level === 'normal' ? 'public' : `public:${data.region}:${data.level}`;
  const sharedCode = data.level === 'normal' ? 'public' : `public:kozmo:${data.level}`;
  if (data.publicRoom ? data.code !== publicCode && data.code !== sharedCode : !/^[a-f0-9]{8}$/.test(data.code)) return null;
  const { code, publicRoom, region, level, seed, started } = data;
  return { code, publicRoom, region, level, seed, started };
}

function position(area, value) {
  if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
  const { x, y, inside = null } = value;
  if (inside !== null) {
    const building = area.byBuilding.get(inside);
    if (!building || !finite(x, building.width) || !finite(y, building.height)) return null;
  } else if (x <= area.box.left || x >= area.box.right || y <= area.box.top || y >= area.box.bottom || !area.dry(x, y)) return null;
  return { x, y, inside };
}

function writeZombie(z, now) {
  return { id: z.id, x: z.x, y: z.y, inside: z.inside, angle: z.angle, health: z.health, resident: z.resident === true,
    home: z.home && { x: z.home.x, y: z.home.y, inside: z.home.inside },
    migration: z.migration, route: z.route?.slice(0, maxRoute).map(({ x, y }) => ({ x, y })),
    waypoint: z.waypoint, remaining: z.migration ? delay(z.expires, now, 480000) : undefined };
}

function readZombie(area, data, now) {
  const place = position(area, data);
  if (!place || !integer(data.id, 1e9) || !data.id || !finite(data.health, 3) || !data.health ||
      !Number.isFinite(data.angle)) return null;
  const z = { ...place, id: data.id, angle: data.angle % (Math.PI * 2), health: data.health,
    home: position(area, data.home) || place, attack: 0 };
  if (data.resident === true) return { ...z, resident: true };
  if (!['wanderer', 'horde'].includes(data.migration) || !finite(data.remaining, 480000)) return null;
  Object.assign(z, { migration: data.migration, expires: now + data.remaining });
  if (z.migration === 'horde') {
    const route = limit(data.route, maxRoute).map((point) => position(area, point));
    if (route.length < 2 || !integer(data.waypoint, route.length) || route.some((point, index) =>
      !point || point.inside !== null || index > 0 && (Math.hypot(point.x - route[index - 1].x, point.y - route[index - 1].y) > 80 ||
        !drySegment(area, route[index - 1], point)))) return null;
    Object.assign(z, { route, waypoint: data.waypoint });
  }
  return z;
}

function readGear(weapon, data) {
  if (!data || !integer(data.rounds, weapon.magazine || 0) || !finite(data.condition, 100)) return null;
  return { rounds: data.rounds, condition: data.condition };
}

function readGround(area, data) {
  const place = position(area, data);
  if (!place || typeof data.item !== 'string' || !Object.hasOwn(items, data.item) || !integer(data.count, 10000) || !data.count) return null;
  const { item, count } = data;
  const weapon = items[item].weapon;
  if (!weapon) return { ...place, item, count };
  const source = gearList(data.gear);
  if (count > stackLimit(item) || source.length !== count) return null;
  const gear = source.map((copy) => readGear(weapon, copy));
  return gear.every(Boolean) ? { ...place, item, count, gear: compactGear(gear) } : null;
}

function writeVehicle(vehicle) {
  const { id, siteId, type, model, x, y, angle, condition, fuel, ramp, cage, color, engineOff, headlightsOff } = vehicle;
  return { id, siteId, type, model, x, y, angle, condition, fuel, ramp, cage, color, engineOff, headlightsOff };
}

function readVehicle(room, data, now) {
  const place = position(room.area, data);
  if (!place || place.inside !== null || typeof data.id !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(data.id) ||
      !['car', 'van'].includes(data.type) || data.type === 'car' && (typeof data.model !== 'string' || !Object.hasOwn(models, data.model)) ||
      !Number.isFinite(data.angle) || !finite(data.condition, 100) || !finite(data.fuel, 100)) return null;
  const site = room.fleet.siteById.get(data.siteId) || worldSite(room.area, data.siteId);
  if (!site || site.type !== data.type) return null;
  const { id, siteId, type, x, y, condition, fuel } = data;
  const color = typeof data.color === 'string' && /^#[\da-f]{6}$/i.test(data.color) ? data.color : '#a9c6c3';
  return { id, siteId, type, model: type === 'car' ? data.model : undefined, color, context: site.context, siteName: site.name,
    x, y, condition, fuel, angle: data.angle % (Math.PI * 2), ramp: data.ramp === true, cage: data.cage === true,
    engineOff: data.engineOff === true, headlightsOff: data.headlightsOff === true,
    motion: stopped(), speed: 0, altitude: 0, driver: null, passengers: {}, locked: false, parkedAt: now, drivenAt: 0 };
}

function writeCharacters(room) {
  const members = [...room.characters.values(), ...room.members.values()]
    .filter((member) => typeof member.profile === 'string' && /^[a-f0-9]{64}$/.test(member.profile))
    .sort((a, b) => b.last - a.last);
  return members.map((member) => {
    const vehicle = riding(room.fleet, member.id);
    const at = vehicle && exitFor(room.area, room.fleet, vehicle) || member;
    return { profile: member.profile, x: at.x, y: at.y, angle: at.angle, inside: member.inside, last: member.last,
      health: member.health, needs: member.needs, weapon: member.weapon, coat: member.coat, baseLayer: member.baseLayer, optics: member.optics,
      flashlightOn: Boolean(member.flashlightOn),
      outerwear: outerwear(member), pack: carry(member) === items.backpack.carry,
      items: Object.fromEntries(Object.keys(items).filter((item) => member[item] > 0).map((item) => [item, member[item]])),
      gear: member.gear, spareGear: member.spareGear };
  });
}

function readCharacter(area, data, now) {
  const place = position(area, data);
  if (!place || typeof data.profile !== 'string' || !/^[a-f0-9]{64}$/.test(data.profile) ||
      !Number.isFinite(data.angle) || !integer(data.last, now) || !integer(data.health, 3) ||
      !data.items || !data.gear || !data.needs) return null;
  const { fed, thirst, warmth, stamina, wounds } = data.needs;
  if (![fed, thirst, warmth, stamina].every((value) => finite(value, 100)) || !integer(wounds, 2)) return null;
  const member = { ...place, profile: data.profile, angle: data.angle % (Math.PI * 2), last: data.last, health: data.health,
    needs: { fed, thirst, warmth, stamina, wounds }, gear: {}, move: { x: 0, y: 0 }, lastShot: -Infinity, reload: null };
  member.backpack = data.items.backpack === 1 ? 1 : 0;
  member.pack = data.pack === true && member.backpack === 1;
  const limits = carry(member);
  let weight = itemWeight('backpack', member.backpack), slots = member.backpack;
  for (const [item, definition] of Object.entries(items)) {
    if (item === 'backpack') continue;
    member[item] = 0;
    const count = data.items[item];
    if (!count || !integer(count, stackLimit(item)) || slots >= limits.slots) continue;
    const weapon = definition.weapon;
    const gear = weapon ? [readGear(weapon, data.gear[item]), ...limit(data.spareGear?.[item], count - 1)
      .map((copy) => readGear(weapon, copy))] : [];
    if (weapon && (gear.length !== count || !gear.every(Boolean))) continue;
    const kg = itemWeight(item, count, gear[0]);
    if (weight + kg > limits.capacity + 1e-7) continue;
    weight += kg;
    slots++;
    member[item] = count;
    if (weapon) setCopies(member, item, gear);
  }
  member.weapon = typeof data.weapon === 'string' && Object.hasOwn(member.gear, data.weapon) ? data.weapon : null;
  member.outerwear = data.outerwear === 'raincoat' && member.raincoat ? 'raincoat' : null;
  member.coat = !member.outerwear && data.coat === true && member.jacket > 0;
  member.baseLayer = data.baseLayer === true;
  const optic = typeof data.optics === 'string' && Object.hasOwn(items, data.optics) && items[data.optics].optics ? data.optics : null;
  member.optics = optic && !member.weapon && member[optic] ? optic : null;
  member.flashlightOn = data.flashlightOn === true || data.optics === 'flashlight';
  return member;
}

function writeRoom(room, now) {
  const { fleet } = room;
  const starters = [...fleet.vehicles.values()].filter((vehicle) => fleet.siteById.has(vehicle.siteId));
  return {
    code: room.code, publicRoom: room.publicRoom, region: room.area.id, level: room.level, seed: room.seed, phase: room.phase,
    started: room.started, lastActive: room.lastActive, initialResidents: room.initialResidents, serial: room.serial,
    migrationIndex: room.migrationIndex, shelter: room.shelter,
    generator:!!room.generator, reserve:delay(room.reserve,0,600000), power:delay(room.powerUntil,now,600000),
    hordeIn: delay(room.nextHorde, now, 600000), wandererIn: delay(room.nextWanderer, now, 600000),
    zombies: room.zombies.filter(({ health, block }) => health > 0 && !block).slice(0, maxZombies).map((z) => writeZombie(z, now)),
    clearedBlocks: [...(room.clearedBlocks || [])],
    ground: room.ground.slice(0, 80).map(({ x, y, inside, item, count, gear }) => ({
      x, y, inside, item, count, gear: compactGear(gearList(gear).map(({ rounds, condition }) => ({ rounds, condition }))),
    })),
    notes:[...(room.notes||[])],
    stock: [...room.stock].map(([key, stock]) =>
      [key, Object.fromEntries(Object.entries(stock).filter(([, count]) => count > 0))]),
    storedGear: [...(room.storedGear || [])],
    searched: [...room.searched.keys()], closed: [...room.closed], boards: [...room.boards],
    openWindows: [...(room.openWindows || [])],
    vehicles: [...starters, ...fleet.discovered.values()].map(writeVehicle),
    characters: writeCharacters(room),
  };
}

function readRoom(room, data, now) {
  const { area } = room;
  const split = (key) => {
    if (typeof key !== 'string') return [];
    const end = key.lastIndexOf(':');
    return end < 0 ? [] : [key.slice(0, end), Number(key.slice(end + 1))];
  };
  const container = (key) => {
    const [id, index] = split(key);
    return Number.isInteger(index) && Boolean(area.byBuilding.get(id)?.stores[index]);
  };
  const shutter = (key) => {
    const [id] = split(key);
    return typeof id === 'string' && Boolean(area.byBuilding.get(id.replace(/:window$/, ''))?.windows.some(({ id }) => id === key));
  };
  if (typeof data.shelter === "string" && area.byBuilding.has(data.shelter)) room.shelter = data.shelter;
  if(room.shelter && data.generator===true){
    room.generator=true;
    room.reserve=finite(data.reserve,600000) && !data.power ? data.reserve : 0;
    room.powerUntil=now+(finite(data.power,600000)?data.power:0);
  }
  room.searched = new Map(data.searched.filter(container).map((key) => [key, true]));
  for(const entry of limit(data.notes,12)){
    if(!Array.isArray(entry) || !container(entry[0])) continue;
    const [key,note]=entry,[house,i]=split(key);
    if(!note || !integer(note.seen,now) || !note.items) continue;
    const stock=Object.fromEntries(Object.keys(items).filter(type=>integer(note.items[type],10000) &&
      note.items[type]>0).map(type=>[type,note.items[type]]));
    const author=typeof note.from==='string'?note.from.slice(0,32):'Выживший';
    (room.notes ||= new Map()).set(key,{house,label:area.byBuilding.get(house).stores[i].label,
      from:author,seen:note.seen,items:stock});
  }
  room.stock = new Map();
  for (const entry of data.stock) {
    if (!Array.isArray(entry) || !container(entry[0]) || room.searched.has(entry[0]) ||
        !entry[1] || typeof entry[1] !== 'object') continue;
    const stock = Object.fromEntries(Object.keys(items).map((key) => [key, integer(entry[1][key], 10000) ? entry[1][key] : 0]));
    if (Object.values(stock).some(Boolean)) room.stock.set(entry[0], stock);
  }
  room.storedGear = new Map();
  for (const entry of limit(data.storedGear, 65536)) {
    if (!Array.isArray(entry) || !entry[1] || typeof entry[1] !== 'object') continue;
    const [key, gear] = entry;
    const stock = room.stock.get(key);
    if (!stock || room.storedGear.has(key)) continue;
    const saved = {};
    for (const [type, { weapon }] of Object.entries(items)) {
      if (!weapon || !stock[type]) continue;
      const valid = limit(gear[type], Math.min(stock[type], 250)).filter((value) =>
        value && integer(value.rounds, weapon.magazine || 0) && finite(value.condition, 100));
      if (valid.length) saved[type] = valid.map(({ rounds, condition }) => ({ rounds, condition }));
    }
    if (Object.keys(saved).length) room.storedGear.set(key, saved);
  }
  room.closed = new Set(limit(data.closed, 65536).filter((id) => area.byBuilding.has(id)));
  room.boards = new Map(limit(data.boards, 65536).filter((entry) =>
    Array.isArray(entry) && area.byBuilding.has(entry[0]) && integer(entry[1], 6)));
  room.openWindows = new Set(limit(data.openWindows, 65536).filter(shutter));
  room.clearedBlocks = new Map(limit(data.clearedBlocks, 65536).filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' &&
    /^\d{1,4}:\d{1,4}(?::\d{1,7})?$/.test(entry[0]) && integer(entry[1], 4095)));
  for (const entry of Array.isArray(data.characters) ? data.characters : []) {
    const character = readCharacter(area, entry, now);
    if (character && !room.characters.has(character.profile)) room.characters.set(character.profile, character);
  }
  if (data.phase === 'lost') room.phase = 'lost';
  room.ground = limit(data.ground, 80).map((entry) => readGround(area, entry)).filter(Boolean);
  const zombies = new Map(), sites = new Set(), vehicleIds = new Set();
  const { fleet } = room;
  fleet.vehicles.clear();
  for (const entry of limit(data.zombies, maxZombies)) {
    const z = readZombie(area, entry, now);
    if (z && !zombies.has(z.id)) zombies.set(z.id, z);
  }
  for (const entry of data.vehicles) {
    const v = readVehicle(room, entry, now);
    if (!v || vehicleIds.has(v.id) || sites.has(v.siteId)) continue;
    vehicleIds.add(v.id);
    sites.add(v.siteId);
    if (fleet.siteById.has(v.siteId)) fleet.vehicles.set(v.id, v);
    else fleet.discovered.set(v.siteId, v);
  }
  room.zombies = [...zombies.values()];
  room.initialResidents = Math.max(data.initialResidents, room.zombies.filter((z) => z.resident).length);
  room.serial = Math.max(integer(data.serial, 1e9) ? data.serial : 0, ...zombies.keys());
  room.migrationIndex = integer(data.migrationIndex, 1e9) ? data.migrationIndex : 0;
  room.nextHorde = now + (finite(data.hordeIn, 600000) ? data.hordeIn : 300000);
  room.nextWanderer = now + (finite(data.wandererIn, 600000) ? data.wandererIn : 95000);
  room.lastActive = integer(data.lastActive, now) ? data.lastActive : now;
  return room;
}

function createSave(filename, { report = console.warn, interval = 25000 } = {}) {
  const file = path.resolve(filename);
  const relative = path.relative(path.join(__dirname, 'dist'), file);
  let readable = relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  const archived = new Map();
  let next = null, pending = null;
  if (!readable) report('Survival saves must be outside the public dist directory.');

  function load(now, factory) {
    next = now + interval;
    if (!readable) return new Map();
    let handle, data;
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > maxBytes) throw new Error('invalid save size');
      handle = fs.openSync(file, 'r');
      const opened = fs.fstatSync(handle);
      if (!opened.isFile() || opened.size > maxBytes) throw new Error('invalid save size');
      const contents = Buffer.allocUnsafe(opened.size + 1);
      const bytes = fs.readSync(handle, contents, 0, contents.length);
      if (bytes > maxBytes) throw new Error('invalid save size');
      data = JSON.parse(contents.toString('utf8', 0, bytes));
      if (data?.version !== 1 || !Array.isArray(data.rooms)) throw new Error('invalid save format');
    } catch (error) {
      if (error.code !== 'ENOENT') {
        readable = false;
        report('Survival save is unreadable. Automatic writes to this file are disabled.');
      }
      return new Map();
    } finally {
      if (handle !== undefined) fs.closeSync(handle);
    }
    const rooms = new Map();
    for (const entry of Array.isArray(data.archives) ? data.archives : []) {
      if (entry && typeof entry.code === 'string' && /^(?:[a-f0-9]{8}|public(?::[a-z]+){0,2})$/.test(entry.code) && Array.isArray(entry.characters)) archived.set(entry.code,entry);
    }
    for (const record of data.rooms) {
      const metadata = roomMetadata(record, now);
      if (!metadata || rooms.has(metadata.code) || archived.has(metadata.code)) continue;
      if (rooms.size >= maxRooms || now - record.lastActive > 7 * 86400000) {
        if (archiveRecord(record)) continue;
      }
      const room = factory(metadata, now);
      if (room) rooms.set(metadata.code, readRoom(room, record, now));
    }
    return rooms;
  }

  async function write(payload) {
    const temp = `${file}.${randomUUID()}.tmp`;
    let handle, created = false;
    try {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      handle = await fs.promises.open(temp, 'wx', 0o600);
      created = true;
      await handle.writeFile(payload);
      await handle.sync();
      await handle.close();
      handle = null;
      await fs.promises.rename(temp, file);
      return true;
    } catch {
      report('Could not write the survival save.');
      return false;
    } finally {
      if (handle) await handle.close().catch(() => {});
      if (created) await fs.promises.unlink(temp).catch(() => {});
    }
  }

  function flush(rooms, now) {
    if (!readable) return Promise.resolve(false);
    const records = [...rooms.values()].filter((room) => !room.battle).slice(0, maxRooms);
    const payload = JSON.stringify({ version: 1, rooms: records.map((room) => writeRoom(room, now)), archives: [...archived.values()] });
    if (Buffer.byteLength(payload) > maxBytes) {
      report('Survival save exceeded its size limit.');
      return Promise.resolve(false);
    }
    const job = (pending || Promise.resolve()).then(() => write(payload));
    pending = job;
    job.finally(() => { if (pending === job) pending = null; });
    return job;
  }

  function tick(rooms, now) {
    next ??= now + interval;
    if (readable && !pending && now >= next) {
      next = now + interval;
      return flush(rooms, now);
    }
  }

  const archiveDir = file + '.rooms';
  const archiveFile = code => path.join(archiveDir,code.replaceAll(':','-')+'.json');
  function archiveRecord(record) {
    if (!readable) return false;
    const payload = JSON.stringify(record);
    if (Buffer.byteLength(payload) > maxBytes) { report('Survival room exceeds archive limit.'); return false; }
    const temp = path.join(archiveDir,randomUUID()+'.tmp');
    try {
      fs.mkdirSync(archiveDir,{ recursive:true });
      fs.writeFileSync(temp,payload,{mode:0o600,flag:'wx',flush:true});
      fs.renameSync(temp,archiveFile(record.code));
      const characters = record.characters.filter(({ profile }) => profile).map(({ profile, last }) => ({ profile, last }));
      archived.set(record.code, { code: record.code, characters });
      return true;
    } catch (error) {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
      report('Could not archive survival room: '+error.message);
      return false;
    }
  }
  function restore(code, now, factory) {
    if (!archived.has(code)) return;
    let room;
    try {
      const pathname=archiveFile(code);
      if(fs.statSync(pathname).size>maxBytes) throw Error('invalid size');
      const record=JSON.parse(fs.readFileSync(pathname,'utf8'));
      const meta=roomMetadata(record,now);
      if(!meta || meta.code!==code) throw Error('invalid room');
      room=readRoom(factory(meta,now),record,now);
    } catch(error) { report('Could not restore archived room: '+error.message); return; }
    archived.delete(code);
    return room;
  }
  function archivedProfile(profile) {
    let found;
    for (const [code, record] of archived) {
      const match = record.characters?.find((person) => person.profile === profile);
      if (match && match.last > (found?.last ?? -Infinity)) found = { code, last: match.last };
    }
    return found;
  }
  return { load, tick, flush, restore, archivedProfile, has: (code) => archived.has(code),
    archive: (room, now) => archiveRecord(writeRoom(room, now)) };
}

module.exports = { createSave };
