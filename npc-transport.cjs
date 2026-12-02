'use strict';

const { randomUUID } = require('node:crypto');
const RoadTraffic = require('./dist/traffic.js');
const cars = require('./dist/car-models.js');
const { boardingRange, exitPositions } = require('./dist/vehicle-seats.js');
const { isWater } = require('./world-geography.cjs');
const { createRoadRoutes, distance } = require('./road-routes.cjs');
const { advance, trip, reverse } = require('./route-motion.cjs');
const { nearestActor } = require('./actor-targeting.cjs');
const { shotBlocked } = require('./building-geometry.cjs');

const specialty = new Set(['bicycle', 'mountainbike', 'scooter', 'motorcycle', 'tractor', 'van', 'jetski', 'motorboat', 'kayak']);
const cruise = { bicycle: 4, mountainbike: 4.2, scooter: 6, motorcycle: 7, van: 8, tractor: 4.5, jetski: 6, motorboat: 6, kayak: 2.2 };

class NpcTransport {
  constructor(fleet) {
    this.fleet = fleet;
    this.attempts = new Map();
    this.displaced = new Map();
    this.previous = 0;
    this.cursor = 0;
    this.nextSpecialty = 0;
    this.routes = createRoadRoutes(fleet.exitClear);
    this.outings = new Map();
    this.outingRetry = new WeakMap();
    this.road = RoadTraffic.create(this.routes.segments, this.routes.nearby, (x, y) => fleet.exitClear({ x, y }), {
      cars, spawnMin: 30, spawnMax: 195, onSpawn: (vehicle) => this.addTraffic(vehicle),
      onRemove: (vehicle) => { if (vehicle.npcDriver) fleet.vehicles.delete(vehicle.id); },
      preserve: (vehicle) => this.attempts.has(vehicle.id) || Object.keys(vehicle.passengers).length > 0,
    });
  }

  attach(vehicle) {
    vehicle.npcDriver = `npc-${randomUUID()}`;
    vehicle.npcHealth = 3;
    vehicle.driver = vehicle.npcDriver;
    vehicle.locked = true;
  }

  spawnUnit(type, point, now, name, details = {}) {
    const vehicle = { id: randomUUID(), type, x: point.x, y: point.y, angle: point.angle || 0, speed: 0,
      passengers: {}, altitude: 0, parkedAt: now, drivenAt: 0, siteName: name, ...details };
    this.attach(vehicle);
    this.fleet.vehicles.set(vehicle.id, vehicle);
    return vehicle;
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

  outing(vehicle, now) {
    const start = { x: vehicle.x, y: vehicle.y };
    const water = Number.isFinite(vehicle.shoreX);
    let points;
    if (water) {
      const cos = Math.cos(vehicle.angle), sin = Math.sin(vehicle.angle);
      const halfHull = vehicle.type === 'motorboat' ? 2.7 : 2;
      const clearWater = (x, y, dx, dy, margin) => [0, -margin, margin].every((side) => isWater(x - dy * side, y + dx * side));
      if (vehicle.type === 'motorboat') {
        const launches = this.fleet.sitesByType.get(vehicle.type).filter((site) => {
          const length = distance(start, site);
          return length >= 120 && length <= 1600;
        }).sort((a, b) => distance(start, a) - distance(start, b));
        for (const launch of launches.slice(0, 5)) {
          const length = distance(start, launch);
          const dx = (launch.x - start.x) / length, dy = (launch.y - start.y) / length;
          if (dx * cos + dy * sin < 0 || !clearWater(launch.x, launch.y, dx, dy, 1.3)) continue;
          let along = 0;
          for (; along < length; along += 2) {
            const x = start.x + along * dx, y = start.y + along * dy;
            if (!clearWater(x, y, dx, dy, 1.3) ||
                !isWater(x + dx * halfHull, y + dy * halfHull) || !isWater(x - dx * halfHull, y - dy * halfHull)) break;
          }
          if (along >= length) {
            points = [start, { x: launch.x, y: launch.y }];
            break;
          }
        }
      }
      let end = 0;
      for (let i = 0; !points && i <= 110; i += 2) {
        const x = start.x + (i + halfHull) * cos, y = start.y + (i + halfHull) * sin;
        if (!clearWater(x, y, cos, sin, halfHull)) break;
        end = i;
      }
      if (end >= 28) points = [start, { x: start.x + end * cos, y: start.y + end * sin }];
    } else {
      const { type } = vehicle;
      const distanceLimit = type === 'tractor' ? 1200 : 2400;
      const sites = this.fleet.sitesByType.get(type).filter((site) => distance(start, site) >= 85 && distance(start, site) <= distanceLimit)
        .sort((a, b) => distance(start, a) - distance(start, b));
      for (const target of sites.slice(0, 4)) {
        points = this.routes.path(start, target, { type, maxDistance: distanceLimit * 1.6 });
        if (points?.length > 1) break;
      }
      if (!points || points.length < 2) {
        const reach = type === 'tractor' ? 140 : 245;
        for (const offset of [0, Math.PI, Math.PI / 2, -Math.PI / 2]) {
          const heading = vehicle.angle + offset;
          const finish = { x: start.x + Math.cos(heading) * reach, y: start.y + Math.sin(heading) * reach };
          points = this.routes.path(start, finish, { type, goalOnRoad: true, maxDistance: reach * 2.8 });
          if (points?.length > 1 && distance(start, points.at(-1)) >= reach / 2) break;
          points = null;
        }
      }
    }
    if (!points || points.length < 2) return;
    this.outings.set(vehicle.id, trip(points, { speed: cruise[vehicle.type], dwell: 10000, waitUntil: now + 10000, water }));
    vehicle.activity = water ? 'Рейс от причала' : vehicle.type === 'tractor' ? 'Выезд к полям' :
      vehicle.type === 'van' ? 'Рейс по подъездным дорогам' : 'Поездка по окрестностям';
  }

  stage(vehicle, id, commandId, player, now) {
    if ((vehicle.service && vehicle.service.kind !== 'police') || !vehicle.npcDriver || vehicle.driver !== vehicle.npcDriver || this.attempts.has(vehicle.id) ||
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
      const policeCar = vehicle.service?.kind === 'police';
      const angle = Math.atan2(exit.y - vehicle.y, exit.x - vehicle.x);
      const reports = vehicle.type === 'van' || vehicle.type === 'tractor' || vehicle.type === 'motorboat' ||
        (vehicle.type === 'car' && vehicle.model !== 'vaz2107');
      if (this.displaced.size >= 48) this.displaced.delete(this.displaced.keys().next().value);
      this.displaced.set(driver, { id: driver, ...exit, angle, vehicleId: vehicle.id, phase: 'protest',
        location: { x: vehicle.x, y: vehicle.y }, health: vehicle.npcHealth || 3, maxHealth: 3,
        role: policeCar ? 'police' : 'civilian', speed: 0, look: driver.charCodeAt(4) % 12, color: policeCar ? '#405a87' : '#806d63',
        defensive: vehicle.type === 'tractor' || vehicle.type === 'van', reports, started: now, offender: job.id });
      delete vehicle.npcDriver;
      delete vehicle.npcHealth;
      delete vehicle.npcResistance;
      this.outings.delete(vehicle.id);
      delete vehicle.activity;
      vehicle.traffic = false;
      this.road.remove(vehicle);
      for (const key of ['segment', 'forward', 'progress', 'style']) delete vehicle[key];
      Object.assign(vehicle, { locked: false, speed: 0, driver: job.id, drivenAt: now });
      if (policeCar) {
        delete vehicle.service;
        vehicle.anomalous = true;
        this.police?.report(driver, vehicle, now, job.id);
      }
      this.fleet.byDriver.set(job.id, vehicle);
      reply.status = 'claimed';
    }
  }

  react(now, dt, players) {
    for (const [id, npc] of this.displaced) {
      const age = now - npc.started;
      if (age > 21000) {
        this.displaced.delete(id);
        continue;
      }
      if (npc.health === 0) continue;
      const attacker = players?.get(npc.offender);
      if (npc.defensive && age < 3300 && age > 750 && attacker?.mode === 'foot' && attacker.health > 0 &&
          distance(npc, attacker) <= 2 && !(npc.nextAttack > now)) {
        const angle = Math.atan2(attacker.y - npc.y, attacker.x - npc.x);
        if (shotBlocked(npc.x, npc.y, angle, distance(npc, attacker)) === null) {
          npc.angle = angle;
          npc.held = 'bat';
          npc.nextAttack = now + 1450;
          this.onAttack?.(npc, npc.offender, attacker, now, 'bat');
        }
      } else npc.held = null;
      const phase = age < 800 ? 'protest' : npc.reports && age > 4400 ? 'reported' : 'flee';
      if (phase === 'reported' && npc.phase !== 'reported') this.police?.report(id, npc.location, now, npc.offender);
      npc.phase = phase;
      npc.speed = 0;
      if (npc.phase !== 'flee') continue;
      for (const offset of [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2]) {
        const angle = npc.angle + offset;
        const next = { x: npc.x + Math.cos(angle) * 2.4 * dt, y: npc.y + Math.sin(angle) * 2.4 * dt, angle };
        if (!this.fleet.inWorld(next) || !this.fleet.exitClear(next)) continue;
        Object.assign(npc, next, { speed: 2.4 });
        break;
      }
    }
  }

  targetDisplaced(shot, dx, dy, reach) {
    return nearestActor(shot, dx, dy, reach, this.displaced.values(), 0.63, (actor) => actor.health > 0);
  }

  hitDisplaced(actor, offender, shot, now, damage) {
    actor.health = Math.max(0, actor.health - damage);
    if (actor.health <= 0) Object.assign(actor, { phase: 'down', speed: 0, held: null });
    else this.police?.report(actor.id, shot, now, offender);
  }

  update(players, now) {
    const dt = this.previous ? Math.min(0.2, (now - this.previous) / 1000) : 0.08;
    this.previous = now;
    const everyone = [...players].map(([id, player]) => this.fleet.present(id, player)).filter((player) => this.fleet.inWorld(player));
    const viewers = everyone.filter((player) => player.health > 0 && (player.altitude || 0) < 20);
    const obstacles = [...viewers.filter((player) => player.mode !== 'passenger'), ...this.fleet.vehicles.values()]
      .filter((vehicle) => !vehicle.traffic);
    this.road.update(dt, viewers[this.cursor++ % viewers.length], null, null, viewers, obstacles);
    const traffic = [...obstacles, ...this.road.vehicles];
    for (const [id, run] of this.outings) {
      const vehicle = this.fleet.vehicles.get(id);
      if (!vehicle?.npcDriver) {
        this.outings.delete(id);
        continue;
      }
      advance(vehicle, run, now, dt, traffic);
      if (run.done && !this.attempts.has(id)) reverse(run, now);
    }
    this.services?.update(viewers, traffic, now, dt);
    this.resolve(now, players);
    this.react(now, dt, players);
    this.police?.update(now, dt, traffic);
    if (now < this.nextSpecialty) return;
    this.nextSpecialty = now + 1000;
    const attendants = [...this.fleet.vehicles.values()].filter((vehicle) => vehicle.npcDriver && !vehicle.traffic && !vehicle.service);
    for (const vehicle of attendants) {
      if (!this.attempts.has(vehicle.id) && !viewers.some((player) => distance(player, vehicle) < 480)) {
        vehicle.npcDriver = null;
        delete vehicle.npcHealth;
        delete vehicle.npcResistance;
        this.outings.delete(vehicle.id);
        delete vehicle.activity;
        vehicle.speed = 0;
        vehicle.driver = null;
        vehicle.locked = false;
      }
    }
    if (attendants.length >= 12) return;
    const parked = [...this.fleet.vehicles.values()].filter((vehicle) => this.fleet.availableAtSite(vehicle));
    const candidate = parked.find((vehicle) => !vehicle.drivenAt &&
      specialty.has(vehicle.type) && now - vehicle.parkedAt > 4500 && !(this.outingRetry.get(vehicle) > now) &&
      viewers.some((player) => distance(player, vehicle) < 175) &&
      parked.some((other) => other !== vehicle && other.type === vehicle.type && distance(other, vehicle) < 450) &&
      !attendants.some((npc) => npc.type === vehicle.type && distance(npc, vehicle) < 400));
    if (candidate) {
      this.outing(candidate, now);
      if (this.outings.has(candidate.id)) this.attach(candidate);
      else this.outingRetry.set(candidate, now + 30_000);
    }
  }

  snapshot(player) {
    return [...this.displaced.values()].filter((npc) => distance(npc, player) <= 180)
      .map(({ started, reports, offender, location, defensive, nextAttack, ...npc }) => npc);
  }
}

module.exports = NpcTransport;
