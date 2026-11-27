'use strict';

const { performance } = require('node:perf_hooks');
const { shotBlocked } = require('../building-geometry.cjs');
const Fleet = require('../fleet.cjs');
const NpcTransport = require('../npc-transport.cjs');
const PoliceDispatch = require('../police-dispatch.cjs');
const Survival = require('../survival.cjs');
const TransportServices = require('../transport-services.cjs');
const { district, isWater } = require('../world-geography.cjs');

// The simulation runs in-process with fixed weather, room seeds and traffic choices.
let randomState = 20461251;
Math.random = () => {
  randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
  return randomState / 0x100000000;
};

const towns = ['Козьмодемьянск', 'Йошкар-Ола', 'Волжск', 'Звенигово', 'Сернур', 'Медведево']
  .map((name) => district.settlements.find((settlement) => settlement.name === name));
const rooms = towns.slice(0, 4).map((town, index) => ({ town, code: String(10000000 + index), seed: 1234 + index }));
const weather = { weather: { temperature: 5, windSpeed: 3 } };
const step = 33;
const warmup = 30;
const frames = 180;
let now = Date.UTC(2026, 10, 27, 11);

const save = { load: (_, createRoom) => new Map(rooms.map(({ code, seed }) => [
  code, createRoom({ code, publicRoom: false, region: 'kozmo', level: 'normal', seed, started: now }, now),
])) };
const survival = new Survival(() => weather, { save });
const fleet = new Fleet({ exitClear: (point) =>
  !isWater(point.x, point.y) && shotBlocked(point.x, point.y, 0, 0) === null });
const npc = new NpcTransport(fleet);
fleet.npc = npc;
const services = new TransportServices(npc);
npc.services = services;
const police = new PoliceDispatch(npc);
npc.police = police;

const overworld = new Map();
for (let i = 0; i < 12; i++) {
  const { x, y } = towns[i % towns.length];
  overworld.set('road-' + i, { x: x + (i < 6 ? 35 : 105), y: y + 40, angle: 0, health: 3,
    mode: i % 3 ? 'car' : 'foot', model: 'vaz', color: '#aa9977' });
}

const survivors = [];
for (const { town, code } of rooms) {
  for (let i = 0; i < 6; i++) {
    const id = code + '-' + i;
    const angle = i * Math.PI / 3;
    const spawn = { x: town.x + Math.cos(angle) * 29, y: town.y + Math.sin(angle) * 29 };
    const view = survival.sync(id, { survivalCommand: { id: 'join', action: 'join', code, spawn } }, now, true);
    if (!view) throw new Error('Failed to join room ' + code);
    survivors.push({ id, layout: view.layout });
  }
}

const simulation = [];
const snapshots = [];
const traffic = [];
let peakZombies = 0;
let serializedBytes = 0;
for (let frame = 0; frame < frames; frame++) {
  now += step;
  const initial = performance.now();
  survival.tick(now);
  if (frame >= warmup) simulation.push(performance.now() - initial);

  if (!(frame % 3)) {
    const initial = performance.now();
    fleet.tick(overworld, now);
    npc.update(overworld, now);
    if (frame >= warmup) traffic.push(performance.now() - initial);
  }

  const initialSnapshot = performance.now();
  for (const [index, member] of survivors.entries()) {
    const angle = (Math.floor(frame / 27) + index % 6) * Math.PI / 2;
    const view = survival.sync(member.id, { survivalLayout: member.layout,
      survivalMove: { x: Math.cos(angle), y: Math.sin(angle), angle } }, now, true);
    member.layout = view.layout;
    serializedBytes += Buffer.byteLength(JSON.stringify(view));
  }
  for (const [id, player] of overworld) {
    player.x += 0.25;
    const view = { ...fleet.snapshot(id, player), services: services.snapshot(id, player) };
    serializedBytes += Buffer.byteLength(JSON.stringify(view));
  }
  if (frame >= warmup) snapshots.push(performance.now() - initialSnapshot);
  const zombies = [...survival.rooms.values()].reduce((count, room) => count + room.zombies.length, 0);
  peakZombies = Math.max(peakZombies, zombies);
}

function summarize(sample) {
  sample.sort((a, b) => a - b);
  const percentile = (p) => Number(sample[Math.ceil(p * sample.length) - 1].toFixed(3));
  return { median: percentile(0.5), p95: percentile(0.95), max: percentile(1) };
}

console.log(JSON.stringify({ node: process.version, rooms: rooms.length, survivalClients: survivors.length,
  freeRoamClients: overworld.size, peakZombies, measuredFrames: frames - warmup,
  simulationMs: summarize(simulation), snapshotBatchMs: summarize(snapshots), trafficMs: summarize(traffic),
  serializedBytes,
}, null, 2));
