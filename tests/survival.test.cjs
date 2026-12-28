'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Survival = require('../survival.cjs');
function completeWork(service,actor,clock){
  assert(actor.work,'expected a running action');
  const end=actor.work.until;
  while(clock<end){
    clock=Math.min(end,clock+250);
    actor.last=clock;
    service.tick(clock);
  }
  assert(!actor.work);
  return clock;
}
const { buildingsIn } = require('../building-geometry.cjs');
const { toWorld, rotation } = require('../dist/room-geometry.js');
const { areaFor } = require('../survival-areas.cjs');
const { rayBuilding } = require('../dist/geography.js');
const { district } = require('../world-geography.cjs');
const { spawnAt } = require('../survival-world.cjs');
const items = require('../dist/survival-items.js');
const { coordinates, streamResidents, supplyCount, migrations, drySegment } = require('../survival-population.cjs');
const { loadTransport, worldSite } = require('../survival-transport.cjs');

test('a crew recovers a heavy generator, repairs it outdoors and decides when to risk noise',()=>{
  const service=new Survival();
  let time=10000;
  const initial=service.sync('a',{survivalCommand:{id:'1',action:'create'}},time,true);
  service.sync('b',{survivalCommand:{id:'2',action:'join',code:initial.code}},time,true);
  const room=service.membership.get('a'), a=room.members.get('a'), b=room.members.get('b');
  const [house]=combatTestRooms(room);
  const act=(m,action,item)=>service.interact(room,m,{action,item},time);
  Object.assign(a,{inside:house.id,x:2,y:2,fuel:2,scrap:2,genset:1,hammer:1});
  a.gear.hammer={condition:85};
  act(a,'shelter');
  assert.match(act(a,'generator','install'),/наружу/);
  const outdoors={x:house.door.x,y:house.door.y,inside:null};
  Object.assign(a,outdoors);Object.assign(b,outdoors);
  room.zombies=[];
  assert(service.snapshot(room,a).nearGenerator);
  act(a,'generator','install');
  assert(a.work);
  a.move.x=1;service.tick(time+=80);a.move.x=0;
  assert(!a.work && a.genset===1 && a.scrap===2);
  Object.assign(a,outdoors);
  act(a,'generator','install');
  assert.match(act(b,'generator','install'),/молоток|Напарник/);
  time=completeWork(service,a,time);
  assert(room.generator && !room.powerUntil);
  assert.equal(a.genset,0);assert.equal(a.gear.hammer.condition,80);
  act(a,'generator','fill');
  time=completeWork(service,a,time);
  assert.equal(a.fuel,1);
  assert.equal(room.reserve,600000);
  assert.match(act(b,'radio'),/нужен/);
  b.last=time;
  act(b,'generator','start');
  time=completeWork(service,b,time);
  assert(room.noises.has('generator'));
  act(b,'radio');
  assert(service.snapshot(room,a).radio);
  assert(service.snapshot(room,b).power>0);
  time+=25000;
  act(a,'generator','stop');
  assert.equal(room.reserve,575000);
  assert(!room.noises.has('generator'));
  assert.match(act(b,'radio'),/нужен/);
  act(a,'generator','start');
  time=completeWork(service,a,time);
  assert.equal(a.fuel,1);
  assert.equal(room.powerUntil-time,575000);
  act(b,'generator','stop');
  room.powerUntil=time+200;
  room.zombies=[];
  service.tick(time+=250);
  assert(!room.powerUntil && !room.noises.has('generator'));
  Object.assign(a,outdoors);
  Object.assign(a,{genset:0,hammer:1,scrap:0,boards:0});
  act(a,'pack-generator');
  time=completeWork(service,a,time);
  assert(room.generator && !a.genset);
  assert.match(a.workNote,/Освободите место/);
  assert.match(act(a,'give','fuel'),/передан/);
  assert.equal(b.fuel,1);
  act(a,'pack-generator');
  time=completeWork(service,a,time);
  assert(!room.generator,a.workNote);
  assert.equal(a.genset,1);
});

test('evacuation shares a casualty, occupies both hands and requires actual uninterrupted aid',()=>{
  const service=new Survival();
  let time=10000;
  const join=service.sync('a',{survivalCommand:{id:'1',action:'create'}},time,true);
  for(const id of ['b','c']) service.sync(id,{survivalCommand:{id,action:'join',code:join.code}},time,true);
  const room=service.membership.get('a'), [a,b,c]=room.members.values();
  room.zombies=[];
  Object.assign(a,{kits:1,bandage:1});
  Object.assign(b,{health:0,x:a.x,y:a.y,inside:a.inside});
  Object.assign(c,{x:a.x,y:a.y,inside:a.inside,kits:1});
  const act=(m,action,item)=>service.interact(room,m,{action,item},time);
  assert.equal(service.snapshot(room,a).self.casualty,'b');
  act(b,'distress');
  assert.equal(room.noises.get(b.id).range,28);
  assert(service.snapshot(room,c).self.distress);
  assert.match(act(b,'distress'),/20/);
  act(a,'carry','b');
  assert(service.snapshot(room,b).self.assisted);
  assert.match(act(c,'carry','b'),/уже/);
  assert.match(act(a,'fire'),/опустите/);
  const strength=a.needs.stamina;
  a.move.x=1;
  service.tick(time+=130);
  assert(a.needs.stamina<strength);
  assert.equal(a.gait,'slow');
  assert.equal(b.x,a.x);assert.equal(b.y,a.y);
  a.move.x=0;act(a,'carry');
  act(a,'treat','b');
  assert(a.work);
  assert.match(act(c,'treat','b'),/уже/);
  a.health=2;service.tick(time+=90);
  assert(!a.work && a.kits===1);
  act(a,'treat','b');
  time=completeWork(service,a,time);
  assert.equal(b.health,2);assert.equal(a.kits,0);
  act(a,'treat','b');
  time=completeWork(service,a,time);
  assert.equal(b.needs.wounds,0);assert.equal(a.bandage,0);
});
test('remote players share found vehicles and receive hordes on checked local routes', () => {
  const service = new Survival();
  const town = district.settlements.find(({ name }) => name === 'Оршанка');
  const now = 10000;
  const command = (id, action, options = {}) => service.sync(id, {
    survivalCommand: { id: action + id, action, ...options },
  }, now, true);
  const first = command('host', 'create', { spawn: town });
  assert(first);
  command('guest', 'join', { spawn: town, code: first.code });
  const room = service.membership.get('host');
  room.seed = 1234;
  const players = [...room.members.values()];
  assert(Math.hypot(town.x - room.area.origin.x, town.y - room.area.origin.y) > 20000);
  loadTransport(room, players, now);
  const remote = [...room.fleet.vehicles.values()].filter((v) => worldSite(room.area, v.siteId));
  assert(remote.length >= 2);
  assert(remote.every((v) => room.area.dry(v.x, v.y) && Math.max(Math.abs(v.x - town.x), Math.abs(v.y - town.y)) < 840));
  const car = remote[0];
  for (const player of players) Object.assign(player, { x: car.x, y: car.y });
  assert.equal(command('host', 'ride', { item: 'claim', vehicleId: car.id }).self.vehicle, car.id);
  const passenger = command('guest', 'ride', { item: 'board', seat: 1, vehicleId: car.id });
  assert.equal(passenger.self.vehicle, car.id);
  assert.equal(passenger.self.seat, 1);
  loadTransport(room, [room.area.origin], now + 300000);
  assert(room.fleet.vehicles.has(car.id), 'occupied vehicles stay active');
  const untouched = remote[1];
  assert(!room.fleet.vehicles.has(untouched.id), 'distant parked vehicles leave simulation');
  loadTransport(room, [town], now + 302500);
  const restored = room.fleet.vehicles.get(untouched.id);
  assert(restored);
  assert.deepEqual([restored.siteId, restored.x, restored.y, restored.fuel],
    [untouched.siteId, untouched.x, untouched.y, untouched.fuel]);
  room.nextHorde = now;
  room.nextWanderer = now;
  migrations(room, players, now);
  const horde = room.zombies.filter((z) => z.migration === 'horde');
  assert(horde.length >= 2);
  assert(room.zombies.some((z) => z.migration === 'wanderer' && !z.route));
  assert(horde.every((z) => Math.hypot(z.x - car.x, z.y - car.y) > 88 &&
    Math.hypot(z.x - car.x, z.y - car.y) < 450 &&
    z.route.every((point, i) => !i || drySegment(room.area, z.route[i - 1], point))));
});

test('map spawn supports public and private sessions and cannot move a connected character', () => {
  const service = new Survival();
  const place = district.settlements.find(({ name }) => name === 'Медведево');
  const point = spawnAt(place);
  assert(point);
  const enter = (id, action, spawn, code, deny) => service.sync(id, {
    survivalCommand: { id: action + id, action, spawn, code },
  }, 10000, true, deny);
  const outside = { x: district.width + 100, y: 20 };
  let issue;
  assert.equal(enter('invalid', 'create', outside, undefined, (reason) => { issue = reason; }), null);
  assert.equal(issue, 'spawn');
  assert.equal(service.rooms.size, 0);
  const first = enter('map-player', 'join', point);
  assert.deepEqual([first.self.x, first.self.y], [point.x, point.y]);
  assert(Math.hypot(first.self.x - first.origin.x, first.self.y - first.origin.y) > 10000);
  const other = enter('map-player', 'create', district.spawn);
  assert.deepEqual([other.self.x, other.self.y], [point.x, point.y]);
  const privateRoom = enter('host', 'create', point);
  const guest = enter('guest', 'join', district.spawn, privateRoom.code);
  assert.equal(guest.code, privateRoom.code);
  assert.deepEqual([guest.self.x, guest.self.y], [district.spawn.x, district.spawn.y]);
  const area = service.membership.get('host').area;
  const building = area.nearDoors({ left: point.x - 100, top: point.y - 100, right: point.x + 100, bottom: point.y + 100 })[0];
  assert(building);
  const roof = toWorld(building, building.width / 2, building.height / 2);
  assert(!area.dry(roof.x, roof.y));
  const snapped = spawnAt(roof);
  assert(snapped && area.dry(snapped.x, snapped.y));
});

function combatTestRooms(room) {
  const { byBuilding, nearDoors } = room.area;
  const fixtures = areaFor('kozmo').buildings.slice(0, 3);
  const get = (id) => fixtures.find((entry) => entry.id === id) || byBuilding.get(id);
  room.area = { ...room.area, byBuilding: { get, has: (id) => Boolean(get(id)) },
    nearDoors: (view) => [...fixtures, ...nearDoors(view)] };
  return fixtures;
}

test('server moves selected stack counts and clamps races and retries to available items', () => {
  const service = new Survival();
  const now = 10000;
  const send = (who, id, action, fields = {}) => service.sync(who, { survivalCommand: { id, action, ...fields } }, now, true);
  const { code } = send('first', 'create', 'create');
  send('second', 'join', 'join', { code });
  const room = service.membership.get('first');
  const building = combatTestRooms(room).find((candidate) => candidate.stores.length);
  const store = building.stores[0];
  const key = `${building.id}:0`;
  const first = room.members.get('first');
  const second = room.members.get('second');
  for (const member of [first, second]) {
    Object.assign(member, { inside: building.id, x: store.x, y: store.y, container: key });
  }
  first.bandage = 6;
  room.stock.set(key, { bandage: 0 });
  const bandages = { item: 'bandage', container: key };
  const saveFour = () => send('first', 'deposit-four', 'deposit', { ...bandages, count: 4 });
  saveFour();
  saveFour();
  assert.equal(first.bandage, 2);
  assert.equal(room.stock.get(key).bandage, 4);

  send('second', 'take-three', 'loot', { ...bandages, count: 3 });
  send('first', 'take-three', 'loot', { ...bandages, count: 3 });
  assert.deepEqual([first.bandage, second.bandage], [3, 3]);
  assert(room.searched.has(key));

  send('second', 'fraction', 'deposit', { ...bandages, count: 1.5 });
  assert.equal(second.bandage, 3);
  const dropped = send('second', 'drop-two', 'drop', { item: 'bandage', count: 2 });
  assert.equal(second.bandage, 1);
  assert.equal(room.ground[0]?.count, 2);
  const ground = dropped.ground[0].key;
  send('first', 'pick-one', 'loot-ground', { ground, count: 1 });
  send('first', 'pick-one', 'loot-ground', { ground, count: 1 });
  assert.equal(first.bandage, 4);
  assert.equal(room.ground[0].count, 1);
  send('first', 'give-two', 'give', { item: 'bandage', count: 2 });
  assert.deepEqual([first.bandage, second.bandage], [2, 3]);
});

test('different public spawn points share the free-roam map and remote buildings have real enterable interiors', () => {
  const service = new Survival();
  const join = (id, region) => service.sync(id, { survivalCommand: { id, action: 'join', region } }, 10000, true);
  const a = join('west', 'kozmo');
  const b = join('east', 'yoshkar');
  const room = service.membership.get('west');
  assert.equal(service.membership.get('east'), room);
  assert(Math.hypot(a.self.x - b.self.x, a.self.y - b.self.y) > 20_000);
  assert.equal(a.bounds.right, district.width);
  assert.equal(a.bounds.bottom, district.height);
  const border = room.settled;
  const y = Array.from({ length: 96 }, (_, i) => border.top + 4 + i * 10).find((y) =>
    [-2, -1, 0, 1, 2].every((offset) => room.area.dry(border.right + offset, y)));
  assert(Number.isFinite(y));
  const walker = { x: border.right - 1.6, y, inside: null };
  for (let tick = 0; tick < 6; tick++) Survival.walk(walker, 0.52, 0, room.closed, room.area);
  assert(walker.x > border.right + 1);
  const place = district.settlements.find(({ name }) => name === 'Медведево');
  const view = { left: place.x - 110, top: place.y - 110, right: place.x + 110, bottom: place.y + 110 };
  const building = room.area.nearDoors(view).find((site) => site.stores.length > 0 && site.id.startsWith('w:'));
  assert(building);
  assert.equal(room.area.byBuilding.get(building.id), building);
  const actor = room.members.get('west');
  Object.assign(actor, building.door);
  const before = service.snapshot(room, actor);
  assert.notEqual(before.layout, a.layout);
  assert(before.buildings.some(({ id }) => id === building.id));
  assert(!before.buildings.some(({ id }) => id === a.buildings[0].id));
  for (let i = 0; i < 12; i++) Survival.walk(actor, -building.door.nx * 0.18, -building.door.ny * 0.18, room.closed, room.area);
  assert.equal(actor.inside, building.id);
  assert(room.area.buildingAt(...Object.values(coordinates(room.area, actor))));
  const store = building.stores[0];
  assert(store.x < 1.1 || store.y < 1.1 || store.x > building.width - 1.1);
  Object.assign(actor, { x: store.x, y: store.y + 0.9 });
  assert.match(service.interact(room, actor, { action: 'use' }, 10001), /Припасы/);
  streamResidents(room, [place]);
  const enemy = room.zombies.find((z) => z.block);
  assert(enemy);
  enemy.health = 0;
  streamResidents(room, [district.spawn]);
  streamResidents(room, [place]);
  assert(!room.zombies.some((z) => z.id === enemy.id && z.health > 0));
});

test('difficulty changes expected supplies without rounding every single item up on hard', () => {
  const totals = ['easy', 'normal', 'hard'].map((level) =>
    Array.from({ length: 800 }, (_, i) => supplyCount({ seed: 421, level }, `shop:${i}:water`, 1))
      .reduce((sum, count) => sum + count, 0));
  assert(totals[0] > totals[1] && totals[1] > totals[2]);
  assert.equal(totals[1], 800);
  assert(Math.abs(totals[2] / 800 - 0.65) < 0.08);
});

test('the larger districts preserve their starter shelter and check the same real walls farther out', () => {
  const known = [
    ['kozmo', 1040, 152, 'mari-el:buildings-288'],
    ['yoshkar', 1200, 184, 'mari-el:osm-way-158008776-0'],
    ['yelasy', 880, 136, 'mari-el:buildings-3960'],
  ];
  for (const [id, width, count, first] of known) {
    const area = areaFor(id);
    assert.equal(area.box.right - area.box.left, width);
    assert.equal(area.buildings.length, count);
    assert.equal(area.buildings[0].id, first);
    const outskirts = area.buildings.find((building) => Math.hypot(building.door.x - area.origin.x, building.door.y - area.origin.y) > 320);
    assert(outskirts);
    const walker = { ...outskirts.door, inside: null };
    for (let i = 0; i < 14; i++) Survival.walk(walker, -outskirts.door.nx * 0.17, -outskirts.door.ny * 0.17, new Set(), area);
    assert.equal(walker.inside, outskirts.id);
    const { x, y } = outskirts.door;
    for (let angle = 0; angle < 2 * Math.PI; angle += 0.19) {
      const dx = Math.cos(angle), dy = Math.sin(angle);
      let nearest = null;
      for (const { rings } of area.shapes) {
        const hit = rayBuilding(rings, x, y, dx, dy, nearest ?? 78);
        if (hit !== null) nearest = hit;
      }
      assert.equal(area.wall(x, y, angle, 78), nearest);
    }
    const sample = area.corridors[0][3];
    assert.notEqual(area.roadSurface(sample.x, sample.y), 'grass');
  }
});

test('regional starts use real covered streets and preserve the host difficulty', () => {
  const service = new Survival();
  const join = (id, action, region, level, code) => service.sync(id, {
    survivalCommand: { id, action, region, level, code },
  }, 10000, true);
  const city = join('city', 'create', 'yoshkar', 'hard');
  const town = join('town', 'join', 'kozmo', 'normal');
  const village = join('village', 'join', 'yelasy', 'easy');
  assert.deepEqual([city.location, town.location, village.location], ['Йошкар-Ола', 'Козьмодемьянск', 'Еласы']);
  const guest = join('guest', 'join', 'yelasy', 'easy', city.code);
  assert.equal(guest.level, 'hard');
  assert.equal(guest.layout, city.layout);
  assert.deepEqual(guest.origin, city.origin);
  assert.equal(guest.team.length, 2);
  assert.equal(village.team.length, 1);
  assert.equal(join('bad', 'create', 'uncovered', 'normal'), null);
  for (const state of [city, town, village]) {
    assert(state.buildings.length > 0, 'the spawn streams its nearby building layouts');
    const { x, y } = state.origin;
    assert(x > state.bounds.left && x < state.bounds.right);
    assert(y > state.bounds.top && y < state.bounds.bottom);
    const room = service.membership.get(state.self.id);
    assert(room.area.dry(x, y));
  }
  assert(city.population.total > town.population.total && town.population.total > village.population.total);
  assert(service.membership.get('city').nextHorde < service.membership.get('village').nextHorde);
});

test('survival items are shared, use real slots and affect stamina, injuries and cold exposure', () => {
  const service = new Survival(() => ({ weather: { temperature: -7, windSpeed: 5 } }));
  let now = 10000;
  let serial = 0;
  const send = (id, action, options = {}) => service.sync(id, { survivalCommand: { id: String(++serial), action, ...options } }, now, true);
  const joined = send('first', 'create');
  send('second', 'join', { code: joined.code });
  const room = service.membership.get('first');
  const a = room.members.get('first'), b = room.members.get('second');
  Object.assign(a, { water: 1, ammo: 12, pistol: 1 });
  a.gear.pistol = { rounds: 8, condition: 100 };
  Object.assign(b, { water: 1, food: 1 });
  assert.equal(send('first', 'give', { item: 'water' }).self.inventory.water, undefined);
  assert.equal(send('second', 'use-item', { item: 'water' }).self.inventory.water, 1);
  assert.equal(send('second', 'use-item', { item: 'food' }).self.needs.fed, 100);
  assert.equal(send('second', 'use-item', { item: 'hammer' }).self.inventory.hammer, undefined);
  const [home, , workshop] = combatTestRooms(room);
  Object.assign(a, { x: 2, y: 3.3, inside: home.id });
  assert.equal(send('first', 'use').self.inventory.jacket, 1);
  assert.equal(send('first', 'use-item', { item: 'jacket' }).self.coat, true);
  const outside = { ...joined.origin, inside: null };
  Object.assign(a, outside);
  Object.assign(b, outside);
  now += 100;
  a.last = b.last = now;
  a.move = { x: 1, y: 0, run: true };
  service.tick(now);
  assert(a.needs.warmth > b.needs.warmth);
  assert(a.needs.stamina < b.needs.stamina);
  assert(a.needs.thirst < joined.self.needs.thirst);
  assert.equal(send('first', 'drop', { item: 'jacket' }).self.coat, false);
  assert.equal(send('second', 'use').self.inventory.jacket, 1);
  Object.assign(a, { health: 2, boards: 1, food: 1, jacket: 1, water: 1, shells: 1 });
  a.needs.wounds = 1;
  assert(send('first','use-item',{item:'kits'}).self.work);
  assert.equal(a.health,2);
  now=completeWork(service,a,now);
  assert.equal(a.needs.wounds,0);
  a.kits = 1;
  assert.equal(Object.keys(service.snapshot(room, a).self.inventory).length, 8);
  Object.assign(a, { x: 2, y: 4.2, inside: workshop.id });
  assert.equal(send('first', 'use').self.inventory.hammer, undefined, 'a new stack requires an empty slot');
  a.food = a.water = a.boards = a.jacket = 0;
  assert.equal(send('first', 'use').self.inventory.hammer, 1);
  Object.assign(a, { x: workshop.width / 2, y: workshop.height - 0.9 });
  room.zombies=[]; // Isolate completed construction from the combat interruption tests.
  room.closed.add(workshop.id);
  assert(send('first','fortify').self.work);
  now=completeWork(service,a,now);
  assert.equal(room.boards.get(workshop.id),4,a.workNote);
});

test('guns require the right ammunition and melee condition remains with transferred gear', () => {
  const service = new Survival();
  let now = 10000;
  let serial = 0;
  const send = (id, action, options = {}, angle = 0, elapsed = 0) => service.sync(id, {
    survivalCommand: { id: String(++serial), action, ...options }, survivalMove: { angle },
  }, now += elapsed, true);
  const joined = send('first', 'create');
  send('second', 'join', { code: joined.code });
  const room = service.membership.get('first');
  const a = room.members.get('first'), b = room.members.get('second');
  const [home, store] = combatTestRooms(room);
  Object.assign(a, { x: 2, y: 3.3, inside: store.id });
  assert.equal(send('first', 'use').self.inventory.shotgun, 1);
  send('first', 'use-item', { item: 'shotgun' });
  const target = { id: 800, x: 6, y: 5, health: 2, inside: store.id };
  room.zombies.push(target);
  Object.assign(a, { x: 6, y: 7 });
  const heading = rotation(store) - Math.PI / 2;
  assert.equal(send('first', 'fire', {}, heading).shots.length, 0);
  assert.equal(send('first', 'reload').self.reloading, true);
  assert.equal(send('first', 'fire', {}, heading, 1000).shots.length, 0);
  const fired = send('first', 'fire', {}, heading, 700);
  assert.equal(fired.shots.length, 5);
  assert.equal(fired.self.equipment.shotgun.rounds, 1);
  assert.equal(fired.self.inventory.shells, 4);
  assert.equal(fired.self.inventory.ammo, 26);
  assert.equal(target.health, 0);
  const behindCrate = { id: 802, x: 2, y: 0.8, health: 2, inside: store.id };
  room.zombies.push(behindCrate);
  Object.assign(a, { x: 2, y: 4, inside: store.id });
  const blocked = send('first', 'fire', {}, heading, 800);
  assert(blocked.shots.slice(-5).every(({ length }) => length < 2.2));
  assert.equal(behindCrate.health, 2);
  Object.assign(a, { x: 6, y: 7, inside: store.id });
  send('first', 'reload');
  now += 1700;
  Object.assign(b, { x: 6.5, y: 7, inside: store.id });
  assert.equal(send('first', 'give', { item: 'shotgun' }).self.weapon, null);
  assert.equal(service.sync('second', {}, now, true).self.equipment.shotgun.rounds, 2);
  Object.assign(a, { x: 7, y: 3.3, inside: home.id });
  assert.equal(send('first', 'use').self.inventory.knife, 1);
  send('first', 'use-item', { item: 'knife' });
  const other = { id: 801, x: 5, y: 4.4, health: 2, inside: home.id };
  room.zombies.push(other);
  Object.assign(a, { x: 5, y: 5 });
  assert.equal(send('first', 'fire', {}, rotation(home) - Math.PI / 2, 1000).self.equipment.knife.condition, 94);
  assert.equal(other.health, 1.25);
  assert.equal(send('first', 'drop', { item: 'knife' }).self.weapon, null);
  Object.assign(b, { x: 5, y: 5, inside: home.id });
  assert.equal(send('second', 'use').self.equipment.knife.condition, 94);
});

test('spare knives retain their own condition when equipped, traded, stored and split on the ground', () => {
  const service = new Survival();
  let serial = 0;
  const send = (who, action, fields = {}) => service.sync(who, {
    survivalCommand: { id: String(++serial), action, ...fields },
  }, 10000, true);
  const { code } = send('first', 'create');
  send('second', 'join', { code });
  const room = service.membership.get('first');
  const building = combatTestRooms(room).find((candidate) => candidate.stores.length);
  const store = building.stores[0];
  const container = `${building.id}:0`;
  const item = { item: 'knife' };
  for (const member of room.members.values()) {
    Object.assign(member, { inside: building.id, x: store.x, y: store.y, container });
  }
  room.stock.set(container, { knife: 2 });
  room.storedGear.set(container, { knife: [{ rounds: 0, condition: 28 }, { rounds: 0, condition: 83 }] });
  send('first', 'loot', { ...item, container, count: 1 });
  send('first', 'equip', item);
  const two = send('first', 'loot', { ...item, container, count: 1 }).self;
  assert.equal(two.inventory.knife, 2);
  assert.equal(Object.keys(two.inventory).length, 1);
  assert.equal(two.weight, 0.48);
  assert.deepEqual(two.equipment.knife, { rounds: 0, condition: 28, spares: [83] });
  const equipped = send('first', 'switch-copy', item).self;
  assert.equal(equipped.weapon, 'knife');
  assert.deepEqual(equipped.equipment.knife, { rounds: 0, condition: 83, spares: [28] });

  send('first', 'deposit', { ...item, container });
  assert.equal(send('second', 'loot', { ...item, container }).self.equipment.knife.condition, 28);
  send('first', 'give', item);
  assert.deepEqual(send('second', 'inspect').self.equipment.knife, { rounds: 0, condition: 28, spares: [83] });
  const { key: ground } = send('second', 'drop', { ...item, count: 'all' }).ground[0];
  assert.equal(send('first', 'loot-ground', { ground, count: 1 }).self.equipment.knife.condition, 28);
  assert.equal(send('second', 'loot-ground', { ground }).self.equipment.knife.condition, 83);
  assert.equal(room.ground.length, 0);
});

test('a survivor starts in weather-appropriate clothes and can load a found pistol', () => {
  const service = new Survival(() => ({ weather: { temperature: -9 } }));
  let now = 30000, serial = 0;
  const send = (action, options = {}, elapsed = 0) => service.sync('survivor', {
    survivalCommand: { id: String(++serial), action, ...options },
  }, now += elapsed, true);
  const { self } = send('create');
  assert.equal(self.baseLayer, true);
  assert.equal(self.weapon, null);
  assert.deepEqual(self.inventory, {});
  assert.match(send('reload').self.ack.message, /Экипируйте/);
  const actor = service.membership.get('survivor').members.get('survivor');
  Object.assign(actor, { pistol: 1, shells: 3 });
  actor.gear.pistol = { rounds: 0, condition: 100 };
  send('use-item', { item: 'pistol' });
  assert.match(send('reload').self.ack.message, /Нет подходящих/);
  actor.ammo = 5;
  assert.equal(send('reload').self.reloading, true);
  const reloaded = service.sync('survivor', {}, now + 1150, true).self;
  assert.equal(reloaded.equipment.pistol.rounds, 5);
  assert.equal(reloaded.inventory.ammo, undefined);
  assert.equal(reloaded.inventory.shells, 3);
});

test('new weapons use their own ammo, attack shape and wear in both clients', () => {
  const service = new Survival();
  let now = 10000, serial = 0;
  const send = (id, action, options = {}, angle = 0) => service.sync(id, {
    survivalCommand: { id: String(++serial), action, ...options }, survivalMove: { angle },
  }, now, true);
  const { code } = send('shooter', 'create');
  send('partner', 'join', { code });
  const room = service.membership.get('shooter');
  const [, store] = combatTestRooms(room);
  const shooter = room.members.get('shooter'), partner = room.members.get('partner');
  Object.assign(shooter, { x: 6, y: 7, inside: store.id });
  Object.assign(partner, { x: 7, y: 7, inside: store.id });
  const target = { id: 820, x: 6, y: 6.1, inside: store.id, health: 2 };
  room.zombies = [target];
  const heading = rotation(store) - Math.PI / 2;

  for (const item of ['bat', 'hatchet', 'spear', 'revolver', 'crossbow', 'carbine', 'pumpShotgun']) {
    now += 3000;
    room.flashes.length = 0;
    room.effects.length = 0;
    target.health = 2;
    const { weapon } = items[item];
    shooter[item] = 1;
    shooter.gear[item] = { rounds: 0, condition: 100 };
    assert.equal(send('shooter', 'equip', { item }).self.weapon, item);
    if (weapon.ammo) {
      const wrongAmmo = weapon.ammo === 'ammo' ? 'shells' : 'ammo';
      shooter[wrongAmmo] = 5;
      assert.match(send('shooter', 'reload').self.ack.message, /Нет подходящих/);
      shooter[weapon.ammo] = weapon.magazine + 1;
      const reload = send('shooter', 'reload');
      assert.equal(reload.self.reloading, true);
      assert.equal(reload.sounds.at(-1).kind, weapon.reloadSound || 'reload');
      assert.equal(send('shooter', 'fire', {}, heading).shots.length, 0);
      now += weapon.reload;
    }

    const result = send('shooter', 'fire', {}, heading);
    const shotCount = weapon.pellets || 1;
    assert.equal(result.shots.length, shotCount, item);
    assert(target.health < 2, `${item} hits a nearby zombie`);
    assert.equal(result.shots[0].projectile, weapon.projectile);
    if (weapon.ammo) {
      assert.equal(result.self.equipment[item].rounds, weapon.magazine - 1);
      assert.equal(result.self.inventory[weapon.ammo], 1);
      shooter[weapon.ammo] = 0;
      shooter.ammo = shooter.shells = 0;
    } else {
      assert.equal(result.self.equipment[item].condition, 100 - weapon.wear);
      assert.equal(result.shots[0].melee, true);
    }
    assert.equal(room.noises.get('shooter').range, weapon.noise);
    const shared = service.sync('partner', {}, now, true);
    assert.equal(shared.team.find(({ id }) => id === 'shooter').held, item);
    assert.deepEqual(shared.shots, result.shots);
    assert.equal(shared.sounds.at(-1).kind, item);
    assert.equal(send('shooter', 'fire', {}, heading).shots.length, shotCount, 'server rejects a second immediate shot');
    send('shooter', 'unequip', { item });
    shooter[item] = 0;
    delete shooter.gear[item];
  }
});

test('a crossbow bolt stops at furniture and does not carry noise as far as gunfire', () => {
  const service = new Survival();
  let serial = 0;
  const send = (id, action, options, now, angle = 0) => service.sync(id, {
    survivalCommand: { id: String(++serial), action, ...options }, survivalMove: { angle },
  }, now, true);
  const { code } = send('shooter', 'create', {}, 10000);
  send('partner', 'join', { code }, 10000);
  const room = service.membership.get('shooter');
  const [, store] = combatTestRooms(room);
  const shooter = room.members.get('shooter'), partner = room.members.get('partner');
  const origin = room.area.origin;
  Object.assign(shooter, { ...origin, crossbow: 1, revolver: 1 });
  Object.assign(partner, { x: origin.x + 18, y: origin.y });
  shooter.gear.crossbow = { rounds: 1, condition: 100 };
  shooter.gear.revolver = { rounds: 1, condition: 100 };
  send('shooter', 'equip', { item: 'crossbow' }, 10000);
  send('shooter', 'fire', {}, 10500);
  const quiet = service.sync('partner', {}, 10500, true);
  assert(!quiet.sounds.some(({ kind }) => kind === 'crossbow'));
  send('shooter', 'equip', { item: 'revolver' }, 12000);
  send('shooter', 'fire', {}, 12100);
  assert(service.sync('partner', {}, 12100, true).sounds.some(({ kind }) => kind === 'revolver'));

  const target = { id: 821, x: 2, y: 0.8, inside: store.id, health: 2 };
  room.zombies = [target];
  Object.assign(shooter, { x: 2, y: 4, inside: store.id, bolts: 1 });
  send('shooter', 'equip', { item: 'crossbow' }, 13000);
  send('shooter', 'reload', {}, 13000);
  const fired = send('shooter', 'fire', {}, 16000, rotation(store) - Math.PI / 2);
  assert.equal(target.health, 2);
  assert(fired.shots.findLast(({ projectile, inside }) => projectile === 'bolt' && inside === store.id).length < 2.2);
});

test('binoculars extend directional sight without exposing targets behind walls', () => {
  const service = new Survival();
  const command = (action, item) => service.sync('observer', {
    survivalCommand: { id: action + (item || ''), action, item },
  }, 30000, true);
  command('create');
  const room = service.membership.get('observer');
  const actor = room.members.get('observer');
  actor.angle = 0;
  actor.visibility = 1;
  actor.binoculars = 1;
  let wall = false;
  room.area = { ...room.area, wall: () => wall ? 20 : null };
  const target = { ...actor, id: 840, x: actor.x + 90, inside: null, health: 2 };
  room.zombies = [target];
  assert(!service.snapshot(room, actor).zombies.length);
  const equipped = command('use-item', 'binoculars');
  assert(equipped.self.optics);
  assert.equal(equipped.zombies[0].id, target.id);
  wall = true;
  assert(!service.snapshot(room, actor).zombies.length);
  wall = false;
  actor.angle = Math.PI;
  assert(!service.snapshot(room, actor).zombies.length);
});

test('new provisions and medical supplies change real needs and rainwear protects against exposure', () => {
  const service = new Survival(() => ({ weather: { temperature: 9, windSpeed: 12, rainVisual: 0.9 } }));
  let serial = 0, now = 30000;
  const send = (id, action, options) => service.sync(id, {
    survivalCommand: { id: String(++serial), action, ...options },
  }, now, true);
  const start = send('explorer', 'create');
  send('partner', 'join', { code: start.code });
  const room = service.membership.get('explorer');
  const explorer = room.members.get('explorer');
  const partner = room.members.get('partner');
  Object.assign(explorer, { thermos: 1, bandage: 1, snacks: 1, raincoat: 1, health: 2, baseLayer: false });
  Object.assign(partner, { baseLayer: false });
  Object.assign(explorer.needs, { fed: 58, warmth: 50, thirst: 55, stamina: 55, wounds: 2 });
  assert.equal(send('explorer', 'use-item', { item: 'thermos' }).self.needs.warmth, 73);
  assert.equal(explorer.needs.thirst, 79);
  assert.equal(send('explorer', 'use-item', { item: 'snacks' }).self.needs.fed, 80);
  assert.equal(explorer.needs.stamina, 69);
  assert(send('explorer','use-item',{item:'bandage'}).self.work);
  assert.equal(explorer.needs.wounds,2);
  now=completeWork(service,explorer,now);
  assert.equal(explorer.needs.wounds,1);
  assert.equal(explorer.health, 2);
  assert.equal(send('explorer', 'equip', { item: 'raincoat' }).self.outerwear, 'raincoat');
  partner.needs.warmth = explorer.needs.warmth;
  service.tick(now += 100);
  assert(explorer.needs.warmth > partner.needs.warmth);
  assert.deepEqual([explorer.thermos, explorer.snacks, explorer.bandage], [0, 0, 0]);
});

test('a flashlight adds a forward beam in darkness while retaining ambient side vision', () => {
  const service = new Survival();
  let serial = 0;
  const send = (action, options) => service.sync('observer', {
    survivalCommand: { id: String(++serial), action, ...options },
  }, 30000, true);
  send('create');
  const room = service.membership.get('observer');
  const observer = room.members.get('observer');
  Object.assign(observer, { knife: 1, visibility: 0.50, angle: 0 });
  send('equip', { item: 'knife' });
  let blocked = false;
  room.area = { ...room.area, wall: () => blocked ? 15 : null };
  const zombie = (id, dx, dy) => ({ id, x: observer.x + dx, y: observer.y + dy, inside: null, angle: 0, health: 2 });
  room.zombies = [zombie(71, 43, 0), zombie(72, 0, 43), zombie(73, 0, 15)];
  assert.deepEqual(service.snapshot(room, observer).zombies.map(({ id }) => id), [73]);
  const equipped = send('flashlight');
  assert.equal(equipped.self.handItem, 'knife');
  assert.equal(equipped.self.flashlightOn, true);
  assert(!('flashlight' in equipped.self.inventory));
  assert.equal(equipped.self.sight, 31);
  assert(equipped.self.beamSight > equipped.self.sight);
  assert.equal(equipped.self.optics, false);
  assert.deepEqual(equipped.zombies.map(({ id }) => id), [71, 73]);
  assert.equal(send('flashlight').self.flashlightOn, false);
  send('flashlight');
  blocked = true;
  assert(!service.snapshot(room, observer).zombies.length);
});

test('night optics and thermal optics are separate loot and never reveal actors behind a wall', () => {
  const service = new Survival();
  let serial = 0;
  const send = (action, item) => service.sync('observer', {
    survivalCommand: { id: String(++serial), action, item },
  }, 30000, true);
  send('create');
  const room = service.membership.get('observer');
  const observer = room.members.get('observer');
  Object.assign(observer, { visibility: 0.32, angle: 0, nightVision: 1 });
  let blocked = false;
  room.area = { ...room.area, wall: () => blocked ? 12 : null };
  room.zombies = [{ id: 76, health: 2, angle: 0, x: observer.x + 45, y: observer.y, inside: null }];
  assert.equal(send('equip', 'thermalVision').self.visionMode, undefined);
  assert.equal(service.snapshot(room, observer).zombies.length, 0);
  const night = send('equip', 'nightVision');
  assert.equal(night.self.visionMode, 'night');
  assert.equal(night.zombies.length, 1);
  observer.thermalVision = 1;
  const thermal = send('equip', 'thermalVision');
  assert.equal(thermal.self.visionMode, 'thermal');
  assert.equal(thermal.zombies.length, 1);
  blocked = true;
  assert.equal(service.snapshot(room, observer).zombies.length, 0);
  assert.equal(send('unequip', 'thermalVision').self.visionMode, undefined);
});

test('an equipped crowbar removes barricade boards with wear and a cooldown', () => {
  const service = new Survival();
  let now = 30000, serial = 0;
  const send = (action, options) => service.sync('explorer', {
    survivalCommand: { id: String(++serial), action, ...options },
  }, now, true);
  send('create');
  const room = service.membership.get('explorer');
  const actor = room.members.get('explorer');
  const [building] = combatTestRooms(room);
  const { wallX, wallY, nx, ny } = building.door;
  Object.assign(actor, { x: wallX + nx * 0.9, y: wallY + ny * 0.9, crowbar: 1, inside: null });
  actor.gear.crowbar = { rounds: 0, condition: 100 };
  room.closed.add(building.id);
  room.boards.set(building.id, 3);
  assert.match(send('door').self.ack.message, /Нужна монтировка/);
  send('equip', { item: 'crowbar' });
  assert.match(send('door').self.ack.message, /Осталось 1/);
  assert.equal(actor.gear.crowbar.condition, 95);
  assert.equal(room.noises.get(actor.id).range, 15);
  assert.match(send('door').self.ack.message, /Подождите/);
  now += 1101;
  assert.match(send('door').self.ack.message, /Дверь можно открыть/);
  assert.equal(actor.gear.crowbar.condition, 90);
  assert(room.closed.has(building.id));
  assert.match(send('door').self.ack.message, /Дверь открыта/);
});

test('players share a real-map shelter and sound can draw a resident through a barricade', () => {
  const service = new Survival();
  let serial = 0;
  let now = 10000;
  const request = (id, action, options = {}, angle = 0) => service.sync(id, {
    survivalCommand: { id: String(++serial), action, ...options }, survivalMove: { angle },
  }, now += 400, true);
  const first = request('alpha', 'create');
  const second = request('beta', 'join', { code: first.code });
  assert.equal(second.team.length, 2);
  const room = service.membership.get('alpha');
  const [building] = combatTestRooms(room);
  const { door } = building;
  assert([...buildingsIn({ left: door.x - 20, right: door.x + 20, top: door.y - 20, bottom: door.y + 20 })]
    .some(({ key }) => key === building.id));
  const a = room.members.get('alpha'), b = room.members.get('beta');
  for (const actor of [a, b]) {
    Object.assign(actor, door);
    for (let i = 0; i < 12; i++) Survival.walk(actor, -door.nx * 0.2, -door.ny * 0.2);
    assert.equal(actor.inside, building.id);
    const position = toWorld(building, actor.x, actor.y);
    assert(Math.hypot(position.x - door.x, position.y - door.y) < 2.5);
  }
  const outsider = { ...toWorld(building, 1, building.height + 0.5), inside: null };
  for (let i = 0; i < 8; i++) Survival.walk(outsider, -door.nx * 0.2, -door.ny * 0.2);
  assert.equal(outsider.inside, null);
  const exiting = { x: building.width / 2, y: building.height - 0.6, inside: building.id };
  for (let i = 0; i < 8; i++) Survival.walk(exiting, door.nx * 0.2, door.ny * 0.2);
  assert.equal(exiting.inside, null);
  const blocked = { ...door, inside: null };
  for (let i = 0; i < 15; i++) Survival.walk(blocked, -door.nx * 0.2, -door.ny * 0.2, new Set([building.id]));
  assert.equal(blocked.inside, null);
  const observer = { id: 'doorway-observer', ...toWorld(building, building.width / 2, building.height + 0.5), inside: null };
  Object.assign(b, { x: building.width / 2, y: building.height - 0.9 });
  assert(service.snapshot(room, observer).team.some(({ id }) => id === b.id));
  room.closed.add(building.id);
  assert(!service.snapshot(room, observer).team.some(({ id }) => id === b.id));
  room.closed.delete(building.id);
  for (const actor of [a, b]) Object.assign(actor, { x: 2, y: 3.3 });
  assert.equal(request('alpha', 'use').self.ammo, 17);
  assert.equal(request('beta', 'use').self.ammo, 0);
  assert.equal(request('alpha', 'give', { item: 'ammo' }).self.ammo, 16);
  assert.equal(service.sync('beta', {}, now, true).self.ammo, 1);
  assert.equal(request('alpha', 'drop', { item: 'ammo' }).self.ammo, 15);
  assert.equal(request('beta', 'use').self.ammo, 2);
  assert.equal(service.sync('alpha', {}, now, true).ground.length, 0);
  Object.assign(a, { x: 7, y: 3.3 });
  assert.equal(request('alpha', 'use').self.boards, 2);
  Object.assign(a, { x: 5, y: 7.1 });
  assert(request('alpha', 'door').closed.includes(building.id));
  assert(!request('alpha', 'door').closed.includes(building.id));
  assert.match(request('alpha','fortify').self.ack.message,/закройте/);
  request('alpha','door');
  assert(request('alpha','fortify').self.work);
  now=completeWork(service,a,now);
  assert.equal(room.boards.get(building.id),3);
  Object.assign(b, { x: 5, y: 6.5, health: 0 });
  assert(request('alpha','use').self.work);
  assert.equal(b.health,0);
  now=completeWork(service,a,now);
  assert.equal(b.health,2);

  const zombie = { id: 800, ...door, inside: null, attack: 0, health: 2, resident: true };
  Object.assign(a, { pistol: 1, weapon: 'pistol' });
  a.gear.pistol = { rounds: 8, condition: 100 };
  room.zombies = [zombie];
  room.closed.add(building.id);
  assert.equal(request('alpha', 'fire').zombies.length, 0, 'closed walls withhold infected coordinates');
  request('alpha', 'fire', {}, 0);
  room.noises.get(a.id).until = now + 10000;
  for (let strike = 0; strike < 5; strike++) service.tick(now += 1650);
  assert.equal(room.boards.get(building.id), 0);
  assert.equal(room.closed.has(building.id), false);
  assert.equal(zombie.inside, building.id);
  Object.assign(a, { x: 5.9, y: 7.1 });
  Object.assign(zombie, { x: 5.9, y: 5.1 });
  request('alpha', 'fire', {}, rotation(building) - Math.PI / 2);
  assert.equal(request('alpha', 'fire', {}, rotation(building) - Math.PI / 2).population.residents, 0);
  assert.equal(room.phase, 'active');
  a.health = 0;
  b.health = 0;
  service.tick(now += 80);
  assert.equal(service.sync('alpha', {}, now, true).phase, 'lost');
});

test('cleared residents stay cleared, while outside groups use only verified road corridors', () => {
  const service = new Survival();
  let now = 10000;
  const join = (id, action, code) => service.sync(id, {
    survivalCommand: { id, action, code, level: 'hard' },
  }, now, true);
  const before = join('a', 'create');
  const room = service.membership.get('a');
  assert(room.zombies.some(({ inside }) => !inside));
  room.zombies.forEach((z) => { z.health = 0; });
  service.tick(now += 100);
  assert.equal(service.sync('a', {}, now, true).population.residents, 0);
  room.members.get('a').water = 0;
  service.leave('a');
  service.tick(now += 10000);
  assert.equal(join('a', 'join', before.code).self.inventory.water, undefined);
  const returned = join('b', 'join', before.code);
  assert.equal(returned.population.total, before.population.total);
  assert.equal(returned.population.residents, 0);
  assert.equal(returned.phase, 'active');
  now = room.nextHorde;
  service.tick(now);
  const band = room.zombies.filter((z) => z.migration === 'horde');
  assert(band.length >= 2);
  const nearest = Math.min(...band.map((z) => Math.hypot(z.x - returned.origin.x, z.y - returned.origin.y)));
  assert(nearest > 75);
  assert(band.every((z) => z.route.every((p) => room.area.dry(p.x, p.y))));
  const lead = band[0];
  const start = { ...lead };
  for (let tick = 0; tick < 60; tick++) service.tick(now += 80);
  assert(Math.hypot(lead.x - start.x, lead.y - start.y) > 2);
  assert.equal(service.sync('b', {}, now, true).population.residents, 0);
});

test('survival drivers and passengers share only their own room fleet and server motion', () => {
  const service = new Survival();
  let now = Date.UTC(2026, 5, 20, 10);
  let serial = 0;
  const run = (id, action, options = {}, move = {}) => service.sync(id, {
    survivalCommand: { id: String(++serial), action, ...options }, survivalMove: move,
  }, now, true);
  const initial = run('driver', 'create');
  run('passenger', 'join', { code: initial.code });
  run('contender', 'join', { code: initial.code });
  run('other-room', 'create');
  const room = service.membership.get('driver');
  room.zombies = [];
  const car = [...room.fleet.vehicles.values()].find(({ type }) => type === 'car');
  assert(car);
  assert(!service.membership.get('other-room').fleet.vehicles.has(car.id));
  for (const id of ['driver', 'passenger', 'contender']) {
    Object.assign(room.members.get(id), { x: car.x, y: car.y, inside: null });
  }
  const sendRide = (id, item, seat) => run(id, 'ride', { item, seat, vehicleId: car.id });
  run('driver','flashlight');
  const lamp=()=>service.sync('passenger',{},now,true).team.find(actor=>actor.id==='driver').flashlightOn;
  assert.equal(lamp(),true);
  run('driver','flashlight');
  assert.equal(lamp(),false);
  assert.equal(sendRide('driver', 'claim', 0).self.seat, 0);
  assert.equal(sendRide('passenger', 'board', 1).self.seat, 1);
  assert.equal(sendRide('contender', 'board', 1).self.seat, undefined);
  assert.equal(sendRide('contender', 'claim', 0).self.vehicle, undefined);
  const switches = (id) => {
    const vehicle=service.sync(id,{},now,true).vehicles.find(v=>v.id===car.id);
    return [vehicle.engineOff,vehicle.headlightsOff];
  };
  run('driver','engine');
  assert.deepEqual(switches('passenger'),[true,false]);
  run('driver','headlights');
  run('passenger','engine');
  run('passenger','headlights');
  assert.deepEqual(switches('passenger'),[true,true]);
  assert.deepEqual(switches('contender'),[true,true]);
  run('driver','engine');
  assert.deepEqual(switches('passenger'),[false,true]);
  const start = { x: car.x, y: car.y };
  const fuel = car.fuel;
  for (let tick = 0; tick < 28; tick++) {
    now += 80;
    service.sync('driver', { survivalMove: { y: tick ? -1 : 0 } }, now, true);
    service.sync('passenger', { x: start.x - 500, y: start.y - 500, survivalMove: { y: 1, x: 1 } }, now, true);
    service.tick(now);
  }
  assert(Math.hypot(car.x - start.x, car.y - start.y) > 0.6);
  assert(car.fuel < fuel);
  const view = service.sync('passenger', {}, now, true);
  assert.deepEqual([view.self.x, view.self.y], [car.x, car.y]);
  assert.equal(view.vehicles.find(({ id }) => id === car.id).driver, 'driver');
  assert.equal(sendRide('passenger', 'release', 1).self.vehicle, car.id, 'cannot exit a moving car');
  service.leave('driver');
  assert.equal(car.driver, null);
  assert.equal(sendRide('passenger', 'take-wheel', 0).self.seat, 0);
  assert.deepEqual(switches('passenger'),[false,true]);
  run('passenger','headlights');
  assert.deepEqual(switches('passenger'),[false,false]);
  service.leave('passenger');
  assert(!car.driver && !Object.keys(car.passengers).length);
});

test('van lamps extend both occupants’ night vision within the beam, never through walls', () => {
  const service = new Survival();
  let serial = 0;
  const run = (id, action, options) => service.sync(id, {
    survivalCommand: { id: String(++serial), action, ...options },
  }, 30000, true);
  const initial = run('driver','create');
  run('guest','join',{code:initial.code});
  const room = service.membership.get('driver');
  const van = [...room.fleet.vehicles.values()].find(v=>v.type==='van');
  assert(van);
  van.angle=0;
  for (const id of ['driver','guest']) Object.assign(room.members.get(id),
    {x:van.x,y:van.y,angle:0,inside:null,visibility:0.45});
  run('driver','ride',{item:'claim',vehicleId:van.id});
  run('guest','ride',{item:'board',seat:1,vehicleId:van.id});
  let blocked=false;
  room.area={...room.area,wall:()=>blocked?12:null};
  room.zombies=[0,24].map((dy,id)=>({id:id+100,x:van.x+42,y:van.y+dy,health:2,inside:null,angle:0}));
  const seen=id=>service.snapshot(room,room.members.get(id)).zombies.map(z=>z.id);
  run('driver','engine');
  assert.equal(van.engineOff,true);
  assert.deepEqual(seen('driver'),[100]);
  assert.deepEqual(seen('guest'),[100]);
  run('driver','headlights');
  assert.deepEqual(seen('guest'),[]);
  run('driver','headlights');
  blocked=true;
  assert.deepEqual(seen('driver'),[]);
});

test('opening a shutter reveals the correct actor to both players without opening the door', () => {
  const service = new Survival();
  let serial = 0;
  const now = Date.UTC(2026, 5, 20, 10);
  const sync = (id, action, code) => service.sync(id,
    { survivalCommand: { id: String(++serial), action, code } }, now, true);
  const start = sync('out', 'create');
  sync('in', 'join', start.code);
  const room = service.membership.get('out');
  const outside = room.members.get('out'), inside = room.members.get('in');
  const building = start.buildings[0], shutter = building.windows[0];
  room.closed.add(building.id);
  assert.equal(sync('out', 'window').openWindows.length, 0, 'cannot operate shutters from a distance');
  Object.assign(outside, toWorld(building, shutter.x, building.height + 1.2));
  Object.assign(inside, { x: shutter.x, y: building.height - 1.2, inside: building.id });
  assert.equal(service.snapshot(room, outside).team.some(({ id }) => id === 'in'), false);
  const opened = sync('out', 'window');
  assert(opened.openWindows.includes(shutter.id));
  assert(opened.closed.includes(building.id));
  assert(opened.revealed.includes(building.id));
  assert(opened.team.some(({ id }) => id === 'in'));
  const otherSide = service.snapshot(room, inside);
  assert(otherSide.team.some(({ id }) => id === 'out'));
  assert(otherSide.openWindows.includes(shutter.id));
  assert.equal(sync('in', 'window').openWindows.length, 0);
  assert.equal(service.snapshot(room, outside).team.some(({ id }) => id === 'in'), false);
});
