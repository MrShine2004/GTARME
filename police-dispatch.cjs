'use strict';

const { anchors } = require('./service-anchors.json');
const { district } = require('./world-geography.cjs');
const { advance, trip } = require('./route-motion.cjs');
const { distance } = require('./road-routes.cjs');
const { nearestActor } = require('./actor-targeting.cjs');
const { shotBlocked } = require('./building-geometry.cjs');
const { drySegment } = require('./survival-population.cjs');
const { exitPositions } = require('./dist/vehicle-seats.js');

const wantedTtl = 180000;
const searchLimit = 48;
const seeRange = 34;
const detainRange = 2.1;
const detainTime = 1800;
const roadTransports = new Set(['bicycle', 'mountainbike', 'scooter', 'motorcycle', 'van', 'tractor']);

class PoliceDispatch {
  constructor(npc, { wall = shotBlocked } = {}) {
    this.npc = npc;
    this.fleet = npc.fleet;
    this.stations = anchors.filter((point) => point.kind === 'police');
    this.calls = new Map();
    this.wanted = new Map();
    this.area = { dry: (x, y) => {
      const point = { x, y, angle: 0 };
      return this.fleet.inWorld(point) && this.fleet.exitClear(point);
    }, wall };
    this.lastTrack = null;
  }

  report(witness, location, now, offender) {
    if (this.calls.has(witness) || this.calls.size >= 24 || !Number.isFinite(location?.x) || !Number.isFinite(location?.y)) return;
    const identified = typeof offender === 'string' && offender.length > 0 && offender.length <= 64;
    const existing = identified && this.wanted.get(offender);
    if (existing?.expires > now) {
      if (existing.stage === 'detained' || existing.witnesses.has(witness) || existing.witnesses.size >= 24) return;
      existing.witnesses.add(witness);
      existing.level = Math.min(3, existing.level + 1);
      existing.expires = now + wantedTtl;
      return;
    }
    const nearest = district.settlements.reduce((best, place) =>
      !best || distance(place, location) < distance(best, location) ? place : best, null);
    const area = nearest && distance(nearest, location) <= 9000 ? nearest.name : 'Загородный участок';
    this.calls.set(witness, { id: witness, x: location.x, y: location.y, area,
      status: 'received', received: now, next: now + 1500 });
    if (identified) {
      this.calls.get(witness).offender = offender;
      this.wanted.set(offender, { call: witness, area, stage: 'reported', level: 1, expires: now + wantedTtl,
        witnesses: new Set([witness]) });
    }
  }

  dispatch(call, now, obstacles) {
    if (this.fleet.vehicles.size >= 72) return 'busy';
    const nearby = this.stations.filter((station) => distance(station, call) < 21000)
      .sort((a, b) => distance(a, call) - distance(b, call)).slice(0, 6);
    let blocked = false;
    for (const station of nearby) {
      const start = this.npc.routes.roadPoint(station, 'police');
      if (!start) continue;
      if (obstacles.some((actor) => distance(start, actor) < 6)) {
        blocked = true;
        continue;
      }
      const path = this.npc.routes.path(start, call, { type: 'police', goalOnRoad: true, maxDistance: 27000 });
      const moving = path?.length > 1;
      if (!moving && distance(start, call) > 20) continue;
      const angle = moving ? Math.atan2(path[1].y - start.y, path[1].x - start.x) : 0;
      const car = this.npc.spawnUnit('car', { ...start, angle }, now, 'Экипаж полиции', { model: 'vesta', color: '#f0efe7' });
      car.service = { kind: 'police', callId: call.id };
      call.unit = car.id;
      call.station = station.name;
      call.status = moving ? 'dispatched' : 'arrived';
      if (moving) call.motion = trip(path, { speed: 16, dwell: 0 });
      else call.next = now + (call.offender ? 42000 : 23000);
      return call.status;
    }
    return blocked ? 'busy' : 'unreachable';
  }

  update(now, dt, obstacles) {
    for (const [id, call] of this.calls) {
      const vehicle = this.fleet.vehicles.get(call.unit);
      if (call.status === 'received' && now >= call.next) {
        const result = this.dispatch(call, now, obstacles);
        if (result === 'unreachable' || result === 'busy' && now - call.received > 30000) {
          call.status = result;
          call.next = now + 75000;
        } else if (result === 'busy') call.next = now + 3500;
      } else if (call.status === 'dispatched') {
        if (!vehicle || now - call.received > 600000) {
          if (vehicle) this.fleet.vehicles.delete(vehicle.id);
          call.status = 'unreachable';
          call.next = now + 75000;
          delete call.motion;
          continue;
        }
        advance(vehicle, call.motion, now, dt, obstacles);
        if (call.motion.done) {
          call.status = 'arrived';
          call.next = now + (call.offender ? 42000 : 23000);
          delete call.motion;
        }
      } else if (call.status !== 'received' && now >= call.next) {
        if (vehicle) this.fleet.vehicles.delete(vehicle.id);
        this.calls.delete(id);
      } else if (call.status === 'arrived' && vehicle && call.pursuit) {
        advance(vehicle, call.pursuit, now, dt, obstacles);
        if (call.pursuit.done) delete call.pursuit;
      }
    }
  }

  sendOfficer(call, unit) {
    const curb = exitPositions(unit).filter((point) => drySegment(this.area, unit, point))
      .sort((a, b) => distance(a, call) - distance(b, call))[0];
    if (!curb) return null;
    const angle = Math.atan2(call.y - curb.y, call.x - curb.x);
    call.officer = { id: `police:${call.id}`, ...curb, angle, speed: 0, role: 'police', phase: 'searching',
      color: '#405a87', health: 3, maxHealth: 3, look: 4 };
    return call.officer;
  }

  approach(officer, goal, unit, dt) {
    const gap = distance(officer, goal);
    officer.speed = 0;
    if (gap < 0.7 || distance(unit, goal) > searchLimit) return;
    const step = Math.min(gap - 0.55, 3.65 * dt);
    const dx = (goal.x - officer.x) / gap, dy = (goal.y - officer.y) / gap;
    officer.angle = Math.atan2(dy, dx);
    const position = { x: officer.x + dx * step, y: officer.y + dy * step };
    if (step > 0 && drySegment(this.area, officer, position)) Object.assign(officer, position, { speed: step / dt });
  }

  follow(call, unit, suspect, now) {
    const gap = distance(unit, suspect);
    const angle = Math.atan2(suspect.y - unit.y, suspect.x - unit.x);
    const visible = gap > 3 && gap <= seeRange && distance(call, suspect) <= searchLimit * 2 &&
      this.area.wall(unit.x, unit.y, angle, gap) === null;
    if (!visible) return false;
    if (!call.pursuit || distance(call.pursuit.points.at(-1), suspect) > 13) {
      if (!(call.nextFollow > now)) {
        call.nextFollow = now + 3200;
        const route = this.npc.routes.path(unit, suspect, { type: 'police', goalOnRoad: true, maxDistance: 220 });
        if (route?.length > 1 && distance(route.at(-1), suspect) <= 16) call.pursuit = trip(route, { speed: 17, dwell: 0 });
      }
    }
    return Boolean(call.pursuit);
  }

  track(players, now, onArrest = () => {}) {
    const elapsed = this.lastTrack == null ? 0 : now - this.lastTrack;
    const dt = Math.max(0, Math.min(0.2, elapsed / 1000));
    this.lastTrack = now;
    for (const [id, wanted] of this.wanted) {
      const suspect = players.get(id), call = this.calls.get(wanted.call);
      if (elapsed > 280) wanted.nearSince = null;
      if (!call || !suspect || now >= wanted.expires) {
        if (call?.offender === id) {
          delete call.officer;
          delete call.offender;
          delete call.pursuit;
          const unit = this.fleet.vehicles.get(call.unit);
          if (call.status === 'arrived' && unit) unit.speed = 0;
        }
        this.wanted.delete(id);
        continue;
      }
      if (wanted.stage === 'detained') continue;
      if (call.status !== 'arrived') {
        wanted.stage = call.status === 'dispatched' ? 'responding' : 'reported';
        continue;
      }
      const unit = this.fleet.vehicles.get(call.unit);
      wanted.stage = 'searching';
      if (!unit || unit.service?.callId !== call.id) continue;
      const live = suspect.health > 0 && (!Number.isFinite(suspect.updated) || now - suspect.updated <= 1200);
      const driving = suspect.mode === 'car' || suspect.mode === 'transport' && roadTransports.has(suspect.transport);
      if (live && driving && !call.officer) {
        if (this.follow(call, unit, suspect, now)) wanted.stage = 'pursuing';
        wanted.nearSince = null;
        continue;
      }
      if (call.pursuit || unit.speed > 0.8) continue;
      const officer = call.officer || this.sendOfficer(call, unit);
      if (!officer?.health) {
        wanted.nearSince = null;
        continue;
      }
      const gap = distance(officer, suspect);
      const angle = Math.atan2(suspect.y - officer.y, suspect.x - officer.x);
      const available = live && suspect.mode === 'foot';
      const visible = available && distance(unit, suspect) <= searchLimit && gap <= seeRange &&
        this.area.wall(officer.x, officer.y, angle, gap) === null;
      if (!visible) {
        wanted.nearSince = null;
        officer.phase = 'searching';
        this.approach(officer, call, unit, dt);
        continue;
      }
      if (gap > detainRange || !drySegment(this.area, officer, suspect)) {
        wanted.nearSince = null;
        wanted.stage = officer.phase = 'pursuing';
        this.approach(officer, suspect, unit, dt);
        continue;
      }
      wanted.stage = officer.phase = 'detaining';
      wanted.nearSince ??= now;
      officer.angle = angle;
      officer.speed = 0;
      if (now - wanted.nearSince < detainTime) continue;
      wanted.stage = 'detained';
      wanted.expires = now + 3600;
      wanted.level = 0;
      delete call.offender;
      officer.phase = 'searching';
      call.next = Math.min(call.next, now + 8000);
      onArrest(id, officer, now);
    }
  }

  wantedFor(id, now = Date.now()) {
    const wanted = this.wanted.get(id);
    if (!wanted || now >= wanted.expires || !this.calls.has(wanted.call)) return null;
    const { stage, expires, area, level, call } = wanted;
    return { stage, expires, area, level, call };
  }

  target(shot, dx, dy, reach) {
    const officers = [...this.calls.values()].map(({ officer }) => officer);
    return nearestActor(shot, dx, dy, reach, officers, 0.63, (officer) => officer?.health > 0);
  }

  hit(officer, offender, shot, now) {
    if (!officer.health) return;
    if (--officer.health === 0) Object.assign(officer, { phase: 'down', speed: 0 });
    this.report(officer.id, shot, now, offender);
  }

  officersAround(player) {
    if (!player) return [];
    return [...this.calls.values()].flatMap(({ officer }) => officer && distance(officer, player) <= 220 ? [{ ...officer }] : []);
  }

  snapshot() {
    return [...this.calls.values()].map(({ next, motion, offender, officer, pursuit, nextFollow, ...call }) => call);
  }
}

module.exports = PoliceDispatch;
