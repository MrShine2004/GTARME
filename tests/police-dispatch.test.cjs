'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Fleet = require('../fleet.cjs');
const NpcTransport = require('../npc-transport.cjs');
const PoliceDispatch = require('../police-dispatch.cjs');
const { anchors } = require('../service-anchors.json');
const { district, isWater } = require('../world-geography.cjs');
const { shotBlocked } = require('../building-geometry.cjs');

test('an NPC report dispatches a police unit from a mapped station and it reaches the incident by road', () => {
  const clear = ({ x, y }) => !isWater(x, y) && shotBlocked(x, y, 0, 0) === null;
  const fleet = new Fleet({ exitClear: clear });
  const npc = new NpcTransport(fleet);
  const police = new PoliceDispatch(npc);
  npc.police = police;
  const place = district.settlements.find(({ name }) => name === 'Козьмодемьянск');
  npc.displaced.set('witness', { ...place, reports: true, location: place, started: 1000, phase: 'flee', offender: 'suspect' });
  npc.react(5500, 0.1);
  npc.react(5600, 0.1);
  const [received] = police.snapshot();
  assert.equal(received.status, 'received');
  assert.equal(received.area, 'Козьмодемьянск');
  assert.equal(police.snapshot().length, 1);
  assert.equal(police.wantedFor('suspect', 5600).call, received.id);
  police.update(7100, 0.1, []);
  const [outbound] = police.snapshot();
  assert.equal(outbound.status, 'dispatched');
  assert.equal(outbound.station, 'ГИБДД');
  assert.deepEqual(outbound.origin, outbound.unitPosition);
  const unit = fleet.vehicles.get(outbound.unit);
  assert.equal(unit.service.kind, 'police');
  const startGap = Math.hypot(unit.x - place.x, unit.y - place.y);
  assert(startGap > 200);
  for (let now = 7200; now <= 600000; now += 100) {
    police.update(now, 0.1, []);
    assert(clear(unit));
    if (police.snapshot()[0].status === 'arrived') break;
  }
  assert.equal(police.snapshot()[0].status, 'arrived');
  assert(Math.hypot(unit.x - place.x, unit.y - place.y) <= 120);
  police.report('lake', { x: 62500, y: 110000 }, 600000);
  police.update(602000, 0.1, []);
  assert.equal(police.snapshot().find((call) => call.id === 'lake').status, 'unreachable');
  assert(![...fleet.vehicles.values()].some((v) => v.service?.callId === 'lake'));
});

test('level one sends a nearby patrol to northern Kozmodemyansk before the wanted state expires', () => {
  const fleet = new Fleet({ exitClear: ({ x, y }) => !isWater(x, y) && shotBlocked(x, y, 0, 0) === null });
  const npc = new NpcTransport(fleet);
  const square = anchors.find(({ name }) => name === 'Площадь Карла Маркса');
  for (const place of [district.spawn, square]) {
    const police = new PoliceDispatch(npc);
    const suspect = { x: place.x, y: place.y, mode: 'foot', health: 3 };
    const players = new Map([['suspect', suspect]]);
    police.report('witness', place, 1000, 'suspect');
    police.update(2500, 0.1, [suspect]);
    const [outbound] = police.snapshot();
    assert.equal(police.wantedFor('suspect', 2500).level, 1);
    assert.equal(outbound.status, 'dispatched');
    assert.equal(outbound.station, 'Ближайший патруль');
    assert.deepEqual(outbound.origin, outbound.unitPosition);
    const startGap = Math.hypot(outbound.origin.x - place.x, outbound.origin.y - place.y);
    assert(startGap >= 145 && startGap <= 400);

    let reached, now;
    for (now = 2600; now < 80000; now += 100) {
      police.update(now, 0.1, []);
      police.track(players, now);
      [reached] = police.snapshot();
      assert(fleet.exitClear(reached.unitPosition));
      if (reached.status === 'arrived') break;
    }
    assert.equal(reached.status, 'arrived');
    assert.deepEqual(reached.origin, outbound.origin);
    assert(Math.hypot(reached.unitPosition.x - place.x, reached.unitPosition.y - place.y) <= 60);
    assert(police.wantedFor('suspect', now));
    assert.equal(police.officersAround(suspect).length, 1);
    fleet.vehicles.delete(reached.unit);
  }
});

test('a confirmed level three call brings a nearby patrol even with a full regular fleet', () => {
  const clear = ({ x, y }) => !isWater(x, y) && shotBlocked(x, y, 0, 0) === null;
  const fleet = new Fleet({ exitClear: clear });
  const npc = new NpcTransport(fleet);
  const police = new PoliceDispatch(npc);
  const place = district.settlements.find(({ name, kind }) => name === 'Йошкар-Ола' && kind === 'city');
  for (let index = 0; index < 72; index++) fleet.vehicles.set(`occupied:${index}`, { x: 0, y: index });
  police.report('first', place, 1000, 'driver');
  police.report('second', place, 1500, 'driver');
  police.report('third', place, 2000, 'driver');
  police.update(2100, 0.08, [{ ...place, mode: 'foot' }]);
  const [call] = police.snapshot();
  assert.equal(call.status, 'dispatched');
  assert.equal(call.station, 'Ближайший патруль');
  const unit = fleet.vehicles.get(call.unit);
  const startGap = Math.hypot(unit.x - place.x, unit.y - place.y);
  assert(startGap >= 145 && startGap <= 400);
  assert.equal(fleet.vehicles.size, 73);
  for (let now = 2200; now < 65000; now += 100) {
    police.update(now, 0.1, []);
    assert(clear(unit));
    if (police.snapshot()[0].status === 'arrived') break;
  }
  assert.equal(police.snapshot()[0].status, 'arrived');
  assert(Math.hypot(unit.x - place.x, unit.y - place.y) <= 42);

  const driver = { ...place, mode: 'car', health: 3 };
  police.track(new Map([['driver', driver]]), 65000);
  police.update(65100, 0.1, [driver, unit]);
  const [primary, backup] = police.snapshot();
  assert.equal(primary.unit, unit.id);
  assert.equal(backup?.status, 'dispatched');
  assert.notEqual(backup.unit, unit.id);
  assert(clear(backup.origin));
});

function arrivedScene(routes = {}) {
  const fleet = new Fleet({ sites: [], width: 1000, height: 1000 });
  let blocked = false;
  const dispatch = new PoliceDispatch({ fleet, routes }, { wall: () => blocked ? 1 : null });
  const incident = { x: 215, y: 194 };
  const player = { x: 219, y: 194, angle: 0, mode: 'foot', health: 3 };
  dispatch.report('witness', incident, 1000, 'suspect');
  const call = dispatch.calls.get('witness');
  const unit = { id: 'police-test', x: 196, y: 194, angle: 0, speed: 0, type: 'car', service: { callId: call.id } };
  function arrive() {
    fleet.vehicles.set(unit.id, unit);
    Object.assign(call, { status: 'arrived', unit: unit.id, next: 44000 });
  }
  return { fleet, dispatch, incident, player, call, unit, arrive, block: (value) => { blocked = value; } };
}

test('wanted level records confirmed reports and foot arrest requires an arrived cruiser and uninterrupted reach', () => {
  const { dispatch, incident, player, call, arrive, block } = arrivedScene();
  const players = new Map([['suspect', player]]);
  const arrests = [];
  const advance = (from, to) => {
    for (let now = from; now < to; now += 80) dispatch.track(players, now, (id, officer, at) => arrests.push({ id, officer, at }));
  };
  assert.equal(dispatch.wantedFor('suspect', 1000).stage, 'reported');
  assert.equal(dispatch.wantedFor('suspect', 1000).level, 1);
  dispatch.report('witness', incident, 1100, 'suspect');
  assert.equal(dispatch.wantedFor('suspect', 1100).level, 1);
  for (const witness of ['second', 'third', 'third']) dispatch.report(witness, incident, 1200, 'suspect');
  assert.equal(dispatch.wantedFor('suspect', 1400).level, 3);
  assert.equal(dispatch.snapshot().length, 1);
  call.status = 'dispatched';
  advance(1440, 4000);
  assert.equal(dispatch.wantedFor('suspect', 4000).stage, 'responding');
  assert.equal(dispatch.officersAround(player).length, 0);
  assert.equal(arrests.length, 0);

  arrive();
  advance(4000, 5000);
  assert.equal(dispatch.wantedFor('suspect', 5000).stage, 'pursuing');
  const [officer] = dispatch.officersAround(player);
  assert.equal(officer.role, 'police');
  assert(officer.speed > 0);
  Object.assign(player, { x: officer.x + 0.5, y: officer.y });
  advance(5000, 6240);
  assert.equal(dispatch.wantedFor('suspect', 6200).stage, 'detaining');
  block(true);
  advance(6240, 8000);
  assert.equal(dispatch.wantedFor('suspect', 8000).stage, 'searching');
  assert.equal(arrests.length, 0);
  block(false);
  advance(8000, 9700);
  assert.equal(arrests.length, 0, 'losing the suspect resets the detention timer');
  advance(9760, 10320);
  assert.equal(arrests.length, 1);
  assert.equal(arrests[0].id, 'suspect');
  assert.equal(dispatch.wantedFor('suspect', 10300).stage, 'detained');
  assert.equal(dispatch.wantedFor('suspect', 10300).level, 0);
  advance(10320, 14400);
  assert.equal(dispatch.wantedFor('suspect', 14400), null);
});

test('vehicle pursuit starts through the road planner only with verified sight and disconnect stops it', () => {
  const requests = [];
  const { dispatch, player, unit, arrive, block } = arrivedScene({
    path(from, to, settings) {
      requests.push({ x: to.x, y: to.y, settings });
      return [{ x: from.x, y: from.y }, { x: from.x + 7, y: from.y + 3 }, { x: to.x, y: to.y }];
    },
  });
  player.mode = 'car';
  arrive();
  block(true);
  const players = new Map([['suspect', player]]);
  dispatch.track(players, 2000, assert.fail);
  assert.equal(requests.length, 0);
  block(false);
  dispatch.track(players, 2080, assert.fail);
  assert.equal(dispatch.wantedFor('suspect', 2080).stage, 'pursuing');
  assert.deepEqual(requests[0].settings, { type: 'police', goalOnRoad: true, maxDistance: 220 });
  for (let now = 2160; now <= 3000; now += 80) dispatch.update(now, 0.08, []);
  assert(unit.x > 196 && unit.y > 194, 'the cruiser follows the planner waypoint');
  dispatch.track(new Map(), 3080, assert.fail);
  assert.equal(dispatch.wantedFor('suspect', 3080), null);
  assert.equal(unit.speed, 0);
  const x = unit.x;
  dispatch.update(3160, 0.08, []);
  assert.equal(unit.x, x);
});

test('an incapacitated officer cannot finish a detention', () => {
  const { dispatch, player, arrive } = arrivedScene();
  const players = new Map([['suspect', player]]);
  arrive();
  dispatch.track(players, 2000, assert.fail);
  const [officer] = dispatch.officersAround(player);
  Object.assign(player, { x: officer.x + 1, y: officer.y });
  dispatch.track(players, 2080, assert.fail);
  assert.equal(dispatch.wantedFor('suspect', 2080).stage, 'detaining');
  const hit = dispatch.target(player, -1, 0, 10);
  assert.equal(hit.target.id, officer.id);
  assert.equal(dispatch.target(player, -1, 0, 0.5).target, null);
  for (let i = 0; i < 3; i++) dispatch.hit(hit.target, 'suspect', player, 2100 + i * 340);
  assert.equal(dispatch.officersAround(player)[0].phase, 'down');
  assert.equal(dispatch.officersAround(player)[0].health, 0);
  for (let now = 2800; now < 5400; now += 80) dispatch.track(players, now, assert.fail);
  assert.equal(dispatch.wantedFor('suspect', 5400).stage, 'searching');
});

test('five wanted levels schedule bounded reinforcements and replace an incapacitated crew', () => {
  const { dispatch, incident, player, call, arrive } = arrivedScene();
  arrive();
  for (let i = 0; i < 9; i++) dispatch.report(`report-${i}`, incident, 1200, 'suspect');
  const players = new Map([['suspect', player]]);
  dispatch.maxCrews = 12;
  for (let now = 2000; now <= 28000; now += 2100) dispatch.track(players, now);
  assert.equal(dispatch.wantedFor('suspect', 28000).level, 5);
  assert.equal(dispatch.calls.size, 12);
  call.officer.health = 0;
  call.urgentAt = null;
  let requests = 0;
  dispatch.dispatch = () => 'unreachable';
  dispatch.patrol = (entry) => {
    if (entry === call) requests++;
    return false;
  };
  dispatch.update(28100, 0.08, []);
  dispatch.update(32300, 0.08, []);
  assert.equal(requests, 1);
});

test('high-level cruiser attacks respect walls and ram the targeted shared vehicle', () => {
  const { fleet, dispatch, incident, player, call, unit, arrive, block } = arrivedScene({
    path: (from, to) => [{ x: from.x, y: from.y }, { x: to.x, y: to.y }],
  });
  arrive();
  for (let i = 0; i < 3; i++) dispatch.report(`report-${i}`, incident, 1200, 'suspect');
  const target = { id: 'getaway', x: unit.x + 4.08, y: unit.y };
  Object.assign(player, target, { mode: 'car', vehicleId: target.id });
  fleet.byDriver.set('suspect', target);
  const players = new Map([['suspect', player]]);
  let shots = 0, rams = 0;
  dispatch.onAttack = () => shots++;
  dispatch.dispatch = () => 'unreachable';
  dispatch.onRam = (id, struck) => { assert.equal(struck, target); rams++; };
  block(true);
  dispatch.track(players, 2000);
  assert.equal(shots, 0);
  assert.equal(call.pursuit, undefined);
  block(false);
  dispatch.track(players, 2080);
  assert.equal(shots, 1);
  unit.speed = 7;
  dispatch.update(2160, 0.08, [target]);
  assert.equal(rams, 1);
  dispatch.track(players, 2240);
  assert.equal(shots, 1);
});

test('police takeover preserves an independent anomalous car in two fleet snapshots', () => {
  const fleet = new Fleet({ sites: [], exitClear: () => true });
  const npc = new NpcTransport(fleet);
  const dispatch = npc.police = new PoliceDispatch(npc);
  const point = district.spawn;
  const car = npc.spawnUnit('car', point, 1000, 'Патруль', { model: 'vesta' });
  car.service = { kind: 'police', callId: 'old-case' };
  const player = { ...point, mode: 'foot', health: 3 };
  assert.equal(npc.stage(car, 'first', 'take', player, 1100), 'pending');
  assert.equal(npc.stage(car, 'second', 'race', player, 1101), 'unavailable');
  fleet.replies.set('first', { id: 'take', status: 'pending' });
  npc.resolve(1800, new Map([['first', player]]));
  assert.equal(fleet.drivenBy('first'), car);
  assert.equal(car.service, undefined);
  for (const id of ['first', 'second']) assert.equal(fleet.snapshot(id, player).vehicles.find(({ id }) => id === car.id).anomalous, true);
  assert.equal(dispatch.wantedFor('first', 1800).level, 1);
});
test('reinforcement drives to an interception point, blocks briefly and resumes pursuit',()=>{
  const fleet={vehicles:new Map(),inWorld:()=>true,exitClear:()=>true};
  const police=new PoliceDispatch({fleet,routes:{roadPoint:p=>p,path:(a,b)=>[a,b]}});
  const suspect={mode:'car',angle:0,x:10,y:0,health:3};
  const block=police.interception(suspect);
  assert.equal(block.x,185);
  const call={id:'test',block,unit:'u',status:'arrived'};
  const v={x:185,y:0,angle:0,speed:0,service:{callId:'test'}};
  fleet.vehicles.set('u',v);
  for(let i=0;i<12;i++) police.trackUnit(call,{level:3},suspect,1000+i*100,.1);
  assert(Math.abs(v.angle-Math.PI/2)<.01);
  police.follow=()=>true;
  assert.equal(police.trackUnit(call,{level:3},suspect,24000,.1),'pursuing');
  assert(!call.block);
});
