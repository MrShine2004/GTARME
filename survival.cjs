'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { areaFor } = require('./survival-areas.cjs');
const { onWorld, spawnAt } = require('./survival-world.cjs');
const { difficulty } = require('./dist/survival-scenarios.js');
const { daylight, moonlight, lighting, presets, climateTime } = require('./dist/weather-view.js');
const { radianceGlow } = require('./dist/environment-view.js');
const { gradeAt, radianceAt } = require('./world-environment.cjs');
const { walkingFactor } = require('./dist/world-elevation.js');
const { seedPopulation, migrations, coordinates, streamResidents, supplyCount } = require('./survival-population.cjs');
const { footstep, updateZombies } = require('./survival-ai.cjs');
const { canSeeAcross } = require('./survival-apertures.cjs');
const transport = require('./survival-transport.cjs');
const work = require('./survival-work.cjs');
const { emit, audible } = require('./survival-sound.cjs');
const { nearestActor } = require('./actor-targeting.cjs');
const { finishReload, weaponAction, pelletAngles } = require('./weapon-action.cjs');
const { BattleSessions, isCommand: isBattleCommand } = require('./battle-sessions.cjs');
const { advance: advanceBattle } = require('./battle-rules.cjs');
const battleDrop = require('./battle-drop.cjs');
const { items, itemKeys, carry, inventory, weight, fits, canLosePack, outerwear, stackLimit,
  copiesOf, setCopies, gearList, compactGear } = require('./survival-inventory.cjs');
const { toWorld, toLocal, rotation } = require('./dist/room-geometry.js');
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const near = ({ x, y }, radius) => ({ left: x - radius, right: x + radius, top: y - radius, bottom: y + radius });
function layoutFor(area, member) {
  const { x, y } = coordinates(area, member);
  return `${area.layout}:${Math.floor(x / 48)}:${Math.floor(y / 48)}:${member.inside || ''}`;
}
const profileDigest = (key) => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key) ?
  createHash('sha256').update(key, 'hex').digest('hex') : null;
const tabIdentity = (id, token) => typeof token === 'string' && /^[a-f0-9]{48}$/.test(token) ?
  'tab:' + createHash('sha256').update(id + ':' + token).digest('hex') : id;
const publicCode = (level) => level === 'normal' ? 'public' : `public:kozmo:${level}`;
const doorIn = (b) => ({ x: b.width / 2, y: b.height - 0.9 });
const provisions = {
  food: { restore: { fed: 35 }, done: 'Вы поели.' },
  water: { restore: { thirst: 45 }, done: 'Вы выпили воду.' },
  snacks: { restore: { fed: 22, stamina: 14 }, done: 'Вы съели сухой паёк.' },
  thermos: { restore: { warmth: 23, thirst: 24 }, done: 'Чай согрел и утолил жажду.' },
};
const unloadPack = 'Сначала переложите лишние вещи из рюкзака.';
const transferCount = (value, maximum, fallback) => Math.min(maximum,
  value === 'all' ? maximum : value == null ? fallback : Number.isSafeInteger(value) ? Math.max(0, value) : 0);
const groundIds = new WeakMap();
let groundSerial = 0;
function groundId(pile) {
  if (!groundIds.has(pile)) groundIds.set(pile, ++groundSerial);
  return groundIds.get(pile);
}

function takeItem(member, item, count, gear) {
  member[item] += count;
  if (!items[item].weapon) return;
  const taken = gearList(gear);
  const copies = copiesOf(member, item);
  for (let index = 0; index < count; index++) copies.push(taken[index] || { rounds: 0, condition: 100 });
  setCopies(member, item, copies);
}

function removeItem(member, item, count, heldFirst = false) {
  const worn = outerwear(member);
  const copies = copiesOf(member, item);
  const moved = copies.splice(heldFirst ? 0 : -count, count);
  if (moved.length) setCopies(member, item, copies);
  member[item] -= count;
  if (member[item]) return moved;
  if (member.weapon === item) {
    member.weapon = null;
    member.reload = null;
  }
  if (member.optics === item) member.optics = null;
  if (item === worn) {
    member.coat = false;
    member.outerwear = null;
  }
  if (item === 'backpack') member.pack = false;
  return moved;
}

function bestSpare(member, item) {
  const copies = copiesOf(member, item);
  let best = 0;
  for (let index = 1; index < copies.length; index++) {
    if (copies[index].condition > copies[best].condition) best = index;
  }
  if (!best) return false;
  [copies[0], copies[best]] = [copies[best], copies[0]];
  setCopies(member, item, copies);
  return true;
}

function equip(member, item, action) {
  const definition = items[item];
  if (definition.weapon || definition.optics) {
    const active = member.weapon === item || member.optics === item;
    if (action === 'equip' && active || action === 'unequip' && !active) return 'Снаряжение уже в нужном состоянии.';
    member.weapon = !active && definition.weapon ? item : null;
    if (member.weapon && definition.copies && !member.gear[item]?.condition) bestSpare(member, item);
    member.optics = !active && definition.optics ? item : null;
    member.reload = null;
    return active ? 'Предмет убран.' : `${definition.label}: в руках.`;
  }
  if (definition.equipment === 'outerwear') {
    const active = outerwear(member) === item;
    if (action === 'unequip' && !active) return 'Верхняя одежда уже снята.';
    const putOn = action === 'equip' || action === 'use-item' && !active;
    member.coat = putOn && item === 'jacket';
    member.outerwear = putOn ? item : null;
    return putOn ? `${definition.label}: на персонаже.` : 'Верхняя одежда снята.';
  }
  if (definition.equipment === 'pack') {
    const putOn = action === 'equip' || action === 'use-item' && !member.pack;
    if (!putOn && member.pack && !canLosePack(member)) return unloadPack;
    member.pack = putOn;
    return putOn ? 'Вместительный рюкзак надет.' : 'Вместительный рюкзак снят.';
  }
  return action === 'use-item' ? null : 'Этот предмет не экипируется.';
}

function containerAt(room, building, member) {
  if (member.vehicle || member.drop || member.downedUntil || member.health <= 0) return null;
  const cache = room.battleCaches?.find((entry) => entry.inside === member.inside && distance(entry, member) <= 1.65 &&
    visible(room.area, member, entry) && !room.searched.has(entry.key));
  if (cache) return cache;
  if (!building) return null;
  const index = building.stores.findIndex((store) => distance(member, store) <= 1.65);
  return index < 0 ? null : { key: building.id + ':' + index, store: building.stores[index] };
}

function contents(room, { key, store }) {
  if (room.searched.has(key)) return {};
  if (room.stock.has(key)) return room.stock.get(key);
  if (room.battle?.flight) return key.startsWith('supply:') ? Object.fromEntries(Object.entries(store).filter(([item]) => items[item])) :
    battleDrop.contents(room.seed, key);
  return Object.fromEntries(itemKeys.map((type) =>
    [type, supplyCount(room, key + ':' + type, store[type] || 0)]));
}

function takeLoot(room, member, container, requested, now, quantity) {
  const { key } = container;
  const stock = contents(room, container);
  const stored = room.storedGear.get(key);
  let taken = 0;
  for (const type of requested) {
    const gear = stored?.[type]?.[0];
    const count = transferCount(quantity, Math.min(stock[type] || 0, fits(member, type, gear)), Infinity);
    if (!count) continue;
    takeItem(member, type, count, stored?.[type]?.splice(0, count));
    if (stored?.[type]) {
      if (!stored[type].length) delete stored[type];
      if (!Object.keys(stored).length) room.storedGear.delete(key);
    }
    stock[type] -= count;
    taken += count;
  }
  const remaining = Object.values(stock).some(Boolean);
  if (!remaining) {
    room.stock.delete(key);
    room.searched.set(key, true);
  } else if (taken) room.stock.set(key, stock);
  if (taken) emit(room, member, items[requested[0]].handling || 'inventory', now);
  const [item] = requested;
  if (!taken && requested.length === 1 && stock[item] > 0 && member[item] >= stackLimit(item)) return 'Такой предмет уже есть при себе.';
  return taken ? 'Припасы добавлены в инвентарь.' : remaining ?
    'Предмет недоступен или в рюкзаке нет места.' : 'Контейнер уже пуст.';
}

function depositLoot(room, member, container, item, now, quantity) {
  if (!member[item]) return 'Этого предмета нет в рюкзаке.';
  const { key } = container;
  const stock = contents(room, container);
  const count = transferCount(quantity, Math.min(member[item], 250 - (stock[item] || 0)), 1);
  if (count <= 0) return 'В контейнере больше нет места для этого предмета.';
  if (item === 'backpack' && member.pack && !canLosePack(member, true)) return unloadPack;
  const gear = removeItem(member, item, count);
  if (gear.length) {
    const stored = room.storedGear.get(key) || {};
    (stored[item] ||= []).push(...gear);
    room.storedGear.set(key, stored);
  }
  stock[item] = (stock[item] || 0) + count;
  room.stock.set(key, stock);
  room.searched.delete(key);
  emit(room, member, items[item].handling || 'inventory', now);
  return 'Предмет оставлен в контейнере.';
}

function pickGround(room, member, pile, now, quantity) {
  const gear = gearList(pile.gear);
  const count = transferCount(quantity, Math.min(pile.count, fits(member, pile.item, gear[0])), Infinity);
  if (!count) return 'Укажите доступное количество. Проверьте место в рюкзаке.';
  takeItem(member, pile.item, count, gear.slice(0, count));
  emit(room, member, items[pile.item].handling || 'inventory', now);
  pile.count -= count;
  if (!pile.count) room.ground.splice(room.ground.indexOf(pile), 1);
  else if (gear.length) pile.gear = compactGear(gear.slice(count));
  return 'Предмет подобран.';
}

function indoorClear(building, x, y) {
  return x >= 0.35 && y >= 0.35 && x <= building.width - 0.35 &&
    (y <= building.height - 0.35 || y < building.height && inOpening(building, x)) &&
    !building.stores.some((item) => Math.abs(item.x - x) < 0.85 && Math.abs(item.y - y) < 0.57);
}

function visible(area, actor, target) {
  if ((actor.inside || null) !== (target.inside || null)) return false;
  const length = distance(actor, target);
  if (length < 0.1) return true;
  const angle = Math.atan2(target.y - actor.y, target.x - actor.x);
  if (!actor.inside) return area.wall(actor.x, actor.y, angle, length) === null;
  const building = area.byBuilding.get(actor.inside);
  for (let i = 0.35; i < length - 0.25; i += 0.28) {
    if (!indoorClear(building, actor.x + Math.cos(angle) * i, actor.y + Math.sin(angle) * i)) return false;
  }
  return true;
}

function sees(room, a, b, beam, beamCos) {
  const { area } = room;
  if (a.inside === b.inside) {
    const light = b.visibility ?? a.visibility ?? room.visibility;
    const ambient = ambientSight(a, light);
    const ambientRange = a.inside ? (room.shelter===a.inside && room.powerUntil>room.last ? 32 : 18) : ambient;
    const reach = beam > ambientRange && Math.cos(Math.atan2(b.y - a.y, b.x - a.x) - a.angle) >= beamCos ? beam : ambientRange;
    return distance(a, b) <= reach && visible(area, a, b);
  }
  if (a.inside && b.inside) return false;
  const building = area.byBuilding.get(a.inside || b.inside);
  return canSeeAcross(building, a, b, { doorOpen: !room.closed.has(building.id), openWindows: room.openWindows },
    (from, to) => visible(area, from, to));
}

function viewOptics(actor) {
  if (actor.health <= 0 || actor.vehicle) return 1;
  return items[actor.optics]?.optics || (actor.weapon === 'sniper' ? 1.65 : 1);
}

function viewMode(actor) {
  return actor.health > 0 && !actor.vehicle && !actor.drop ? items[actor.optics]?.vision : undefined;
}

function ambientSight(actor, light) {
  const mode = viewMode(actor);
  if (mode === 'thermal') return 57;
  return 62 * (mode === 'night' ? Math.max(0.82, light) : light) * viewOptics(actor);
}

function viewBeam(actor) {
  return actor.flashlightOn && actor.health > 0 && !actor.vehicle && !actor.drop ? actor.inside ? 24 : 49 : 0;
}

function nearestWindow(room, actor) {
  if (actor.vehicle) return null;
  const { area } = room;
  const at = coordinates(area, actor);
  const buildings = actor.inside ? [area.byBuilding.get(actor.inside)] : area.nearDoors(near(at, 2));
  let best = null, nearest = 1.65;
  for (const building of buildings) {
    if (!actor.inside && toLocal(building, at.x, at.y).y < building.height) continue;
    for (const shutter of building.windows) {
      const gap = Math.hypot(at.x - shutter.worldX, at.y - shutter.worldY);
      if (gap >= nearest) continue;
      best = shutter;
      nearest = gap;
    }
  }
  return best;
}

function inView(area, viewer, target) {
  const from = coordinates(area, viewer), to = coordinates(area, target);
  if (distance(from, to) < 3 || !Number.isFinite(viewer.angle)) return true;
  const direction = Math.atan2(to.y - from.y, to.x - from.x);
  return Math.cos(direction - viewer.angle) >= (viewMode(viewer) || viewOptics(viewer) > 1 ? 0.78 : -0.28);
}

function move(area, actor, dx, dy, outside = area.dry) {
  const clear = actor.inside ? (x, y) => indoorClear(area.byBuilding.get(actor.inside), x, y) : outside;
  if (clear(actor.x + dx, actor.y)) actor.x += dx;
  if (clear(actor.x, actor.y + dy)) actor.y += dy;
}

const inOpening = (room, x) => Math.abs(x - room.width / 2) <= 0.74 / room.scale;

function walk(member, dx, dy, closed = new Set(), area = areaFor('kozmo'), weather) {
  const { byBuilding } = area;
  const dry = weather?.waterFreeze >= 0.42 && area.permitsIce ?
    (x, y) => area.dry(x, y) || area.permitsIce(x, y, weather, 2) : area.dry;
  const room = byBuilding.get(member.inside);
  const from = room ? toWorld(room, member.x, member.y) : member;
  const next = { x: from.x + dx, y: from.y + dy };
  if (room) {
    const local = toLocal(room, next.x, next.y);
    if (!closed.has(room.id) && local.y >= room.height && inOpening(room, member.x) && inOpening(room, local.x) && dry(next.x, next.y)) {
      Object.assign(member, next, { inside: null });
      return;
    }
    move(area, member, local.x - member.x, local.y - member.y);
    return;
  }
  for (const building of area.nearDoors(near(next, 4))) {
    if (closed.has(building.id) || distance(next, building.door) > 4) continue;
    const start = toLocal(building, from.x, from.y);
    const end = toLocal(building, next.x, next.y);
    if (start.y >= building.height - 0.005 && end.y < building.height &&
        inOpening(building, start.x) && inOpening(building, end.x) && indoorClear(building, end.x, end.y)) {
      Object.assign(member, end, { inside: building.id });
      return;
    }
  }
  move(area, member, dx, dy, dry);
}

function newMember(id, origin, now, temperature) {
  const month = new Date(now).getUTCMonth();
  const baseLayer = Number.isFinite(temperature) ? temperature < 9 : month <= 3 || month >= 9;
  return { ...Object.fromEntries(itemKeys.map((item) => [item, 0])),
    id, ...origin, inside: null, health: 3, last: now, lastShot: -Infinity, baseLayer,
    weapon: null, gear: {}, reload: null, outerwear: null, pack: false,
    needs: { thirst: 96, fed: 94, warmth: 95, stamina: 100, wounds: 0 }, coat: false, move: { x: 0, y: 0 } };
}

function sustain(member, dt, conditions) {
  const needs = member.needs;
  const { x, y, pace = member.move.run ? 'sprint' : 'walk' } = member.move;
  const moving = !member.vehicle && Boolean(x || y);
  if (needs.stamina < 6) member.exhausted = true;
  else if (needs.stamina >= 25) member.exhausted = false;
  const running = moving && pace === 'sprint' && !member.inside && !member.exhausted;
  member.gait = running ? 'run' : pace === 'slow' || pace === 'crouch' ? pace : 'walk';
  member.moving = moving;
  needs.thirst = Math.max(0, needs.thirst - dt * (running ? 0.075 : 0.037));
  needs.fed = Math.max(0, needs.fed - dt * (running ? 0.04 : 0.017));
  const temperature = conditions?.temperature ?? 12;
  const jacket = outerwear(member);
  const insulation = jacket === 'jacket' ? 11 : (member.baseLayer ? 6 : 0) + (jacket === 'raincoat' ? 2 : 0);
  const rain = (conditions?.rainVisual || 0) * (jacket === 'raincoat' ? 0.8 : 5);
  const wind = (conditions?.windSpeed || 0) * (jacket === 'raincoat' ? 0.20 : 0.40);
  const exposed = (member.inside ? Math.max(12, temperature + 10) : temperature) + insulation -
    (member.inside ? 0 : rain + wind);
  const warmthRate = Math.max(-0.26, Math.min(0.22, (exposed - 7) * 0.014));
  needs.warmth = Math.max(0, Math.min(100, needs.warmth + dt * warmthRate));
  const strain = Math.max(0, (35 - Math.min(needs.thirst, needs.fed, needs.warmth)) / 35);
  const staminaRate = running ? -3.2 : moving ? 2.3 : 5.5;
  needs.stamina = Math.max(0, Math.min(100 - strain * 45 - needs.wounds * 12, needs.stamina + dt * staminaRate));
  const baseSpeed = member.inside ? 3 : running ? 6.8 : 4.25;
  const paceFactor = member.gait === 'crouch' ? 0.40 : member.gait === 'slow' ? 0.60 : 1;
  return baseSpeed * paceFactor * (1 - strain * 0.32 - needs.wounds * 0.12);
}

function createRoom({ code, publicRoom, region, level, seed, started, battle }, now) {
  const start = areaFor(region);
  if (!start) return null;
  const area = onWorld(start);
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const room = { code, publicRoom, area, level, seed, phase: 'active', visibility: 1,
    nextHorde: now + 300000 / difficulty[level].alert, nextWanderer: now + 95000 / difficulty[level].alert,
    members: new Map(), characters: new Map(), zombies: [], searched: new Map(), stock: new Map(), storedGear: new Map(), ground: [],
    boards: new Map(), closed: new Set(), openWindows: new Set(), flashes: [], noises: new Map(), effects: [], soundSerial: 0,
    serial: 0, last: now, lastActive: now, started, fleet: transport.createTransport(start, now, { random }),
    settled: start.box, openedBlocks: new Set(), clearedBlocks: new Map() };
  room.fleet.exitClear = (p) => area.dry(p.x, p.y);
  if (!battle) seedPopulation({ ...room, area: start }, { indoor: false });
  room.initialResidents = room.zombies.length;
  room.serial = room.zombies.at(-1)?.id || 0;
  return room;
}

class Survival {
  constructor(conditionsAt = () => null, { save } = {}) {
    this.rooms = save?.load(Date.now(), createRoom) || new Map();
    this.save = save;
    this.emptyLimit = save ? 7 * 86400000 : 1800000;
    this.membership = new Map();
    this.activeProfiles = new Map();
    this.conditionsAt = conditionsAt;
    this.battleSessions = new BattleSessions(this, createRoom, newMember);
    this.zombieHooks = { sees, visible, direct: this.direct.bind(this), approachDoor: this.approachDoor.bind(this),
      attack: this.attackByZombie.bind(this), finishAttack: this.finishZombieSwing.bind(this),
      vocalize: (room, z, now, active) => emit(room, z, 'zombie-growl', now, active ? 25 : 14) };
  }

  leave(id, now = Date.now()) {
    const room = this.membership.get(id);
    if (!room) return;
    if (room.battle) return this.battleSessions.leave(room, id, now);
    const character = room.members.get(id);
    delete character.evacuating;
    work.cancel(character);
    this.unseat(room, character, room.last);
    character.move = { x: 0, y: 0 };
    character.reload = null;
    room.characters.set(character.key || id, character);
    if (!character.profile && room.characters.size > 24) {
      const guest = [...room.characters].find(([, actor]) => !actor.profile);
      if (guest) room.characters.delete(guest[0]);
    }
    room.members.delete(id);
    this.membership.delete(id);
    if (character.profile) this.activeProfiles.delete(character.profile);
  }

  unload(room, now) {
    if (this.save?.archive && !this.save.archive(room, now)) return false;
    return this.rooms.delete(room.code);
  }

  restoreRoom(code, now) {
    if (!code || !this.save?.has?.(code)) return;
    const worlds = [...this.rooms.values()].filter((room) => !room.battle);
    if (worlds.length >= 24) {
      const idle = worlds.filter((room) => !room.members.size).sort((a,b) => a.lastActive - b.lastActive)[0];
      if (!idle) return;
      if (!this.unload(idle, now)) return;
    }
    const restored = this.save.restore(code, now, createRoom);
    if (!restored) return;
    restored.lastActive = now;
    this.rooms.set(code, restored);
    return restored;
  }

  openRoom(command, now) {
    const region = command.region || 'kozmo';
    const level = typeof command.level === 'string' && Object.hasOwn(difficulty, command.level) ? command.level : 'normal';
    const privateRoom = command.action === 'create';
    const publicRoom = !privateRoom && !command.code;
    if (!privateRoom && (!publicRoom && (typeof command.code !== 'string' || !/^[a-f0-9]{8}$/.test(command.code)))) return null;
    let code = command.code || publicCode(level);
    if (privateRoom) {
      do { code = randomBytes(4).toString('hex'); } while (this.rooms.has(code) || this.save?.has?.(code));
    }
    const room = this.rooms.get(code) || this.restoreRoom(code, now);
    if (!room && this.save?.has?.(code)) return null;
    if (room?.battle) return null;
    if (room?.phase === 'active' || !publicRoom && !privateRoom) return room;
    const worlds = [...this.rooms.values()].filter((entry) => !entry.battle);
    const discard = !room && worlds.length >= 24 && worlds.filter((entry) => !entry.members.size)
      .sort((a, b) => a.lastActive - b.lastActive)[0];
    if (!room && !discard && worlds.length >= 24) return null;
    const replacement = createRoom({ code, publicRoom, region, level, seed: randomBytes(2).readUInt16LE(), started: now }, now);
    if (!replacement) return null;
    if (room) for (const member of room.members.keys()) this.leave(member);
    if (discard && !this.unload(discard, now)) return null;
    this.rooms.set(code, replacement);
    return replacement;
  }

  sync(id, data, now, canJoin, deny = () => {}) {
    let command = data.survivalCommand;
    let room = this.membership.get(id);
    if (!this.battleSessions.authenticate(id, data)) {
      deny('busy');
      return null;
    }
    if (isBattleCommand(command)) {
      this.battleSessions.command(id, data, now, canJoin, deny);
      room = this.membership.get(id);
      command = undefined;
    }
    if (command && typeof command.id === 'string' && command.id.length <= 64) {
      if (command.action === 'leave') {
        this.leave(id, now);
        return null;
      }
      if (!room && ['join', 'create', 'resume'].includes(command.action)) {
        const resumed = command.action === 'resume';
        const profile = profileDigest(command.profileKey);
        if (!canJoin) { deny('busy'); return null; }
        if (!profile && (resumed || command.profileKey !== undefined)) { deny('invalid'); return null; }
        if (profile && this.activeProfiles.has(profile)) { deny('online'); return null; }
        const key = profile || tabIdentity(id, data.sessionToken);
        const custom = !resumed && command.spawn !== undefined;
        const spawn = custom ? spawnAt(command.spawn) : null;
        if (custom && !spawn) { deny('spawn'); return null; }
        if (resumed) {
          room = [...this.rooms.values()].filter((entry) => !entry.battle && entry.characters.has(profile))
            .sort((a, b) => b.characters.get(profile).last - a.characters.get(profile).last)[0];
          const archive = this.save?.archivedProfile?.(profile);
          if (archive && archive.last > (room?.characters.get(profile).last ?? -Infinity)) {
            room = this.restoreRoom(archive.code, now) || room;
          }
        } else room = this.openRoom(command, now);
        if (!room) { deny('missing'); return null; }
        if (room.members.size >= 6) { deny('full'); return null; }
        if (room.phase === 'lost' && !resumed) { deny('lost'); return null; }
        const origin = room.publicRoom && !resumed ? areaFor(command.region)?.origin || room.area.origin : room.area.origin;
        const start = spawn || origin;
        const character = room.characters.get(key) || newMember(id, start, now, this.conditionsAt(start.x, start.y, now)?.weather?.temperature);
        Object.assign(character, { id, key, profile, last: now });
        room.members.set(id, character);
        room.characters.delete(key);
        this.membership.set(id, room);
        if (profile) this.activeProfiles.set(profile, id);
      }
    }
    if (!room) return null;
    const member = room.members.get(id);
    if (typeof data.name === "string") member.name = data.name;
    member.last = now;
    if (room.phase === 'lobby') return null;
    finishReload(member, now);
    if(member.health<=0 && member.work) work.cancel(member,'Вы не смогли закончить действие.');
    const controls = data.survivalMove;
    const component = (value) => Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
    const pace = ['sprint', 'walk', 'slow', 'crouch'].includes(controls?.pace) ? controls.pace :
      controls?.run === true ? 'sprint' : 'walk';
    const manualGear = Number.isInteger(controls?.manualGear) && controls.manualGear >= -1 && controls.manualGear <= 8
      ? controls.manualGear : undefined;
    member.move = { x: component(controls?.x), y: component(controls?.y), run: pace === 'sprint', pace,
      brake: controls?.brake === true, manualGear };
    if(member.work && (member.move.x || member.move.y)) work.cancel(member,'Вы отошли. Материалы сохранены.');
    if (Number.isFinite(controls?.angle) && !member.vehicle) member.angle = controls.angle;
    if (command && typeof command.id === 'string' && command.id.length <= 64 && member.ack?.id !== command.id) {
      member.ack = { id: command.id, message: this.interact(room, member, command, now) };
    }
    this.seatMembers(room);
    const yaw=Number.isFinite(controls?.soundYaw) ? controls.soundYaw : 0;
    return this.snapshot(room, member, data.survivalLayout !== layoutFor(room.area, this.observer(room, member)), yaw);
  }

  seatMembers(room) {
    for (const member of room.members.values()) {
      const vehicle = transport.riding(room.fleet, member.id);
      member.vehicle = vehicle?.id;
      member.seat = vehicle ? (room.fleet.byPassenger.get(member.id)?.seat ?? 0) : undefined;
      if (vehicle) Object.assign(member, { x: vehicle.x, y: vehicle.y, angle: vehicle.angle, inside: null });
    }
  }

  unseat(room, member, now) {
    const vehicle = transport.riding(room.fleet, member.id);
    if (!vehicle) return;
    const exit = transport.exitFor(room.area, room.fleet, vehicle);
    room.fleet.disconnect(member.id, now);
    if (!vehicle.driver) vehicle.motion = transport.stopped();
    if (exit) Object.assign(member, exit);
    member.vehicle = undefined;
    member.seat = undefined;
  }

  interact(room, member, command, now) {
    if (command.action === 'resume') return 'Персонаж восстановлен.';
    if (['join', 'create'].includes(command.action)) return 'Сессия выживания открыта.';
    if (room.phase === 'lost') return 'Группа погибла.';
    if (room.battle?.phase === 'finished') return 'Матч завершён.';
    if (member.drop) return battleDrop.action(member, command.action === 'inspect' ?
      (member.drop.stage === 'plane' ? 'jump' : 'parachute') : command.action);
    if (member.downedUntil) return 'Вы сбиты. Напарник может помочь.';
    if (member.reviving && !['use', 'inspect'].includes(command.action)) delete member.reviving;
    if(!room.battle && member.health<=0 && command.action==='distress'){
      if(member.callUntil>now) return 'Позовите снова, когда пройдёт 20 секунд.';
      member.callUntil=now+20000;
      room.noises.set(member.id,{x:member.x,y:member.y,inside:member.inside,range:28,until:now+1800});
      emit(room,member,'help-call',now,28);
      return 'Вы зовёте на помощь. Вас могут услышать заражённые.';
    }
    if (member.health <= 0) return 'Дождитесь помощи напарника.';
    if (member.work) {
      if(command.action==='cancel-work' || command.action==='dodge'){
        work.cancel(member,'Работа прервана.');
        if(command.action==='cancel-work') return member.workNote;
      } else return 'Руки заняты. Отойдите, чтобы прервать работу.';
    }
    if(!room.battle && !member.vehicle && !member.evacuating){

      if(command.action==='generator'){
        const kind=!room.generator?'install':room.powerUntil>now?'stop':room.reserve?'start':'fill';
        if(kind!==command.item) return 'Состояние изменилось. Проверьте генератор.';
        if(kind!=='stop') return work.begin(room,member,kind,now,visible);
        if(!work.atEntrance(room,member)) return 'Выйдите к входу.';
        work.stop(room,now);
        return 'Мотор заглушён. Остаток топлива сохранён.';
      }
      if(command.action==='pack-generator') return work.begin(room,member,'pack',now,visible);
      if(command.action==='treat'){
        const other=room.members.get(command.item);
        if(!other || other===member) return 'Напарник недоступен.';
        return work.begin(room,member,other.health && other.needs.wounds && member.bandage?'dress':'aid',now,visible,other);
      }
      if(command.action==='heal' || command.action==='use-item' && ['kits','bandage'].includes(command.item)){
        return work.begin(room,member,command.item==='bandage'?'dress':'aid',now,visible,member);
      }
    }
    if (!room.battle && command.action === 'carry'){
      if(member.evacuating){
        delete member.evacuating;
        return 'Напарник на земле.';
      }
      const casualty=room.members.get(command.item);
      if(!casualty || casualty===member || casualty.health>0 || casualty.vehicle || member.vehicle ||
          casualty.inside!==member.inside || distance(member,casualty)>1.85 || !visible(room.area,member,casualty))
        return 'Подойдите к упавшему напарнику.';
      for(const helper of room.members.values()){
        if(helper.evacuating===casualty.id || helper.work?.patient===casualty.id) return 'Напарнику уже помогают.';
      }
      member.evacuating=casualty.id;
      return 'Несёте напарника. Отпустите его в безопасном месте через рюкзак.';
    }
    if(member.evacuating && !['door','flashlight','radio'].includes(command.action))
      return 'Сначала опустите напарника через рюкзак.';
    if(!room.battle && command.action==='record'){
      const house=room.area.byBuilding.get(member.inside);
      const cache=containerAt(room,house,member);
      if(!house || !cache || member.container!==cache.key || command.code!==cache.key) return 'Осмотрите шкаф рядом.';
      const notes=room.notes ||= new Map();
      const stock=contents(room,cache);
      const counts=Object.entries(stock).filter(([,n])=>n>0);
      if(!counts.length){
        notes.delete(cache.key);
        return 'Запасов нет. Старая запись удалена.';
      }
      if(!notes.has(cache.key) && notes.size>=12) notes.delete(notes.keys().next().value);
      notes.set(cache.key,{house:house.id,label:cache.store.label,seen:now,
        items:Object.fromEntries(counts),from:member.name||'Выживший'});
      return 'Записано на общей карте. Отметка показывает запас на момент осмотра.';
    }
    if (!room.battle && command.action === 'radio') {
      if (!(room.powerUntil>now)) return 'Для связи нужен работающий генератор в убежище.';
      if (room.radio?.until>now+20000) return 'Канал занят. Повторите через несколько секунд.';
      const {x,y}=coordinates(room.area,member);
      room.radio={x,y,from:member.name || 'Выживший',message:command.item==='danger'?'Опасность':'Нужна помощь',until:now+30000};
      return 'Группа получила координаты на карте.';
    }
    if (command.action === 'flashlight' && !member.vehicle) {
      member.flashlightOn = !member.flashlightOn;
      emit(room, member, 'flashlight', now);
      return member.flashlightOn ? 'Фонарик включён.' : 'Фонарик выключен.';
    }
    if (command.action === 'ride' || member.vehicle && ['use', 'inspect'].includes(command.action)) {
      return transport.interactVehicle(room, member, command.item || 'quick', command.vehicleId, command.seat, now) || 'Рядом нет подходящего транспорта.';
    }
    if (member.vehicle && ['headlights', 'engine'].includes(command.action)) {
      const vehicle = transport.riding(room.fleet, member.id);
      if (vehicle?.driver !== member.id || !transport.vehicleCabin(room, member)) return 'Управление доступно водителю машины.';
      const key = command.action === 'engine' ? 'engineOff' : 'headlightsOff';
      if (key === 'engineOff' && vehicle.engineOff && (vehicle.fuel <= 0 || vehicle.condition <= 0))
        return vehicle.condition <= 0 ? 'Сначала отремонтируйте машину.' : 'Бак пуст. Нужна канистра.';
      vehicle[key] = !vehicle[key];
      return command.action === 'engine' ? (vehicle[key] ? 'Двигатель заглушён.' : 'Двигатель запущен.') :
        (vehicle[key] ? 'Фары выключены.' : 'Фары включены.');
    }
    if(!room.battle && member.vehicle && (command.action==='heal' || command.action==='use-item' && ['kits','bandage'].includes(command.item))) return 'Выйдите из машины для перевязки.';
    if (member.vehicle && !['use-item', 'heal'].includes(command.action)) return 'Сначала выйдите из машины.';
    if (command.action === 'shelter') {
      const house = !room.battle && member.health > 0 && room.area.byBuilding.get(member.inside);
      if (!house?.door) return 'Чтобы выбрать убежище, войдите в дом.';
      if (room.shelter!==house.id && room.generator) return 'Сначала снимите генератор у входа в старое убежище.';
      if(room.shelter!==house.id && [...room.members.values()].some(actor=>actor.work?.site && !actor.work.patient && actor.work.kind!=='brace'))
        return 'Напарник работает у входа. Дождитесь окончания работ.';
      room.shelter = house.id;
      return 'Убежище группы отмечено на карте.';
    }
    if (command.action === 'dodge') {
      if (now < (member.dodgeAt || 0) || member.needs.stamina < 14) return 'Нужно восстановить выносливость.';
      const { x, y } = member.move;
      const length = Math.hypot(x, y);
      member.needs.stamina -= 14;
      member.dodgeAt = now + 920;
      member.dodge = { x: length > 0.01 ? x / length : -Math.cos(member.angle || 0),
        y: length > 0.01 ? y / length : -Math.sin(member.angle || 0), until: now + 275 };
      return '';
    }
    if (command.action === 'window') {
      const shutter = nearestWindow(room, member);
      if (!shutter) return 'Подойдите ближе к окну.';
      emit(room, member, 'shutter', now, 12);
      if (room.openWindows.delete(shutter.id)) return 'Ставни закрыты.';
      room.openWindows.add(shutter.id);
      return 'Ставни открыты.';
    }
    const { area } = room;
    const { byBuilding } = area;
    const building = byBuilding.get(member.inside);
    if (command.action === 'loot' || command.action === 'deposit') {
      const container = containerAt(room, building, member);
      if (!container || container.key !== member.container || command.container && command.container !== container.key ||
          !Object.hasOwn(items, command.item)) return 'Подойдите к открытому контейнеру.';
      if (command.action === 'deposit') return depositLoot(room, member, container, command.item, now, command.count);
      return takeLoot(room, member, container, [command.item], now, command.count);
    }
    const nearDoor = building && distance(member, doorIn(building)) < 1.65;
    const doorway = nearDoor ? building : !building && area.nearDoors(near(member, 2)).find((site) =>
      Math.hypot(member.x - site.door.wallX, member.y - site.door.wallY) <= 1.7);
    if (command.action === 'door' && doorway) {
      const boards = room.boards.get(doorway.id) || 0;
      if (!member.inside && boards && room.closed.has(doorway.id)) {
        if (member.weapon !== 'crowbar' || !member.gear.crowbar?.condition) return 'Дверь укреплена. Нужна монтировка.';
        if (now < (member.pryAt || 0)) return 'Подождите перед следующим рывком.';
        member.pryAt = now + 1100;
        member.gear.crowbar.condition = Math.max(0, member.gear.crowbar.condition - 5);
        const remaining = Math.max(0, boards - 2);
        if (remaining) room.boards.set(doorway.id, remaining);
        else room.boards.delete(doorway.id);
        room.noises.set(member.id, { x: member.x, y: member.y, inside: null, range: 15, until: now + 3000 });
        emit(room, member, 'crowbar', now, 18);
        return remaining ? `Доски сняты. Осталось ${remaining}.` : 'Доски сняты. Дверь можно открыть.';
      }
      room.noises.set(member.id, { x: member.x, y: member.y, inside: member.inside, range: 7, until: now + 1000 });
      emit(room, member, 'shutter', now, 15);
      if (room.closed.delete(doorway.id)) return 'Дверь открыта.';
      room.closed.add(doorway.id);
      return 'Дверь закрыта.';
    }
    const item = command.item;
    if (['drop', 'give'].includes(command.action) && Object.hasOwn(items, item) && member[item] > 0) {
      if (item === 'backpack' && member.pack && !canLosePack(member, true)) return unloadPack;
      const gear = member.gear[item];
      let count = transferCount(command.count, member[item], 1);
      if (!count) return 'Укажите количество предметов.';
      if (command.action === 'give') {
        const recipient = [...room.members.values()].filter((other) => other !== member && other.health > 0 &&
          (!room.battle || room.battle.teams.get(other.id) === room.battle.teams.get(member.id)) && fits(other, item, gear) &&
          other.inside === member.inside && distance(other, member) <= 2 && visible(area, member, other))
          .sort((a, b) => distance(a, member) - distance(b, member))[0];
        if (!recipient) return 'Рядом нет напарника со свободным местом.';
        count = Math.min(count, fits(recipient, item, gear));
        takeItem(recipient, item, count, removeItem(member, item, count));
      } else {
        const pile = !gear && room.ground.find((p) => p.inside === member.inside && p.item === item && distance(p, member) < 0.5);
        if (!pile && room.ground.length >= 80) return 'На земле уже слишком много предметов.';
        const dropped = removeItem(member, item, count);
        if (pile) pile.count += count;
        else room.ground.push({ x: member.x, y: member.y, inside: member.inside, item, count, gear: compactGear(dropped) });
      }
      emit(room, member, items[item].handling || 'inventory', now);
      return command.action === 'give' ? 'Предмет передан.' : 'Предмет оставлен на земле.';
    }
    if (command.action === 'switch-copy' && member.weapon === item && Object.hasOwn(items, item) && items[item].copies) {
      if (!bestSpare(member, item)) return 'В руке уже экземпляр с лучшим состоянием.';
      emit(room, member, items[item].handling || 'inventory', now);
      return 'Запасной нож в руке.';
    }
    if (['use-item', 'equip', 'unequip'].includes(command.action) && Object.hasOwn(items, item) && member[item] > 0) {
      const before = [member.weapon, member.optics, outerwear(member), member.pack];
      const result = equip(member, item, command.action);
      if (result) {
        if (before[0] !== member.weapon || before[1] !== member.optics || before[2] !== outerwear(member) || before[3] !== member.pack) {
          emit(room, member, items[item].handling || (item === 'binoculars' ? 'optics' : 'inventory'), now);
        }
        return result;
      }
      const provision = provisions[item];
      if (provision) {
        const limits = { fed: 100, thirst: 100, warmth: 100, stamina: 100 - member.needs.wounds * 12 };
        const effects = Object.entries(provision.restore).filter(([need]) => member.needs[need] < limits[need] - 1);
        if (!effects.length) return 'Сейчас этот припас не нужен.';
        for (const [need, amount] of effects) member.needs[need] = Math.min(limits[need], member.needs[need] + amount);
        removeItem(member, item, 1);
        emit(room, member, item, now);
        member.using = { item, until: now + 720 };
        return provision.done;
      }
      if (item === 'bandage') {
        if (!member.needs.wounds) return 'Нет ран для перевязки.';
        member.needs.wounds--;
        removeItem(member, item, 1);
        emit(room, member, item, now);
        member.using = { item, until: now + 720 };
        return 'Рана перевязана.';
      }
    }
    if (command.action === 'loot-ground') {
      const pile = room.ground.find((p) => groundIds.get(p) === command.ground && !(p.availableAt > now) &&
        p.inside === member.inside && distance(p, member) <= 1.45 && visible(area, member, p));
      return pile ? pickGround(room, member, pile, now, command.count) : 'Предмет уже забрали или он слишком далеко.';
    }
    if (command.action === 'use' || command.action === 'inspect') {
      if (room.battle?.flight) {
        const downed = [...room.members.values()].find((other) => other.downedUntil > now &&
          this.canRevive(room, member, other));
        if (downed) {
          member.reviving ??= { id: downed.id, until: now + 4000 };
          return 'Поднимаете напарника. Оставайтесь рядом четыре секунды.';
        }
      }
      const ally = !room.battle && [...room.members.values()].find((other) => other !== member && other.health <= 0 &&
        member.inside === other.inside && distance(member, other) < 1.85);
      if (ally && member.kits) return work.begin(room,member,'aid',now,visible,ally);
      const pile = room.ground.find((p) => !(p.availableAt > now) && p.inside === member.inside &&
        distance(p, member) <= 1.45 && visible(area, member, p));
      if (pile) return pickGround(room, member, pile, now);
      const ride = transport.interactVehicle(room, member, 'quick', null, null, now);
      if (ride) return ride;
      const container = containerAt(room, building, member);
      if (container) {
        if (command.action === 'use') return takeLoot(room, member, container, itemKeys, now);
        member.container = container.key;
        emit(room, member, 'inventory', now);
        if (Object.values(contents(room, container)).some(Boolean)) return 'Выберите предмет.';
        room.searched.set(container.key, true);
        return 'Контейнер уже пуст.';
      }
      return ally ? 'Для подъёма напарника нужна аптечка.' : 'Подойдите к контейнеру или напарнику.';
    }
    if ((command.action === 'heal' || command.action === 'use-item' && item === 'kits') && member.kits &&
        (member.health < 3 || member.needs.wounds)) {
      member.kits--;
      emit(room, member, 'kits', now);
      member.using = { item: 'kits', until: now + 720 };
      member.health = 3;
      member.needs.wounds = 0;
      return 'Здоровье восстановлено.';
    }
    if (!room.battle && command.action==='fortify') return work.begin(room,member,'brace',now,visible);
    if (command.action === 'fortify' && nearDoor && member.boards) {
      const count = room.boards.get(building.id) || 0;
      if (count >= 6) return 'Дверь уже укреплена.';
      member.boards--;
      emit(room, member, 'boards', now, 18);
      member.using = { item: 'boards', until: now + 720 };
      room.boards.set(building.id, Math.min(6, count + (member.gear.hammer?.condition ? 4 : 3)));
      return 'Дверь укреплена.';
    }
    if (command.action === 'reload' || command.action === 'fire') {
      return this.attack(room, member, building, command.action, now);
    }
    if (command.action === 'throw') return this.throwWeapon(room, member, building, now);
    return 'Действие сейчас недоступно.';
  }

  attack(room, member, building, action, now) {
    if (member.dodge?.until > now && action === 'fire') return '';
    const { item, weapon, message } = weaponAction(member, action, now, (sound) => emit(room, member, sound, now));
    if (!weapon) return message;
    if (item === 'fists') member.optics = null;
    const heading = (member.angle || 0) - (building ? rotation(building) : 0);
    for (const angle of pelletAngles(weapon, heading, member.move.run || member.needs.stamina < 30, room.serial)) {
      const { reach: length } = this.hitAlong(room, member, building, angle, weapon.range, weapon.damage, now, weapon.ammo ? 0 : weapon.stagger || 190);
      room.flashes.push({ id: ++room.serial, x: member.x, y: member.y, angle, inside: member.inside,
        length, melee: !weapon.ammo, projectile: weapon.projectile, started: now, until: now + 190 });
    }
    room.noises.set(member.id, { x: member.x, y: member.y, inside: member.inside, range: weapon.noise, until: now + 6500 });
    emit(room, member, item, now, weapon.audible ?? (weapon.ammo ? Math.max(35, weapon.noise) : 12));
    return '';
  }

  hitAlong(room, member, building, angle, range, damage, now, stagger = 0) {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    let length = range / (building?.scale || 1);
    if (!building) length = room.area.wall(member.x, member.y, angle, length) ?? length;
    else for (let meters = 0.20; meters < length; meters += 0.16) {
      if (indoorClear(building, member.x + cos * meters, member.y + sin * meters)) continue;
      length = meters;
      break;
    }
    const battle = room.battle?.practiceUntil ? null : room.battle;
    const result = nearestActor(member, cos, sin, length, battle ? room.members.values() : room.zombies, 0.62,
      (actor) => actor !== member && actor.inside === member.inside && actor.health > 0 &&
        (!battle || !actor.drop && battle.teams.get(actor.id) !== battle.teams.get(member.id)));
    if (result.target) {
      if (battle) this.battleDamage(room, result.target, damage, now);
      else {
        const z = result.target;
        z.health = Math.max(0, z.health - damage);
        if (stagger) {
          z.swing = null;
          z.staggerUntil = now + stagger;
          z.attack = Math.max(z.attack || 0, z.staggerUntil);
        }
      }
    }
    return result;
  }

  throwWeapon(room, member, building, now) {
    const item = member.weapon;
    const definition = items[item];
    if (!definition?.weapon || definition.weapon.ammo) return 'Возьмите в руки оружие ближнего боя.';
    const gear = member.gear[item];
    if (!gear.condition) return 'Инструмент сломан.';
    if (now - member.lastShot < 650 || member.needs.stamina < 10) return 'Дождитесь восстановления.';
    if (room.ground.length >= 80) return 'На земле уже слишком много предметов.';
    const angle = (member.angle || 0) - (building ? rotation(building) : 0);
    const range = Math.max(5, 10.5 - definition.kg * 4.8);
    member.lastShot = now;
    member.needs.stamina -= 10;
    const { reach } = this.hitAlong(room, member, building, angle, range, definition.weapon.damage * 0.82, now, 260);
    const clear = building ? (x, y) => indoorClear(building, x, y) : room.area.dry;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    let length = Math.max(0, reach - 0.18), x = member.x, y = member.y;
    for (; length > 0.04; length -= 0.15) {
      const nextX = member.x + cos * length, nextY = member.y + sin * length;
      if (!clear(nextX, nextY)) continue;
      x = nextX;
      y = nextY;
      break;
    }
    gear.condition = Math.max(0, gear.condition - Math.max(1, Math.round(definition.weapon.wear * 1.5)));
    removeItem(member, item, 1, true);
    room.ground.push({ x, y, inside: member.inside, item, count: 1, gear, availableAt: now + 150 });
    room.flashes.push({ id: ++room.serial, x: member.x, y: member.y, angle, inside: member.inside,
      length: reach, projectile: 'thrown', item, started: now, until: now + 240 });
    room.noises.set(member.id, { x, y, inside: member.inside, range: 8, until: now + 1800 });
    emit(room, member, 'throw', now, 14);
    return 'Оружие брошено. Его можно подобрать.';
  }

  direct(z, target, dt, room) {
    const { area } = room;
    const { dry } = area;
    const heading = Math.atan2(target.y - z.y, target.x - z.x);
    const step = Math.min(dt * (1.55 + difficulty[room.level].alert * 0.6), distance(z, target));
    if (!(step > 0)) return;
    const wanted = !z.inside && !visible(area, z, target) ? z.detour || target : target;
    const angle = wanted === target ? heading : Math.atan2(wanted.y - z.y, wanted.x - z.x);
    const before = { x: z.x, y: z.y };
    for (const offset of [0, z.id % 2 ? 0.9 : -0.9, z.id % 2 ? -0.9 : 0.9, 1.6, -1.6]) {
      z.angle = angle + offset;
      move(area, z, Math.cos(z.angle) * step, Math.sin(z.angle) * step);
      if (distance(before, z) > step * 0.45) break;
    }
    if (!z.inside && !visible(area, z, target) && (!z.detour || distance(z, z.detour) < 1.3 || distance(before, z) < step * 0.3)) {
      const obstacle = area.nearbyShapes(near(z, 7)).filter(({ bounds }) => z.x >= bounds.left - 7 && z.x <= bounds.right + 7 &&
        z.y >= bounds.top - 7 && z.y <= bounds.bottom + 7).sort((a, b) =>
        distance(z, { x: a.bounds.left, y: a.bounds.top }) - distance(z, { x: b.bounds.left, y: b.bounds.top }))[0];
      if (obstacle) {
        const { left, right, top, bottom } = obstacle.bounds;
        z.detour = [{ x: left - 2, y: top - 2 }, { x: left - 2, y: bottom + 2 }, { x: right + 2, y: top - 2 }, { x: right + 2, y: bottom + 2 }]
          .filter((p) => dry(p.x, p.y) && distance(z, p) > 1.7 && visible(area, z, p))
          .sort((a, b) => distance(a, target) + distance(a, z) * 0.4 - distance(b, target) - distance(b, z) * 0.4)[0];
      }
    }
    if (visible(area, z, target)) z.detour = null;
  }

  approachDoor(room, z, target, now, dt) {
    const site = room.area.byBuilding.get(z.inside || target.inside);
    const entry = z.inside ? doorIn(site) : site.door;
    if (distance(z, entry) > 0.8) {
      this.direct(z, { ...entry, inside: z.inside }, dt, room);
      return;
    }
    if (now < z.attack) return;
    const guard = room.boards.get(site.id) || 0;
    if (guard || room.closed.has(site.id)) {
      z.attack = now + 1600;
      if (guard) room.boards.set(site.id, guard - 1);
      else room.closed.delete(site.id);
      return;
    }
    Object.assign(z, z.inside ? { ...site.door, inside: null } : { ...doorIn(site), inside: site.id });
    z.detour = null;
  }

  attackByZombie(room, z, prey, now) {
    if (now < z.attack || z.swing) return;
    z.swing = { id: prey.id, at: now + 410 / Math.sqrt(difficulty[room.level].alert) };
    z.attack = z.swing.at + 1300 / difficulty[room.level].alert;
    z.angle = Math.atan2(prey.y - z.y, prey.x - z.x);
    emit(room, z, 'zombie-swipe', now, 16);
  }

  finishZombieSwing(room, z, now) {
    const swing = z.swing;
    z.swing = null;
    const prey = room.members.get(swing.id);
    if (!prey || prey.health <= 0 || prey.inside !== z.inside || distance(z, prey) > (prey.vehicle ? 2.6 : 1.18) ||
        !visible(room.area, z, prey)) return;
    const vehicle = room.fleet.vehicles.get(prey.vehicle);
    if (vehicle && transport.vehicleCabin(room, prey)) {
      vehicle.condition = Math.max(0, vehicle.condition - (vehicle.cage ? 0.72 : 2.4));
      return;
    }
    prey.health = Math.max(0, prey.health - 1);
    prey.needs.wounds = Math.min(2, prey.needs.wounds + 1);
    emit(room, z, 'zombie-hit', now, 13);
    if (!prey.health) {
      delete prey.evacuating;
      work.cancel(prey,'Ранение прервало действие.');
      this.unseat(room, prey, now);
    }
  }

  tick(now) {
    for (const room of this.rooms.values()) {
      if (room.battle) {
        this.battleSessions.upkeep(room, now);
        if (!room.members.size) {
          if (now - room.lastActive > 60_000) this.rooms.delete(room.code);
          continue;
        }
        room.lastActive = now;
        if (room.battle.phase !== 'active') continue;
        if (room.battle.flight) this.tickBattlePlayers(room, now);
        advanceBattle(room.battle, room.members, now, {
          pointOf: (member) => coordinates(room.area, member),
          damage: (member, amount) => this.battleDamage(room, member, amount, now),
        });
        if (room.battle.phase === 'finished') continue;
      }
      const { area } = room;
      const dt = Math.max(0, Math.min(0.15, (now - room.last) / 1000));
      room.last = now;
      if (!room.members.size) {
        if (now - room.lastActive > this.emptyLimit) this.unload(room, now);
        continue;
      }
      room.lastActive = now;
      room.flashes = room.flashes.filter((shot) => shot.until > now);
      room.effects = room.effects.filter((sound) => sound.until > now);
      if (room.phase === 'lost') continue;
      const living = [...room.members.values()].filter((member) => member.health > 0);
      if (!living.length) { room.phase = 'lost'; continue; }
      for (const [id, noise] of room.noises) if (noise.until <= now) room.noises.delete(id);
      for(const actor of room.members.values()){
        if(actor.work) work.advanceWork(room,actor,now,visible,fits);
      }
      if(room.powerUntil && room.powerUntil<=now) work.stop(room,now);
      if(room.powerUntil>now && !room.noises.has('generator')){
        const door=area.byBuilding.get(room.shelter)?.door;
        if(door) room.noises.set('generator',{x:door.x,y:door.y,inside:null,range:46,until:Math.min(now+2000,room.powerUntil)});
      }
      if(!room.battle){
        for(const v of room.fleet.vehicles.values()){
          if(!(v.alarmUntil>now) || v.alarmAt>now || v.nextPulse>now) continue;
          v.nextPulse=now+1200;
          emit(room,v,'car-alarm',now,75);
          room.noises.set('alarm:'+v.id,{x:v.x,y:v.y,inside:null,range:75,until:now+1500});
        }
      }
      const noises = [...room.noises.values()].sort((a, b) => b.range - a.range);
      for (const member of living) {
        if (member.drop || member.downedUntil || member.reviving) continue;
        const at = coordinates(area, member);
        const localWeather = presets[room.battle?.climate?.weather] || this.conditionsAt(at.x, at.y, now)?.weather;
        if (!member.inside && !member.vehicle && area.permitsIce) {
          if (area.dry(at.x, at.y)) member.lastIceShore = { x: at.x, y: at.y };
          else if (member.lastIceShore && !area.permitsIce(at.x, at.y, localWeather, 2)) {
            Object.assign(member, member.lastIceShore);
            member.lastIceShore = null;
          }
        }
        const { lat, lon } = area.latLon(at.x, at.y);
        const skyTime = climateTime(now, room.battle?.climate, lat, lon);
        const sun = daylight(skyTime, lat, lon);
        const moon = sun.night > 0 && !member.inside ? moonlight(skyTime, lat, lon).intensity : 0;
        const light = lighting(localWeather || {}, sun, moon);
        const glow = light.urbanGlow > 0.01 && !member.inside ? light.urbanGlow * radianceGlow(radianceAt(at.x, at.y)) : 0;
        const nearLight=room.powerUntil>now && room.shelter && !member.inside &&
          distance(at,area.byBuilding.get(room.shelter).door)<14 && light.darkness>.3;
        member.visibility = Math.max(0.30, (1 - 0.68 * light.darkness + (nearLight ? 0.41 : 0) +
          (room.battle || now-room.started<300000 ? 0.21*glow : 0)) *
          (1 - 0.65 * (localWeather?.fogVisual || 0) - 0.21 * (localWeather?.snowVisual || 0)));
        if (now - member.last > 550) {
          member.moving = false;
          continue;
        }
        finishReload(member, now);
        const dodge = member.dodge?.until > now ? member.dodge : null;
        if (!dodge) member.dodge = null;
        const { x, y } = dodge || member.move;
        const terrainPace = !member.inside && !member.vehicle && !dodge && (x || y) ? walkingFactor(gradeAt(at.x, at.y), x, y) : 1;
        const victim=member.evacuating && room.members.get(member.evacuating);
        if(member.evacuating && (!victim || victim.health>0 || member.vehicle || victim.inside!==member.inside ||
            distance(victim,member)>1.9 || member.needs.stamina<4)) delete member.evacuating;
        if(member.evacuating){
          member.move.pace='slow';

        }
        const pace=sustain(member,dt,localWeather);
        if(member.evacuating){
          // Counter normal recovery first. Resting while holding a teammate still takes effort.
          member.needs.stamina=Math.max(0,member.needs.stamina-dt*(x||y?6.3:5.8));
        }
        const step = dt * (member.evacuating?0.68:1) * pace * terrainPace / Math.max(1, Math.hypot(x, y));
        if (!member.vehicle && (member.moving || dodge)) {
          const { x: beforeX, y: beforeY } = coordinates(area, member);
          if (dodge) {
            const length = 8.4 * dt;
            const pieces = Math.max(1, Math.ceil(length / 0.20));
            for (let i = 0; i < pieces; i++) walk(member, x * length / pieces, y * length / pieces, room.closed, area, localWeather);
            member.gait = 'dodge';
          } else walk(member, x * step, y * step, room.closed, area, localWeather);
          if(member.evacuating) Object.assign(victim,{x:member.x,y:member.y,inside:member.inside});
          const after = coordinates(area, member);
          member.moving = Math.hypot(after.x - beforeX, after.y - beforeY) > 0.005;
          if (member.moving) noises.push({ x: member.x, y: member.y, inside: member.inside, range: footstep(member) });
        }
      }
      transport.loadTransport(room, living.map((member) => coordinates(area, member)), now);
      transport.tickTransport(room, null, now, dt, (vehicle) => presets[room.battle?.climate?.weather] || this.conditionsAt(vehicle.x, vehicle.y, now)?.weather,
        (target, damage, driver) => {
          const member = room.members.get(target.id);
          if (!member || member.health <= 0) return;
          if (room.battle) {
            if (!driver || room.battle.teams.get(driver) !== room.battle.teams.get(member.id)) this.battleDamage(room, member, damage, now);
            return;
          }
          member.health = Math.max(0, member.health - damage);
          if (damage >= 0.25) member.needs.wounds = Math.min(2, member.needs.wounds + 1);
          if (damage>0) work.cancel(member,'Столкновение прервало действие.');
          if (!member.health) {
            delete member.evacuating;
            this.unseat(room, member, now);
          }
        });
      if (room.battle && !room.battle.practiceUntil) continue;
      for (const vehicle of room.fleet.vehicles.values()) {
        if (vehicle.speed > 0.9) {
          const powered = vehicle.driver && !vehicle.engineOff && vehicle.fuel > 0 && vehicle.condition > 0;
          noises.push({ x: vehicle.x, y: vehicle.y, inside: null,
            range: powered ? Math.min(32, 8 + vehicle.speed * 2) : Math.min(16, 2 + vehicle.speed) });
        }
      }
      const positions = living.map((member) => coordinates(area, member));
      if (!room.battle && !(room.nextPopulation > now)) {
        room.nextPopulation = now + 200;
        streamResidents(room, positions);
        room.zombies = room.zombies.filter((z) => z.health > 0 && !(z.migration &&
          (now >= z.expires || z.route && z.waypoint >= z.route.length) &&
          positions.every((point) => distance(point, coordinates(area, z)) > 76)));
        migrations(room, living, now);
      }
      const zombieStep = Math.min(0.15, (now - (room.lastZombieStep ?? now - dt * 1000)) / 1000);
      if (!(room.nextZombieStep > now)) {
        room.nextZombieStep = now + 62;
        room.lastZombieStep = now;
        updateZombies(room, living, noises, now, zombieStep, this.zombieHooks);
        for(const actor of living){
          if(actor.work && actor.health<actor.work.health) work.cancel(actor,'Удар прервал работу.');
          if(actor.health<=0) delete actor.evacuating;
        }

      }
    }
  }

  battleDamage(room, member, amount, now) {
    if (member.drop || member.health <= 0) return;
    delete member.reviving;
    if (member.downedUntil) {
      this.eliminate(room, member, now);
      return;
    }
    member.health = Math.max(0, member.health - amount);
    if (member.health > 0) return;
    if (room.battle.flight && !member.wasDowned && [...room.members.values()].some((other) =>
      other !== member && other.health > 0 && !other.downedUntil && room.battle.teams.get(other.id) === room.battle.teams.get(member.id))) {
      this.unseat(room, member, now);
      member.health = 0.45;
      member.wasDowned = true;
      member.downedUntil = now + 24_000;
      member.reload = null;
      return;
    }
    this.eliminate(room, member, now);
  }

  canRevive(room, helper, victim) {
    return helper !== victim && !helper.vehicle && !helper.drop && !helper.downedUntil && helper.health > 0 &&
      room.battle.teams.get(helper.id) === room.battle.teams.get(victim.id) &&
      helper.inside === victim.inside && distance(helper, victim) <= 1.85 && visible(room.area, helper, victim);
  }

  tickBattlePlayers(room, now) {
    const members = [...room.members.values()];
    const dt = Math.max(0, Math.min(0.15, (now - room.last) / 1000));
    for (const member of members) {
      if (member.drop) battleDrop.step(room, member, now, dt);
      if (member.downedUntil && (now >= member.downedUntil || !members.some((other) => other !== member &&
        other.health > 0 && !other.downedUntil && room.battle.teams.get(other.id) === room.battle.teams.get(member.id)))) {
        this.eliminate(room, member, now);
      }
    }
    for (const helper of members) {
      if (!helper.reviving) continue;
      const victim = room.members.get(helper.reviving.id);
      if (!victim?.downedUntil || !this.canRevive(room, helper, victim) ||
          Math.hypot(helper.move?.x || 0, helper.move?.y || 0) > 0.1 || now - helper.last > 750) delete helper.reviving;
      else if (now >= helper.reviving.until) {
        delete victim.downedUntil;
        delete helper.reviving;
        victim.health = 1;
        victim.needs.wounds = 1;
      }
    }
    if (!room.battle.flightComplete && !members.some((member) => member.drop)) {
      room.battle.flightComplete = true;
      room.battle.startedAt = now;
      room.battle.nextDamageAt = now + 1000;
    }
  }

  eliminate(room, member, now) {
    member.health = 0;
    delete member.downedUntil;
    delete member.reviving;
    this.unseat(room, member, now);
    member.reload = null;
    if (room.battle.flight) {
      const key = `equipment:${member.id}`;
      const carried = inventory(member);
      if (!carried.length) return;
      room.battleCaches.push({ key, x: member.x, y: member.y, inside: member.inside, store: { label: 'Снаряжение выбывшего' } });
      room.stock.set(key, Object.fromEntries(carried.map((item) => [item, member[item]])));
      room.storedGear.set(key, Object.fromEntries(carried.filter((item) => items[item].weapon).map((item) => [item, copiesOf(member, item)])));
      return;
    }
    for (const item of inventory(member)) {
      if (room.ground.length >= 80) break;
      room.ground.push({ x: member.x, y: member.y, inside: member.inside, item, count: member[item], gear: compactGear(copiesOf(member, item)) });
    }
  }

  observer(room, member) {
    if (!room.battle || member.health > 0) return member;
    const living = [...room.members.values()].filter((other) => other.health > 0);
    return living.find((other) => room.battle.teams.get(other.id) === room.battle.teams.get(member.id)) || living[0] || member;
  }

  snapshot(room, self, includeBuildings = true, soundYaw = 0) {
    const { area } = room;
    const { origin } = area;
    const viewer = this.observer(room, self);
    const at = coordinates(area, viewer);
    const shelterLight=viewer.inside===room.shelter && room.shelter && room.powerUntil>room.last;
    const sight = viewer.inside ? (shelterLight?32:18) : ambientSight(viewer, viewer.visibility ?? room.visibility);
    const ride = viewer.vehicle && room.fleet.vehicles.get(viewer.vehicle);
    // Use the useful part of the headlamp cone. Its faint tip is decorative.
    const headlights = ride && viewer.health > 0 && !ride.headlightsOff && (ride.driver || ride.speed > 0.35);
    const beamSight = headlights ? 55 : viewBeam(viewer);
    const beamCos = headlights ? Math.cos(0.35) : 0.82;
    const entity = (actor) => {
      const { id, x, y, angle, inside, health, gait, vehicle, seat, weapon, optics, coat, baseLayer, using } = actor;
      const handItem = optics || weapon || null;
      return { id, name: actor.name, x, y, angle, inside, health, gait, vehicle, seat, handItem, flashlightOn: Boolean(viewBeam(actor)), windup: Boolean(actor.swing),
        ...(actor.drop ? { airborne: actor.drop.stage, altitude: actor.drop.height } : {}), ...(actor.downedUntil ? { downed: true } : {}),
        held: using?.until > room.last ? using.item : handItem || (viewBeam(actor) ? 'flashlight' : null), coat, baseLayer,
        outerwear: outerwear(actor), pack: Boolean(actor.pack) };
    };
    const observable = (actor) => actor === viewer || inView(area, viewer, actor) && sees(room, viewer, actor, beamSight, beamCos);
    const team = [...room.members.values()].filter((actor) => (!room.battle || actor.health > 0) &&
      (actor === viewer || (actor.drop && viewer.drop ? distance(actor, viewer) <= 180 :
        !actor.drop && !viewer.drop && observable(actor))));
    const zombies = room.zombies.filter((actor) => actor.health > 0 && observable(actor));
    let distress;
    if(!room.battle && self.health>0){
      for(const actor of room.members.values()){
        if(actor.health>0 || !(actor.callUntil>room.last+8000)) continue;
        const position=coordinates(area,actor);
        const length=distance(position,at);
        if(length>(actor.inside===self.inside?28:12) || distress && distress.range<=length) continue;
        const angle=Math.atan2(position.y-at.y,position.x-at.x);
        if(length>1 && area.wall(at.x,at.y,angle,length)!==null && length>10) continue;
        distress={name:actor.name || 'Напарник',range:Math.round(length/5)*5,bearing:Math.round(angle*4/Math.PI)};
      }
    }
    const revealed = viewer.inside ? [viewer.inside] : area.nearDoors(near(viewer, 9)).filter((building) =>
      observable({ ...doorIn(building), inside: building.id }) || building.windows.some((shutter) =>
        room.openWindows.has(shutter.id) && observable({ x: shutter.x, y: building.height - 0.9, inside: building.id })))
      .map(({ id }) => id);
    for (const actor of [...team, ...zombies]) if (actor.inside && !revealed.includes(actor.inside)) revealed.push(actor.inside);
    const layout = layoutFor(area, viewer);
    let buildings;
    if (includeBuildings) {
      const nearby = area.nearDoors(near(at, 108));
      const required = [viewer.inside, ...revealed].filter(Boolean).map((id) => area.byBuilding.get(id)).filter(Boolean);
      buildings = [...new Set([...required, ...nearby])];
    }
    const inStart = at.x >= room.settled.left && at.x <= room.settled.right &&
      at.y >= room.settled.top && at.y <= room.settled.bottom;
    const local = room.zombies.filter((z) => z.resident && (inStart && !z.block || distance(coordinates(area, z), at) <= 160));
    const stateBuildings = new Set([...area.nearDoors(near(at, 28)).map(({ id }) => id), ...revealed, viewer.inside]);
    const container = self.health > 0 ? containerAt(room, area.byBuilding.get(self.inside), self) : null;
    const open = container?.key === self.container && container ? {
      key: container.key, label: container.store.label,
      items: Object.fromEntries(Object.entries(contents(room, container)).filter(([, count]) => count > 0)),
    } : null;
    const nearbyWindows = new Set([...stateBuildings].filter(Boolean)
      .flatMap((id) => area.byBuilding.get(id)?.windows.map((shutter) => shutter.id) || []));
    return { code: room.publicRoom ? 'public' : room.code, phase: room.phase, started: room.started, simulationTime: room.last,
      location: area.label, level: room.level, bounds: area.box, openWorld: true, mapFocus: { x: at.x, y: at.y },
      ...(room.battle ? { battle: {
        ...this.battleSessions.snapshot(room, self.id, room.last),
        ...(viewer === self ? {} : { spectator: { ...at, angle: viewer.angle, inside: viewer.inside, vehicle: viewer.vehicle, id: viewer.id } }),
      } } : {}),
      population: { total: inStart ? room.initialResidents : local.length, residents: local.filter((z) => z.health > 0).length },
      self: { ...entity(self),
        ...(distress && {distress}),
        ...(!room.battle && self.health<=0 && {callWait:Math.max(0,Math.ceil(((self.callUntil||0)-room.last)/1000)),
          assisted:[...room.members.values()].some(other=>other.evacuating===self.id || other.work?.patient===self.id)}),
        ...(!room.battle && self.health>0 && !self.vehicle && {
          carrying:self.evacuating,
          casualty:team.find(actor=>actor!==self && actor.health<=0 && actor.inside===self.inside &&
            distance(self,actor)<1.85 && visible(area,self,actor))?.id,
          patient:team.find(target=>target!==self && !target.vehicle && target.inside===self.inside &&
            distance(self,target)<=1.85 && (target.health<3 || target.needs?.wounds) && visible(area,self,target))?.id,
          byDoor:!!self.inside && distance(self,doorIn(area.byBuilding.get(self.inside)))<1.65,
        }),
        ...(self.work ? {work:{label:work.jobs[self.work.kind].label,left:Math.max(0,self.work.until-room.last),
          duration:work.jobs[self.work.kind].duration}} : self.noteUntil>room.last ? {workNote:self.workNote} : {}),
        ammo: self.ammo, kits: self.kits, boards: self.boards, ack: self.ack,
        sight, beamSight, ...(headlights && { beamCos }), ...(self.drop ? { dropHeight: self.drop.height } : {}),
        ...(self.downedUntil ? { bleedTime: Math.max(0, self.downedUntil - room.last) } : {}),
        ...(self.reviving ? { reviveTime: Math.max(0, self.reviving.until - room.last) } : {}),
        optics: Boolean(viewMode(self)) || viewOptics(self) > 1, visionMode: viewer === self ? viewMode(self) : undefined,
        weight: weight(self), ...carry(self), weapon: self.weapon,
        equipment: Object.fromEntries(Object.entries(self.gear || {}).map(([item, gear]) => {
          const spares = self.spareGear?.[item];
          return [item, spares?.length ? { ...gear, spares: spares.map(({ condition }) => condition) } : { ...gear }];
        })),
        reloading: Boolean(self.reload),
        dodgeReady: !self.vehicle && self.health > 0 && self.needs.stamina >= 14 && !(self.dodgeAt > room.last),
        inventory: Object.fromEntries(inventory(self).map((item) => [item, self[item]])), needs: { ...self.needs } },
      ...(!room.battle && {notes:room.notes?.size ? [...room.notes.values()].map(({house,label,seen,items,from})=>{
        const site=area.byBuilding.get(house);
        return {x:site.door.x,y:site.door.y,place:site.name,label,seen,items,from};
      }) : undefined,outage:room.last-room.started>=300000,
        nearGenerator:work.atEntrance(room,self),reserve:Math.ceil((room.reserve||0)/1000),
        ...(self.inside && {houseType:area.byBuilding.get(self.inside)?.name}),
        ...(self.inside===room.shelter && room.shelter && {secured:room.closed.has(room.shelter),strength:room.boards.get(room.shelter)||0}),
        generator:!!room.generator,power:Math.max(0,Math.ceil(((room.powerUntil||0)-room.last)/1000)),
        radio:room.radio?.until>room.last ? room.radio : undefined,atShelter:!!room.shelter && self.inside===room.shelter}),
      shelter: room.shelter ? room.area.byBuilding.get(room.shelter)?.door : undefined, crew: room.members.size, team: team.map(entity), zombies: zombies.map(entity), shots: room.flashes.filter(observable),
      sounds: audible(room, viewer, soundYaw), container: open,
      ...(room.battleCaches ? { caches: room.battleCaches.filter((cache) => !room.searched.has(cache.key) &&
        cache.inside === viewer.inside && !viewer.drop && distance(cache, viewer) <= 36 && visible(area, viewer, cache))
        .map(({ key, x, y, inside, store }) => ({ key, x, y, inside, label: store.label })) } : {}),
      vehicles: room.fleet.snapshot(viewer.id, at, Math.max(sight, beamSight) + 1).vehicles
        .filter((vehicle) => vehicle.id === viewer.vehicle || !viewer.inside && observable({ ...vehicle, inside: null }))
        .map(({ id, x, y, angle, speed, motion, type, model, color, driver, seats, locked, condition, fuel, ramp, cage, alarmAt, alarmUntil, engineOff, headlightsOff }) =>
          ({ id, x, y, angle, speed, reverse: motion.speed < -0.1, gear: motion.gear ?? null, type, model, color, driver, seats, locked,
            ...(alarmUntil>room.last && {alarm:room.last<alarmAt?'armed':'ringing'}),
            engineOff: Boolean(engineOff || fuel <= 0 || condition <= 0), headlightsOff: Boolean(headlightsOff),
            condition: Math.round(condition), fuel: Math.round(fuel), ramp, cage })),
      ...(includeBuildings ? { buildings } : {}), layout,
      searched: [...stateBuildings].filter(Boolean).flatMap((id) =>
        (area.byBuilding.get(id)?.stores || []).map((_, i) => id + ':' + i).filter((key) => room.searched.has(key))),
      closed: [...stateBuildings].filter((id) => room.closed.has(id)),
      fortifications: Object.fromEntries([...stateBuildings].filter((id) => room.boards.has(id)).map((id) => [id, room.boards.get(id)])), origin,
      openWindows: [...nearbyWindows].filter((id) => room.openWindows.has(id)), nearbyWindow: nearestWindow(room, self)?.id,
      ground: room.ground.filter((p) => !(p.availableAt > room.last) && p.inside === viewer.inside &&
        distance(p, viewer) <= 30 && visible(area, viewer, p)).map((pile) => ({ ...pile, key: groundId(pile) })),
      revealed };
  }
}

module.exports = Survival;
module.exports.walk = walk;
