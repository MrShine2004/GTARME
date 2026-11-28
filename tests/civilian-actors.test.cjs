'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const CivilianActors = require('../civilian-actors.cjs');
const { createRoadRoutes } = require('../road-routes.cjs');
const { shotBlocked, buildingAt } = require('../building-geometry.cjs');
const { district, isWater } = require('../world-geography.cjs');

const segment = (x, y, length, kind = 'residential') => ({ x, y, dx: length, dy: 0, length, road: { kind, width: 6 } });
const streets = [segment(14, 104, 170), segment(15, 129, 150, 'service'), segment(20, 152, 130, 'footway')];

test('roadside routes walk the real world without crossing walls or water', () => {
  const clear = (x, y) => !isWater(x, y) && !buildingAt(x, y);
  const service = new CivilianActors({ routes: createRoadRoutes(({ x, y }) => clear(x, y)), clear, wall: shotBlocked });
  const places = district.settlements.filter(({ name, kind }) =>
    name === 'Козьмодемьянск' && kind === 'town' || name === 'Йошкар-Ола' && kind === 'city');
  const players = new Map(places.map((place) => [place.name, { ...place, mode: 'foot', health: 3 }]));
  for (let now = 1000; now < 8000; now += 80) service.update(players, now);
  for (const place of places) {
    const actors = service.around(place);
    assert(actors.length >= 2, place.name);
    assert(actors.every(({ x, y }) => clear(x, y)));
    assert(actors.some(({ speed }) => speed > 0.1), place.name);
    assert(actors.every((actor) => !Object.hasOwn(actor, 'run')));
  }
  assert(service.actors.size <= 48);
  for (let now = 8000; now < 34500; now += 160) service.update(new Map(), now);
  assert.equal(service.actors.size, 0);
});

test('civilians flee, report once and share health while security counter-tags only with a clear view', () => {
  let obstructed = false;
  const calls = [], counters = [];
  const service = new CivilianActors({ routes: { nearby: () => streets }, clear: () => true,
    wall: () => obstructed ? 2 : null, onReport: (...report) => calls.push(report), onCounterTag: (...counter) => counters.push(counter) });
  const player = { x: 105, y: 110, mode: 'foot', health: 3 };
  const players = new Map([['offender', player]]);
  for (let now = 1000; now < 5000; now += 80) service.update(players, now);
  const guard = [...service.actors.values()].find(({ role }) => role === 'security');
  const worker = [...service.actors.values()].find(({ role }) => role === 'worker');
  assert(guard && worker, 'route seeds produce both roles');
  const angle = Math.atan2(worker.y - player.y, worker.x - player.x);
  const hit = service.target(player, Math.cos(angle), Math.sin(angle), 30);
  assert.equal(hit.target, worker);
  assert.equal(service.target(player, Math.cos(angle), Math.sin(angle), 2).target, null, 'a nearer wall caps the hit ray');

  assert(service.hit(worker, 'offender', player, 5000));
  service.witness('offender', player, 5000, worker);
  assert.equal(service.around(player).find(({ id }) => id === worker.id).phase, 'fleeing');
  assert.equal(service.around(player).find(({ id }) => id === worker.id).health, 1);
  assert.equal(guard.phase, 'guard');
  obstructed = true;
  service.update(players, 6200);
  assert.equal(counters.length, 0);
  obstructed = false;
  service.update(players, 6500);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][3], 'offender');
  assert.equal(counters.length, 1);
  assert.equal(counters[0][1], 'offender');
  service.witness('offender', player, 6500);
  assert(service.hit(worker, 'offender', player, 6500));
  assert.equal(worker.phase, 'down');
  service.update(players, 7200);
  assert.equal(counters.length, 1, 'counter-tag cooldown');
  service.update(players, 8200);
  assert.equal(calls.length, 1, 'one report per nearby incident');
  assert.equal(worker.health, 0);
});
