'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { footstep, updateZombies } = require('../survival-ai.cjs');
const { drySegment, migrations } = require('../survival-population.cjs');

function makeRoom({ dry = () => true, wall = () => null } = {}) {
  return {
    area: { dry, wall, byBuilding: new Map(), corridors: [] },
    zombies: [{ id: 1, x: 0, y: 0, angle: 0, health: 2, inside: null }],
    visibility: 1,
    closed: new Set(),
  };
}

function controls({ wall = false, move = false } = {}) {
  const calls = [];
  return {
    calls,
    sees: () => !wall,
    visible: () => !wall,
    approachDoor: () => assert.fail('outdoors only'),
    attack: () => assert.fail('separated actors'),
    direct(z, target, dt) {
      calls.push({ x: target.x, y: target.y, dt });
      if (!move) return;
      const dx = target.x - z.x, dy = target.y - z.y;
      const length = Math.hypot(dx, dy);
      const t = Math.min(dt / length, 1);
      z.x += dx * t;
      z.y += dy * t;
    },
  };
}

test('four gaits have distinct hearing distances, and quiet movement behind the infected goes unnoticed', () => {
  const volumes = ['crouch', 'slow', 'walk', 'run'].map((gait) => footstep({ gait }));
  assert(volumes.every((volume, i) => i === 0 || volume > volumes[i - 1]));
  const room = makeRoom();
  const z = room.zombies[0];
  const player = { x: -7, y: 0, gait: 'crouch', inside: null, moving: true, health: 3 };
  const hooks = controls();
  updateZombies(room, [player], [{ ...player, range: footstep(player) }], 100, 0.08, hooks);
  assert(!z.pursuing);
  assert(!z.trail);
  player.gait = 'run';
  updateZombies(room, [player], [{ ...player, range: footstep(player) }], 400, 0.08, hooks);
  assert(!z.pursuing);
  assert.equal(z.trail.x, -7);
  player.x = -11;
  updateZombies(room, [player], [], 700, 0.08, hooks);
  assert.equal(z.trail.x, -7, 'the infected investigates the sound where it was heard');
});

test('facing, darkness, stance and walls independently reduce detection', () => {
  const player = { x: 21, y: 0, gait: 'walk', inside: null, moving: true, health: 3 };
  const room = makeRoom();
  updateZombies(room, [player], [], 0, 0.08, controls());
  assert.equal(room.zombies[0].pursuing, player);
  for (const variant of ['wall', 'dark', 'crouch', 'side']) {
    const hidden = makeRoom();
    if (variant === 'dark') hidden.visibility = 0.5;
    if (variant === 'side') hidden.zombies[0].angle = Math.PI / 2;
    updateZombies(hidden, [{ ...player, gait: variant === 'crouch' ? 'crouch' : 'walk' }],
      [], 0, 0.08, controls({ wall: variant === 'wall' }));
    assert.equal(hidden.zombies[0].pursuing, null, variant);
  }
});

test('walls muffle running and forgotten targets become local wandering again', () => {
  const room = makeRoom();
  const z = room.zombies[0];
  const player = { x: 7, y: 0, gait: 'run', inside: null, moving: true, health: 3 };
  const hooks = controls({ wall: true });
  updateZombies(room, [player], [{ ...player, range: footstep(player) }], 100, 0.08, hooks);
  assert(!z.trail);
  updateZombies(room, [player], [{ ...player, range: 40 }], 400, 0.08, hooks);
  assert.equal(z.trail.x, 7);
  player.x = 70;
  const move = controls({ move: true });
  z.resident = true;
  z.home = { x: 0, y: 0, inside: null };
  for (let now = 4800; now < 60000; now += 100) updateZombies(room, [player], [], now, 0.1, move);
  assert(move.calls.length > 0);
  assert(move.calls.every((p) => Math.hypot(p.x, p.y) <= 16.01));
  assert(Math.hypot(z.x, z.y) > 0.2);
});

test('independent stalkers spawn off road and hordes have checked rural alternatives', () => {
  const room = makeRoom({ dry: (x, y) => Math.abs(x) < 200 && Math.abs(y) < 100 && !(x > -146 && x < -130 && y > 16) });
  room.zombies = [];
  room.area.corridors = [Array.from({ length: 53 }, (_, i) => ({ x: -156 + i * 6, y: 0 }))];
  Object.assign(room, { seed: 0, serial: 0, level: 'normal', nextHorde: 0, nextWanderer: 0 });
  migrations(room, [{ x: 0, y: 0 }], 0);
  const wanderer = room.zombies.find((z) => z.migration === 'wanderer');
  assert(wanderer);
  assert.equal(wanderer.route, undefined);
  assert(Math.abs(wanderer.y) >= 7);
  assert(Math.hypot(wanderer.x, wanderer.y) > 88);
  const horde = room.zombies.filter((z) => z.migration === 'horde');
  assert(horde.length > 1);
  for (const z of horde) {
    assert(z.route.some((point) => Math.abs(point.y) >= 16));
    assert(z.route.every((point, i) => !i || drySegment(room.area, z.route[i - 1], point)));
    assert(Math.hypot(z.x, z.y) > 88);
  }
});
