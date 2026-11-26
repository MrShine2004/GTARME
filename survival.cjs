'use strict';

const { randomBytes } = require('node:crypto');
const { district, isWater } = require('./world-geography.cjs');
const { buildingsIn } = require('./building-geometry.cjs');
const geo = require('./dist/geography.js');
const { toWorld, toLocal, rotation } = require('./dist/room-geometry.js');
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const origin = district.spawn;
const box = { left: origin.x - 230, right: origin.x + 230, top: origin.y - 230, bottom: origin.y + 230 };
const shapes = [...buildingsIn(box)];
const insideBounds = ({ x, y }) => x > box.left && x < box.right && y > box.top && y < box.bottom;

function wall(x, y, angle = 0, range = 0) {
  const ex = x + Math.cos(angle) * range, ey = y + Math.sin(angle) * range;
  let nearest = null;
  for (const { rings, bounds } of shapes) {
    if (Math.max(x, ex) < bounds.left || Math.min(x, ex) > bounds.right ||
        Math.max(y, ey) < bounds.top || Math.min(y, ey) > bounds.bottom) continue;
    const hit = geo.rayBuilding(rings, x, y, Math.cos(angle), Math.sin(angle), nearest ?? range);
    if (hit !== null) nearest = hit;
  }
  return nearest;
}

const dry = (x, y) => insideBounds({ x, y }) && !isWater(x, y) && wall(x, y) === null;
const templates = [
  { name: 'Укрытие', width: 10, height: 8, stores: [{ x: 2, y: 2, label: 'Шкаф', ammo: 17, kits: 1, jacket: 1 }, { x: 7, y: 2, label: 'Кухонный шкаф', boards: 2, food: 2, water: 1, knife: 1 }] },
  { name: 'Охотничий склад', width: 12, height: 9, stores: [{ x: 2, y: 2, label: 'Оружейный ящик', ammo: 26, shells: 6, shotgun: 1 }, { x: 9, y: 3, label: 'Аптечка и припасы', kits: 3, food: 2, water: 2 }] },
  { name: 'Мастерская', width: 11, height: 8, stores: [{ x: 2, y: 3, label: 'Верстак', ammo: 24, boards: 3, hammer: 1 }, { x: 8, y: 2, label: 'Ящик', ammo: 16, kits: 1 }] },
];
const buildings = [];
for (const shape of shapes.sort((a, b) => distance({ x: a.bounds.left, y: a.bounds.top }, origin) -
    distance({ x: b.bounds.left, y: b.bounds.top }, origin))) {
  const ring = shape.rings[0];
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
    const length = Math.hypot(bx - ax, by - ay);
    if (length < 3) continue;
    const cx = (ax + bx) / 2, cy = (ay + by) / 2;
    const clearDoor = [-1, 1].map((side) => {
      const nx = side * (by - ay) / length, ny = side * (ax - bx) / length;
      return { x: cx + nx * 1.8, y: cy + ny * 1.8, nx, ny, wallX: cx, wallY: cy };
    }).find(({ x, y, nx, ny }) => dry(x, y) && dry(x + nx * 1.5, y + ny * 1.5) &&
      geo.containsBuilding(shape.rings, cx - nx * 0.55, cy - ny * 0.55));
    if (!clearDoor || distance(origin, clearDoor) < 11 || distance(origin, clearDoor) > 195 ||
        buildings.some((building) => distance(building.door, clearDoor) < 10)) continue;
    if (!buildings.length && wall(origin.x, origin.y,
      Math.atan2(clearDoor.y - origin.y, clearDoor.x - origin.x), distance(origin, clearDoor)) !== null) continue;
    const template = templates[buildings.length % templates.length];
    const room = { id: shape.key, door: clearDoor, ...template, rings: shape.rings };
    for (const scale of [1.15, 1, 0.85, 0.7, 0.55, 0.45]) {
      if (template.width * scale > length - 0.2) continue;
      room.scale = scale;
      if (![0.08, room.width / 2, room.width - 0.08].every((x) =>
        [0.08, room.height / 2, room.height - 0.08].every((y) => {
          const point = toWorld(room, x, y);
          return geo.containsBuilding(shape.rings, point.x, point.y);
        }))) continue;
      buildings.push(room);
      break;
    }
    if (buildings.at(-1) !== room) continue;
    break;
  }
}
const byBuilding = new Map(buildings.map((building) => [building.id, building]));
const doorIn = (b) => ({ x: b.width / 2, y: b.height - 0.9 });
const items = require('./dist/survival-items.js');
const capacity = 9;
const slots = 8;
const itemKeys = Object.keys(items);
const inventory = (member) => itemKeys.filter((item) => member[item] > 0);
const weight = (member) => inventory(member).reduce((sum, item) => {
  const loaded = member.gear?.[item]?.rounds || 0;
  return sum + member[item] * items[item].kg + (loaded ? loaded * items[items[item].weapon.ammo].kg : 0);
}, 0);
function fits(member, item, gear) {
  if (!member[item] && inventory(member).length >= slots) return 0;
  const definition = items[item];
  const loadedWeight = gear?.rounds ? gear.rounds * items[definition.weapon.ammo].kg : 0;
  const count = Math.max(0, Math.floor((capacity - weight(member) + 1e-7) / (definition.kg + loadedWeight)));
  return definition.weapon ? Math.min(1 - member[item], count) : count;
}

function takeItem(member, item, count, gear) {
  member[item] += count;
  if (items[item].weapon) member.gear[item] = gear || { rounds: 0, condition: 100 };
}

function finishReload(member, now) {
  if (!member.reload || now < member.reload.at) return;
  const { item } = member.reload;
  member.reload = null;
  if (member.health <= 0 || member.weapon !== item) return;
  const gun = items[item].weapon;
  const gear = member.gear[item];
  const count = Math.min(member[gun.ammo], gun.magazine - gear.rounds);
  member[gun.ammo] -= count;
  gear.rounds += count;
}

function indoorClear(building, x, y) {
  return x >= 0.35 && y >= 0.35 && x <= building.width - 0.35 &&
    (y <= building.height - 0.35 || y < building.height && inOpening(building, x)) &&
    !building.stores.some((item) => Math.abs(item.x - x) < 0.85 && Math.abs(item.y - y) < 0.57);
}

function visible(actor, target) {
  if ((actor.inside || null) !== (target.inside || null)) return false;
  const length = distance(actor, target);
  if (length < 0.1) return true;
  const angle = Math.atan2(target.y - actor.y, target.x - actor.x);
  if (!actor.inside) return wall(actor.x, actor.y, angle, length) === null;
  const building = byBuilding.get(actor.inside);
  for (let i = 0.35; i < length - 0.25; i += 0.28) {
    if (!indoorClear(building, actor.x + Math.cos(angle) * i, actor.y + Math.sin(angle) * i)) return false;
  }
  return true;
}

function sees(room, a, b) {
  if (a.inside === b.inside) return distance(a, b) <= (a.inside ? 18 : 62) && visible(a, b);
  const inside = a.inside ? a : b, outside = a.inside ? b : a;
  if (outside.inside || room.closed.has(inside.inside)) return false;
  const building = byBuilding.get(inside.inside);
  const approach = toLocal(building, outside.x, outside.y);
  if (approach.y <= building.height || distance(building.door, outside) > 5) return false;
  const t = (building.height - inside.y) / (approach.y - inside.y);
  const x = inside.x + (approach.x - inside.x) * t;
  if (!inOpening(building, x) || !visible(inside, { x, y: building.height - 0.02, inside: inside.inside })) return false;
  const edge = toWorld(building, x, building.height + 0.03);
  return visible(outside, { ...edge, inside: null });
}

function move(actor, dx, dy) {
  const clear = actor.inside ? (x, y) => indoorClear(byBuilding.get(actor.inside), x, y) : dry;
  if (clear(actor.x + dx, actor.y)) actor.x += dx;
  if (clear(actor.x, actor.y + dy)) actor.y += dy;
}

const inOpening = (room, x) => Math.abs(x - room.width / 2) <= 0.74 / room.scale;

function walk(member, dx, dy, closed = new Set()) {
  const room = byBuilding.get(member.inside);
  const from = room ? toWorld(room, member.x, member.y) : member;
  const next = { x: from.x + dx, y: from.y + dy };
  if (room) {
    const local = toLocal(room, next.x, next.y);
    if (!closed.has(room.id) && local.y >= room.height && inOpening(room, member.x) && inOpening(room, local.x) && dry(next.x, next.y)) {
      Object.assign(member, next, { inside: null });
      return;
    }
    move(member, local.x - member.x, local.y - member.y);
    return;
  }
  for (const building of buildings) {
    if (closed.has(building.id) || distance(next, building.door) > 4) continue;
    const start = toLocal(building, from.x, from.y);
    const end = toLocal(building, next.x, next.y);
    if (start.y >= building.height - 0.005 && end.y < building.height &&
        inOpening(building, start.x) && inOpening(building, end.x) && indoorClear(building, end.x, end.y)) {
      Object.assign(member, end, { inside: building.id });
      return;
    }
  }
  move(member, dx, dy);
}

function newMember(id, now) {
  return { ...Object.fromEntries(itemKeys.map((item) => [item, 0])),
    id, ...origin, inside: null, health: 3, pistol: 1, ammo: 12, water: 1, food: 1, last: now, lastShot: -Infinity,
    weapon: 'pistol', gear: { pistol: { rounds: 8, condition: 100 } }, reload: null,
    needs: { thirst: 96, fed: 94, warmth: 95, stamina: 100, wounds: 0 }, coat: false, move: { x: 0, y: 0 } };
}

function sustain(member, dt, conditions) {
  const needs = member.needs;
  const { x, y, run } = member.move;
  const moving = Boolean(x || y);
  if (needs.stamina < 6) member.exhausted = true;
  else if (needs.stamina >= 25) member.exhausted = false;
  const running = moving && run && !member.inside && !member.exhausted;
  needs.thirst = Math.max(0, needs.thirst - dt * (running ? 0.075 : 0.037));
  needs.fed = Math.max(0, needs.fed - dt * (running ? 0.04 : 0.017));
  const temperature = conditions?.temperature ?? 12;
  const exposed = (member.inside ? Math.max(12, temperature + 10) : temperature) + (member.coat ? 11 : 0) -
    (member.inside ? 0 : (conditions?.rainVisual || 0) * 5 + (conditions?.windSpeed || 0) * 0.4);
  const warmthRate = Math.max(-0.26, Math.min(0.22, (exposed - 7) * 0.014));
  needs.warmth = Math.max(0, Math.min(100, needs.warmth + dt * warmthRate));
  const strain = Math.max(0, (35 - Math.min(needs.thirst, needs.fed, needs.warmth)) / 35);
  const staminaRate = running ? -3.2 : moving ? 2.3 : 5.5;
  needs.stamina = Math.max(0, Math.min(100 - strain * 45 - needs.wounds * 12, needs.stamina + dt * staminaRate));
  return (member.inside ? 3 : running ? 6.8 : 4.25) * (1 - strain * 0.32 - needs.wounds * 0.12);
}

class Survival {
  constructor(conditionsAt = () => null) {
    this.rooms = new Map();
    this.membership = new Map();
    this.conditionsAt = conditionsAt;
  }

  leave(id) {
    const room = this.membership.get(id);
    if (!room) return;
    room.members.delete(id);
    if (!room.members.size) this.rooms.delete(room.code);
    this.membership.delete(id);
  }

  sync(id, data, now, canJoin) {
    const command = data.survivalCommand;
    let room = this.membership.get(id);
    if (command && typeof command.id === 'string' && command.id.length <= 64) {
      if (command.action === 'leave') {
        this.leave(id);
        return null;
      }
      if (!room && canJoin && buildings.length && ['join', 'create'].includes(command.action)) {
        const code = command.action === 'create' ? randomBytes(4).toString('hex') : command.code || 'public';
        room = this.rooms.get(code);
        if ((!room || room.phase === 'lost') && (code === 'public' || command.action === 'create') && this.rooms.size < 24) {
          if (room) for (const member of room.members.keys()) this.membership.delete(member);
          room = { code, phase: 'prepare', wave: 0, next: now + 32000, members: new Map(), zombies: [],
            searched: new Map(), stock: new Map(), ground: [], boards: new Map(), closed: new Set(),
            flashes: [], serial: 0, last: now, started: now };
          this.rooms.set(code, room);
        }
        if (!room || room.members.size >= 6 || room.phase === 'lost') return null;
        room.members.set(id, newMember(id, now));
        this.membership.set(id, room);
      }
    }
    if (!room) return null;
    const member = room.members.get(id);
    finishReload(member, now);
    member.last = now;
    const controls = data.survivalMove;
    const component = (value) => Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
    member.move = { x: component(controls?.x), y: component(controls?.y), run: controls?.run === true };
    if (Number.isFinite(controls?.angle)) member.angle = controls.angle;
    if (command && typeof command.id === 'string' && command.id.length <= 64 && member.ack?.id !== command.id) {
      member.ack = { id: command.id, message: this.interact(room, member, command, now) };
    }
    return this.snapshot(room, member, data.survivalLayout !== 'kozmo-doors-1');
  }

  interact(room, member, command, now) {
    if (['join', 'create'].includes(command.action)) return 'Сессия выживания открыта.';
    if (room.phase === 'lost') return 'Группа погибла.';
    if (member.health <= 0) return 'Дождитесь помощи напарника.';
    const building = byBuilding.get(member.inside);
    const nearDoor = building && distance(member, doorIn(building)) < 1.65;
    const doorway = nearDoor ? building : !building && buildings.find((site) =>
      Math.hypot(member.x - site.door.wallX, member.y - site.door.wallY) <= 1.7);
    if (command.action === 'door' && doorway) {
      if (room.closed.delete(doorway.id)) return 'Дверь открыта.';
      room.closed.add(doorway.id);
      return 'Дверь закрыта.';
    }
    const item = command.item;
    if (['drop', 'give'].includes(command.action) && Object.hasOwn(items, item) && member[item] > 0) {
      const gear = member.gear[item];
      if (command.action === 'give') {
        const recipient = [...room.members.values()].filter((other) => other !== member && other.health > 0 && fits(other, item, gear) &&
          other.inside === member.inside && distance(other, member) <= 2 && visible(member, other))
          .sort((a, b) => distance(a, member) - distance(b, member))[0];
        if (!recipient) return 'Рядом нет напарника со свободным местом.';
        takeItem(recipient, item, 1, gear);
      } else {
        const pile = !gear && room.ground.find((p) => p.inside === member.inside && p.item === item && distance(p, member) < 0.5);
        if (pile) pile.count++;
        else {
          if (room.ground.length >= 80) return 'На земле уже слишком много предметов.';
          room.ground.push({ x: member.x, y: member.y, inside: member.inside, item, count: 1, gear });
        }
      }
      member[item]--;
      if (gear) delete member.gear[item];
      if (member.weapon === item) {
        member.weapon = null;
        member.reload = null;
      }
      if (item === 'jacket' && !member.jacket) member.coat = false;
      return command.action === 'give' ? 'Предмет передан.' : 'Предмет оставлен на земле.';
    }
    if (command.action === 'use-item' && Object.hasOwn(items, item) && member[item] > 0) {
      if (items[item].weapon) {
        if (member.weapon !== item) member.reload = null;
        member.weapon = member.weapon === item ? null : item;
        if (!member.weapon) member.reload = null;
        return member.weapon ? `${items[item].label}: экипировано.` : 'Оружие убрано.';
      }
      if (item === 'food' || item === 'water') {
        const need = item === 'food' ? 'fed' : 'thirst';
        if (member.needs[need] >= 99) return item === 'food' ? 'Вы сыты.' : 'Вы не испытываете жажды.';
        member[item]--;
        member.needs[need] = Math.min(100, member.needs[need] + (item === 'food' ? 35 : 45));
        return item === 'food' ? 'Вы поели.' : 'Вы выпили воду.';
      }
      if (item === 'jacket') {
        member.coat = !member.coat;
        return member.coat ? 'Куртка надета.' : 'Куртка снята.';
      }
    }
    if (command.action === 'use') {
      const ally = [...room.members.values()].find((other) => other !== member && other.health <= 0 &&
        member.inside === other.inside && distance(member, other) < 1.85);
      if (ally && member.kits) {
        member.kits--;
        ally.health = 2;
        ally.needs.wounds = 1;
        return 'Напарник снова на ногах.';
      }
      const pile = room.ground.find((p) => p.inside === member.inside && distance(p, member) <= 1.45 && visible(member, p));
      if (pile) {
        const count = Math.min(pile.count, fits(member, pile.item, pile.gear));
        if (!count) return 'В инвентаре нет места.';
        takeItem(member, pile.item, count, pile.gear);
        pile.count -= count;
        if (!pile.count) room.ground.splice(room.ground.indexOf(pile), 1);
        return 'Предмет подобран.';
      }
      if (building) {
        const slot = building.stores.findIndex((item) => distance(member, item) <= 1.65);
        const key = building.id + ':' + slot;
        if (slot >= 0) {
          if (room.searched.has(key)) return 'Контейнер уже пуст.';
          const stock = room.stock.get(key) || Object.fromEntries(itemKeys.map((type) =>
            [type, building.stores[slot][type] || 0]));
          let taken = 0;
          for (const type of itemKeys) {
            const count = Math.min(stock[type], fits(member, type));
            if (count) takeItem(member, type, count);
            stock[type] -= count;
            taken += count;
          }
          if (!taken) return 'В инвентаре нет места.';
          if (Object.values(stock).some(Boolean)) room.stock.set(key, stock);
          else {
            room.stock.delete(key);
            room.searched.set(key, now + 95000);
          }
          return 'Припасы добавлены в инвентарь.';
        }
      }
      return ally ? 'Для подъёма напарника нужна аптечка.' : 'Подойдите к контейнеру или напарнику.';
    }
    if ((command.action === 'heal' || command.action === 'use-item' && item === 'kits') && member.kits &&
        (member.health < 3 || member.needs.wounds)) {
      member.kits--;
      member.health = 3;
      member.needs.wounds = 0;
      return 'Здоровье восстановлено.';
    }
    if (command.action === 'fortify' && nearDoor && member.boards) {
      const count = room.boards.get(building.id) || 0;
      if (count >= 6) return 'Дверь уже укреплена.';
      member.boards--;
      room.boards.set(building.id, Math.min(6, count + (member.gear.hammer?.condition ? 4 : 3)));
      return 'Дверь укреплена.';
    }
    if (command.action === 'reload' || command.action === 'fire') {
      return this.attack(room, member, building, command.action, now);
    }
    return 'Действие сейчас недоступно.';
  }

  attack(room, member, building, action, now) {
    const weapon = items[member.weapon]?.weapon;
    if (!weapon) return 'Экипируйте оружие в инвентаре.';
    const gear = member.gear[member.weapon];
    if (action === 'reload') {
      if (!weapon.ammo || gear.rounds === weapon.magazine || member.reload) return '';
      if (!member[weapon.ammo]) return 'Нет подходящих патронов.';
      member.reload = { item: member.weapon, at: now + weapon.reload };
      return 'Перезарядка.';
    }
    if (member.reload || now - member.lastShot < weapon.delay) return '';
    member.lastShot = now;
    if (weapon.ammo) {
      if (!gear.rounds) return 'Оружие разряжено. R — перезарядить.';
      gear.rounds--;
    } else {
      if (!gear.condition) return 'Инструмент сломан.';
      gear.condition = Math.max(0, gear.condition - weapon.wear);
    }
    const heading = (member.angle || 0) - (building ? rotation(building) : 0);
    const spread = weapon.spread * (member.move.run || member.needs.stamina < 30 ? 1.55 : 1);
    const count = weapon.pellets || 1;
    const aim = ((Math.sin(room.serial * 17.23 + 3) + 1) / 2 - 0.5) * spread;
    for (let pellet = 0; pellet < count; pellet++) {
      const angle = heading + aim + (count > 1 ? spread * (pellet / (count - 1) - 0.5) : 0);
      const cos = Math.cos(angle), sin = Math.sin(angle);
      let length = weapon.range / (building?.scale || 1);
      if (!building) length = wall(member.x, member.y, angle, length) ?? length;
      else for (let meters = 0.25; meters < length; meters += 0.2) {
        if (indoorClear(building, member.x + cos * meters, member.y + sin * meters)) continue;
        length = meters;
        break;
      }
      let hit;
      for (const zombie of room.zombies) {
        if (zombie.inside !== member.inside || zombie.health <= 0) continue;
        const dx = zombie.x - member.x, dy = zombie.y - member.y;
        const along = dx * cos + dy * sin;
        if (along > 0 && along < length && Math.abs(dx * sin - dy * cos) < 0.62) {
          length = along;
          hit = zombie;
        }
      }
      if (hit) hit.health = Math.max(0, hit.health - weapon.damage);
      room.flashes.push({ id: ++room.serial, x: member.x, y: member.y, angle, inside: member.inside,
        length, melee: !weapon.ammo, until: now + 190 });
    }
    room.noise = { x: member.x, y: member.y, inside: member.inside, range: weapon.noise, until: now + 6500 };
    return '';
  }

  spawn(room) {
    const count = Math.min(18, 3 + room.wave * 2 + room.members.size);
    const first = [...room.members.values()].find((member) => member.health > 0);
    const at = first?.inside ? byBuilding.get(first.inside).door : first || origin;
    room.alert = { x: at.x, y: at.y, inside: null };
    for (let i = 0; i < 90 && room.zombies.length < count; i++) {
      const angle = i * 2.39996 + room.wave;
      const r = 20 + i % 8 * 4;
      const x = at.x + Math.cos(angle) * r, y = at.y + Math.sin(angle) * r;
      if (!dry(x, y) || room.zombies.some((zombie) => distance(zombie, { x, y }) < 2)) continue;
      room.zombies.push({ id: ++room.serial, x, y, angle, inside: null, health: room.wave === 1 ? 1 : 2, attack: 0 });
    }
  }

  direct(z, target, dt, room) {
    const heading = Math.atan2(target.y - z.y, target.x - z.x);
    const step = dt * Math.min(3.4, 1.75 + room.wave * 0.23);
    const wanted = !z.inside && !visible(z, target) ? z.detour || target : target;
    const angle = wanted === target ? heading : Math.atan2(wanted.y - z.y, wanted.x - z.x);
    const before = { x: z.x, y: z.y };
    for (const offset of [0, z.id % 2 ? 0.9 : -0.9, z.id % 2 ? -0.9 : 0.9, 1.6, -1.6]) {
      z.angle = angle + offset;
      move(z, Math.cos(z.angle) * step, Math.sin(z.angle) * step);
      if (distance(before, z) > step * 0.45) break;
    }
    if (!z.inside && !visible(z, target) && (!z.detour || distance(z, z.detour) < 1.3 || distance(before, z) < step * 0.3)) {
      const obstacle = shapes.filter(({ bounds }) => z.x >= bounds.left - 7 && z.x <= bounds.right + 7 &&
        z.y >= bounds.top - 7 && z.y <= bounds.bottom + 7).sort((a, b) =>
        distance(z, { x: a.bounds.left, y: a.bounds.top }) - distance(z, { x: b.bounds.left, y: b.bounds.top }))[0];
      if (obstacle) {
        const { left, right, top, bottom } = obstacle.bounds;
        z.detour = [{ x: left - 2, y: top - 2 }, { x: left - 2, y: bottom + 2 }, { x: right + 2, y: top - 2 }, { x: right + 2, y: bottom + 2 }]
          .filter((p) => dry(p.x, p.y) && distance(z, p) > 1.7 && visible(z, p))
          .sort((a, b) => distance(a, target) + distance(a, z) * 0.4 - distance(b, target) - distance(b, z) * 0.4)[0];
      }
    }
    if (visible(z, target)) z.detour = null;
  }

  tick(now) {
    for (const room of this.rooms.values()) {
      const dt = Math.min(0.15, (now - room.last) / 1000);
      room.last = now;
      room.flashes = room.flashes.filter((shot) => shot.until > now);
      if (room.phase === 'lost') continue;
      const living = [...room.members.values()].filter((member) => member.health > 0);
      if (!living.length) { room.phase = 'lost'; continue; }
      const conditions = this.conditionsAt(origin.x, origin.y, now)?.weather;
      for (const member of living) {
        if (now - member.last > 550) continue;
        finishReload(member, now);
        const { x, y } = member.move;
        const step = dt * sustain(member, dt, conditions) / Math.max(1, Math.hypot(x, y));
        walk(member, x * step, y * step, room.closed);
      }
      if (room.phase === 'prepare' && now >= room.next) {
        room.phase = 'wave';
        room.wave++;
        this.spawn(room);
      }
      room.zombies = room.zombies.filter((zombie) => zombie.health > 0);
      if (room.phase === 'wave' && !room.zombies.length) {
        room.phase = 'prepare';
        room.next = now + 15000;
        for (const [store, again] of room.searched) if (now >= again) room.searched.delete(store);
      }
      for (const z of room.zombies) {
        const same = living.filter((m) => m.health > 0 && m.inside === z.inside).sort((a, b) => distance(a, z) - distance(b, z));
        const prey = same.find((m) => distance(m, z) < 24 && visible(z, m));
        if (prey) {
          z.trail = { x: prey.x, y: prey.y, inside: prey.inside };
          if (distance(z, prey) < 1.15) {
            if (now >= z.attack) {
              prey.health = Math.max(0, prey.health - 1);
              prey.needs.wounds = Math.min(2, prey.needs.wounds + 1);
              z.attack = now + 1250;
            }
          } else this.direct(z, prey, dt, room);
          continue;
        }
        const noise = room.noise;
        if (noise?.inside === z.inside && noise.until > now && distance(z, noise) < noise.range) z.trail = noise;
        if (z.trail && distance(z, z.trail) > 0.85) {
          this.direct(z, z.trail, dt, room);
          continue;
        }
        const shelter = !z.inside && living.find((member) => member.inside && distance(z, byBuilding.get(member.inside).door) < 45);
        if (shelter) {
          const site = byBuilding.get(shelter.inside);
          if (distance(z, site.door) > 0.9) this.direct(z, site.door, dt, room);
          else if (now >= z.attack) {
            z.attack = now + 1600;
            const guard = room.boards.get(site.id) || 0;
            if (guard) room.boards.set(site.id, guard - 1);
            else if (room.closed.has(site.id)) room.closed.delete(site.id);
            else Object.assign(z, doorIn(site), { inside: site.id, trail: null, detour: null });
          }
        } else if (same[0] && (z.inside || same[0].move.run && distance(z, same[0]) < 15)) {
          this.direct(z, same[0], dt * 0.64, room);
        } else if (!z.inside && room.alert && distance(z, room.alert) > 2) {
          this.direct(z, room.alert, dt * 0.75, room);
        }
        else if (z.inside) {
          const site = byBuilding.get(z.inside), door = doorIn(site);
          if (distance(z, door) < 0.8) Object.assign(z, { ...site.door, inside: null, trail: null, detour: null });
          else this.direct(z, { ...door, inside: z.inside }, dt, room);
        }
      }
    }
  }

  snapshot(room, self, includeBuildings = true) {
    const entity = ({ id, x, y, angle, inside, health }) => ({ id, x, y, angle, inside, health });
    const seen = [...room.members.values(), ...room.zombies].filter((actor) => actor === self || sees(room, self, actor));
    const revealed = self.inside ? [self.inside] : buildings.filter((building) =>
      sees(room, self, { ...doorIn(building), inside: building.id })).map(({ id }) => id);
    for (const actor of seen) if (actor.inside && !revealed.includes(actor.inside)) revealed.push(actor.inside);
    return { code: room.code, phase: room.phase, wave: room.wave, next: room.next, started: room.started,
      self: { ...entity(self), ammo: self.ammo, kits: self.kits, boards: self.boards, ack: self.ack,
        weight: weight(self), capacity, slots, coat: self.coat, weapon: self.weapon,
        equipment: Object.fromEntries(Object.entries(self.gear || {}).map(([item, gear]) => [item, { ...gear }])),
        reloading: Boolean(self.reload),
        inventory: Object.fromEntries(inventory(self).map((item) => [item, self[item]])), needs: { ...self.needs } },
      team: [...room.members.values()].map(entity), zombies: room.zombies.map(entity), shots: room.flashes,
      ...(includeBuildings ? { buildings } : {}), layout: 'kozmo-doors-1',
      searched: [...room.searched.keys()], closed: [...room.closed], fortifications: Object.fromEntries(room.boards), origin,
      ground: room.ground.filter((p) => p.inside === self.inside && distance(p, self) <= 30 && visible(self, p)),
      visible: seen.map((actor) => actor.id), revealed };
  }
}

module.exports = Survival;
module.exports.walk = walk;
