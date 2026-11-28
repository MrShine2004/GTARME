'use strict';

const { coordinates, drySegment } = require('./survival-population.cjs');
const { rotation } = require('./dist/room-geometry.js');

const gaits = Object.freeze({
  crouch: { sound: 0.9, silhouette: 0.58 },
  slow: { sound: 2.25, silhouette: 0.80 },
  walk: { sound: 4.7, silhouette: 1 },
  run: { sound: 13.3, silhouette: 1.12 },
});
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const floor = (actor) => actor.inside || null;
const stagger = (id) => (Math.abs(id) * 23) % 109;

function footstep(member) {
  const gait = gaits[member.gait] || gaits.walk;
  return gait.sound * (member.inside ? 1.15 : 1);
}

function noticesSight(room, z, prey, from, at, sees) {
  const gap = distance(from, at);
  const optics = gaits[prey.gait] || gaits.walk;
  const range = (z.inside ? 15 : 29 * (prey.visibility ?? room.visibility)) * optics.silhouette * (prey.moving === false ? 0.86 : 1);
  if (gap > range || prey.health <= 0) return false;
  // Immediately adjacent movement can be noticed on either side. Beyond that the
  // usable distance shrinks steadily toward the edge of the visual field.
  if (gap > 1.35 && Number.isFinite(z.angle)) {
    const heading = z.angle + (z.inside ? rotation(room.area.byBuilding.get(z.inside)) : 0);
    const facing = Math.cos(Math.atan2(at.y - from.y, at.x - from.x) - heading);
    if (facing <= -0.17 || gap > range * (0.37 + 0.63 * Math.max(0, facing))) return false;
  }
  return sees(room, z, prey);
}

function noticeNoise(room, z, from, noises, visible) {
  let best, signal = 0;
  for (const sound of noises) {
    const cross = floor(z) !== floor(sound);
    if (cross && z.inside && sound.inside) continue;
    const gap = distance(from, sound.at);
    if (gap >= sound.range) continue;
    const building = cross && room.area.byBuilding.get(z.inside || sound.inside);
    const blocked = cross ? room.closed.has(building?.id) && !building.windows?.some(({ id }) => room.openWindows?.has(id)) :
      !visible(room.area, z, sound);
    const range = sound.range * (blocked ? 0.39 : cross ? 0.76 : 1);
    const strength = range - gap;
    if (strength <= signal) continue;
    signal = strength;
    best = sound;
  }
  return best;
}

function selectWanderPoint(room, z, now, visible) {
  const { area } = room;
  if (z.nextStroll > now) return z.stroll;
  z.nextStroll = now + 3200 + stagger(z.id) * 37;
  z.stroll = null;
  const phase = Math.floor(now / 1200) * 2.399963 + z.id * 1.819;
  if (z.inside) {
    const site = area.byBuilding.get(z.inside);
    for (let i = 0; i < 4; i++) {
      const angle = phase + i * 1.57;
      const p = { x: Math.max(0.9, Math.min(site.width - 0.9, z.x + Math.cos(angle) * 2.5)),
        y: Math.max(0.9, Math.min(site.height - 1.2, z.y + Math.sin(angle) * 2.5)), inside: z.inside };
      if (distance(z, p) < 0.6 || !visible(area, z, p)) continue;
      z.stroll = p;
      break;
    }
    return z.stroll;
  }
  if (!z.anchor) z.anchor = z.home?.inside ? area.byBuilding.get(z.home.inside).door : z.home || { x: z.x, y: z.y };
  const radius = z.resident ? 15 : 36;
  const away = distance(z, z.anchor);
  const toward = Math.atan2(z.anchor.y - z.y, z.anchor.x - z.x);
  for (let i = 0; i < 6; i++) {
    const angle = away > radius ? toward + [0, 0.52, -0.52, 1.05, -1.05, 1.57][i] : phase + i * 1.13;
    const length = (z.resident ? 5.8 : 9.5) * (i < 3 ? 1 : 0.60);
    const p = { x: z.x + Math.cos(angle) * length, y: z.y + Math.sin(angle) * length, inside: null };
    if (distance(p, z.anchor) > Math.max(radius + 1, away) || !drySegment(area, z, p)) continue;
    z.stroll = p;
    break;
  }
  return z.stroll;
}

function updateZombies(room, living, noises, now, dt, hooks) {
  const { area } = room;
  const candidates = living.map((member) => ({ member, at: coordinates(area, member) }));
  const audible = noises.map((noise) => ({ ...noise, at: coordinates(area, noise) }));
  let vocalBudget = 2;
  for (const z of room.zombies) {
    if (z.health <= 0) continue;
    const from = coordinates(area, z);
    if (z.resident && !candidates.some(({ at }) => distance(from, at) <= 94)) continue;
    if (z.swing) {
      if (z.swing.at <= now) hooks.finishAttack?.(room, z, now);
      continue;
    }
    if (z.staggerUntil > now) continue;

    const staleTarget = z.pursuing && (z.pursuing.health <= 0 ||
      room.members && !room.members.has(z.pursuing.id));
    if (!(z.senseAt > now) || staleTarget) {
      z.senseAt = now + 155 + stagger(z.id);
      let best = Infinity;
      z.pursuing = null;
      for (const { member, at } of candidates) {
        const gap = distance(from, at);
        if (gap >= best || !noticesSight(room, z, member, from, at, hooks.sees)) continue;
        z.pursuing = member;
        best = gap;
      }
      if (z.pursuing) {
        const { x, y, inside } = z.pursuing;
        z.trail = { x, y, inside, until: now + 5600 };
      } else {
        const sound = noticeNoise(room, z, from, audible, hooks.visible);
        if (sound) z.trail = { x: sound.x, y: sound.y, inside: sound.inside, until: now + 4200 };
      }
    }

    const prey = z.pursuing;
    if (vocalBudget && !(z.vocalAt > now) && candidates.some(({ at }) => distance(from, at) < (prey ? 25 : 14))) {
      const variation = stagger(z.id);
      const scheduled = Number.isFinite(z.vocalAt);
      z.vocalAt = now + (prey ? 3600 : 8700) + variation * 31;
      if (scheduled || prey) {
        hooks.vocalize?.(room, z, now, Boolean(prey));
        vocalBudget--;
      }
    }
    if (prey?.health > 0 && floor(prey) === floor(z) && distance(z, prey) < (prey.vehicle ? 2.6 : 1.15) &&
        hooks.sees(room, z, prey)) {
      hooks.attack(room, z, prey, now);
      continue;
    }
    if (z.trail?.until > now) {
      if (floor(z) !== floor(z.trail)) hooks.approachDoor(room, z, z.trail, now, dt);
      else if (distance(z, z.trail) > 0.62) hooks.direct(z, z.trail, dt, room);
      continue;
    }
    const waypoint = z.route?.[z.waypoint];
    if (waypoint) {
      if (z.inside) hooks.approachDoor(room, z, { inside: null }, now, dt);
      else if (distance(z, waypoint) > 0.8) hooks.direct(z, waypoint, dt * 0.70, room);
      else z.waypoint++;
      continue;
    }
    if (z.route) continue;
    const stroll = selectWanderPoint(room, z, now, hooks.visible);
    if (stroll && distance(z, stroll) > 0.35) hooks.direct(z, stroll, dt * 0.31, room);
  }
}

module.exports = { footstep, updateZombies };
