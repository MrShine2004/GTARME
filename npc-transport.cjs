'use strict';

const { randomUUID } = require('node:crypto');
const RoadTraffic = require('./dist/traffic.js');
const cars = require('./dist/car-models.js');
const { boardingRange, exitPositions } = require('./dist/vehicle-seats.js');
const { district } = require('./world-geography.cjs');

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const specialty = new Set(['bicycle', 'mountainbike', 'scooter', 'motorcycle', 'tractor', 'van', 'jetski', 'motorboat', 'kayak']);
const cellSize = 300;

function createRoadTraffic(fleet, attach, detach, canKeep) {
  const segments = [];
  const cells = new Map();
  for (const source of district.roads) {
    const road = { ...source, width: source.width || (source.name ? 7 : 4.5), paving: RoadTraffic.pavement(source) };
    for (let i = 1; i < road.points.length; i++) {
      const [x, y] = road.points[i - 1];
      const [endX, endY] = road.points[i];
      const length = Math.hypot(endX - x, endY - y);
      if (length < 0.02) continue;
      const segment = { x, y, endX, endY, dx: endX - x, dy: endY - y, length, road };
      segments.push(segment);
      for (let cx = Math.floor(Math.min(x, endX) / cellSize); cx <= Math.floor(Math.max(x, endX) / cellSize); cx++) {
        for (let cy = Math.floor(Math.min(y, endY) / cellSize); cy <= Math.floor(Math.max(y, endY) / cellSize); cy++) {
          const key = `${cx}:${cy}`;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(segment);
        }
      }
    }
  }
  function nearby({ left, top, right, bottom }) {
    const result = new Set();
    for (let x = Math.floor(left / cellSize); x <= Math.floor(right / cellSize); x++) {
      for (let y = Math.floor(top / cellSize); y <= Math.floor(bottom / cellSize); y++) {
        for (const segment of cells.get(`${x}:${y}`) || []) result.add(segment);
      }
    }
    return result;
  }
  return RoadTraffic.create(segments, nearby, (x, y) => fleet.exitClear({ x, y }), {
    cars, spawnMin: 30, spawnMax: 195, onSpawn: attach, onRemove: detach, preserve: canKeep,
  });
}

class NpcTransport {
  constructor(fleet) {
    this.fleet = fleet;
    this.attempts = new Map();
    this.displaced = new Map();
    this.previous = 0;
    this.cursor = 0;
    this.nextSpecialty = 0;
    this.road = createRoadTraffic(fleet, (vehicle) => this.addTraffic(vehicle), (vehicle) => {
      if (vehicle.npcDriver) fleet.vehicles.delete(vehicle.id);
    }, (vehicle) => this.attempts.has(vehicle.id) || Object.keys(vehicle.passengers).length > 0);
  }

  attach(vehicle) {
    vehicle.npcDriver = `npc-${randomUUID()}`;
    vehicle.driver = vehicle.npcDriver;
    vehicle.locked = true;
  }

  addTraffic(vehicle) {
    if (this.fleet.vehicles.size >= 72) return false;
    if ([...this.fleet.vehicles.values()].some((other) => distance(vehicle, other) < 10)) return false;
    Object.assign(vehicle, { id: randomUUID(), type: 'car', siteName: 'Дорожный трафик', altitude: 0,
      passengers: {}, parkedAt: this.previous, drivenAt: 0, traffic: true });
    this.attach(vehicle);
    this.fleet.vehicles.set(vehicle.id, vehicle);
    return true;
  }

  stage(vehicle, id, commandId, player, now) {
    if (!vehicle.npcDriver || vehicle.driver !== vehicle.npcDriver || this.attempts.has(vehicle.id) ||
        vehicle.speed > 5 || !this.nearSeat(player, vehicle)) return 'unavailable';
    const defensive = vehicle.type === 'tractor' || vehicle.type === 'van' || vehicle.type === 'motorboat';
    if (defensive && (vehicle.npcResistance?.id !== id || vehicle.npcResistance.until < now)) {
      vehicle.npcResistance = { id, until: now + 8500 };
      return 'resisted';
    }
    this.attempts.set(vehicle.id, { id, commandId, next: now + (defensive ? 1050 : 550), expires: now + 4200 });
    vehicle.brakingForNpcExit = true;
    return 'pending';
  }

  nearSeat(player, vehicle) {
    return player?.mode === 'foot' && player.health > 0 &&
      distance(player, vehicle) <= boardingRange(vehicle);
  }

  resolve(now, players) {
    for (const [key, job] of this.attempts) {
      const vehicle = this.fleet.vehicles.get(key);
      const player = players.get(job.id);
      const reply = this.fleet.replies.get(job.id);
      const exit = vehicle && exitPositions(vehicle).find((point) => this.fleet.exitClear(point));
      const eligible = vehicle?.npcDriver && exit && this.nearSeat(player, vehicle) && reply?.id === job.commandId &&
        !this.fleet.drivenBy(job.id) && !this.fleet.byPassenger.has(job.id);
      if (eligible && now < job.expires && (now < job.next || vehicle.speed > 0.65)) continue;
      this.attempts.delete(key);
      if (vehicle) delete vehicle.brakingForNpcExit;
      if (reply?.id !== job.commandId) continue;
      reply.status = 'unavailable';
      if (!eligible || now >= job.expires) continue;
      const driver = vehicle.npcDriver;
      const angle = Math.atan2(exit.y - vehicle.y, exit.x - vehicle.x);
      const reports = vehicle.type === 'van' || vehicle.type === 'tractor' || vehicle.type === 'motorboat' ||
        (vehicle.type === 'car' && vehicle.model !== 'vaz2107');
      if (this.displaced.size >= 48) this.displaced.delete(this.displaced.keys().next().value);
      this.displaced.set(driver, { id: driver, ...exit, angle, vehicleId: vehicle.id, phase: 'protest',
        reports, started: now, offender: job.id });
      delete vehicle.npcDriver;
      delete vehicle.npcResistance;
      vehicle.traffic = false;
      this.road.remove(vehicle);
      for (const key of ['segment', 'forward', 'progress', 'style']) delete vehicle[key];
      Object.assign(vehicle, { locked: false, speed: 0, driver: job.id, drivenAt: now });
      this.fleet.byDriver.set(job.id, vehicle);
      reply.status = 'claimed';
    }
  }

  react(now, dt) {
    for (const [id, npc] of this.displaced) {
      const age = now - npc.started;
      if (age > 21000) {
        this.displaced.delete(id);
        continue;
      }
      npc.phase = age < 800 ? 'protest' : npc.reports && age > 4400 ? 'reported' : 'flee';
      if (npc.phase !== 'flee') continue;
      for (const offset of [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2]) {
        const angle = npc.angle + offset;
        const next = { x: npc.x + Math.cos(angle) * 2.4 * dt, y: npc.y + Math.sin(angle) * 2.4 * dt, angle };
        if (!this.fleet.inWorld(next) || !this.fleet.exitClear(next)) continue;
        Object.assign(npc, next);
        break;
      }
    }
  }

  update(players, now) {
    const dt = this.previous ? Math.min(0.2, (now - this.previous) / 1000) : 0.08;
    this.previous = now;
    const everyone = [...players].map(([id, player]) => this.fleet.present(id, player)).filter((player) => this.fleet.inWorld(player));
    const viewers = everyone.filter((player) => player.health > 0 && (player.altitude || 0) < 20);
    const obstacles = [...viewers.filter((player) => player.mode !== 'passenger'), ...this.fleet.vehicles.values()]
      .filter((vehicle) => !vehicle.traffic);
    this.road.update(dt, viewers[this.cursor++ % viewers.length], null, null, viewers, obstacles);
    this.resolve(now, players);
    this.react(now, dt);
    if (now < this.nextSpecialty) return;
    this.nextSpecialty = now + 1000;
    const attendants = [...this.fleet.vehicles.values()].filter((vehicle) => vehicle.npcDriver && !vehicle.traffic);
    for (const vehicle of attendants) {
      if (!this.attempts.has(vehicle.id) && !viewers.some((player) => distance(player, vehicle) < 480)) {
        vehicle.npcDriver = null;
        delete vehicle.npcResistance;
        vehicle.driver = null;
        vehicle.locked = false;
      }
    }
    if (attendants.length >= 12) return;
    const candidate = [...this.fleet.vehicles.values()].find((vehicle) => !vehicle.driver && !vehicle.drivenAt &&
      specialty.has(vehicle.type) && now - vehicle.parkedAt > 4500 && !Object.keys(vehicle.passengers).length &&
      viewers.some((player) => distance(player, vehicle) < 175) &&
      !attendants.some((npc) => npc.type === vehicle.type && distance(npc, vehicle) < 400));
    if (candidate) this.attach(candidate);
  }

  snapshot(player) {
    return [...this.displaced.values()].filter((npc) => distance(npc, player) <= 180)
      .map(({ started, reports, offender, ...npc }) => npc);
  }
}

module.exports = NpcTransport;
