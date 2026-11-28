'use strict';

const { randomBytes } = require('node:crypto');
const { formats, createState, startMatch, view } = require('./battle-rules.cjs');

const reconnectMs = 25_000;
const maxLobbies = 12;
const isCommand = (command) => ['battle-quick', 'battle-create', 'battle-join', 'battle-ready', 'battle-start'].includes(command?.action);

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
    const matches = [...rooms.values()].filter((room) => room.battle);
    if (publicRoom) {
      const available = matches.find(({ battle, members }) =>
        battle.publicRoom && battle.phase === 'lobby' && battle.format === format && members.size < battle.limit);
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
      if (!['battle-join', 'battle-create', 'battle-quick'].includes(command.action)) return deny('missing');
      room = this.open(command, id, now);
      if (!room) return deny('missing');
      if (room.battle.phase !== 'lobby') return deny('started');
      if (room.members.size >= room.battle.limit) return deny('full');
      room.members.set(id, { id, health: 3, last: now, battleToken: data.sessionToken });
      this.simulation.membership.set(id, room);
      return;
    }
    if (!room.battle) return deny('busy');
    const member = room.members.get(id);
    const { battle } = room;
    if (battle.phase !== 'lobby' || member.battleCommand === command.id) return;
    member.battleCommand = command.id;
    if (command.action === 'battle-ready') {
      if (battle.ready.has(id)) battle.ready.delete(id);
      else battle.ready.add(id);
    }
    if (command.action === 'battle-start' && id === battle.host && !this.start(room, now)) deny('not-ready');
  }

  start(room, now) {
    const { members, battle, code } = room;
    const seed = randomBytes(2).readUInt16LE();
    const arena = startMatch(battle, members, now);
    if (!arena) return false;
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
      const localWeather = this.simulation.conditionsAt(point.x, point.y, now)?.weather;
      const player = this.newMember(id, point, now, localWeather?.temperature);
      members.set(id, { ...player, battleToken: member.battleToken });
    }
    return true;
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
    if (room.battle.phase === 'lobby' && room.battle.publicRoom &&
        room.members.size > room.battle.teamSize && room.battle.ready.size === room.members.size &&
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
