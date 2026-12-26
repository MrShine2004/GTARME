'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createSave } = require('../survival-save.cjs');
const { areaFor } = require('../survival-areas.cjs');
const { seedPopulation, drySegment } = require('../survival-population.cjs');
const { createTransport, loadTransport, worldSite } = require('../survival-transport.cjs');
const { spawnAt } = require('../survival-world.cjs');
const { district } = require('../world-geography.cjs');
const Survival = require('../survival.cjs');
const { randomBytes } = require('node:crypto');

const now = 1800000000000;

function temporarySave(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gta-survival-save-'));
  t.after(() => {
    fs.rmSync(directory, { recursive:true });
  });
  return { filename: path.join(directory, 'world.json'), directory };
}

function factory(meta, stamp) {
  const area = areaFor(meta.region);
  const room = { ...meta, area, phase: 'active', visibility: 1, nextHorde: stamp + 300000,
    nextWanderer: stamp + 95000, members: new Map(), characters: new Map(), zombies: [],
    searched: new Map(), stock: new Map(), ground: [], boards: new Map(), closed: new Set(), openWindows: new Set(),
    flashes: [], noises: new Map(), serial: 0, last: stamp, lastActive: stamp,
    fleet: createTransport(area, stamp, { random: () => 0.5 }) };
  seedPopulation(room);
  return room;
}

function regularRoom(code = '3933f83a') {
  return factory({ code, region: 'kozmo', level: 'normal', publicRoom: code === 'public', seed: 413, started: now }, now);
}

test('shared world state survives a restart without account data or assigned seats', async (t) => {
  const { filename, directory } = temporarySave(t);
  const world = regularRoom();
  const other = regularRoom('public');
  const opening = world.area.buildings.find(({ windows }) => windows?.length);
  const first = world.area.buildings[0];
  const roomKey = first.id + ':0', emptyKey = first.id + ':1';
  world.stock.set(roomKey, { ammo: 6, boards: 1 });
  world.searched.set(emptyKey, true);
  world.closed.add(first.id);
  world.boards.set(first.id, 4);
  world.openWindows.add(opening.windows[0].id);
  world.ground.push({ x: first.width / 2, y: first.height / 2, inside: first.id, item: 'pistol', count: 1,
    gear: { rounds: 3, condition: 55 } });
  const resident = world.zombies.pop();
  const residentId = resident.id;
  const route = world.area.corridors.find((points) => points.every((p, i) => !i || drySegment(world.area, points[i - 1], p)));
  world.zombies.push({ ...route[1], id: ++world.serial, home: route[0], angle: Math.PI / 2, health: 1.5,
    migration: 'horde', route, waypoint: 2, expires: now + 180000 });
  const vehicle = [...world.fleet.vehicles.values()][0];
  Object.assign(vehicle, { fuel: 12.3, condition: 43.7, ramp: true, cage: true, driver: 'hidden-owner', locked: true, speed: 6 });
  vehicle.passengers[1] = 'hidden-passenger';
  vehicle.motion.speed = 6;
  world.members.set('hidden-member', { invalid: true });
  world.characters.set('hidden-character', {});
  world.noises.set('hidden-voice', {});
  const saves = createSave(filename, { report: assert.fail, interval: 25000 });
  const rooms = new Map([[world.code, world], [other.code, other]]);
  assert.equal(saves.load(now, factory).size, 0);
  assert.equal(saves.tick(rooms, now + 24999), undefined);
  assert.equal(await saves.tick(rooms, now + 25000), true);
  const persisted = fs.readFileSync(filename, 'utf8');
  assert(!persisted.includes('hidden-'));
  assert.deepEqual(fs.readdirSync(directory), ['world.json']);
  const restart = now + 25000 + 72 * 3600000;
  const reloaded = createSave(filename, { report: assert.fail }).load(restart, factory);
  assert.deepEqual([...reloaded.keys()], [world.code, 'public']);
  const saved = reloaded.get(world.code);
  assert.equal(saved.lastActive, now);
  assert.equal(saved.members.size, 0);
  assert.equal(saved.started, now);
  assert.equal(saved.initialResidents, world.initialResidents);
  assert.equal(saved.zombies.filter(({ resident }) => resident).length, world.initialResidents - 1);
  assert(!saved.zombies.some(({ id }) => id === residentId));
  assert.equal(saved.ground[0].gear.rounds, 3);
  assert.equal(saved.stock.get(roomKey).ammo, 6);
  assert.equal(saved.stock.get(roomKey).kits, 0);
  assert(saved.searched.has(emptyKey));
  assert(saved.closed.has(first.id));
  assert(saved.openWindows.has(opening.windows[0].id));
  assert.equal(saved.boards.get(first.id), 4);
  assert.equal(saved.members.size + saved.characters.size + saved.noises.size, 0);
  assert.equal(saved.serial, world.serial);
  const horde = saved.zombies.find(({ migration }) => migration === 'horde');
  assert.equal(horde.expires, restart + 155000);
  assert.equal(horde.waypoint, 2);
  assert.equal(horde.route.length, route.length);
  assert.equal(saved.nextHorde, restart + 275000);
  const restored = saved.fleet.vehicles.get(vehicle.id);
  assert.equal(restored.fuel, 12.3);
  assert.equal(restored.condition, 43.7);
  assert.equal(restored.ramp, true);
  assert.equal(restored.cage, true);
  assert.equal(restored.speed, 0);
  assert.equal(restored.motion.speed, 0);
  assert.equal(restored.driver, null);
  assert.deepEqual(restored.passengers, {});
  assert.equal(restored.locked, false);
});

test('damaged entries are bounded and discarded and an invalid archive is preserved on disk', async (t) => {
  const { filename } = temporarySave(t);
  const rooms = new Map([['public', regularRoom('public')]]);
  const saves = createSave(filename, { report: assert.fail });
  assert.equal(await saves.flush(rooms, now), true);
  const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const room = data.rooms[0];
  data.rooms.push({ ...room, code: 'ba5e1234', publicRoom: false, level: { toString: 42 } });
  room.ground.push({ ...rooms.get('public').area.origin, item: { toString: 42 }, count: 1 },
    { ...rooms.get('public').area.origin, item: 'pistol', count: 1, gear: { rounds: 10000, condition: 1 } });
  room.vehicles.splice(0, 1, { ...room.vehicles[0], model: { toString: 42 } });
  room.stock.push(['garbage', { ammo: 60 }]);
  room.boards.push(['garbage', 6]);
  room.zombies.push(room.zombies[0], { id: 123456, x: 1, y: 1, angle: 0, health: 2, resident: true }, null);
  fs.writeFileSync(filename, JSON.stringify(data));
  const restored = createSave(filename, { report: assert.fail }).load(now, factory);
  assert.equal(restored.size, 1);
  assert.equal(restored.get('public').ground.length, 0);
  assert(!restored.get('public').stock.size && !restored.get('public').boards.size);
  assert.equal(restored.get('public').zombies.length, rooms.get('public').zombies.length);
  assert.equal(restored.get('public').fleet.vehicles.size, rooms.get('public').fleet.vehicles.size - 1);
  fs.writeFileSync(filename, '{"version":1,"rooms":[');
  const reports = [];
  const invalid = createSave(filename, { report: (message) => reports.push(message) });
  assert.equal(invalid.load(now, factory).size, 0);
  assert.equal(await invalid.flush(rooms, now), false);
  assert.equal(fs.readFileSync(filename, 'utf8'), '{"version":1,"rooms":[');
  assert.equal(reports.length, 1);
});

test('a character requires its own proof and keeps its position, gear and needs with a fresh client and process', async (t) => {
  const { filename } = temporarySave(t);
  const saves = createSave(filename, { report: assert.fail });
  const key = randomBytes(32).toString('hex');
  const stranger = randomBytes(32).toString('hex');
  const stamp = Date.now();
  let serial = 0;
  let error;
  const send = (service, id, action, profileKey, stamp) => service.sync(id,
    { survivalCommand: { id: String(++serial), action, profileKey } }, stamp, true, (reason) => { error = reason; });
  const server = new Survival(undefined, { save: saves });
  const start = send(server, 'first', 'create', key, stamp);
  assert(start);
  assert.equal(send(server, 'same-proof', 'resume', key, stamp), null);
  assert.equal(error, 'online');
  const room = server.membership.get('first');
  const building = start.buildings[0];
  const actor = room.members.get('first');
  Object.assign(actor, { x: building.width / 2, y: building.height - 0.9, angle: 1.2,
    inside: building.id, food: 0, ammo: 7, jacket: 1, coat: true, health: 2, pistol: 1, weapon: 'pistol' });
  actor.gear.pistol = { rounds: 3, condition: 100 };
  Object.assign(actor.needs, { warmth: 82, thirst: 36, wounds: 1 });
  send(server, 'first', 'leave', undefined, stamp);
  assert.equal(send(server, 'unrelated', 'resume', stranger, stamp), null);
  assert.equal(error, 'missing');
  const returned = send(server, 'second', 'resume', key, stamp);
  assert.equal(returned.self.inside, building.id);
  assert.equal(returned.self.inventory.ammo, 7);
  assert.equal(await saves.flush(server.rooms, stamp), true);
  const file = fs.readFileSync(filename, 'utf8');
  assert(!file.includes(key));
  assert(!file.includes('"second"'));
  const digest = JSON.parse(file).rooms[0].characters[0].profile;
  const restarted = new Survival(undefined, { save: createSave(filename, { report: assert.fail }) });
  assert.equal(send(restarted, 'unrelated', 'resume', digest, stamp), null, 'the stored digest is not a recovery code');
  const back = send(restarted, 'third', 'resume', key, stamp);
  assert.equal(back.code, start.code);
  assert.equal(back.self.inside, building.id);
  assert.deepEqual(back.self.inventory, returned.self.inventory);
  assert.deepEqual(back.self.equipment, returned.self.equipment);
  assert.deepEqual(back.self.needs, returned.self.needs);
  assert.deepEqual([back.self.x, back.self.y, back.self.angle, back.self.health, back.self.coat],
    [returned.self.x, returned.self.y, returned.self.angle, returned.self.health, returned.self.coat]);
  assert(!Object.hasOwn(back.self, 'profile'));
});

test('a taken car stays where it was parked and its original site remains empty', async (t) => {
  const { filename } = temporarySave(t);
  const saves = createSave(filename, { report: assert.fail });
  const service = new Survival(undefined, { save: saves });
  const stamp = Date.now();
  const town = district.settlements.find(({ name }) => name === 'Оршанка');
  assert(service.sync('driver', { survivalCommand: { id: 'create', action: 'create', spawn: town } }, stamp, true));
  const room = service.membership.get('driver');
  loadTransport(room, [...room.members.values()], stamp);
  const vehicle = [...room.fleet.vehicles.values()].find((v) => worldSite(room.area, v.siteId));
  assert(vehicle);
  const original = { x: vehicle.x, y: vehicle.y };
  const actor = room.members.get('driver');
  Object.assign(actor, original);
  assert.equal(service.sync('driver', { survivalCommand: { id: 'take', action: 'ride', item: 'claim', vehicleId: vehicle.id } },
    stamp, true).self.vehicle, vehicle.id);
  const destination = spawnAt(district.settlements.find(({ name }) => name === 'Медведево'));
  Object.assign(vehicle, destination);
  vehicle.fuel = 24;
  vehicle.condition = 0;
  service.leave('driver');
  loadTransport(room, [original], stamp + 2500);
  assert(!room.fleet.vehicles.has(vehicle.id));
  assert(![...room.fleet.vehicles.values()].some(({ siteId }) => siteId === vehicle.siteId));
  assert.deepEqual([...room.fleet.discovered.keys()], [vehicle.siteId], 'untouched cars do not enlarge the save');
  assert(await saves.flush(service.rooms, stamp + 2500));
  const restarted = new Survival(undefined, { save: createSave(filename, { report: assert.fail }) });
  const saved = restarted.rooms.get(room.code);
  loadTransport(saved, [original], stamp + 5000);
  assert(![...saved.fleet.vehicles.values()].some(({ siteId }) => siteId === vehicle.siteId));
  loadTransport(saved, [destination], stamp + 7500);
  const restored = saved.fleet.vehicles.get(vehicle.id);
  assert(restored);
  assert.deepEqual([restored.siteId, restored.model, restored.x, restored.y, restored.fuel, restored.driver],
    [vehicle.siteId, vehicle.model, vehicle.x, vehicle.y, 24, null]);
  assert.equal(restored.condition, 0, 'the wreck stays repairable and does not reset');
  assert.equal([...saved.fleet.vehicles.values()].filter(({ siteId }) => siteId === vehicle.siteId).length, 1);
});

test('a partly looted container shares only its remainder and stays empty after a restart', async (t) => {
  const { filename } = temporarySave(t);
  const openSave = () => createSave(filename, { report: assert.fail });
  const stamp = Date.now();
  const join = (service, id, code) => {
    const view = service.sync(id, { survivalCommand: { id, action: code ? 'join' : 'create', code } }, stamp, true);
    assert(view);
    return service.membership.get(id);
  };
  const firstSave = openSave();
  const first = new Survival(undefined, { save: firstSave });
  const room = join(first, 'first');
  const { x, y } = room.area.origin;
  const building = room.area.nearDoors({ left: x - 180, right: x + 180, top: y - 180, bottom: y + 180 })
    .find(({ stores }) => stores.some((slot) => slot.food === 2 && slot.water === 2 && !slot.kits));
  assert(building);
  const index = building.stores.findIndex((slot) => slot.food === 2 && slot.water === 2 && !slot.kits);
  const slot = building.stores[index];
  const position = { x: slot.x, y: slot.y + (slot.y > building.height / 2 ? -1.05 : 1.05), inside: building.id };
  const key = building.id + ':' + index;
  const actor = room.members.get('first');
  Object.assign(actor, position, { ammo: 610 });
  assert.match(first.interact(room, actor, { action: 'use' }, stamp), /Припасы/);
  assert.equal(actor.food, 1);
  assert.equal(room.stock.get(key).food, 1);
  assert.equal(room.stock.get(key).water, 2);
  assert(await firstSave.flush(first.rooms, stamp));

  const secondSave = openSave();
  const second = new Survival(undefined, { save: secondSave });
  const shared = join(second, 'second', room.code);
  const guest = shared.members.get('second');
  Object.assign(guest, position);
  assert.match(second.interact(shared, guest, { action: 'use' }, stamp), /Припасы/);
  assert.equal(guest.food, 1);
  assert.equal(guest.water, 2);
  assert(shared.searched.has(key));
  assert(await secondSave.flush(second.rooms, stamp));

  const third = new Survival(undefined, { save: openSave() });
  const depleted = join(third, 'third', room.code);
  const late = depleted.members.get('third');
  Object.assign(late, position);
  assert.equal(third.interact(depleted, late, { action: 'use' }, stamp), 'Контейнер уже пуст.');
  assert.equal(late.food, 0);
  assert.equal(late.water, 0);
});

test('returning a loaded weapon to a shared container preserves its rounds and wear on restart', async (t) => {
  const { filename } = temporarySave(t);
  const open = () => createSave(filename, { report: assert.fail });
  const saves = open();
  const service = new Survival(undefined, { save: saves });
  const stamp = Date.now();
  const send = (server, id, action, options = {}) => server.sync(id, {
    survivalCommand: { id: randomBytes(8).toString('hex'), action, ...options },
  }, stamp, true);
  const start = send(service, 'owner', 'create');
  const room = service.membership.get('owner');
  const building = start.buildings.find(({ stores }) => stores.length && stores[0].food);
  assert(building);
  const slot = building.stores[0];
  const near = { x: slot.x, y: slot.y + (slot.y > building.height / 2 ? -0.90 : 0.90), inside: building.id };
  const owner = room.members.get('owner');
  Object.assign(owner, near, { pistol: 1, weapon: 'pistol' });
  owner.gear.pistol = { rounds: 4, condition: 58 };
  let { container } = send(service, 'owner', 'inspect');
  assert(container);
  const savedContent = { ...container.items };
  const stored = send(service, 'owner', 'deposit', { item: 'pistol', container: container.key });
  assert.equal(stored.self.weapon, null);
  assert(!stored.self.inventory.pistol);
  assert.equal(stored.container.items.pistol, 1);
  assert.deepEqual(stored.container.items, { ...savedContent, pistol: 1 });
  assert(await saves.flush(service.rooms, stamp));

  const restarted = new Survival(undefined, { save: open() });
  for (const id of ['first', 'second']) {
    send(restarted, id, 'join', { code: start.code });
    const guest = restarted.membership.get(id).members.get(id);
    Object.assign(guest, near);
    container = send(restarted, id, 'inspect').container;
    assert.equal(container.items.pistol, 1);
  }
  const pickup = send(restarted, 'first', 'loot', { item: 'pistol', container: container.key });
  assert.deepEqual(pickup.self.equipment.pistol, { rounds: 4, condition: 58 });
  assert.equal(pickup.self.inventory.pistol, 1);
  const later = send(restarted, 'second', 'loot', { item: 'pistol', container: container.key });
  assert(!later.self.inventory.pistol);
  assert.deepEqual(later.container.items, savedContent);
});

test('a restart keeps the independent condition of spare knives in a profile and on the ground', async (t) => {
  const { filename } = temporarySave(t);
  const open = () => createSave(filename, { report: assert.fail });
  const save = open();
  const service = new Survival(undefined, { save });
  const stamp = Date.now();
  const profileKey = randomBytes(32).toString('hex');
  let serial = 0;
  const send = (server, id, action, options = {}) => server.sync(id, {
    survivalCommand: { id: String(++serial), action, ...options },
  }, stamp, true);
  send(service, 'owner', 'create', { profileKey });
  const actor = service.membership.get('owner').members.get('owner');
  actor.knife = 4;
  actor.gear.knife = { rounds: 0, condition: 28 };
  actor.spareGear = { knife: [83, 90, 11].map((condition) => ({ rounds: 0, condition })) };
  send(service, 'owner', 'equip', { item: 'knife' });
  send(service, 'owner', 'drop', { item: 'knife', count: 2 });
  assert(await save.flush(service.rooms, stamp));

  const restarted = new Survival(undefined, { save: open() });
  const resumed = send(restarted, 'restored', 'resume', { profileKey });
  assert.equal(resumed.self.inventory.knife, 2);
  assert.equal(resumed.self.weapon, 'knife');
  assert.deepEqual(resumed.self.equipment.knife, { rounds: 0, condition: 28, spares: [83] });
  const { key: ground } = resumed.ground[0];
  const collected = send(restarted, 'restored', 'loot-ground', { ground });
  assert.equal(collected.self.inventory.knife, 4);
  assert.deepEqual(collected.self.equipment.knife, { rounds: 0, condition: 28, spares: [83, 90, 11] });
});

test('an equipped backpack safely retains a heavier ten-slot load and worn gear after restart', async (t) => {
  const { filename } = temporarySave(t);
  const open = () => createSave(filename, { report: assert.fail });
  const save = open();
  const service = new Survival(undefined, { save });
  const stamp = Date.now();
  const profileKey = randomBytes(32).toString('hex');
  let serial = 0;
  const send = (server, id, action, options) => server.sync(id, {
    survivalCommand: { id: String(++serial), action, ...options },
  }, stamp, true);
  send(service, 'owner', 'create', { profileKey });
  const room = service.membership.get('owner');
  const actor = room.members.get('owner');
  Object.assign(actor, { backpack: 1, boards: 4 });
  assert.equal(send(service, 'owner', 'equip', { item: 'backpack' }).self.capacity, 12);
  Object.assign(actor, { raincoat: 1, nightVision: 1, bandage: 1, snacks: 1, thermos: 1, jacket: 1, ammo: 8, food: 3 });
  send(service, 'owner', 'equip', { item: 'raincoat' });
  send(service, 'owner', 'equip', { item: 'nightVision' });
  send(service, 'owner', 'flashlight');
  const overloaded = send(service, 'owner', 'unequip', { item: 'backpack' }).self;
  assert.match(overloaded.ack.message, /переложите/);
  assert.equal(overloaded.slots, 10);
  assert.equal(Object.keys(overloaded.inventory).length, 10);
  assert(overloaded.weight > 9 && overloaded.weight < 12);
  assert.match(send(service, 'owner', 'drop', { item: 'backpack' }).self.ack.message, /переложите/);
  assert(await save.flush(service.rooms, stamp));

  const resumed = send(new Survival(undefined, { save: open() }), 'restored', 'resume', { profileKey }).self;
  assert.deepEqual(resumed.inventory, overloaded.inventory);
  assert.equal(resumed.outerwear, 'raincoat');
  assert.equal(resumed.handItem, 'nightVision');
  assert.equal(resumed.flashlightOn, true);
  assert.equal(resumed.capacity, 12);
  assert.equal(resumed.slots, 10);
});

test('an idle archived world can be resumed after a month and a restart', async (t) => {
  const { filename } = temporarySave(t);
  const saves = createSave(filename);
  const server = new Survival(undefined, {save: saves});
  const time = Date.now(), later = time + 31 * 86400000;
  const profileKey = randomBytes(32).toString('hex');
  const join = server.sync('one', {survivalCommand:{id:'1',action:'create',profileKey}}, time,true);
  const room = server.membership.get('one');
  const vehicle = [...room.fleet.vehicles.values()][0];
  vehicle.fuel = 35;
  const key = join.buildings[0].id + ':0';
  room.stock.set(key,{ammo:4});
  room.notes=new Map([[key,{house:join.buildings[0].id,items:{ammo:5},seen:time,from:'Саша'}]]);
  room.shelter=join.buildings[0].id;room.generator=true;room.reserve=245000;
  room.members.get('one').ammo = 6;
  server.leave('one',time);
  server.tick(later);
  assert(!server.rooms.has(room.code));
  assert(await saves.flush(server.rooms,later));
  const back = new Survival(undefined,{save:createSave(filename)});
  // Another active room can contain an older character for the same profile.
  back.sync('one', { survivalCommand: { id: 'older', action: 'create', profileKey } }, later, true);
  const olderRoom = back.membership.get('one');
  back.leave('one', later);
  olderRoom.characters.values().next().value.last = time - 1000;
  const snapshot = back.sync('two',{survivalCommand:{id:'2',action:'resume',profileKey}},later,true);
  assert.equal(snapshot.self.inventory.ammo,6);
  const restored = back.membership.get('two');
  assert.equal(restored.stock.get(key).ammo,4);
  assert.equal(restored.notes.get(key).items.ammo,5);
  assert.equal(restored.shelter,room.shelter);
  assert(restored.generator);assert.equal(restored.reserve,245000);
  assert.equal(restored.fleet.vehicles.get(vehicle.id).fuel,35);
});
