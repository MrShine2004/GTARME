'use strict';

const { anchors } = require('./service-anchors.json');
const { district } = require('./world-geography.cjs');
const { advance, trip } = require('./route-motion.cjs');
const { distance } = require('./road-routes.cjs');
const { nearestActor } = require('./actor-targeting.cjs');
const { shotBlocked } = require('./building-geometry.cjs');
const { drySegment } = require('./survival-population.cjs');
const { exitPositions } = require('./dist/vehicle-seats.js');

const maxWanted = 5;
const crewLimit = [0, 1, 2, 4, 8, 12];
const stages = ['reported', 'responding', 'searching', 'pursuing', 'detaining', 'detained'];
const stationResponseDistance = 1600;
const searchLimit = 68;
const seeRange = 34;
const detainRange = 2.1;
const detainTime = 1800;
const roadTransports = new Set(['bicycle', 'mountainbike', 'scooter', 'motorcycle', 'van', 'tractor']);

function approachRoute(path, setback) {
  if (!setback || !path?.length) return path;
  for (let i = path.length - 1; i > 0; i--) {
    const end = path[i], start = path[i - 1];
    const gap = distance(start, end);
    if (gap > setback) {
      const part = setback / gap;
      return [...path.slice(0, i), { x: end.x + (start.x - end.x) * part, y: end.y + (start.y - end.y) * part }];
    }
    setback -= gap;
  }
  return path.slice(0, 1);
}

class PoliceDispatch {
  constructor(npc, { wall = shotBlocked, onAttack = () => {}, onRam = () => {}, maxCrews = 8, wantedSeconds = 180 } = {}) {
    this.npc = npc;
    this.maxCrews = maxCrews;
    this.wantedTtl = wantedSeconds * 1000;
    this.fleet = npc.fleet;
    this.stations = anchors.filter((point) => point.kind === 'police');
    this.calls = new Map();
    this.wanted = new Map();
    this.serial = 0;
    this.onAttack = onAttack;
    this.onRam = onRam;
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
      existing.level = Math.min(maxWanted, existing.level + 1);
      existing.expires = now + this.wantedTtl;
      const call = this.calls.get(existing.call);
      if (call && existing.level >= 3) {
        call.lastReport = { x: location.x, y: location.y };
        if (!(call.patrolSent + 18000 > now) && (call.status !== 'arrived' || !call.officer?.health || distance(call, location) > 350)) {
          call.urgentAt = now;
        }
      }
      return;
    }
    const nearest = district.settlements.reduce((best, place) =>
      !best || distance(place, location) < distance(best, location) ? place : best, null);
    const area = nearest && distance(nearest, location) <= 9000 ? nearest.name : 'Загородный участок';
    this.calls.set(witness, { id: witness, x: location.x, y: location.y, area,
      status: 'received', received: now, next: now + 1500 });
    if (identified) {
      this.calls.get(witness).offender = offender;
      this.wanted.set(offender, { call: witness, area, stage: 'reported', level: 1, expires: now + this.wantedTtl,
        witnesses: new Set([witness]) });
    }
  }

  launch(call, start, path, now, station) {
    path = approachRoute(path, call.setback);
    const moving = path?.length > 1;
    const angle = moving ? Math.atan2(path[1].y - start.y, path[1].x - start.x) : 0;
    const car = this.npc.spawnUnit('car', { ...start, angle }, now, 'Экипаж полиции', { model: 'vesta', color: '#f0efe7' });
    car.service = { kind: 'police', callId: call.id };
    delete call.urgentAt;
    Object.assign(call, { unit: car.id, station, departed: now, origin: { x: start.x, y: start.y }, status: moving ? 'dispatched' : 'arrived' });
    if (moving) call.motion = trip(path, { speed: 16, dwell: 0 });
    else {
      delete call.motion;
      call.next = now + (call.offender ? 42000 : 23000);
    }
    return call.status;
  }

  dispatch(call, now, obstacles) {
    if (this.fleet.vehicles.size >= 72) return 'busy';
    const goal = this.npc.routes.roadPoint(call, 'police');
    if (!goal) return 'unreachable';
    const maxDistance = call.offender ? stationResponseDistance : 27000;
    const nearby = this.stations.filter((station) => distance(station, call) < Math.min(21000, maxDistance + 120))
      .sort((a, b) => distance(a, call) - distance(b, call)).slice(0, 6);
    let blocked = false;
    for (const station of nearby) {
      const start = this.npc.routes.roadPoint(station, 'police');
      if (!start) continue;
      if (obstacles.some((actor) => distance(start, actor) < 6)) {
        blocked = true;
        continue;
      }
      const path = this.npc.routes.path(start, goal, { type: 'police', maxDistance });
      const moving = path?.length > 1;
      if (!moving && distance(start, call) > 20) continue;
      return this.launch(call, start, path, now, station.name);
    }
    return blocked ? 'busy' : 'unreachable';
  }

  patrol(call, now, obstacles) {
    const former = this.fleet.vehicles.get(call.unit);
    const replace = former?.service?.callId === call.id;
    if (!this.npc.routes.nearby || (replace && (former.brakingForNpcExit || Object.keys(former.passengers || {}).length)) ||
        (!replace && this.fleet.vehicles.size >= 96)) return false;
    const target = call.lastReport || call;
    const goal = this.npc.routes.roadPoint(target, 'police');
    if (!goal) return false;
    const gapToRoad = distance(goal, target);
    if (gapToRoad > 60 || gapToRoad > 42 && !drySegment(this.area, goal, target)) return false;
    const { x, y } = target;
    const road = this.npc.routes.nearby({ left: x - 390, right: x + 390, top: y - 390, bottom: y + 390 });
    const choices = [];
    for (const segment of road) {
      const point = { x: segment.x + segment.dx * 0.5, y: segment.y + segment.dy * 0.5 };
      const gap = distance(target, point);
      if (gap < 150 || gap > 390 || segment.length < 9 || segment.road.width < 4.1 || segment.road.oneway) continue;
      choices.push({ point, gap });
    }
    choices.sort((a, b) => a.gap - b.gap);
    const tried = [];
    for (const { point } of choices) {
      if (tried.some((start) => distance(start, point) < 38)) continue;
      if (obstacles.some((actor) => distance(actor, point) < (actor.mode ? 145 : 8))) continue;
      const start = this.npc.routes.roadPoint(point, 'police');
      if (!start || distance(start, point) > 10) continue;
      tried.push(start);
      const path = this.npc.routes.path(start, goal, { type: 'police', maxDistance: 1200 });
      if (path?.length > 1 && distance(path.at(-1), goal) <= 0.3) {
        if (replace) this.fleet.vehicles.delete(former.id);
        Object.assign(call, target, { urgentAt: null, patrolSent: now });
        delete call.officer;
        delete call.pursuit;
        return this.launch(call, start, path, now, 'Ближайший патруль');
      }
      if (tried.length >= 9) break;
    }
    return false;
  }

  update(now, dt, obstacles) {
    for (const [id, call] of this.calls) {
      const entry = this.fleet.vehicles.get(call.unit);
      const vehicle = entry?.service?.callId === id ? entry : null;
      const wanted = this.wanted.get(call.offender);
      if (wanted?.level > 0 && wanted.expires > now && call.unit && (!vehicle || call.officer?.health === 0)) {
        call.urgentAt ??= now + 4200;
      }
      if (wanted?.level >= 3 && call.status === 'dispatched' && now - call.departed > 60000) call.urgentAt ??= now;
      if (Number.isFinite(call.urgentAt) && call.urgentAt <= now) {
        if (this.patrol(call, now, obstacles)) continue;
        call.urgentAt = now + 5500;
      }
      if (call.status === 'received' && now >= call.next) {
        const result = this.dispatch(call, now, obstacles);
        if (call.offender && (result === 'unreachable' || result === 'busy') && this.patrol(call, now, obstacles)) continue;
        if (result === 'unreachable' || result === 'busy' && now - call.received > 30000) {
          call.status = result;
          call.next = now + 75000;
        } else if (result === 'busy') call.next = now + 3500;
      } else if (call.status === 'dispatched') {
        if (!vehicle || now - call.departed > 600000) {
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
      } else if (call.status !== 'received' && now >= call.next && !(wanted?.level > 0 && wanted.expires > now)) {
        if (vehicle) this.fleet.vehicles.delete(vehicle.id);
        this.calls.delete(id);
      } else if (call.status === 'arrived' && vehicle && call.pursuit) {
        const target = call.ramTarget && this.fleet.drivenBy(call.offender);
        const ram = target && target.id === call.ramTarget && distance(vehicle, target) < 28;
        advance(vehicle, call.pursuit, now, dt, ram ? obstacles.filter((actor) => actor !== target && actor.vehicleId !== target.id) : obstacles);
        const ahead = ram && (target.x - vehicle.x) * Math.cos(vehicle.angle) + (target.y - vehicle.y) * Math.sin(vehicle.angle);
        if (ahead > 0 && vehicle.speed > 3 && this.clearSight(vehicle, target, 4) && !(call.nextRam > now)) {
          call.nextRam = now + 2200;
          this.onRam(call.offender, target, vehicle, now);
          vehicle.speed = 0;
          delete call.pursuit;
        }
        if (call.pursuit?.done) delete call.pursuit;
      }
    }
  }

  sendOfficer(call, unit) {
    const curb = exitPositions(unit).filter((point) => drySegment(this.area, unit, point))
      .sort((a, b) => distance(a, call) - distance(b, call))[0];
    if (!curb) return null;
    const angle = Math.atan2(call.y - curb.y, call.x - curb.x);
    call.officer = { id: `police:${unit.id}`, ...curb, angle, speed: 0, role: 'police', phase: 'searching',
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

  clearSight(from, target, range) {
    const gap = distance(from, target);
    return gap <= range && this.area.wall(from.x, from.y, Math.atan2(target.y - from.y, target.x - from.x), gap) === null;
  }

  fire(call, from, suspect, now) {
    const wanted = this.wanted.get(call.offender);
    if (!wanted || wanted.nextShot > now || call.nextShot > now || !this.clearSight(from, suspect, 25)) return;
    call.nextShot = now + 2100;
    wanted.nextShot = now + (wanted.level === 5 ? 950 : wanted.level === 4 ? 1350 : 2100);
    const angle = Math.atan2(suspect.y - from.y, suspect.x - from.x);
    this.onAttack({ id:from.id, x: from.x, y: from.y, angle }, call.offender, suspect, now, 'pistol');
  }

  follow(call, unit, suspect, now, level = 1) {
    const gap = distance(unit, suspect);
    const angle = Math.atan2(suspect.y - unit.y, suspect.x - unit.x);
    const visible = gap > 3 && gap <= (level >= 3 ? 100 : seeRange) && (level >= 3 || distance(call, suspect) <= searchLimit * 2) &&
      this.area.wall(unit.x, unit.y, angle, gap) === null;
    if (!visible) return false;
    if (!call.pursuit || distance(call.pursuit.points.at(-1), suspect) > 13) {
      if (!(call.nextFollow > now)) {
        call.nextFollow = now + 3200;
        const route = this.npc.routes.path(unit, suspect, { type: 'police', goalOnRoad: true, maxDistance: level >= 3 ? 520 : 220 });
        if (route?.length > 1 && distance(route.at(-1), suspect) <= 16) call.pursuit = trip(route, { speed: level >= 3 ? 24 + level * 2 : 17, dwell: 0 });
      }
    }
    return Boolean(call.pursuit);
  }

  interception(suspect) {
    if(suspect.mode!=='car' || !Number.isFinite(suspect.angle) || !this.npc.routes.roadPoint) return;
    const x=suspect.x+Math.cos(suspect.angle)*175, y=suspect.y+Math.sin(suspect.angle)*175;
    const road=this.npc.routes.roadPoint({x,y},'police');
    if(!road || Math.hypot(road.x-x,road.y-y)>28) return;
    const path=this.npc.routes.path(suspect,road,{type:'police',maxDistance:285});
    if(path?.length>1) {
      const a=path.at(-2), b=path.at(-1);
      const angle=Math.atan2(b.y-a.y,b.x-a.x)+Math.PI/2;
      if([-2,0,2].every(d=>this.area.dry(b.x+Math.cos(angle)*d,b.y+Math.sin(angle)*d))) return {x:b.x,y:b.y,angle};
    }
  }

  track(players, now, onArrest = () => {}) {
    const elapsed = this.lastTrack == null ? 0 : now - this.lastTrack;
    const dt = Math.max(0, Math.min(0.2, elapsed / 1000));
    this.lastTrack = now;
    for (const [id, wanted] of this.wanted) {
      const suspect = players.get(id), primary = this.calls.get(wanted.call);
      const calls = [...this.calls.values()].filter((call) => call.offender === id);
      if (!primary || !suspect || now >= wanted.expires) {
        for (const call of calls) this.endResponse(call, now);
        this.wanted.delete(id);
        continue;
      }
      if (wanted.stage === 'detained') continue;
      if (calls.length < Math.min(this.maxCrews, crewLimit[wanted.level]) && this.calls.size < 24 && !(wanted.nextCrew > now)) {
        wanted.nextCrew = now + (wanted.level >= 4 ? 2100 : 4800);
        const key = `${primary.id}:crew:${++this.serial}`;
        const block=wanted.level>=3 && calls.length%3===1 && this.interception(suspect);
        const at = block || primary.lastReport || primary;
        this.calls.set(key, { id: key, x: at.x, y: at.y, area: primary.area, offender: id,
          status: 'received', received: now, next: now, urgentAt: now, block, setback: block ? 0 : 10 + (calls.length - 1) % 5 * 10 });
      }
      const helper=this.assist?.(id,suspect,players,now);
      if(helper){
        wanted.expires=now+3600;wanted.level=0;wanted.stage='detained';
        for(const response of calls) this.endResponse(response,now);
        onArrest(id,helper,now);
        continue;
      }
      let stage = 'reported';
      for (const call of calls) {
        if (elapsed > 280) call.nearSince = null;
        const current = this.trackUnit(call, wanted, suspect, now, dt);
        if (stages.indexOf(current) > stages.indexOf(stage)) stage = current;
        if (current === 'detained') {
          wanted.expires = now + 3600;
          wanted.level = 0;
          for (const response of calls) this.endResponse(response, now);
          onArrest(id, call.officer, now);
          break;
        }
      }
      wanted.stage = stage;
    }
  }

  endResponse(call, now) {
    delete call.offender;
    delete call.pursuit;
    delete call.urgentAt;
    delete call.ramTarget;
    const unit = this.fleet.vehicles.get(call.unit);
    if (unit?.service?.callId === call.id) unit.speed = 0;
    delete call.motion;
    if (call.status === 'dispatched') call.status = 'arrived';
    call.next = now + 8000;
  }

  trackUnit(call, wanted, suspect, now, dt) {
    if (call.status !== 'arrived') {
      return call.status === 'dispatched' ? 'responding' : 'reported';
    }
    const unit = this.fleet.vehicles.get(call.unit);
    if (!unit || unit.service?.callId !== call.id) return 'searching';
    if(call.block && !call.pursuit && !call.officer){
      call.holdUntil??=now+22000;
      if(now<call.holdUntil && suspect.mode==='car' && distance(unit,call.block)<6){
        const turn=call.block.angle-unit.angle;
        unit.angle+=Math.max(-dt*2,Math.min(dt*2,Math.atan2(Math.sin(turn),Math.cos(turn))));
        unit.speed=0;
        if(wanted.level>=4) this.fire(call,unit,suspect,now);
        return 'searching';
      }
      delete call.block;
    }
    const live = suspect.health > 0 && (!Number.isFinite(suspect.updated) || now - suspect.updated <= 1200);
    const driving = suspect.mode === 'car' || suspect.mode === 'transport' && roadTransports.has(suspect.transport);
    call.ramTarget = live && driving && wanted.level >= 4 && this.clearSight(unit, suspect, 45) ? suspect.vehicleId : null;
    if (live && driving && call.officer?.health && distance(call.officer, unit) <= 12) delete call.officer;
    if (live && driving && !call.officer) {
      call.nearSince = null;
      if (wanted.level >= 3) this.fire(call, unit, suspect, now);
      if (this.follow(call, unit, suspect, now, wanted.level)) {
        call.lastReport = { x: suspect.x, y: suspect.y };
        wanted.expires = now + this.wantedTtl;
        return 'pursuing';
      }
      return 'searching';
    }
    if (call.pursuit || unit.speed > 0.8) return 'pursuing';
    const officer = call.officer || this.sendOfficer(call, unit);
    if (!officer?.health) {
      call.nearSince = null;
      return 'searching';
    }
    const gap = distance(officer, suspect);
    const angle = Math.atan2(suspect.y - officer.y, suspect.x - officer.x);
    const available = live && suspect.mode === 'foot';
    const visible = available && distance(unit, suspect) <= searchLimit && gap <= seeRange &&
      this.area.wall(officer.x, officer.y, angle, gap) === null;
    officer.held = visible && wanted.level >= 4 ? 'pistol' : null;
    if (!visible) {
      call.nearSince = null;
      officer.phase = 'searching';
      this.approach(officer, live && driving ? unit : call, unit, dt);
      return 'searching';
    }
    if (wanted.level >= 4) this.fire(call, officer, suspect, now);
    wanted.expires = now + this.wantedTtl;
    if (gap > detainRange || !drySegment(this.area, officer, suspect)) {
      call.nearSince = null;
      officer.phase = 'pursuing';
      this.approach(officer, suspect, unit, dt);
      return 'pursuing';
    }
    officer.phase = 'detaining';
    call.nearSince ??= now;
    officer.angle = angle;
    officer.speed = 0;
    return now - call.nearSince < detainTime ? 'detaining' : 'detained';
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

  hit(officer, offender, shot, now, damage = 1) {
    if (!officer.health) return;
    officer.health = Math.max(0, officer.health - damage);
    if (officer.health === 0) Object.assign(officer, { phase: 'down', speed: 0, held: null });
    this.report(officer.id, shot, now, offender);
    if (!officer.health) {
      const wanted = this.wanted.get(offender);
      if (wanted?.level > 0) wanted.level = Math.min(maxWanted, Math.max(3, wanted.level + 1));
    }
  }

  officersAround(player) {
    if (!player) return [];
    return [...this.calls.values()].flatMap(({ officer }) => officer && distance(officer, player) <= 220 ? [{ ...officer }] : []);
  }

  snapshot() {
    return [...this.calls.values()].map(({ next, motion, offender, officer, pursuit, nextFollow, urgentAt, lastReport, patrolSent, departed,
      ramTarget, nextRam, nextShot, nearSince, setback, ...call }) => {
      const unit = this.fleet.vehicles.get(call.unit);
      return unit?.service?.callId === call.id ? { ...call, unitPosition: { x: unit.x, y: unit.y } } : { ...call, unit: null };
    });
  }
}

module.exports = PoliceDispatch;
