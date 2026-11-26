'use strict';

const { randomBytes } = require('node:crypto');
const { district, isWater } = require('./world-geography.cjs');
const { buildingsIn } = require('./building-geometry.cjs');
const geo = require('./dist/geography.js');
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
  { name: 'Укрытие', width: 10, height: 8, stores: [{ x: 2, y: 2, label: 'Шкаф', ammo: 17, kits: 1 }, { x: 7, y: 2, label: 'Ящик', boards: 2, ammo: 8 }] },
  { name: 'Склад припасов', width: 12, height: 9, stores: [{ x: 2, y: 2, label: 'Стеллаж', ammo: 26, boards: 1 }, { x: 9, y: 3, label: 'Аптечка', kits: 3 }] },
  { name: 'Мастерская', width: 11, height: 8, stores: [{ x: 2, y: 3, label: 'Верстак', ammo: 24, boards: 3 }, { x: 8, y: 2, label: 'Ящик', ammo: 16, kits: 1 }] },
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
      return { x: cx + nx * 1.8, y: cy + ny * 1.8, nx, ny };
    }).find(({ x, y, nx, ny }) => dry(x, y) && dry(x + nx * 1.5, y + ny * 1.5) &&
      geo.containsBuilding(shape.rings, cx - nx * 0.55, cy - ny * 0.55));
    if (!clearDoor || distance(origin, clearDoor) < 11 || distance(origin, clearDoor) > 145 ||
        buildings.some((building) => distance(building.door, clearDoor) < 23)) continue;
    if (!buildings.length && wall(origin.x, origin.y,
      Math.atan2(clearDoor.y - origin.y, clearDoor.x - origin.x), distance(origin, clearDoor)) !== null) continue;
    buildings.push({ id: shape.key, door: clearDoor, ...templates[buildings.length] });
    break;
  }
  if (buildings.length === templates.length) break;
}
const byBuilding = new Map(buildings.map((building) => [building.id, building]));
const doorIn = (b) => ({ x: b.width / 2, y: b.height - 0.9 });

function indoorClear(building, x, y) {
  return x >= 0.35 && y >= 0.35 && x <= building.width - 0.35 && y <= building.height - 0.35 &&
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

function move(actor, dx, dy) {
  const clear = actor.inside ? (x, y) => indoorClear(byBuilding.get(actor.inside), x, y) : dry;
  if (clear(actor.x + dx, actor.y)) actor.x += dx;
  if (clear(actor.x, actor.y + dy)) actor.y += dy;
}

function newMember(id, now) {
  return { id, ...origin, inside: null, health: 3, ammo: 12, kits: 0, boards: 0, last: now, lastShot: 0, move: { x: 0, y: 0 } };
}

class Survival {
  constructor() {
    this.rooms = new Map();
    this.membership = new Map();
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
            searched: new Map(), boards: new Map(), flashes: [], serial: 0, last: now, started: now };
          this.rooms.set(code, room);
        }
        if (!room || room.members.size >= 6 || room.phase === 'lost') return null;
        room.members.set(id, newMember(id, now));
        this.membership.set(id, room);
      }
    }
    if (!room) return null;
    const member = room.members.get(id);
    member.last = now;
    const controls = data.survivalMove;
    const component = (value) => Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
    member.move = { x: component(controls?.x), y: component(controls?.y), run: controls?.run === true };
    if (Number.isFinite(controls?.angle)) member.angle = controls.angle;
    if (command && typeof command.id === 'string' && command.id.length <= 64 && member.ack?.id !== command.id) {
      member.ack = { id: command.id, message: this.interact(room, member, command, now) };
    }
    return this.snapshot(room, member);
  }

  interact(room, member, command, now) {
    if (['join', 'create'].includes(command.action)) return 'Сессия выживания открыта.';
    if (room.phase === 'lost') return 'Группа погибла.';
    if (member.health <= 0) return 'Дождитесь помощи напарника.';
    const building = byBuilding.get(member.inside);
    const nearDoor = building && distance(member, doorIn(building)) < 1.65;
    if (command.action === 'use') {
      const ally = [...room.members.values()].find((other) => other !== member && other.health <= 0 &&
        member.inside === other.inside && distance(member, other) < 1.85);
      if (ally && member.kits) {
        member.kits--;
        ally.health = 2;
        return 'Напарник снова на ногах.';
      }
      if (building) {
        const slot = building.stores.findIndex((item) => distance(member, item) <= 1.65);
        const key = building.id + ':' + slot;
        if (slot >= 0) {
          if (room.searched.has(key)) return 'Контейнер уже пуст.';
          room.searched.set(key, now + 95000);
          const item = building.stores[slot];
          member.ammo += item.ammo || 0;
          member.kits += item.kits || 0;
          member.boards += item.boards || 0;
          return 'Припасы добавлены в инвентарь.';
        }
        if (nearDoor) {
          Object.assign(member, { x: building.door.x, y: building.door.y, inside: null });
          return 'Вы вышли на улицу.';
        }
      } else {
        const entry = buildings.find((site) => distance(site.door, member) <= 2.4);
        if (entry) {
          Object.assign(member, doorIn(entry), { inside: entry.id });
          return entry.name;
        }
      }
      return ally ? 'Для подъёма напарника нужна аптечка.' : 'Подойдите к двери, контейнеру или напарнику.';
    }
    if (command.action === 'heal' && member.kits && member.health < 3) {
      member.kits--;
      member.health = 3;
      return 'Здоровье восстановлено.';
    }
    if (command.action === 'fortify' && nearDoor && member.boards) {
      const count = room.boards.get(building.id) || 0;
      if (count >= 6) return 'Дверь уже укреплена.';
      member.boards--;
      room.boards.set(building.id, count + 3);
      return 'Дверь укреплена.';
    }
    if (command.action === 'fire') {
      if (now - member.lastShot < 310) return '';
      member.lastShot = now;
      if (!member.ammo) return 'Нет патронов.';
      member.ammo--;
      const cos = Math.cos(member.angle), sin = Math.sin(member.angle);
      let length = member.inside ? 14 : 28;
      if (!member.inside) length = wall(member.x, member.y, member.angle, length) ?? length;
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
      if (hit) hit.health--;
      room.noise = { x: member.x, y: member.y, inside: member.inside, until: now + 6500 };
      room.flashes.push({ id: ++room.serial, x: member.x, y: member.y, angle: member.angle, inside: member.inside, length, until: now + 190 });
      return '';
    }
    return 'Действие сейчас недоступно.';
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
      for (const member of living) {
        if (now - member.last > 550) continue;
        const { x, y, run } = member.move;
        const step = dt * (member.inside ? 3.7 : run ? 6.8 : 4.25) / Math.max(1, Math.hypot(x, y));
        move(member, x * step, y * step);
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
            if (now >= z.attack) { prey.health = Math.max(0, prey.health - 1); z.attack = now + 1250; }
          } else this.direct(z, prey, dt, room);
          continue;
        }
        const noise = room.noise;
        if (noise?.inside === z.inside && noise.until > now && distance(z, noise) < 38) z.trail = noise;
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

  snapshot(room, self) {
    const entity = ({ id, x, y, angle, inside, health }) => ({ id, x, y, angle, inside, health });
    return { code: room.code, phase: room.phase, wave: room.wave, next: room.next, started: room.started,
      self: { ...entity(self), ammo: self.ammo, kits: self.kits, boards: self.boards, ack: self.ack },
      team: [...room.members.values()].map(entity), zombies: room.zombies.map(entity), shots: room.flashes,
      buildings, searched: [...room.searched.keys()], fortifications: Object.fromEntries(room.boards), origin };
  }
}

module.exports = Survival;
