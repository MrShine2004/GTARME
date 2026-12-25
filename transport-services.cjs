'use strict';

const { anchors } = require('./service-anchors.json');
const { advance, trip, reverse } = require('./route-motion.cjs');
const { distance } = require('./road-routes.cjs');

const lineSpecs = [
  ['kozmo', 'Козьмодемьянск', [1752570650, 13245583263, 1752576488]],
  ['yoshkar', 'Йошкар-Ола', [369811983, 364338362, 355265790]],
];
const dwell = 14000;

class TransportServices {
  constructor(npc) {
    this.npc = npc;
    this.fleet = npc.fleet;
    this.lines = [];
    this.active = new Map();
    this.jobs = new Map();
    this.deliveries = new Map();
    this.replies = new Map();
    this.cargo = [];
    for (const [id, city, ids] of lineSpecs) {
      const stops = ids.map((id) => {
        const anchor = anchors.find((stop) => stop.id === `node/${id}`);
        const onRoad = anchor && npc.routes.roadPoint(anchor, 'van');
        return onRoad ? { ...onRoad, marker: { x: anchor.x, y: anchor.y }, name: anchor.name, source: anchor.id } : null;
      });
      if (stops.some((stop) => !stop)) continue;
      const points = [stops[0]];
      const indices = [0];
      for (let i = 1; i < stops.length; i++) {
        const path = npc.routes.path(stops[i - 1], stops[i], { type: 'shuttle' });
        if (!path || path.length < 2) break;
        points.push(...path.slice(1));
        indices.push(points.length - 1);
      }
      if (indices.length === stops.length) this.lines.push({ id, city, stops, points, indices });
    }
    this.publicLines=this.lines.map(({id,city,stops})=>({id,city,stops}));
    this.lineVersion=require('node:crypto').createHash('sha256').update(JSON.stringify(this.publicLines)).digest('hex').slice(0,12);
    for (const region of require('./dist/landmark-activities.js')) {
      const pickup = this.fleet.siteById.get(region.pickup), drop = this.fleet.siteById.get(region.drop);
      if (pickup && drop) this.cargo.push({ id: 'cargo:'+region.id, pickup, drop, name:'Доставка местного заказа' });
    }
    const vans = this.fleet.sitesByType.get('van');
    for (const [id, other] of [['van-304', 'van-305'], ['van-361', 'van-406']]) {
      const pickup = vans.find((site) => site.id === id), drop = vans.find((site) => site.id === other);
      if (pickup && drop && npc.routes.path(pickup, drop, { type: 'van' })) {
        this.cargo.push({ id, pickup, drop, name: 'Доставка запчастей' });
      }
    }
  }

  start(line, now, viewers) {
    const here = (point) => viewers.some((viewer) => distance(point, viewer) < 1600);
    if (!line.stops.some(here) || this.fleet.vehicles.size >= 72) return;
    const at = line.stops[0];
    if (viewers.some((viewer) => distance(at, viewer) < 2) ||
        [...this.fleet.vehicles.values()].some((other) => distance(at, other) < 5)) return;
    const following = line.points[1];
    const vehicle = this.npc.spawnUnit('van', { ...at, angle: Math.atan2(following.y - at.y, following.x - at.x) }, now, 'Игровой шаттл');
    vehicle.service = { kind: 'shuttle', line: line.id, atStop: at.name, next: line.stops[1].name };
    vehicle.locked = false;
    const run = trip([...line.points], { speed: 10, dwell, waitUntil: now + dwell, arrived: 0,
      stops: Object.fromEntries(line.indices.map((index) => [index, dwell])) });
    this.active.set(line.id, { vehicle, run, direction: 1, lastNearby: now });
  }

  update(viewers, obstacles, now, dt) {
    this.life?.roadside(now,viewers,obstacles,dt);
    for (const line of this.lines) {
      const live = this.active.get(line.id);
      if (!live) {
        this.start(line, now, viewers);
        continue;
      }
      const { vehicle, run } = live;
      if (viewers.some((viewer) => distance(vehicle, viewer) < 2200)) live.lastNearby = now;
      if (now - live.lastNearby > 45000 && !Object.keys(vehicle.passengers).length) {
        this.fleet.vehicles.delete(vehicle.id);
        this.active.delete(line.id);
        continue;
      }
      advance(vehicle, run, now, dt, obstacles);
      const index = (i) => live.direction === 1 ? i : run.points.length - 1 - i;
      const at = now < run.waitUntil && line.indices.indexOf(index(run.arrived));
      const next = line.indices.map((point, i) => ({ i, index: index(point) })).filter((stop) => stop.index >= run.index)
        .sort((a, b) => a.index - b.index)[0]?.i;
      vehicle.service.atStop = Number.isInteger(at) && at >= 0 ? line.stops[at].name : null;
      vehicle.service.next = next == null ? null : line.stops[next].name;
      vehicle.locked = !vehicle.service.atStop;
      if (run.done) {
        reverse(run, now);
        live.direction *= -1;
        run.stops = Object.fromEntries(line.indices.map((point) => [index(point), dwell]));
      }
    }
  }

  forget(id) {
    this.life?.forget(id);
    this.clearJob(id);
    this.deliveries.delete(id);
    this.replies.delete(id);
  }

  clearJob(id) {
    const active = this.jobs.get(id);
    const van = active && this.fleet.vehicles.get(active.van);
    if (van?.cargoJob === id) delete van.cargoJob;
    this.jobs.delete(id);
  }

  sync(id, data, now, locked, player) {
    if(player) this.life?.update(id,player,now);
    let active = this.jobs.get(id);
    if (active && (active.expires <= now || !this.fleet.vehicles.has(active.van))) {
      this.clearJob(id);
      active = null;
    }
    const command = data.serviceCommand;
    if (!command || typeof command.id !== 'string' || command.id.length > 64 || this.replies.get(id)?.id === command.id) return;
    if(this.life && player && command.action==='life'){
      const account=this.life.account(id);
      if(account.recent.has(command.id)) return;
      if(account.recent.size>=32) account.recent.delete(account.recent.values().next().value);
      account.recent.add(command.id);
      const message=now<(account.next||0)?'Подождите секунду.':this.life.action(id,player,command.order,now,locked);
      account.next=now+550;
      this.replies.set(id,{id:command.id,message,challenge:account.challenge});
      delete account.challenge;
      return;
    }
    const van = this.fleet.drivenBy(id);
    let status = 'unavailable';
    const order = this.cargo.find((item) => item.id === command.order);
    if (command.action === 'cancel' && active) {
      this.clearJob(id);
      status = 'cancelled';
    } else if (!locked && van?.type === 'van' && van.speed <= 1.1) {
      if (command.action === 'pickup' && !active && !van.cargoJob && order && distance(van, order.pickup) <= 14) {
        this.jobs.set(id, { order, van: van.id, expires: now + 720000 });
        van.cargoJob = id;
        status = 'loaded';
      }
      if (command.action === 'deliver' && active?.van === van.id && distance(van, active.order.drop) <= 14) {
        this.clearJob(id);
        this.deliveries.set(id, (this.deliveries.get(id) || 0) + 1);
        if(this.life) this.life.account(id).cash+=400;
        status = 'delivered';
      }
    }
    this.replies.set(id, { id: command.id, status });
  }

  snapshot(id, player, now=Date.now(), open=false, knownLines) {
    const job = this.jobs.get(id);
    return {
      life: this.life?.snapshot(id,player,now,open),
      lineVersion:this.lineVersion, lines:knownLines===this.lineVersion ? undefined : this.publicLines,
      orders: this.cargo.filter((order) => player && distance(order.pickup, player) < 9000),
      job: job ? { order: job.order, van: job.van, expires: job.expires } : null,
      delivered: this.deliveries.get(id) || 0, serviceAck: this.replies.get(id) || null,
    };
  }
}

module.exports = TransportServices;
