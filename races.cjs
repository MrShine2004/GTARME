'use strict';

const { randomUUID } = require('node:crypto');
const { extent } = require('./dist/volga-regions.js');
const locations = require('./dist/landmark-regions.js').layout(extent);

const START_RADIUS = 35;
const CHECKPOINT_RADIUS = 18;
const LOBBY_TTL = 10 * 60_000;
const RACE_TTL = 30 * 60_000;
const RESULTS_TTL = 60_000;
const DISCONNECT_TTL = 20_000;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function checkpointEntry(from, to, point, start) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const span = dx * dx + dy * dy;
  if (!span) return distance(from, point) <= CHECKPOINT_RADIUS ? start : null;
  const px = point.x - from.x;
  const py = point.y - from.y;
  const center = (px * dx + py * dy) / span;
  const across = (px * dy - py * dx) / Math.sqrt(span);
  if (Math.abs(across) > CHECKPOINT_RADIUS) return null;
  const reach = Math.sqrt((CHECKPOINT_RADIUS ** 2 - across ** 2) / span);
  const entry = Math.max(start, center - reach);
  return entry <= Math.min(1, center + reach) ? entry : null;
}

function routeFrom(command) {
  const { mode, points } = command;
  if (!Array.isArray(points) ||
      (mode === 'free' ? points.length !== 2 : mode !== 'checkpoints' || points.length < 3 || points.length > 8)) return null;
  const route = [];
  for (const point of points) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    const region = locations.locate(point.x,point.y);
    if (!region || route.length && region !== locations.locate(route[0].x,route[0].y)) return null;
    const previous = route.at(-1);
    if (previous && distance(previous, point) < 55) return null;
    route.push({ x: point.x, y: point.y });
  }
  return route;
}

class RaceRooms {
  rooms = new Map();
  membership = new Map();
  replies = new Map();

  constructor(planRoadRoute = () => null) {
    this.planRoadRoute = planRoadRoute;
  }

  suggest(points) {
    const endpoints = routeFrom({ mode: 'free', points });
    if (!endpoints || distance(...endpoints) > 7000) return null;
    const path = this.planRoadRoute(...endpoints);
    if (!path || path.length < 2 || distance(path.at(-1), endpoints[1]) > 35) return null;
    const legs = path.slice(1).map((point, i) => distance(path[i], point));
    const length = legs.reduce((sum, leg) => sum + leg, 0);
    const count = Math.max(1, Math.min(6, Math.floor(length / 340)));
    const result = [endpoints[0]];
    let index = 0, passed = 0;
    for (let n = 1; n <= count; n++) {
      const target = length * n / (count + 1);
      while (index < legs.length - 1 && passed + legs[index] < target) passed += legs[index++];
      if (!legs[index]) continue;
      const a = path[index], b = path[index + 1];
      const t = (target - passed) / legs[index];
      const point = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
      if (distance(result.at(-1), point) >= 55 && distance(point, endpoints[1]) >= 55) result.push(point);
    }
    return routeFrom({ mode: 'checkpoints', points: [...result, endpoints[1]] });
  }

  leave(room, id) {
    room.members.get(id).left = true;
    this.membership.delete(id);
    room.invitees.delete(id);
  }

  remove(room) {
    for (const [id, participant] of room.members) {
      if (!participant.left) this.membership.delete(id);
    }
    this.rooms.delete(room.id);
  }

  updateRooms(now) {
    for (const room of this.rooms.values()) {
      if (room.stage === 'lobby') {
        if (now - room.created > LOBBY_TTL || now - room.members.get(room.host).seen > DISCONNECT_TTL) {
          this.remove(room);
          continue;
        }
      } else {
        if (room.stage === 'countdown' && now >= room.startsAt) room.stage = 'running';
        if (room.stage === 'running' && now - room.startsAt > RACE_TTL) {
          room.stage = 'finished';
          room.endedAt = now;
        }
        if (room.stage === 'finished' && now - room.endedAt > RESULTS_TTL) {
          this.remove(room);
          continue;
        }
      }
      for (const [id, participant] of room.members) {
        if (!participant.left && !participant.finishedAt && now - participant.seen > DISCONNECT_TTL) this.leave(room, id);
      }
      if (room.stage === 'running' && [...room.members.values()].every((p) => p.left || p.finishedAt)) {
        room.stage = 'finished';
        room.endedAt = now;
      }
    }
    for (const [id, reply] of this.replies) {
      if (now - reply.at > DISCONNECT_TTL) this.replies.delete(id);
    }
  }

  command(id, command, players, now) {
    const own = this.membership.get(id);
    if (command.action === 'create') {
      if (own) return 'Сначала выйдите из текущей гонки.';
      const points = routeFrom(command);
      if (!points) return 'Проверьте число точек и расстояния между ними.';
      if (!Array.isArray(command.invitees) || command.invitees.length > 15) return 'Выберите до 15 соперников.';
      const invitees = new Set(command.invitees.filter((other) => typeof other === 'string' && other !== id &&
        players.has(other) && !this.membership.has(other)));
      if (!invitees.size) return 'Выберите хотя бы одного игрока, который сейчас в сети.';
      const room = {
        id: randomUUID(), host: id, points, mode: command.mode, stage: 'lobby', created: now,
        startsAt: 0, endedAt: 0, invitees,
        members: new Map([[id, { seen: now, next: 0 }]]), finishers: [],
      };
      this.rooms.set(room.id, room);
      this.membership.set(id, room);
      return null;
    }
    if (command.action === 'accept' || command.action === 'decline') {
      const room = this.rooms.get(command.raceId);
      if (!room || room.stage !== 'lobby' || !room.invitees.has(id)) return 'Приглашение больше не действует.';
      if (command.action === 'accept') {
        if (own) return 'Сначала выйдите из текущей гонки.';
        room.members.set(id, { seen: now, next: 0 });
        this.membership.set(id, room);
      }
      room.invitees.delete(id);
      return null;
    }
    if (!own || own.id !== command.raceId) return 'Гонка больше недоступна.';
    if (command.action === 'leave') {
      if (own.stage === 'lobby' && own.host === id) this.remove(own);
      else this.leave(own, id);
      return null;
    }
    if (command.action === 'rematch') {
      if (own.host !== id || own.stage !== 'finished') return 'Реванш доступен организатору после финиша.';
      for (const [member, entry] of own.members) {
        if (entry.left || !players.has(member)) {
          own.members.delete(member);
          if (this.membership.get(member) === own) this.membership.delete(member);
        }
        else own.members.set(member, { seen: now, next: 0 });
      }
      Object.assign(own,{stage:'lobby',created:now,startsAt:0,endedAt:0,finishers:[]});
      return null;
    }
    if (command.action === 'start') {
      if (own.host !== id || own.stage !== 'lobby') return 'Запустить гонку может организатор.';
      const entrantIds = [...own.members].filter(([, p]) => !p.left).map(([playerId]) => playerId);
      if (entrantIds.length < 2) return 'Дождитесь, пока хотя бы один соперник примет приглашение.';
      if (!entrantIds.every((playerId) => this.ready(own, players.get(playerId)))) return 'Все участники должны подъехать к старту на машине.';
      own.stage = 'countdown';
      own.startsAt = now + 3000;
      own.invitees.clear();
      return null;
    }
    return 'Неизвестное действие гонки.';
  }

  ready(room, actor) {
    return actor?.mode === 'car' && distance(room.points[0], actor) <= START_RADIUS;
  }

  progress(room, participant, id, actor, now) {
    if (participant.finishedAt || actor.mode !== 'car') return;
    if (room.stage !== 'running') return;
    if (participant.next === 0) {
      if (!this.ready(room, actor)) return;
      participant.next = 1;
      participant.position = { x: actor.x, y: actor.y, at: now };
      return;
    }
    const last = participant.position;
    // Reject discontinuities without treating a slow network poll as a teleport.
    const seconds = Math.min((now - last.at) / 1000, 2);
    if (distance(last, actor) > 5 + 120 * seconds) {
      participant.offCourse = true;
      return;
    }
    participant.offCourse = false;
    let start = 0;
    while (participant.next < room.points.length) {
      const entry = checkpointEntry(last, actor, room.points[participant.next], start);
      if (entry === null) break;
      participant.next++;
      start = entry;
    }
    participant.position = { x: actor.x, y: actor.y, at: now };
    if (participant.next === room.points.length) {
      participant.finishedAt = now;
      room.finishers.push(id);
    }
  }

  sync(id, raceCommand, players, now) {
    const actor = players.get(id);
    this.updateRooms(now);
    const current = this.membership.get(id);
    if (current) current.members.get(id).seen = now;
    if (raceCommand && typeof raceCommand.id === 'string' && /^[a-z0-9-]{1,40}$/.test(raceCommand.id) &&
        this.replies.get(id)?.id !== raceCommand.id) {
      if (raceCommand.action === 'suggest') {
        const previous = this.replies.get(id);
        const canSuggest = !current && actor && (previous?.suggestedAt ?? -Infinity) + 2000 <= now;
        const points = canSuggest && this.suggest(raceCommand.points);
        this.replies.set(id, { id: raceCommand.id, points, suggestedAt: canSuggest ? now : previous?.suggestedAt,
          error: points ? null : 'Не удалось построить маршрут. Проверьте старт, финиш и дорожное расстояние.', at: now });
      } else this.replies.set(id, { id: raceCommand.id, error: this.command(id, raceCommand, players, now), at: now,
        suggestedAt: this.replies.get(id)?.suggestedAt });
    }
    const room = this.membership.get(id);
    const own = room?.members.get(id);
    if (own) this.progress(room, own, id, actor, now);
    const reply = this.replies.get(id);
    const invites = [];
    if (!own) {
      for (const entry of this.rooms.values()) {
        if (entry.invitees.has(id)) invites.push({ id: entry.id, host: entry.host, mode: entry.mode, start: entry.points[0] });
      }
    }
    return {
      ack: reply ? { id: reply.id, error: reply.error, ...(reply.points ? { points: reply.points } : {}) } : null,
      invites,
      room: room ? {
        id: room.id, host: room.host, stage: room.stage, mode: room.mode, points: room.points,
        startsIn: Math.max(0, room.startsAt - now), pending: room.invitees.size,
        players: [...room.members].map(([playerId, p]) => ({
          id: playerId, next: p.next, left: Boolean(p.left), ready: this.ready(room, players.get(playerId)),
          rank: p.finishedAt ? room.finishers.indexOf(playerId) + 1 : null,
          time: p.finishedAt ? p.finishedAt - room.startsAt : null,
        })),
        offCourse: Boolean(own.offCourse),
      } : null,
    };
  }
}

module.exports = RaceRooms;
