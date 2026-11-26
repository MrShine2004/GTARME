'use strict';

const { anchors } = require('./service-anchors.json');
const { district } = require('./world-geography.cjs');
const { advance, trip } = require('./route-motion.cjs');
const { distance } = require('./road-routes.cjs');

class PoliceDispatch {
  constructor(npc) {
    this.npc = npc;
    this.fleet = npc.fleet;
    this.stations = anchors.filter((point) => point.kind === 'police');
    this.calls = new Map();
  }

  report(witness, location, now) {
    if (this.calls.has(witness) || this.calls.size >= 24) return;
    const nearest = district.settlements.reduce((best, place) =>
      !best || distance(place, location) < distance(best, location) ? place : best, null);
    const area = nearest && distance(nearest, location) <= 9000 ? nearest.name : 'Загородный участок';
    this.calls.set(witness, { id: witness, x: location.x, y: location.y, area,
      status: 'received', received: now, next: now + 1500 });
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
      else call.next = now + 23000;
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
          call.next = now + 23000;
          delete call.motion;
        }
      } else if (call.status !== 'received' && now >= call.next) {
        if (vehicle) this.fleet.vehicles.delete(vehicle.id);
        this.calls.delete(id);
      }
    }
  }

  snapshot() {
    return [...this.calls.values()].map(({ next, motion, ...call }) => call);
  }
}

module.exports = PoliceDispatch;
