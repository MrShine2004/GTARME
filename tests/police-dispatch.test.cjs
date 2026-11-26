'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Fleet = require('../fleet.cjs');
const NpcTransport = require('../npc-transport.cjs');
const PoliceDispatch = require('../police-dispatch.cjs');
const { district, isWater } = require('../world-geography.cjs');
const { shotBlocked } = require('../building-geometry.cjs');

test('an NPC report dispatches a police unit from a mapped station and it reaches the incident by road', () => {
  const clear = ({ x, y }) => !isWater(x, y) && shotBlocked(x, y, 0, 0) === null;
  const fleet = new Fleet({ exitClear: clear });
  const npc = new NpcTransport(fleet);
  const police = new PoliceDispatch(npc);
  npc.police = police;
  const place = district.spawn;
  npc.displaced.set('witness', { ...place, reports: true, location: place, started: 1000, phase: 'flee' });
  npc.react(5500, 0.1);
  npc.react(5600, 0.1);
  const [received] = police.snapshot();
  assert.equal(received.status, 'received');
  assert.equal(received.area, 'Козьмодемьянск');
  assert.equal(police.snapshot().length, 1);
  police.update(7100, 0.1, []);
  const [outbound] = police.snapshot();
  assert.equal(outbound.status, 'dispatched');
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
