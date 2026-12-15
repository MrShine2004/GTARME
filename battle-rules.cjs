'use strict';

const { locations } = require('./dist/survival-scenarios.js');
const { areaFor } = require('./survival-areas.cjs');
const { onWorld, spawnAt } = require('./survival-world.cjs');
const { isWater } = require('./world-geography.cjs');
const { drySegment } = require('./survival-population.cjs');

const formats = Object.freeze({
  solo: Object.freeze({ teamSize: 1, limit: 12 }),
  duo: Object.freeze({ teamSize: 2, limit: 12 }),
  squad: Object.freeze({ teamSize: 3, limit: 12 }),
});
const maxPlayers = Math.max(...Object.values(formats).map(({ limit }) => limit));
const gridSize = 18;
const twoPi = Math.PI * 2;
const terrainCache = new Map();
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const inZone = (zone, point) => distance(zone, point) <= zone.radius;
const bounding = ({ x, y, radius }) => ({ left: x - radius, top: y - radius, right: x + radius, bottom: y + radius });
const walkable = (area, { x, y }) => area.dry(x, y) && !isWater(x, y);
const cases = [
  { scale: 0.72, waitMs: 45000, moveMs: 42000, damage: 0.06 },
  { scale: 0.47, waitMs: 34000, moveMs: 36000, damage: 0.12 },
  { scale: 0.26, waitMs: 24000, moveMs: 29000, damage: 0.23 },
  { scale: 0.12, waitMs: 14000, moveMs: 23000, damage: 0.42 },
  { scale: 0.055, waitMs: 10000, moveMs: 21000, damage: 0.75 },
];

function connectedLand(area, initial) {
  const land = [initial];
  const visited = new Set(['0:0']);
  const steps = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (let index = 0; index < land.length; index++) {
    const point = land[index];
    const col = Math.round((point.x - initial.x) / gridSize);
    const row = Math.round((point.y - initial.y) / gridSize);
    for (const [dx, dy] of steps) {
      const key = `${col + dx}:${row + dy}`;
      if (visited.has(key)) continue;
      const next = { x: initial.x + (col + dx) * gridSize, y: initial.y + (row + dy) * gridSize };
      if (!inZone(initial, next) || !walkable(area, next) || !drySegment(area, point, next)) continue;
      visited.add(key);
      land.push(next);
    }
  }
  return land;
}

function spawnCandidates(area, initial, roads, doors, land) {
  const candidates = [];
  const occupied = new Set();
  const step = initial.radius * 0.22;
  function add(point) {
    const distanceToCenter = distance(initial, point);
    if (distanceToCenter < step || distanceToCenter >= initial.radius * 0.86 || !walkable(area, point)) return;
    const key = `${Math.round(point.x / 6)}:${Math.round(point.y / 6)}`;
    if (occupied.has(key)) return;
    const near = land.find((node) => distance(node, point) < gridSize * 1.3 && drySegment(area, point, node));
    if (!near) return;
    const safe = spawnAt(point);
    if (!safe || distance(safe, point) > 4 || !walkable(area, safe)) return;
    occupied.add(key);
    candidates.push({ ...safe, angle: Math.atan2(initial.y - safe.y, initial.x - safe.x) });
  }
  for (const road of roads) {
    if (road.bridge || road.length < 25) continue;
    const steps = Math.min(24, Math.max(1, Math.ceil(Math.sqrt(road.length) / 20)));
    for (let i = 0; i < steps; i++) {
      const fraction = (i + 0.5) / steps;
      add({ x: road.x + road.dx * fraction, y: road.y + road.dy * fraction });
    }
  }
  for (const { door } of doors) add({ x: door.x + door.nx * 3, y: door.y + door.ny * 3 });
  return candidates;
}

function terrain(location, count) {
  const key = `${location.id}:${count}`;
  if (!terrainCache.has(key)) terrainCache.set(key, buildTerrain(location, count));
  return terrainCache.get(key);
}

function buildTerrain(location, count) {
  const local = areaFor(location.id);
  if (!local) return null;
  const area = onWorld(local);
  const initial = { x: area.origin.x, y: area.origin.y, radius: 194 + (count - 2) * 23 };
  const box = bounding(initial);
  if (box.left < area.box.left || box.top < area.box.top || box.right > area.box.right || box.bottom > area.box.bottom ||
      !walkable(area, initial)) return null;
  const land = connectedLand(area, initial);
  if (land.length < 45 + count * 6) return null;
  const doors = area.nearDoors(box).filter(({ door, stores }) => stores.length && inZone(initial, door) &&
    land.some((point) => distance(door, point) < 27 && drySegment(area, door, point)));
  const containers = doors.reduce((sum, room) => sum + room.stores.length, 0);
  const armed = doors.filter(({ stores }) => stores.some(({ pistol, shotgun, revolver, carbine, crossbow, pumpShotgun }) =>
    pistol || shotgun || revolver || carbine || crossbow || pumpShotgun)).length;
  if (doors.length < count * 2 || containers < count * 7 || armed < count) return null;
  const roads = area.nearRoads(initial, initial.radius);
  const candidates = spawnCandidates(area, initial, roads, doors, land);
  if (candidates.length < count * 2) return null;
  return { area, initial, candidates, land };
}

function spreadSpawns(initial, candidates, count, random, preferred) {
  const offset = random() * twoPi;
  const targetRadius = initial.radius * 0.65;
  const chosen = [];
  const assigned = new Array(count);
  const order = Array.from({ length: count }, (_, index) => index)
    .sort((a, b) => Number(Boolean(preferred[b])) - Number(Boolean(preferred[a])));
  for (const i of order) {
    const angle = offset + i * twoPi / count;
    const target = preferred[i] || { x: initial.x + Math.cos(angle) * targetRadius, y: initial.y + Math.sin(angle) * targetRadius };
    let best = null, nearest = Infinity;
    for (const point of candidates) {
      const gap = distance(point, target);
      if (gap >= nearest || chosen.some((spawn) => distance(spawn, point) < 32)) continue;
      best = point;
      nearest = gap;
    }
    if (!best) return null;
    assigned[i] = { ...best };
    chosen.push(best);
  }
  return assigned;
}

function enoughLand(area, { x, y, radius }) {
  let valid = 0;
  const inner = radius * 0.58;
  for (const [dx, dy] of [[inner, 0], [-inner, 0], [0, inner], [0, -inner]]) {
    if (walkable(area, { x: x + dx, y: y + dy })) valid++;
  }
  return valid >= 3;
}

function zonePhases(area, initial, land, random) {
  let previous = initial;
  const selected = [];
  const lengthFactor = 1 + (initial.radius - 194) / 780;
  for (const { scale, waitMs, moveMs, damage } of cases) {
    const radius = Math.max(11, Math.round(initial.radius * scale));
    const candidates = land.filter((point) => distance(previous, point) <= previous.radius - radius &&
      enoughLand(area, { ...point, radius }));
    const first = Math.floor(random() * candidates.length);
    let point;
    for (let index = 0; index < candidates.length; index++) {
      const candidate = candidates[(first + index) % candidates.length];
      if (!distance(previous, candidate) || drySegment(area, previous, candidate)) { point = candidate; break; }
    }
    if (!point) return null;
    const zone = { x: point.x, y: point.y, radius };
    selected.push({ zone, damage, waitMs: Math.round(waitMs * lengthFactor), moveMs: Math.round(moveMs * lengthFactor) });
    previous = zone;
  }
  return selected;
}

function arenaFor(count, random = Math.random, region = null, preferred = []) {
  if (!Number.isInteger(count) || count < 2 || count > maxPlayers) return null;
  const offset = Math.floor(random() * locations.length) % locations.length;
  for (let i = 0; i < locations.length; i++) {
    const location = locations[(i + offset) % locations.length];
    if (region && location.id !== region) continue;
    const preset = terrain(location, count);
    if (!preset) continue;
    const { area, initial, candidates, land } = preset;
    const spawns = spreadSpawns(initial, candidates, count, random, preferred) ||
      spreadSpawns(initial, candidates, count, random, []);
    if (!spawns) continue;
    for (let attempt = 0; attempt < 5; attempt++) {
      const phases = zonePhases(area, initial, land, random);
      if (phases) return { region: location.id, label: location.label, area, spawns, initial: { ...initial }, phases, land };
    }
  }
  return null;
}

function markedArena(count, random, marks, preferred) {
  const center = {
    x: (Math.min(...marks.map(({ x }) => x)) + Math.max(...marks.map(({ x }) => x))) / 2,
    y: (Math.min(...marks.map(({ y }) => y)) + Math.max(...marks.map(({ y }) => y))) / 2,
  };
  const region = locations.map(({ id }) => ({ id, gap: distance(areaFor(id).origin, center) }))
    .sort((a, b) => a.gap - b.gap)[0].id;
  const area = onWorld(areaFor(region));
  for (const [dx, dy] of [[0, 0], [36, 0], [0, 36], [-36, 0], [0, -36], [72, 0], [0, 72], [-72, 0], [0, -72]]) {
    const point = { x: center.x + dx, y: center.y + dy };
    const radius = Math.max(194 + (count - 2) * 23, ...marks.map((mark) => distance(mark, point) + 8));
    if (radius > 480 || !walkable(area, point)) continue;
    const initial = { ...point, radius };
    const box = bounding(initial);
    if (box.left < area.box.left || box.top < area.box.top || box.right > area.box.right || box.bottom > area.box.bottom) continue;
    const land = connectedLand(area, initial);
    if (land.length < 45 + count * 6) continue;
    const candidates = land.filter((cell) => {
      const gap = distance(cell, initial);
      return gap >= radius * 0.22 && gap <= radius * 0.86;
    }).map((cell) => ({ ...cell, angle: Math.atan2(initial.y - cell.y, initial.x - cell.x) }));
    const spawns = spreadSpawns(initial, candidates, count, random, preferred) ||
      spreadSpawns(initial, candidates, count, random, []);
    if (!spawns) continue;
    const phases = zonePhases(area, initial, land, random);
    if (phases) return { region, label: 'Зона на карте', area, spawns, initial, phases, land };
  }
  return null;
}

function createState(format, host, now, publicRoom) {
  const name = Object.hasOwn(formats, format) ? format : 'solo';
  return { phase: 'lobby', format: name, ...formats[name], host, createdAt: now, publicRoom: Boolean(publicRoom),
    ready: new Set(), teams: new Map(), winner: null, current: null, next: null };
}

function startMatch(state, members, now, random = Math.random, chooseArena = arenaFor, practice = false) {
  if (state.phase !== 'lobby' || members.size > state.limit || (practice ? members.size !== 1 :
    members.size < 2 || [...members.keys()].some((id) => !state.ready.has(id)))) return null;
  const hostSpawn = members.get(state.host)?.preferredSpawn;
  const nearestRegion = !state.region && hostSpawn && locations
    .map(({ id }) => ({ id, gap: distance(areaFor(id).origin, hostSpawn) }))
    .sort((a, b) => a.gap - b.gap)[0]?.id;
  const count = Math.max(2, members.size);
  const preferred = [...members.values()].map((member) => member.preferredSpawn);
  const arena = state.replayArena?.spawns.length >= count ? state.replayArena : state.marks?.length ? markedArena(count, random, state.marks, preferred) :
    chooseArena(count, random, state.region || nearestRegion, preferred);
  if (!arena) return null;
  const seats = Math.min(state.teamSize, Math.ceil(members.size / 2));
  state.teams = new Map([...members.keys()].map((id, index) => [id, Math.floor(index / seats) + 1]));
  state.phase = 'active';
  if (practice) {
    state.practiceUntil = now + 120_000;
    state.publicRoom = false;
  }
  state.arena = arena;
  state.startedAt = now;
  state.nextDamageAt = now + 1000;
  updateZone(state, now);
  return arena;
}

function updateZone(state, now) {
  let start = state.startedAt;
  let from = state.arena.initial;
  for (const { zone, waitMs, moveMs, damage } of state.arena.phases) {
    const closesAt = start + waitMs;
    const endsAt = closesAt + moveMs;
    if (now < endsAt) {
      const progress = Math.min(1, Math.max(0, (now - closesAt) / moveMs));
      state.current = {
        x: from.x + (zone.x - from.x) * progress,
        y: from.y + (zone.y - from.y) * progress,
        radius: from.radius + (zone.radius - from.radius) * progress,
      };
      state.next = zone;
      state.stage = now < closesAt ? 'waiting' : 'shrinking';
      state.endsAt = now < closesAt ? closesAt : endsAt;
      state.damage = damage;
      return;
    }
    start = endsAt;
    from = zone;
  }
  const limit = start + 120000;
  const progress = Math.min(1, Math.max(0, (now - start) / (limit - start)));
  state.current = { ...from, radius: from.radius * (1 - progress) };
  state.next = null;
  state.stage = 'final';
  state.endsAt = limit;
  state.damage = 1;
}

const asPoint = (member) => member;
const reduceHealth = (member, damage) => { member.health = Math.max(0, member.health - damage); };

function advance(state, members, now, { pointOf = asPoint, damage = reduceHealth } = {}) {
  if (state.phase !== 'active') return state;
  const deploying = state.flight && !state.flightComplete;
  if (!deploying) updateZone(state, now);
  if (!deploying && now >= state.nextDamageAt) {
    const elapsed = Math.min(3, 1 + Math.floor((now - state.nextDamageAt) / 1000));
    state.nextDamageAt = now + 1000;
    for (const member of members.values()) {
      if (member.health > 0 && !inZone(state.current, pointOf(member))) damage(member, state.damage * elapsed);
    }
  }
  const livingTeams = new Set([...members].filter(([, member]) => member.health > 0)
    .map(([id]) => state.teams.get(id)));
  const complete = state.practiceUntil ? livingTeams.size === 0 || now >= state.practiceUntil :
    livingTeams.size <= 1 || state.stage === 'final' && now >= state.endsAt;
  if (complete) {
    const team = livingTeams.size === 1 ? livingTeams.values().next().value : null;
    state.phase = 'finished';
    state.finishedAt = now;
    state.winner = team ? { team, ids: [...state.teams].filter(([, assigned]) => team === assigned).map(([id]) => id) } : null;
  }
  return state;
}

function view(state, members, selfId, now) {
  return {
    phase: state.phase, format: state.format, teamSize: state.teamSize, limit: state.limit, host: state.host,
    publicRoom: state.publicRoom, climate: state.climate,
    region: state.region || null,
    marks: state.marks || [],
    ...(state.flight && !state.flightComplete ? { flight: state.flight } : {}),
    ...(state.flightComplete && state.flight && now < state.flight.ends ? { aircraft: state.flight } : {}),
    zoneError: Boolean(state.zoneError),
    spawnSelected: Boolean(members.get(selfId)?.preferredSpawn),
    participants: [...members].map(([id, member]) => ({ ...(member.name ? {name:member.name} : {}),
      id, ready: state.ready.has(id), team: state.teams.get(id) || null, alive: member.health > 0,
    })),
    yourTeam: state.teams.get(selfId) || null, winner: state.winner,
    arena: state.arena?.label || null, current: state.current, next: state.next,
    ...(state.practiceUntil ? { practice: true, practiceRemainingMs: Math.max(0, state.practiceUntil - now) } : {}),
    remainingMs: state.phase === 'active' ? Math.max(0, state.endsAt - now) : 0,
    stage: state.stage || null,
  };
}

module.exports = { formats, arenaFor, createState, startMatch, advance, view };
