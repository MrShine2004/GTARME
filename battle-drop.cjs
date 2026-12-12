'use strict';

const { spawnAt } = require('./survival-world.cjs');
const { isWater } = require('./world-geography.cjs');
const { hash } = require('./survival-population.cjs');

const loot = [
  {}, { ammo: 9, water: 1 }, { pistol: 1, ammo: 9 }, { revolver: 1, ammo: 7 },
  { shotgun: 1, shells: 6 }, { kits: 1, food: 1 }, { backpack: 1, bandage: 1 },
  { crossbow: 1, bolts: 5 }, { knife: 1, bandage: 2 }, { rifleRounds: 9, kits: 1 },
  { carbine: 1, rifleRounds: 12 }, { pumpShotgun: 1, shells: 7 }, { sniper: 1, rifleRounds: 7 },
  { nightVision: 1, water: 1 }, { shells: 6, bandage: 1 }, { pistol: 1, ammo: 12 }, { thermalVision: 1, bandage: 1 },
];

function contents(seed, key) {
  return { ...loot[hash(key, seed) % loot.length] };
}

function caches(arena, seed) {
  const eligible = arena.land.filter((p) => Math.hypot(p.x - arena.initial.x, p.y - arena.initial.y) < arena.initial.radius * 0.92)
    .map((point) => ({ point, rank: hash(`${point.x},${point.y}`, seed) })).sort((a, b) => a.rank - b.rank);
  const result = [];
  const limit = Math.round(arena.initial.radius / 12);
  for (const { point } of eligible) {
    if (result.some((cache) => Math.hypot(cache.x - point.x, cache.y - point.y) < 24)) continue;
    const key = `supply:${point.x},${point.y}`;
    const stock = contents(seed, key);
    if (!Object.keys(stock).length) continue;
    result.push({ ...point, key, inside: null, store: { label: 'Полевой тайник', ...stock } });
    if (result.length >= limit) break;
  }
  return result;
}

function flightFor({ initial }, now, random = Math.random) {
  const angle = random() * Math.PI * 2;
  const dx = Math.cos(angle), dy = Math.sin(angle);
  const offset = (random() - 0.5) * initial.radius * 0.65;
  const length = initial.radius * 1.12;
  const x = initial.x - dy * offset, y = initial.y + dx * offset;
  return { from: { x: x - dx * length, y: y - dy * length },
    to: { x: x + dx * length, y: y + dy * length }, angle, started: now,
    ends: now + 18_000 + initial.radius * 22, height: 75 + initial.radius * 0.43 };
}

function planePosition(flight, now) {
  const t = Math.max(0, Math.min(1, (now - flight.started) / (flight.ends - flight.started)));
  return { x: flight.from.x + (flight.to.x - flight.from.x) * t,
    y: flight.from.y + (flight.to.y - flight.from.y) * t };
}

function action(member, name) {
  const drop = member.drop;
  if (drop?.stage === 'plane' && name === 'jump') {
    drop.stage = 'fall';
    return 'Прыжок. Управляйте направлением и раскройте парашют заранее для дальнего полёта.';
  }
  if (drop?.stage === 'fall' && name === 'parachute') {
    drop.stage = 'chute';
    return 'Парашют раскрыт.';
  }
  return 'Это действие сейчас недоступно.';
}

function step(room, member, now, dt) {
  const { battle, area } = room;
  const drop = member.drop;
  if (drop.stage === 'plane') {
    Object.assign(member, planePosition(battle.flight, now));
    if (now >= battle.flight.ends) drop.stage = 'fall';
    return;
  }
  if (drop.height <= 27) drop.stage = 'chute';
  const fast = drop.stage === 'fall';
  const move = now - member.last < 550 && member.move || { x: 0, y: 0 };
  const normalization = Math.max(1, Math.hypot(move.x, move.y));
  const horizontal = (fast ? 9.5 : 7.2) * dt / normalization;
  member.x = Math.max(area.box.left + 1, Math.min(area.box.right - 1, member.x + move.x * horizontal));
  member.y = Math.max(area.box.top + 1, Math.min(area.box.bottom - 1, member.y + move.y * horizontal));
  drop.height = Math.max(0, drop.height - (fast ? 26 : 5.4) * dt);
  if (drop.height > 0) return;
  const safe = area.dry(member.x, member.y) && !isWater(member.x, member.y) ? member : spawnAt(member);
  if (safe && area.dry(safe.x, safe.y) && !isWater(safe.x, safe.y)) Object.assign(member, { x: safe.x, y: safe.y });
  else {
    const nearest = battle.arena.land.reduce((best, p) => !best ||
      Math.hypot(p.x - member.x, p.y - member.y) < Math.hypot(best.x - member.x, best.y - member.y) ? p : best, null);
    Object.assign(member, { x: nearest.x, y: nearest.y });
  }
  delete member.drop;
}

module.exports = { flightFor, planePosition, action, step, contents, caches };
