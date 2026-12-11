'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { isWater } = require('../world-geography.cjs');
const { drySegment } = require('../survival-population.cjs');
const { arenaFor, createState, startMatch, advance, view } = require('../battle-rules.cjs');

const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('arena selection uses different real districts, clear spawns and nested walkable zones', () => {
  for (const [random, region] of [[0.01, 'kozmo'], [0.34, 'yoshkar'], [0.68, 'yelasy']]) {
    const small = arenaFor(2, () => random);
    const full = arenaFor(12, () => random);
    assert.equal(small.region, region);
    assert.equal(full.region, region);
    assert(full.initial.radius > small.initial.radius);
    assert(full.phases[0].moveMs > small.phases[0].moveMs);
    assert.equal(full.spawns.length, 12);
    for (const [index, point] of full.spawns.entries()) {
      assert(gap(full.initial, point) < full.initial.radius);
      assert(!isWater(point.x, point.y) && full.area.dry(point.x, point.y));
      assert(full.spawns.slice(0, index).every((other) => gap(other, point) >= 32));
    }
    let last = full.initial;
    for (const { zone, waitMs, moveMs } of full.phases) {
      assert(zone.radius > 0 && zone.radius < last.radius);
      assert(gap(zone, last) + zone.radius <= last.radius + 1e-8);
      assert(!isWater(zone.x, zone.y) && full.area.dry(zone.x, zone.y));
      assert(drySegment(full.area, last, zone), 'phase centers remain connected within the prior circle');
      assert(waitMs > 0 && moveMs > 0);
      last = zone;
    }
  }
  assert.equal(arenaFor(1), null);
  assert.equal(arenaFor(13), null);
});

function setup(format = 'solo') {
  const players = new Map([
    ['a', { x: 0, y: 0, health: 3 }],
    ['b', { x: 2, y: 0, health: 3 }],
    ['c', { x: 3, y: 0, health: 3 }],
  ]);
  const state = createState(format, 'a', 20, false);
  const arena = { label: 'Arena', initial: { x: 0, y: 0, radius: 100 }, phases: [
    { zone: { x: 20, y: 0, radius: 60 }, waitMs: 5000, moveMs: 4000, damage: 0.2 },
    { zone: { x: 25, y: 0, radius: 25 }, waitMs: 3000, moveMs: 4000, damage: 0.5 },
  ] };
  return { players, state, arena };
}

test('a custom first circle contains every precise map mark or refuses to start', () => {
  const { players, state } = setup();
  const preset = arenaFor(3, () => 0, 'kozmo');
  const { x, y } = preset.initial;
  state.marks = [{ x: x - 120, y: y - 20 }, { x: x + 115, y: y + 20 }];
  for (const id of players.keys()) state.ready.add(id);
  const arena = startMatch(state, players, 100, () => 0.35);
  assert(arena);
  for (const point of state.marks) assert(gap(point, arena.initial) < arena.initial.radius);
  assert.deepEqual(state.current, arena.initial);
  assert(arena.spawns.every((point) => arena.area.dry(point.x, point.y)));

  const impossible = setup();
  impossible.state.marks = [{ x, y }, { x: x + 1000, y }];
  for (const id of impossible.players.keys()) impossible.state.ready.add(id);
  assert.equal(startMatch(impossible.state, impossible.players, 100), null);
  assert.equal(impossible.state.phase, 'lobby');
});

test('a marked arena in Paris uses the local world instead of the Volga presets', () => {
  const { district } = require('../world-geography.cjs');
  const paris = district.locations.regions.find(place => place.id === 'paris');
  const { players, state } = setup();
  state.marks = [{ x: paris.x, y: paris.y }];
  for (const id of players.keys()) state.ready.add(id);
  const arena = startMatch(state, players, 100, () => 0.35);
  assert(arena);
  assert(district.locations.locate(arena.initial.x, arena.initial.y) === paris);
  assert(arena.spawns.every(({ x, y }) => district.locations.locate(x, y) === paris && arena.area.dry(x, y)));
});

test('ready check, team assignment and lobby DTO do not disclose player coordinates', () => {
  const { players, state, arena } = setup('duo');
  state.ready.add('a');
  assert.equal(startMatch(state, players, 100, Math.random, () => arena), null);
  assert.equal(state.phase, 'lobby');
  state.ready.add('b');
  state.ready.add('c');
  assert.equal(startMatch(state, players, 100, Math.random, () => arena), arena);
  assert.equal(state.phase, 'active');
  assert.deepEqual([...state.teams], [['a', 1], ['b', 1], ['c', 2]]);
  const snapshot = view(state, players, 'b', 100);
  assert.equal(snapshot.yourTeam, 1);
  assert.equal(snapshot.remainingMs, 5000);
  assert.deepEqual(snapshot.participants[0], { id: 'a', ready: true, team: 1, alive: true });
});

test('any lobby format supports a two-player duel with players on opposing teams', () => {
  for (const format of ['solo', 'duo', 'squad']) {
    const { players, state, arena } = setup(format);
    players.delete('c');
    for (const id of players.keys()) state.ready.add(id);
    assert.equal(startMatch(state, players, 100, Math.random, () => arena), arena);
    assert.deepEqual([...state.teams], [['a', 1], ['b', 2]]);
  }
});

test('solo practice stays active until the time runs out or the player dies', () => {
  for (const dead of [false, true]) {
    const { players, state, arena } = setup();
    players.delete('b');
    players.delete('c');
    state.publicRoom = true;
    state.ready.add('a');
    assert.equal(startMatch(state, players, 100, Math.random, () => arena), null);
    assert.equal(startMatch(state, players, 100, Math.random, (count) => {
      assert.equal(count, 2);
      return arena;
    }, true), arena);
    assert.equal(state.publicRoom, false);
    players.get('a').x = 25;
    advance(state, players, 120_099);
    assert.equal(state.phase, 'active');
    assert.equal(view(state, players, 'a', 120_099).practiceRemainingMs, 1);
    if (dead) players.get('a').health = 0;
    advance(state, players, dead ? 120_099 : 120_100);
    assert.equal(state.phase, 'finished');
    assert.deepEqual(state.winner, dead ? null : { team: 1, ids: ['a'] });
  }
});

test('zone wait, movement and damage use server times and the last surviving team wins', () => {
  const { players, state, arena } = setup('duo');
  for (const id of players.keys()) state.ready.add(id);
  startMatch(state, players, 100, Math.random, () => arena);
  const wrongSide = players.get('c');
  wrongSide.x = -78;
  advance(state, players, 5000);
  assert.equal(state.stage, 'waiting');
  assert.deepEqual(state.current, arena.initial);
  assert.equal(wrongSide.health, 3);
  const damage = [];
  advance(state, players, 7100, { damage: (player, amount) => damage.push([player, amount]) });
  assert.equal(state.stage, 'shrinking');
  assert.deepEqual(state.current, { x: 10, y: 0, radius: 80 });
  assert.equal(damage.length, 1);
  assert.equal(damage[0][0], wrongSide);
  assert(damage[0][1] > 0);
  assert.equal(view(state, players, 'a', 7100).remainingMs, 2000);
  wrongSide.health = 0.1;
  advance(state, players, 9100);
  assert.equal(wrongSide.health, 0);
  assert.equal(state.phase, 'finished');
  assert.deepEqual(state.winner, { team: 1, ids: ['a', 'b'] });
  assert.equal(view(state, players, 'c', 9200).participants.at(-1).alive, false);
});
