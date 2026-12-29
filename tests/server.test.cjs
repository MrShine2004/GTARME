'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { sites } = require('../fleet-sites.json');
const { WinterTransport } = require('../dist/winter-transport.js');
const { exitPositions } = require('../dist/vehicle-seats.js');

test('Node routes, shared vehicles, and cooperative survival for multiple clients', { timeout: 100000 }, async (t) => {
  // Index the test client's map before connecting. On a cold disk this can
  // block the event loop longer than a vehicle seat's five-second lease.
  const { district, isWater } = require('../world-geography.cjs');
  const { buildingAt, shotBlocked } = require('../building-geometry.cjs');
  const env = { ...process.env };
  env.PORT = '0';
  env.HOST = '127.0.0.1';
  env.GOOGLE_MAPS_PERMITTED = 'false';
  env.MAP_PROFILE = 'standard';
  env.GAME_TRAFFIC_DENSITY = '45';
  env.GAME_REMOTE_VIEW = '0';
  env.GAME_POLICE_MAX_CREWS = '2';
  env.GAME_WANTED_SECONDS = 'invalid';
  env.GAME_ADMIN_PASSWORD = 'server-test-admin-password';
  delete env.SURVIVAL_SAVE_FILE;
  const root = path.resolve(__dirname, '..');
  const server = spawn(process.execPath, ['serve-lan.cjs'], { cwd: root, env });
  t.after(() => server.kill());
  let errorOutput = '';
  server.stderr.on('data', (chunk) => { errorOutput += chunk; });
  const base = await new Promise((resolve, reject) => {
    let output = '';
    server.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (match) resolve(match[0]);
    });
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error(`Server exited (${code}): ${errorOutput}`)));
    t.signal.addEventListener('abort', () => reject(t.signal.reason), { once: true });
  });

  const request = async (route, options) => {
    try {
      return await fetch(new URL(route, base), { ...options, signal: AbortSignal.timeout(3500) });
    } catch (cause) {
      throw new Error(`${options?.method || 'GET'} ${route} failed (server exit ${server.exitCode})`, {cause});
    }
  };
  // Cold startup may include indexing freshly installed geographic regions.
  const startup = AbortSignal.any([t.signal, AbortSignal.timeout(30000)]);
  const health = await fetch(new URL('/healthz', base), { signal: startup });
  assert.equal(health.status, 200);
  assert.equal(await health.text(), 'ok');

  // The process responds to health checks before the game world is ready.
  let initial;
  while (true) {
    initial = await fetch(new URL('/multiplayer', base), { signal: startup });
    if (initial.status !== 503) break;
    await initial.body?.cancel();
    await delay(100, undefined, { signal: startup });
  }
  assert.equal(initial.status, 200);
  const lobby = await initial.json();
  assert.deepEqual(lobby.players, []);
  assert.deepEqual(lobby.gameSettings, { trafficDensity: 45 });
  assert.match(errorOutput, /GAME_WANTED_SECONDS:.*180/);

  const maps = await request('/map-config');
  assert.deepEqual(await maps.json(), { googleMapsKey: '' });
  assert.equal(maps.headers.get('cache-control'), 'no-store');
  const mapScript = await request('/map-config.js');
  assert.match(await mapScript.text(), /"googleOnly":false/);
  assert.equal(mapScript.headers.get('cache-control'), 'no-store');
  const manifest = await request('/manifest.json');
  assert.equal(manifest.status,200);
  assert.equal((await manifest.json()).display,'fullscreen');
  for (const [route, type] of [['/', 'text/html'], ['/advanced.html', 'text/html'], ['/game.js', 'text/javascript'], ['/district-data.js', 'text/javascript'], ['/district-satellite.webp', 'image/webp']]) {
    const response = await request(route, { method: 'HEAD' });
    assert.equal(response.status, 200, route);
    assert(response.headers.get('content-type')?.startsWith(type), route);
  }
  assert.equal((await request('/missing.js')).status, 404);
  const { regions } = require('../dist/geography-regions.js');
  const chunk = await request('/' + Object.values(regions[0].tiles)[0]);
  assert.equal(chunk.status, 200);
  assert(chunk.headers.get('content-type')?.startsWith('application/json'));
  assert(Array.isArray(await chunk.json()));

  const player = (x) => ({ id: randomUUID(), sessionToken: randomBytes(24).toString('hex'), x, y: 500, angle: 0, mode: 'car', model: 'vaz' });
  async function snapshot(state) {
    const response = await request('/multiplayer', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  async function sync(state) { return (await snapshot(state)).players; }
  const first = player(500);
  const second = player(510);
  assert.deepEqual((await sync(first)).map(({ id }) => id), [first.id]);
  const otherView = await sync(second);
  assert.equal(otherView.find(({ id }) => id === first.id)?.x, first.x);
  assert.equal(otherView.length, 2);
  assert(!otherView.some((p) => Object.hasOwn(p, 'sessionToken')));
  const duel = async (client,action) => (await snapshot({...client,x:171995,y:338357,
    excursion:action && {id:randomUUID(),action}})).excursion.game;
  const waiting=await duel(first,'play-crown');
  assert.match(waiting.hint,/650/);
  const offers=(await snapshot({...second,x:171995,y:338357})).excursion.offers;
  assert.equal(offers[0].serial,waiting.serial);
  assert.equal(offers[0].kind,'crown');
  const joined=await duel(second,'join-'+offers[0].serial);
  assert.equal(joined.serial,waiting.serial);
  assert.match((await duel(first)).hint,/старт/);
  await duel(second,'quit');
  assert.match((await duel(first)).end,/отменён/);
  await duel(first,'quit');
  await sync({...first,name:'  Ёж <★> '});
  assert.equal((await sync(second)).find(p=>p.id===first.id).name,'Ёж');
  await sync({...first,name:'Лиса',x:4000});
  const distant = await snapshot({...second,playerScope:'map'});
  assert(!distant.players.some(p=>p.id===first.id));
  assert.equal(distant.farPlayers.find(p=>p.id===first.id).name,'Лиса');
  assert.equal((await snapshot({...second,playerScope:'near'})).farPlayers,undefined);
  const firstView = await sync({ ...first, x: 504 });
  assert.equal(firstView.find(({ id }) => id === second.id)?.x, second.x);
  assert.equal(firstView.find(({ id }) => id === first.id)?.x, 504);
  await sync({ ...first, nitroActive: true });
  assert.equal((await sync(second)).find(({ id }) => id === first.id)?.nitroActive, true);
  for (const state of [
    { mode: 'foot', nitroActive: true },
    { mode: 'transport', transport: 'skis', nitroActive: true },
    { nitroActive: 'true' },
    { nitroActive: false },
  ]) {
    await sync({ ...first, ...state });
    assert.equal((await sync(second)).find(({ id }) => id === first.id)?.nitroActive, false);
  }

  const mappedTransport = [...require('../dist/neighborhood-transport.js'), ...require('../dist/utility-transport.js'),
    ...require('../dist/river-transport.js')];
  const yoshkar = (await snapshot(second)).services.lines.find((line) => line.id === 'yoshkar');
  const stop = yoshkar.stops[0];
  const rider = { ...player(stop.x + 3), y: stop.y, mode: 'foot' };
  const companion = { ...player(stop.x + 3.5), y: stop.y, mode: 'foot' };
  await Promise.all([snapshot(rider), snapshot(companion)]);
  let shuttle;
  for (let i = 0; i < 10 && !shuttle; i++) {
    shuttle = (await snapshot(rider)).vehicles.find((v) => v.service?.line === yoshkar.id);
    if (!shuttle) await delay(100);
  }
  assert.equal(shuttle?.service.atStop, stop.name);
  const board = (guest, seat) => snapshot({ ...guest,
    vehicleCommand: { id: randomUUID(), vehicleId: shuttle.id, action: 'board', seat } });
  const shuttles = await Promise.all([board(rider, 1), board(companion, 2)]);
  assert(shuttles.every((view) => view.vehicleAck.status === 'boarded'));
  const seats = (await snapshot(rider)).vehicles.find((v) => v.id === shuttle.id).seats;
  assert.deepEqual(seats.slice(1, 3), [rider.id, companion.id]);

  for (const type of ['snowmobile', 'snowcat', 'scooter', 'motorcycle', 'tractor', 'van', 'motorboat', 'kayak']) {
    const mapped = [...WinterTransport.sites, ...mappedTransport].find((site) => site.type === type);
    const pose = { mode: 'foot', x: mapped.shoreX ?? mapped.x + 3, y: mapped.shoreY ?? mapped.y, angle: mapped.angle };
    const winter = Boolean(WinterTransport.types[type]);
    const rider = { ...(winter ? player(500) : first), ...pose, exploring: winter };
    const witness = { ...(winter ? player(510) : second), ...pose, exploring: winter };
    await snapshot(rider);
    let shared;
    for (let retry = 0; retry < 10 && !shared; retry++) {
      shared = (await snapshot(witness)).vehicles.find((v) => v.siteId === mapped.id);
      if (!shared) await delay(220);
    }
    assert(shared, type);
    const command = (action) => ({ action, id: randomUUID(), vehicleId: shared.id });
    const claim = (player) => snapshot({ ...player, vehicleCommand: command('claim') });
    const responses = await Promise.all([claim(rider), claim(witness)]);
    assert.deepEqual(responses.map((s) => s.vehicleAck.status).sort(), ['claimed', 'unavailable']);
    const driver = responses[0].vehicleAck.status === 'claimed' ? rider : witness;
    const observer = driver === rider ? witness : rider;
    if (winter) {
      const ridden = await snapshot({ ...observer, vehicleCommand: { ...command('board'), seat: 1 } });
      assert.equal(ridden.vehicleAck.status, 'boarded');
      assert.equal(ridden.vehicles.find((v) => v.id === shared.id).seats[1], observer.id);
    }
    // Keep the witness away from the test drive. The server derives velocity
    // from distance and elapsed time, and resolves impacts with pedestrians.
    if (!winter) {
      observer.x = mapped.x - 12 * Math.cos(mapped.angle);
      observer.y = mapped.y - 12 * Math.sin(mapped.angle);
      await snapshot(observer);
    }
    await delay(180);
    const moving = { ...driver, x: mapped.x + 1.2 * Math.cos(mapped.angle), y: mapped.y + 1.2 * Math.sin(mapped.angle),
      mode: 'transport', transport: type, vehicleId: shared.id };
    await snapshot(moving);
    const view = await snapshot(observer);
    assert.equal(view.players.find((v) => v.id === driver.id).transport, type);
    const seen = view.vehicles.find((v) => v.id === shared.id);
    assert.equal(seen.x, moving.x, type);
    assert.equal(seen.y, moving.y, type);
    assert.equal(seen.driver, driver.id, type);
    assert(seen.speed > 0 && seen.speed < 10, type);
    if (type === 'van') {
      await snapshot({...moving,engineOff:true,headlightsOff:true});
      const parked=await snapshot(observer);
      for (const actor of [parked.players.find(p=>p.id===driver.id),parked.vehicles.find(v=>v.id===shared.id)]) {
        assert.equal(actor.engineOff,true);
        assert.equal(actor.headlightsOff,true);
      }
    }
    const stopped = await snapshot(moving);
    assert.equal(stopped.vehicles.find((v) => v.id === shared.id).speed, 0, type);
    if (winter) {
      assert.equal(view.players.find((v) => v.id === observer.id).x, moving.x);
      const exit = exitPositions(moving).find(({ x, y }) => !isWater(x, y) && !buildingAt(x, y));
      const dismounted = await snapshot({ ...observer, mode: 'passenger', vehicleId: shared.id,
        vehicleCommand: { ...command('release'), exit } });
      assert.equal(dismounted.vehicleAck.status, 'released');
    }
    const released = await snapshot({ ...driver, x: moving.x, y: moving.y, vehicleCommand: command('release') });
    const onFoot = released.players.find((p) => p.id === driver.id);
    assert.equal(released.vehicleAck.status, 'released', type + ' release, health=' + onFoot?.health + ', mode=' + onFoot?.mode);
    assert.equal(onFoot.mode, 'foot', type);
    assert.equal((await snapshot(observer)).vehicles.find((v) => v.id === shared.id).driver, null);
  }

  const site = sites.find(({ type }) => type === 'bicycle');
  const onFoot = { mode: 'foot', x: site.x + 4, y: site.y, angle: 0 };
  Object.assign(first, onFoot);
  Object.assign(second, onFoot);
  await Promise.all([snapshot(first), snapshot(second)]);
  let shared;
  for (let retry = 0; retry < 10 && !shared; retry++) {
    shared = (await snapshot(first)).vehicles.find((v) => v.siteId === site.id);
    if (!shared) await delay(220);
  }
  assert(shared, 'a nearby site is stocked');
  const cmd = (action) => ({ action, id: randomUUID(), vehicleId: shared.id });
  const claim = (player) => snapshot({ ...player, vehicleCommand: cmd('claim') });
  const attempts = await Promise.all([claim(first), claim(second)]);
  assert.deepEqual(attempts.map((s) => s.vehicleAck.status).sort(), ['claimed', 'unavailable']);
  const driver = attempts[0].vehicleAck.status === 'claimed' ? first : second;
  const observer = driver === first ? second : first;
  assert.equal((await snapshot(observer)).vehicles.find((v) => v.id === shared.id).driver, driver.id);
  const denied = await snapshot({ ...observer, x: site.x + 20, mode: 'transport', transport: 'bicycle', vehicleId: shared.id });
  assert.equal(denied.vehicles.find((v) => v.id === shared.id).x, shared.x);
  assert.equal(denied.players.find((p) => p.id === observer.id).mode, 'foot');
  const moving = { ...driver, mode: 'transport', transport: 'bicycle', vehicleId: shared.id, x: site.x + 2 };
  assert.equal((await snapshot(moving)).vehicles.find((v) => v.id === shared.id).x, moving.x);
  assert.equal((await snapshot({ ...driver, vehicleCommand: cmd('release') })).vehicleAck.status, 'released');
  assert.equal((await claim(observer)).vehicleAck.status, 'claimed');
  await delay(5200);
  const afterDisconnect = await snapshot(driver);
  assert.equal(afterDisconnect.vehicles.find((v) => v.id === shared.id).driver, null);
  assert.equal(afterDisconnect.vehicles.find((v) => v.id === shared.id).x, moving.x);
  assert(!afterDisconnect.players.some((p) => p.id === observer.id));

  const pilot = { ...player(550), y: 520 };
  const riderA = { ...player(552), y: 520, mode: 'foot' };
  const riderB = { ...player(553), y: 520, mode: 'foot' };
  const personal = (await snapshot(pilot)).vehicles.find((vehicle) => vehicle.owner === pilot.id);
  const send = (actor, action, options = {}) => snapshot({ ...actor,
    vehicleCommand: { id: randomUUID(), action, vehicleId: personal.id, ...options },
  });
  await Promise.all([snapshot(riderA), snapshot(riderB)]);
  assert.equal((await send(riderA, 'claim')).vehicleAck.status, 'unavailable');
  assert.equal((await send(pilot, 'access')).vehicleAck.status, 'updated');
  assert.equal((await send(riderA, 'board', { seat: 1 })).vehicleAck.status, 'unavailable');
  await send(pilot, 'access');
  const results = await Promise.all([send(riderA, 'board', { seat: 1 }), send(riderB, 'board', { seat: 1 })]);
  assert.deepEqual(results.map((result) => result.vehicleAck.status).sort(), ['boarded', 'unavailable']);
  const front = results[0].vehicleAck.status === 'boarded' ? riderA : riderB;
  const rear = front === riderA ? riderB : riderA;
  assert.equal((await send(rear, 'board', { seat: 2 })).vehicleAck.status, 'boarded');
  pilot.x += 14;
  const drivingTogether = await snapshot(pilot);
  assert.deepEqual(drivingTogether.vehicles.find((v) => v.id === personal.id).seats.slice(0, 3), [pilot.id, front.id, rear.id]);
  for (const rider of [front, rear]) {
    const observed = drivingTogether.players.find((p) => p.id === rider.id);
    assert.equal(observed.mode, 'passenger');
    assert.equal(observed.x, pilot.x);
  }
  const forged = await snapshot({ ...front, mode: 'car', x: 800, vehicleId: personal.id });
  assert.equal(forged.players.find((v) => v.id === front.id).x, pilot.x);
  assert.equal(forged.vehicles.find((v) => v.id === personal.id).driver, pilot.id);
  await snapshot(pilot);
  const transfer = await send(pilot, 'handoff', { seat: 1 });
  assert.equal(transfer.vehicleAck.status, 'transferred');
  assert.deepEqual(transfer.vehicles.find((v) => v.id === personal.id).seats.slice(0, 3), [front.id, pilot.id, rear.id]);
  const stopped = { ...front, x: pilot.x, y: pilot.y, mode: 'car', vehicleId: personal.id };
  await snapshot(stopped);
  assert.equal((await send(stopped, 'handoff', { seat: 2 })).vehicleAck.status, 'unavailable');
  const exit = { x: pilot.x, y: pilot.y + 3.2, angle: 0 };
  const exited = await send({ ...rear, mode: 'passenger', vehicleId: personal.id }, 'release', { exit });
  assert.equal(exited.vehicleAck.status, 'released');
  assert.equal(exited.players.find((v) => v.id === rear.id).y, exit.y);
  assert.equal(exited.vehicles.find((v) => v.id === personal.id).seats[2], null);
  const stillRiding = { ...pilot, mode: 'passenger', vehicleId: personal.id };
  for (let i = 0; i < 3; i++) {
    await delay(1750);
    await snapshot(stillRiding);
  }
  const afterDriverTimeout = await snapshot(stillRiding);
  const owned = afterDriverTimeout.vehicles.find((v) => v.id === personal.id);
  assert.equal(owned.driver, null);
  assert.equal(owned.seats[1], pilot.id);
  assert.equal((await send(stillRiding, 'take-wheel')).vehicleAck.status, 'claimed');

  const walker = { ...player(district.spawn.x), y: district.spawn.y, mode: 'foot' };
  let movingNpc;
  const trafficDeadline = Date.now() + 12000;
  while (!movingNpc && Date.now() < trafficDeadline) {
    movingNpc = (await snapshot(walker)).vehicles.find((v) => v.traffic && v.npcDriver && v.speed > 6 && v.model !== 'vaz2107');
    if (!movingNpc) await delay(120);
  }
  assert(movingNpc, 'server simulates a moving NPC car near the start');
  const forward = (vehicle, meters) => ({ x: vehicle.x + Math.cos(vehicle.angle) * meters,
    y: vehicle.y + Math.sin(vehicle.angle) * meters, angle: vehicle.angle });
  Object.assign(walker, forward(movingNpc, 4.5));
  const taking = { id: randomUUID(), vehicleId: movingNpc.id, action: 'takeover' };
  assert.equal((await snapshot({ ...walker, vehicleCommand: taking })).vehicleAck.status, 'unavailable');
  let slowing;
  for (let i = 0; i < 50; i++) {
    await delay(70);
    slowing = (await snapshot(walker)).vehicles.find((v) => v.id === movingNpc.id);
    if (slowing?.speed <= 4.9) break;
  }
  assert(slowing?.speed > 0 && slowing.speed < 5, 'NPC slows near a pedestrian and is still moving');
  const challenge = { ...taking, id: randomUUID() };
  const attempting = await snapshot({ ...walker, vehicleCommand: challenge });
  assert.equal(attempting.vehicleAck.status, 'pending');
  assert.equal(attempting.vehicles.find((v) => v.id === movingNpc.id).driver, movingNpc.npcDriver);
  let stolen;
  for (let i = 0; i < 32; i++) {
    const view = await snapshot(walker);
    if (view.vehicleAck.status !== 'pending') { stolen = view; break; }
    await delay(95);
  }
  assert.equal(stolen?.vehicleAck.status, 'claimed');
  const takenCar = stolen.vehicles.find((v) => v.id === movingNpc.id);
  assert.equal(takenCar.driver, walker.id);
  assert(!takenCar.traffic && !takenCar.npcDriver);
  assert.equal(stolen.npcReactions.find((npc) => npc.id === movingNpc.npcDriver)?.vehicleId, movingNpc.id);
  const witnessView = await snapshot({ ...rear, ...forward(takenCar, 2), mode: 'foot' });
  assert.equal(witnessView.vehicles.find((v) => v.id === movingNpc.id).driver, walker.id);
  assert(witnessView.npcReactions.some((npc) => npc.id === movingNpc.npcDriver));
  let sharedReport;
  const witness = { ...rear, ...forward(takenCar, 2), mode: 'foot' };
  const atWheel = { ...walker, x: takenCar.x, y: takenCar.y, angle: takenCar.angle, mode: 'car', vehicleId: takenCar.id };
  for (let step = 0; step < 55 && !sharedReport; step++) {
    const snapshots = await Promise.all([snapshot(atWheel), snapshot(witness)]);
    const call = snapshots[0].policeCalls.find((item) => item.id === movingNpc.npcDriver);
    const other = snapshots[1].policeCalls.find((item) => item.id === movingNpc.npcDriver);
    if (call && other) {
      assert.equal(call.unit, other.unit);
      assert.equal(call.area, other.area);
      if (call.unit) assert(snapshots.every((snapshot) => snapshot.vehicles.some((v) => v.id === call.unit && v.service.kind === 'police')));
      sharedReport = call;
    } else await delay(200);
  }
  assert(sharedReport, 'both clients observe the same police call regardless of whether nearby traffic blocks dispatch');

  const survivors = [player(500), player(510)];
  const coop = (guest, move, action, code, item) => snapshot({ ...guest, survivalMove: move,
    ...(action ? { survivalCommand: { id: randomUUID(), action, code, item } } : {}),
  });
  let views = [(await coop(survivors[0], {}, 'create')).survival];
  views.push((await coop(survivors[1], {}, 'join', views[0].code)).survival);
  assert(views.every(({ self }) => !self.weapon && Object.keys(self.inventory).length === 0));
  assert.equal(views[1].team.length, 2);
  assert(!(await snapshot(player(500))).players.some((actor) => survivors.some((guest) => guest.id === actor.id)));
  const origin = views[0].origin;
  const shelter = views[0].buildings.find(({ door, stores, width }) => {
    const dx = door.x - origin.x, dy = door.y - origin.y, gap = Math.hypot(dx, dy);
    return gap < 40 && width >= 3 && stores[0]?.food && shotBlocked(origin.x, origin.y, Math.atan2(dy, dx), gap) === null;
  });
  assert(shelter, 'a generated house with supplies is reachable from the spawn');
  const { toWorld } = require('../dist/room-geometry.js');
  async function approach(point, radius) {
    for (let tick = 0; tick < 85; tick++) {
      const moves = views.map(({ self }) => {
        const current = self.inside ? toWorld(shelter, self.x, self.y) : self;
        const x = point.x - current.x, y = point.y - current.y, range = Math.hypot(x, y);
        const input = 1 / Math.max(1, range);
        return range > radius ? { x: x * input, y: y * input, run: range > 1.5 } : {};
      });
      if (moves.every((move) => !move.x && !move.y)) return;
      views = (await Promise.all(survivors.map((guest, index) => coop(guest, moves[index])))).map((r) => r.survival);
      await delay(110);
    }
    assert.fail(`both clients reach ${point.x.toFixed(2)}, ${point.y.toFixed(2)}; ` +
      views.map(({ self }) => `${self.x.toFixed(2)}, ${self.y.toFixed(2)} in ${self.inside || 'outside'}`).join(' / '));
  }
  await approach(shelter.door, 0.32);
  await approach(toWorld(shelter, shelter.width / 2, shelter.height - 0.8), 0.25);
  assert(views.every(({ self }) => self.inside === shelter.id));
  await coop(survivors[0], {}, 'shelter');
  assert.deepEqual((await coop(survivors[1],{})).survival.shelter,shelter.door);
  await approach(toWorld(shelter, shelter.width / 2, 1.8), 0.25);
  const store = shelter.stores[0];
  await approach(toWorld(shelter, store.x, store.y + 0.9), 0.26);
  views = (await Promise.all(survivors.map((guest) => coop(guest, {}, 'inspect')))).map((r) => r.survival);
  assert.deepEqual(views[0].container.items, views[1].container.items);
  const contents = views[0].container.items;
  await coop(survivors[0],{},'record',views[0].container.key);
  const note=(await coop(survivors[1],{})).survival.notes[0];
  assert.deepEqual(note.items,contents);
  assert.equal(note.x,shelter.door.x);
  views = (await Promise.all(survivors.map((guest) => coop(guest, {}, 'loot', undefined, 'food')))).map((r) => r.survival);
  assert.deepEqual(views.map(({ self }) => self.inventory.food || 0).sort((a, b) => a - b), [0, contents.food]);
  views = (await Promise.all(survivors.map((guest) => coop(guest, {})))).map((r) => r.survival);
  assert(views.every(({ container }) => !container.items.food && container.items.water === contents.water));
  assert(views.every(view=>view.notes[0].items.food===contents.food),'a notebook is a historical observation');
  await coop(survivors[1],{},'record',views[1].container.key);
  assert(!(await coop(survivors[0],{})).survival.notes[0].items.food);
  assert(views.every(({ phase }) => phase === 'active'));
  assert.deepEqual(views[0].population, views[1].population);
  assert(views[0].population.residents > 0, 'clients share one finite settlement population');
  assert(views.every(({ zombies }) => zombies.length < views[0].population.total), 'hidden infected are excluded from the snapshot');
  await coop(survivors[0], {}, 'leave');
  assert.equal((await coop(survivors[1], {})).survival.crew, 1);

  const host = { ...player(district.spawn.x), ...district.spawn, exploring: true };
  const visitor = { ...player(district.spawn.x), ...district.spawn, exploring: true, mode: 'foot' };
  const issued = await snapshot({ ...host, exploreSpawn: { id: randomUUID(), type: 'car', model: 'octavia' } });
  assert.equal(issued.exploration, true);
  const planned = issued.vehicles.find(({ id }) => id === issued.exploreAck.vehicleId);
  assert.equal(planned.model, 'octavia');
  assert.equal(planned.driver, host.id);
  await snapshot(visitor);
  const riding = await snapshot({ ...visitor, vehicleCommand: { id: randomUUID(), action: 'board', vehicleId: planned.id, seat: 1 } });
  assert.equal(riding.vehicleAck.status, 'boarded');
  assert.deepEqual(riding.players.map(({ id }) => id).sort(), [host.id, visitor.id].sort());
  const switchWithPassenger = await snapshot({ ...host, exploreSpawn: { id: randomUUID(), type: 'helicopter' } });
  assert.equal(switchWithPassenger.exploreAck.vehicleId, null);
  const scout={...player(500),mode:'foot'};
  const normal = await snapshot({...scout,survey:district.spawn});
  assert.deepEqual(normal.survey,{scope:'land',actors:[]});
  await delay(165);
  const photo=await snapshot({...scout,exploring:true,playerScope:'near',survey:district.spawn});
  assert.equal(photo.survey.scope,'live');
  assert.equal(photo.survey.actors.filter(a=>a.id===planned.id).length,1);
  assert(!photo.survey.actors.some(a=>a.sessionToken || a.seats));
  assert.equal(photo.players.find(p=>p.id===scout.id).x,500);
  assert(!photo.vehicles.some(v=>v.id===planned.id));
  assert.equal((await snapshot({...scout,exploring:true,survey:{x:-1,y:0}})).survey,undefined);
  assert(normal.players.every(({ id }) => id !== host.id && id !== visitor.id));
  assert(normal.vehicles.every(({ id }) => id !== planned.id));
  await snapshot({ ...visitor, exploring: false });
  const helicopter = await snapshot({ ...host, exploreSpawn: { id: randomUUID(), type: 'helicopter' } });
  const air = helicopter.vehicles.find(({ id }) => id === helicopter.exploreAck.vehicleId);
  assert.equal(air.type, 'helicopter');
  const explorerView = await snapshot({ ...visitor, exploring: true });
  assert(explorerView.vehicles.some(({ id, driver }) => id === air.id && driver === host.id));
  const reused = await snapshot({ ...host, mode: 'transport', transport: 'helicopter', vehicleId: air.id,
    exploreSpawn: { id: helicopter.exploreAck.id, type: 'helicopter' } });
  assert.equal(reused.exploreAck.vehicleId, air.id);

  const manage = (password, settings) => request('/game-admin', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password, settings }) });
  assert.equal((await manage('incorrect', { trafficDensity: 0, policeMaxCrews: 12, wantedSeconds: 300 })).status, 403);
  assert.equal((await request('/multiplayer').then((r) => r.json())).gameSettings.trafficDensity, 45);
  const admin = await manage(env.GAME_ADMIN_PASSWORD);
  assert.deepEqual(await admin.json(), { trafficDensity: 45, policeMaxCrews: 2, wantedSeconds: 180 });
  const applied = await manage(env.GAME_ADMIN_PASSWORD, { trafficDensity: 0, policeMaxCrews: 12, wantedSeconds: 300 });
  assert.equal(applied.status, 200);
  const after = await request('/multiplayer').then((r) => r.json());
  assert.equal(after.gameSettings.trafficDensity, 0);
  assert(after.vehicles.every(({ traffic, npcDriver }) => !traffic || !npcDriver));

  const state = { ...player(57825), y: 114225, mode: 'foot' };
  const withEncoding = (encoding) => request('/multiplayer', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept-Encoding': encoding }, body: JSON.stringify(state) });
  const compressed = await withEncoding('gzip');
  assert.equal(compressed.headers.get('content-encoding'), 'gzip');
  assert.equal(compressed.headers.get('vary'), 'Accept-Encoding');
  const compressedSupplies = (await compressed.json()).combatSupplies;
  assert(compressedSupplies.points.length);
  const identity = await withEncoding('gzip;q=0');
  assert.equal(identity.headers.get('content-encoding'), null);
  assert.deepEqual((await identity.json()).combatSupplies, compressedSupplies);

});

test('automatic race checkpoints follow connected road segments between editable endpoints', () => {
  const RaceRooms = require('../races.cjs');
  const start = { x: 300, y: 300 }, finish = { x: 900, y: 900 };
  const races = new RaceRooms(() => [start, { x: 900, y: 300 }, finish]);
  const points = races.suggest([start, finish]);
  assert.deepEqual(points[0], start);
  assert.deepEqual(points.at(-1), finish);
  assert(points.slice(1, -1).every(({ x, y }) => x === 900 || y === 300));
  assert.equal(new RaceRooms().suggest([start, finish]), null);
});

test('a completed race can be repeated on the same road by the same two players', () => {
  const RaceRooms=require('../races.cjs');
  const games=new RaceRooms();
  const region=require('../dist/landmark-regions.js').layout(require('../dist/volga-regions.js').extent).regions.find(r=>r.id==='sydney');
  const start={x:region.x,y:region.y}, end={x:region.x+160,y:region.y};
  const players=new Map(['host','friend'].map(id=>[id,{...start,mode:'car'}]));
  assert.equal(games.command('host',{action:'create',mode:'free',points:[start,end],invitees:['friend']},players,100),null);
  const room=games.membership.get('host'), raceId=room.id;
  assert.equal(games.command('friend',{action:'accept',raceId},players,200),null);
  assert.equal(games.command('host',{action:'start',raceId},players,300),null);
  for(const [stamp,point] of [[3400,start],[4400,{x:start.x+80,y:start.y}],[5400,end]]) {
    for(const id of players.keys()) {
      players.set(id,{...point,mode:'car'});
      games.sync(id,null,players,stamp);
    }
  }
  games.updateRooms(5500);
  assert.equal(room.stage,'finished');
  assert(games.command('friend',{action:'rematch',raceId},players,5600));
  assert.equal(games.command('host',{action:'rematch',raceId},players,5600),null);
  assert.deepEqual(room.points,[start,end]);
  assert.equal(room.stage,'lobby');
  assert.equal(room.members.size,2);
  assert.equal(room.members.get('host').next,0);
});
