'use strict';

const { randomBytes } = require('node:crypto');
const { formats, createState, startMatch, view } = require('./battle-rules.cjs');
const { coordinates, drySegment } = require('./survival-population.cjs');
const { items } = require('./survival-inventory.cjs');
const { locations } = require('./dist/survival-scenarios.js');
const { district } = require('./world-geography.cjs');
const drop = require('./battle-drop.cjs');

const { matchClimate, presets } = require('./dist/weather-view.js');
const reconnectMs = 25_000;
const maxLobbies = 12;
const isCommand = (command) => ['battle-quick', 'battle-create', 'battle-join', 'battle-ready', 'battle-start', 'battle-practice',
  'battle-spawn', 'battle-zone', 'battle-rematch', 'battle-climate'].includes(command?.action);
const practiceWaves = [0, 34_000, 74_000];

class BattleSessions {
  constructor(simulation, createRoom, newMember) {
    this.simulation = simulation;
    this.createRoom = createRoom;
    this.newMember = newMember;
  }

  open(command, id, now) {
    const { rooms } = this.simulation;
    if (command.action === 'battle-join') {
      if (typeof command.code !== 'string' || !/^[a-f0-9]{8}$/.test(command.code)) return null;
      return rooms.get(command.code)?.battle ? rooms.get(command.code) : null;
    }
    const format = Object.hasOwn(formats, command.format) ? command.format : 'solo';
    const publicRoom = command.action === 'battle-quick';
    const region = locations.find(({ id }) => id === command.region)?.id || null;
    const matches = [...rooms.values()].filter((room) => room.battle);
    if (publicRoom) {
      const available = matches.find(({ battle, members }) =>
        battle.publicRoom && battle.phase === 'lobby' && battle.format === format && battle.region === region && members.size < battle.limit);
      if (available) return available;
    }
    if (matches.length >= maxLobbies) {
      const expired = matches.find((room) => !room.members.size);
      if (!expired) return null;
      rooms.delete(expired.code);
    }
    let code;
    do { code = randomBytes(4).toString('hex'); } while (rooms.has(code));
    const battle = createState(format, id, now, publicRoom);
    battle.region = region;
    battle.climate = matchClimate(command.climate);
    if (command.action === 'battle-create' && Number.isFinite(command.spawn?.x) && Number.isFinite(command.spawn?.y)) {
      const { x, y } = command.spawn;
      const place = district.locations.locate(x, y);
      if (place && place !== district.locations.primary) battle.marks = [{ x, y }];
    }
    const room = { code, battle, phase: 'lobby', members: new Map(), lastActive: now, last: now };
    rooms.set(code, room);
    return room;
  }

  authenticate(id, data) {
    const room = this.simulation.membership.get(id);
    return !room?.battle || room.members.get(id)?.battleToken === data.sessionToken;
  }

  command(id, data, now, canJoin, deny) {
    const command = data.survivalCommand;
    if (!isCommand(command) || typeof command.id !== 'string' || command.id.length > 64) return;
    let room = this.simulation.membership.get(id);
    if (!room) {
      if (!canJoin) return deny('busy');
      if (!['battle-join', 'battle-create', 'battle-quick', 'battle-practice'].includes(command.action)) return deny('missing');
      room = this.open(command, id, now);
      if (!room) return deny('missing');
      if (room.battle.phase !== 'lobby') return deny('started');
      if (room.members.size >= room.battle.limit) return deny('full');
      room.members.set(id, { id, health: 3, last: now, battleToken: data.sessionToken });
      this.simulation.membership.set(id, room);
      if (command.action === 'battle-practice') {
        if (!this.start(room, now, true)) {
          this.leave(room, id, now);
          this.simulation.rooms.delete(room.code);
          return deny('arena');
        }
      }
      return;
    }
    if (!room.battle) return deny('busy');
    const member = room.members.get(id);
    const { battle } = room;
    if (command.action === 'battle-rematch' && battle.phase === 'finished' && battle.host === id) {
      room.battle = createState(battle.format,id,now,battle.publicRoom);
      room.battle.replayArena = battle.arena;
      room.battle.region = battle.region;
      room.battle.climate = battle.climate;
      room.phase = 'lobby';
      for (const [who,p] of room.members) room.members.set(who,{id:who, name:p.name, health:3, last:now, battleToken:p.battleToken});
      if (battle.practiceUntil && room.members.size === 1) this.start(room,now,true);
      return;
    }
    if (battle.phase !== 'lobby' || member.battleCommand === command.id) return;
    member.battleCommand = command.id;
    if (command.action === 'battle-climate') {
      if (id !== battle.host) return deny('invalid');
      const next = matchClimate(command.climate);
      if (Object.keys(next).some(key=>next[key]!==battle.climate[key])) {
        battle.climate = next;
        battle.ready.clear();
      }
      return;
    }
    if (command.action === 'battle-spawn' || command.action === 'battle-zone') {
      if (command.action === 'battle-zone' && battle.host !== id) return deny('invalid');
      if (command.action === 'battle-zone') delete battle.replayArena;
      if (command.action === 'battle-zone' && command.spawn === null) {
        battle.marks = [];
        battle.zoneError = false;
        battle.ready.clear();
        return;
      }
      const { x, y } = command.spawn || {};
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > district.width || y > district.height) return deny('invalid');
      if (command.action === 'battle-zone') {
        if ((battle.marks?.length || 0) >= 3) return deny('invalid');
        battle.marks = [...(battle.marks || []), { x, y }];
        battle.zoneError = false;
        battle.ready.clear();
        return;
      }
      member.preferredSpawn = { x, y };
      battle.ready.delete(id);
    }
    if (command.action === 'battle-ready') {
      if (battle.ready.has(id)) battle.ready.delete(id);
      else battle.ready.add(id);
    }
    if (command.action === 'battle-practice' && (id !== battle.host || !this.start(room, now, true))) return deny('practice-busy');
    if (command.action === 'battle-start' && id === battle.host && !this.start(room, now)) deny('not-ready');
  }

  start(room, now, practice = false) {
    const { members, battle, code } = room;
    const seed = randomBytes(2).readUInt16LE();
    const arena = startMatch(battle, members, now, Math.random, undefined, practice);
    if (!arena) {
      if (battle.marks?.length) {
        battle.zoneError = true;
        battle.ready.clear();
      }
      return false;
    }
    const domain = this.createRoom({ code, publicRoom: false, region: arena.region, level: 'normal', seed,
      started: now, battle }, now);
    Object.assign(room, domain, { members, battle });
    const allowed = ({ x, y }) => Math.hypot(x - arena.initial.x, y - arena.initial.y) <= arena.initial.radius;
    room.allowsTransport = allowed;
    for (const vehicle of room.fleet.vehicles.values()) {
      if (!allowed(vehicle)) room.fleet.retire(vehicle, now);
    }
    let index = 0;
    for (const [id, member] of members) {
      const point = arena.spawns[index++];
      const localWeather = presets[battle.climate?.weather] || this.simulation.conditionsAt(point.x, point.y, now)?.weather;
      const player = this.newMember(id, point, now, localWeather?.temperature);
      if (practice) {
        Object.assign(player, { pistol: 1, ammo: 16, kits: 1, weapon: 'pistol' });
        player.gear.pistol = { rounds: items.pistol.weapon.magazine, condition: 100 };
      }
      members.set(id, { ...player, battleToken: member.battleToken });
    }
    if (practice) this.practiceWave(room, now);
    else {
      battle.flight = drop.flightFor(arena, now);
      room.battleCaches = drop.caches(arena, seed);
      for (const member of members.values()) {
        Object.assign(member, battle.flight.from);
        member.drop = { stage: 'plane', height: battle.flight.height };
      }
    }
    return true;
  }

  practiceWave(room, now) {
    const { battle } = room;
    const wave = battle.wave || 0;
    if (wave >= practiceWaves.length || now < battle.startedAt + practiceWaves[wave]) return;
    const player = room.members.values().next().value;
    if (!player?.health) return;
    const goal = room.area.byBuilding.get(player.inside)?.door || coordinates(room.area, player);
    const circle = battle.current;
    const candidates = battle.arena.land.map(({ x, y }) => ({ x, y, gap: Math.hypot(goal.x - x, goal.y - y) }))
      .filter(({ x, y, gap }) => gap >= 24 && gap <= 98 && Math.hypot(circle.x - x, circle.y - y) < circle.radius)
      .sort((a, b) => a.gap - b.gap);
    const approach = candidates.filter((point) => drySegment(room.area, point, goal));
    let count = 0;
    for (const { x, y, gap } of [...approach, ...candidates]) {
      if (room.zombies.some((z) => z.health > 0 && Math.hypot(z.x - x, z.y - y) < 13)) continue;
      room.zombies.push({ id: ++room.serial, x, y, angle: Math.atan2(goal.y - y, goal.x - x), home: { x, y },
        inside: null, health: wave > 0 && count % 3 === 0 ? 2 : 1, attack: 0,
        trail: { x: player.x, y: player.y, inside: player.inside, until: now + 4000 + gap * 500 } });
      if (++count >= 4 + wave) break;
    }
    battle.wave = wave + 1;
  }

  leave(room, id, now) {
    const { members, battle } = room;
    const member = members.get(id);
    if (room.phase !== 'lobby') this.simulation.unseat(room, member, now);
    members.delete(id);
    battle.ready.delete(id);
    if (battle.phase === 'lobby') battle.teams.delete(id);
    if (battle.host === id) battle.host = members.keys().next().value;
    this.simulation.membership.delete(id);
  }

  upkeep(room, now) {
    for (const [id, member] of room.members) if (now - member.last > reconnectMs) this.leave(room, id, now);
    if (room.battle.practiceUntil && room.battle.phase === 'active') this.practiceWave(room, now);
    if (room.battle.phase === 'lobby' && room.battle.publicRoom &&
        room.members.size >= 2 && room.battle.ready.size === room.members.size &&
        now >= (room.battle.retryAt || 0)) {
      room.battle.retryAt = now + 2500;
      this.start(room, now);
    }
  }

  snapshot(room, id, now) {
    return { code: room.code, ...view(room.battle, room.members, id, now) };
  }
}

module.exports = { BattleSessions, isCommand };
