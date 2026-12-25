'use strict';

const { distance } = require('./road-routes.cjs');
const { drySegment } = require('./survival-population.cjs');
const { nearestActor } = require('./actor-targeting.cjs');
const { advance, trip, reverse } = require('./route-motion.cjs');
const items = require('./dist/survival-items.js');

const cellSize = 240;
const viewRange = 220;
const keepRange = 410;
const maxActors = 48;
const walkable = new Set(['footway', 'path', 'pedestrian', 'cycleway']);
const banned = /^(?:motorway|trunk|raceway|construction|proposed)|_link$/;
const colors = ['#806d8f', '#69856a', '#9b664c', '#537c89', '#997d52', '#68797a'];
const noObstacles = [];
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
const keyAt = (value) => Math.floor(value / cellSize);
const score = (x, y, salt = 0) => (Math.imul(Math.round(x * 31) + salt, 0x45d9f3b) ^
  Math.imul(Math.round(y * 17) + salt, 0x119de1f3)) >>> 0;
const goodViewer = (player) => Number.isFinite(player.x) && Number.isFinite(player.y) && (player.altitude || 0) < 12;

class CivilianActors {
  constructor({ routes, clear, wall, sites = [], onReport = () => {}, onAttack = () => {} }) {
    this.routes = routes;
    this.area = { dry: clear, wall };
    this.onReport = onReport;
    this.sites = sites;
    this.onAttack = onAttack;
    this.actors = new Map();
    this.plans = new Map();
    this.incidents = new Map();
    this.previous = null;
    this.nextStream = 0;
    this.nextViewer = 0;
  }

  plansAt(col, row) {
    const key = `${col}:${row}`;
    if (this.plans.has(key)) return this.plans.get(key);
    const left = col * cellSize, top = row * cellSize;
    const right = left + cellSize, bottom = top + cellSize;
    const center = { x: (left + right) / 2, y: (top + bottom) / 2 };
    const indexed = this.routes.nearby({ left, top, right, bottom });
    const candidates = [];
    for (const segment of indexed) {
      const { x, y, dx, dy, length, road } = segment;
      const kind = road.kind || '';
      if (length < 11 || banned.test(kind) || road.bridge || road.tunnel) continue;
      const span = Math.min(length - 2, 44);
      const u = clamp(((center.x - x) * dx + (center.y - y) * dy) / length, span / 2 + 1, length - span / 2 - 1);
      const middle = { x: x + dx * u / length, y: y + dy * u / length };
      if (keyAt(middle.x) !== col || keyAt(middle.y) !== row) continue;
      candidates.push({ segment, middle, span, kind, gap: distance(center, middle) });
    }
    candidates.sort((a, b) => a.gap - b.gap);
    const plans = [];
    for (const { segment, span, middle, kind } of candidates.slice(0, 20)) {
      const { length, dx, dy, road } = segment;
      const hx = dx / length, hy = dy / length;
      const salt = score(segment.x, segment.y, Math.round(length));
      const side = salt % 2 ? 1 : -1;
      const shoulder = (road.width || 4.5) / 2 + 1.1;
      const lateral = walkable.has(kind) ? [0] : [side * shoulder, -side * shoulder];
      for (const offset of lateral) {
        const x = middle.x - hy * offset, y = middle.y + hx * offset;
        const from = { x: x - hx * span / 2, y: y - hy * span / 2 };
        const to = { x: x + hx * span / 2, y: y + hy * span / 2 };
        if (plans.some(({ start }) => distance({ x, y }, start) < 13) || !drySegment(this.area, from, to)) continue;
        const role = salt % 8 === 0 ? 'security' : kind === 'service' || salt % 3 === 0 ? 'worker' : 'civilian';
        plans.push({ id: `civilian:${key}:${plans.length}`, role, from, to, start: { x, y }, salt,
          angle: Math.atan2(hy, hx), pace: 1.18 + salt % 46 / 100 });
        break;
      }
      if (plans.length >= 3) break;
    }
    if (this.plans.size >= 144) this.plans.delete(this.plans.keys().next().value);
    this.plans.set(key, plans);
    return plans;
  }

  stream(viewers, now) {
    for (const [id, actor] of this.actors) {
      if(actor.ride) continue;
      if (viewers.some((viewer) => distance(viewer, actor) <= keepRange)) actor.lastNear = now;
      else if (now - actor.lastNear > 24000) this.actors.delete(id);
    }
    if (!viewers.length || this.actors.size >= maxActors) return;
    const viewer = viewers[this.nextViewer++ % viewers.length];
    let localActors = [...this.actors.values()].filter((actor) => distance(viewer, actor) < viewRange).length;
    for (const site of this.sites) {
      if (this.actors.has(site.id) || distance(site, viewer) > viewRange || this.actors.size >= maxActors) continue;
      let start, to;
      for (const offset of [0, 3.5, 6, 10, 15]) {
        for (const angle of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
          const point = { x: site.x + Math.cos(angle) * offset, y: site.y + Math.sin(angle) * offset };
          if (!this.area.dry(point.x, point.y)) continue;
          start = point;
          const next = { x: point.x + Math.cos(angle) * 7, y: point.y + Math.sin(angle) * 7 };
          to = drySegment(this.area, point, next) ? next : point;
          break;
        }
        if (start) break;
      }
      if (!start) continue;
      const salt = score(start.x, start.y);
      const plan = { start, from: start, to, pace: 0.9, salt, angle: 0 };
      const actor = { ...start, id: site.id, role: site.type === 'vendor' ? 'worker' : 'civilian', siteType: site.type, name: site.name,
        plan, health: 2, maxHealth: 2, phase: 'waiting', look: salt % 12, color: colors[salt % colors.length], angle: 0, speed: 0, lastNear: now };
      this.patrol(actor, now, 1800);
      this.actors.set(actor.id, actor);
      localActors++;
    }
    if (localActors >= 9) return;
    const col = keyAt(viewer.x), row = keyAt(viewer.y);
    const cells = [[col, row]];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) if (dx || dy) cells.push([col + dx, row + dy]);
    }
    const nearCell = ([cx, cy]) => Math.hypot(viewer.x - (cx + 0.5) * cellSize, viewer.y - (cy + 0.5) * cellSize);
    cells.sort((a, b) => nearCell(a) - nearCell(b));
    let unseen = 0, spawned = 0;
    for (const [x, y] of cells) {
      if (!this.plans.has(`${x}:${y}`) && unseen++ >= 2) continue;
      for (const plan of this.plansAt(x, y)) {
        const gap = distance(plan.start, viewer);
        if (this.actors.has(plan.id) || gap > viewRange || viewers.some((player) => distance(player, plan.start) < 12)) continue;
        const health = plan.role === 'security' ? 3 : 2;
        const actor = { id: plan.id, role: plan.role, phase: 'waiting', maxHealth: health, health,
          look: plan.salt % 12, color: plan.role === 'security' ? '#394a66' : colors[plan.salt % colors.length],
          ...plan.start, angle: plan.angle, speed: 0, lastNear: now, plan };
        this.patrol(actor, now, 300 + plan.salt % 2200);
        this.actors.set(actor.id, actor);
        if (++localActors >= 9 || ++spawned >= 2 || this.actors.size >= maxActors) return;
      }
    }
  }

  patrol(actor, now, pause = 0) {
    const { from, to, pace, salt } = actor.plan;
    const next = distance(from, actor) >= distance(to, actor) ? from : to;
    actor.run = trip([next === from ? to : from, next], { speed: pace, dwell: 600 + salt % 4000, waitUntil: now + pause });
    actor.threat = null;
    actor.held = null;
  }

  react(actor, offender, shot, now, struck = false) {
    if (!actor.health) return;
    actor.threat = { offender, origin: { x: shot.x, y: shot.y }, until: now + 7800 };
    const weapon = actor.role === 'security' ? 'pistol' : struck && actor.role === 'worker' && actor.plan.salt % 7 === 0 ? 'bat' : actor.held;
    if (weapon) {
      if (actor.phase !== 'guard') actor.nextAttack = now + 950;
      actor.held = weapon;
      actor.phase = 'guard';
      actor.speed = 0;
      return;
    }
    if (actor.phase === 'fleeing') return;
    const { from, to } = actor.plan;
    const away = distance(from, shot) > distance(to, shot) ? from : to;
    actor.run = trip([{ x: actor.x, y: actor.y }, away], { speed: 3.1, waitUntil: now + 120 });
    actor.phase = 'fleeing';
  }

  target(shot, dx, dy, reach) {
    return nearestActor(shot, dx, dy, reach, this.actors.values(), 0.63, (actor) => actor.health > 0 && !actor.ride);
  }

  hit(actor, offender, shot, now, damage = 1) {
    if (this.actors.get(actor.id) !== actor || actor.health <= 0) return false;
    actor.health = Math.max(0, actor.health - damage);
    if (!actor.health) {
      actor.phase = 'down';
      actor.speed = 0;
      actor.threat = null;
      actor.held = null;
      actor.report = null;
      actor.recoverAt = now + 28000 + actor.plan.salt % 8500;
    } else this.react(actor, offender, shot, now, true);
    return true;
  }

  witness(offender, shot, now, directTarget, range = 36) {
    if (range <= 0) return;
    let nearest, reach = range;
    for (const actor of this.actors.values()) {
      if (actor.ride || !actor.health || actor === directTarget) continue;
      const gap = distance(actor, shot);
      if (gap > range) continue;
      const angle = Math.atan2(shot.y - actor.y, shot.x - actor.x);
      if (gap > 0 && this.area.wall(actor.x, actor.y, angle, gap) !== null) continue;
      this.react(actor, offender, shot, now);
      if (!actor.report && gap <= reach) { nearest = actor; reach = gap; }
    }
    nearest ||= directTarget?.health > 0 && !directTarget.report ? directTarget : null;
    if (nearest && !(this.incidents.get(offender) > now)) {
      nearest.report = { offender, point: { x: shot.x, y: shot.y }, at: now + 1350 };
      this.incidents.set(offender, now + 26000);
    }
  }

  update(players, now, obstacles = noObstacles) {
    const dt = this.previous === null ? 0 : clamp((now - this.previous) / 1000, 0, 0.2);
    this.previous = now;
    const viewers = [...players.values()].filter(goodViewer);
    if (now >= this.nextStream) {
      this.nextStream = now + 620;
      this.stream(viewers, now);
      for (const [id, until] of this.incidents) if (now >= until) this.incidents.delete(id);
    }
    for (const actor of this.actors.values()) {
      if(actor.ride) continue;
      if (!actor.health) {
        if (now < actor.recoverAt || viewers.some((viewer) => distance(viewer, actor.plan.start) < 16)) continue;
        Object.assign(actor, actor.plan.start, { health: actor.maxHealth, speed: 0, angle: actor.plan.angle });
        this.patrol(actor, now);
      }
      if (actor.report && now >= actor.report.at) {
        this.onReport(actor.id, actor.report.point, now, actor.report.offender);
        actor.report = null;
      }
      if (actor.threat && now >= actor.threat.until) this.patrol(actor, now, 650);
      if (actor.threat && actor.held) {
        const { offender, origin } = actor.threat;
        const suspect = players.get(offender);
        const point = suspect || origin;
        const angle = Math.atan2(point.y - actor.y, point.x - actor.x);
        actor.angle = angle;
        const reach = distance(actor, point);
        actor.speed = 0;
        const weapon = items[actor.held].weapon;
        if (suspect?.mode === 'foot' && suspect.health > 0 && reach < 24 &&
            this.area.wall(actor.x, actor.y, angle, reach) === null) {
          if (now >= actor.nextAttack && reach <= weapon.range) {
            actor.nextAttack = now + (weapon.ammo ? 2200 : 1350);
            this.onAttack(actor, offender, suspect, now, actor.held);
          } else if (!weapon.ammo && reach > weapon.range * 0.66 && distance(actor, actor.plan.start) < 45) {
            const step = Math.min(2.9 * dt, reach - weapon.range * 0.66);
            const next = { x: actor.x + Math.cos(angle) * step, y: actor.y + Math.sin(angle) * step };
            if (drySegment(this.area, actor, next)) Object.assign(actor, next, { speed: step / Math.max(dt, 0.001) });
          }
        }
        continue;
      }
      advance(actor, actor.run, now, dt, obstacles);
      if (actor.threat) actor.phase = 'fleeing';
      else {
        actor.phase = actor.speed > 0.04 ? 'walking' : 'waiting';
        if (actor.run.done) reverse(actor.run, now);
      }
    }
  }

  around(player) {
    if (!player) return [];
    const population = [];
    for (const actor of this.actors.values()) {
      if (actor.ride || distance(player, actor) > viewRange) continue;
      const { id, x, y, angle, speed, role, phase, health, maxHealth, look, color, held, siteType, name } = actor;
      population.push({ id, x, y, angle, speed, role, phase, health, maxHealth, look, color, held, siteType, name });
    }
    return population;
  }
}

module.exports = CivilianActors;
