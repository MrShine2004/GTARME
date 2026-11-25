import math
import re
from uuid import uuid4


START_RADIUS = 35
CHECKPOINT_RADIUS = 18
LOBBY_TTL = 10 * 60_000
RACE_TTL = 30 * 60_000
RESULTS_TTL = 60_000
DISCONNECT_TTL = 20_000


def distance(a, b):
    return math.hypot(a['x'] - b['x'], a['y'] - b['y'])


def checkpoint_entry(origin, end, point, start):
    dx, dy = end['x'] - origin['x'], end['y'] - origin['y']
    span = dx * dx + dy * dy
    if not span:
        return start if distance(origin, point) <= CHECKPOINT_RADIUS else None
    px, py = point['x'] - origin['x'], point['y'] - origin['y']
    center = (px * dx + py * dy) / span
    across = (px * dy - py * dx) / math.sqrt(span)
    if abs(across) > CHECKPOINT_RADIUS:
        return None
    reach = math.sqrt((CHECKPOINT_RADIUS ** 2 - across ** 2) / span)
    entry = max(start, center - reach)
    return entry if entry <= min(1, center + reach) else None


def read_route(command):
    mode, points = command.get('mode'), command.get('points')
    if not isinstance(points, list):
        return None
    if mode == 'free':
        if len(points) != 2:
            return None
    elif mode != 'checkpoints' or not 3 <= len(points) <= 8:
        return None
    route = []
    for point in points:
        if not isinstance(point, dict):
            return None
        if not all(type(point.get(axis)) in (int, float) and 0 <= point[axis] < 1_000_000 for axis in ('x', 'y')):
            return None
        if route and distance(route[-1], point) < 55:
            return None
        route.append({'x': point['x'], 'y': point['y']})
    return route


def ready(room, actor):
    return actor is not None and actor['mode'] == 'car' and distance(room['points'][0], actor) <= START_RADIUS


class RaceRooms:
    def __init__(self):
        self.rooms = {}
        self.membership = {}
        self.replies = {}

    def leave(self, room, pid):
        room['members'][pid]['left'] = True
        self.membership.pop(pid, None)
        room['invitees'].discard(pid)

    def remove(self, room):
        for pid, participant in room['members'].items():
            if not participant.get('left'):
                self.membership.pop(pid, None)
        del self.rooms[room['id']]

    def update_rooms(self, now):
        for room in list(self.rooms.values()):
            if room['stage'] == 'lobby':
                host_seen = room['members'][room['host']]['seen']
                if now - room['created'] > LOBBY_TTL or now - host_seen > DISCONNECT_TTL:
                    self.remove(room)
                    continue
            else:
                if room['stage'] == 'countdown' and now >= room['starts_at']:
                    room['stage'] = 'running'
                if room['stage'] == 'running' and now - room['starts_at'] > RACE_TTL:
                    room['stage'], room['ended_at'] = 'finished', now
                if room['stage'] == 'finished' and now - room['ended_at'] > RESULTS_TTL:
                    self.remove(room)
                    continue
            for pid, participant in room['members'].items():
                if not participant.get('left') and not participant.get('finished_at') and now - participant['seen'] > DISCONNECT_TTL:
                    self.leave(room, pid)
            if room['stage'] == 'running' and all(p.get('left') or p.get('finished_at') for p in room['members'].values()):
                room['stage'], room['ended_at'] = 'finished', now
        for pid, reply in list(self.replies.items()):
            if now - reply['at'] > DISCONNECT_TTL:
                del self.replies[pid]

    def command(self, pid, command, players, now):
        own = self.membership.get(pid)
        action, room_id = command.get('action'), command.get('raceId')
        if action == 'create':
            if own:
                return 'Сначала выйдите из текущей гонки.'
            points = read_route(command)
            if not points:
                return 'Проверьте число точек и расстояния между ними.'
            requested = command.get('invitees')
            if not isinstance(requested, list) or len(requested) > 15:
                return 'Выберите до 15 соперников.'
            invitees = {other for other in requested if isinstance(other, str) and other != pid and other in players and other not in self.membership}
            if not invitees:
                return 'Выберите хотя бы одного игрока, который сейчас в сети.'
            room = {
                'id': str(uuid4()), 'host': pid, 'points': points, 'mode': command['mode'],
                'stage': 'lobby', 'created': now, 'starts_at': 0, 'ended_at': 0, 'invitees': invitees,
                'members': {pid: {'seen': now, 'next': 0}}, 'finishers': [],
            }
            self.rooms[room['id']] = room
            self.membership[pid] = room
            return None
        if action in ('accept', 'decline'):
            room = self.rooms.get(room_id) if isinstance(room_id, str) else None
            if not room or room['stage'] != 'lobby' or pid not in room['invitees']:
                return 'Приглашение больше не действует.'
            if action == 'accept':
                if own:
                    return 'Сначала выйдите из текущей гонки.'
                room['members'][pid] = {'seen': now, 'next': 0}
                self.membership[pid] = room
            room['invitees'].discard(pid)
            return None
        if not own or own['id'] != room_id:
            return 'Гонка больше недоступна.'
        if action == 'leave':
            if own['stage'] == 'lobby' and own['host'] == pid:
                self.remove(own)
            else:
                self.leave(own, pid)
            return None
        if action == 'start':
            if own['host'] != pid or own['stage'] != 'lobby':
                return 'Запустить гонку может организатор.'
            entrant_ids = [player_id for player_id, p in own['members'].items() if not p.get('left')]
            if len(entrant_ids) < 2:
                return 'Дождитесь, пока хотя бы один соперник примет приглашение.'
            if not all(ready(own, players.get(player_id)) for player_id in entrant_ids):
                return 'Все участники должны подъехать к старту на машине.'
            own['stage'], own['starts_at'] = 'countdown', now + 3000
            own['invitees'].clear()
            return None
        return 'Неизвестное действие гонки.'

    def progress(self, room, participant, pid, actor, now):
        if participant.get('finished_at') or actor['mode'] != 'car' or room['stage'] != 'running':
            return
        if participant['next'] == 0:
            if not ready(room, actor):
                return
            participant['next'] = 1
            participant['position'] = {'x': actor['x'], 'y': actor['y'], 'at': now}
            return
        previous = participant['position']
        # Reject discontinuities without treating a slow network poll as a teleport.
        seconds = min((now - previous['at']) / 1000, 2)
        if distance(previous, actor) > 5 + 120 * seconds:
            participant['off_course'] = True
            return
        participant['off_course'] = False
        points = room['points']
        start = 0
        while participant['next'] < len(points):
            entry = checkpoint_entry(previous, actor, points[participant['next']], start)
            if entry is None:
                break
            participant['next'] += 1
            start = entry
        participant['position'] = {'x': actor['x'], 'y': actor['y'], 'at': now}
        if participant['next'] == len(points):
            participant['finished_at'] = now
            room['finishers'].append(pid)

    def sync(self, pid, race_command, players, now):
        actor = players[pid]
        self.update_rooms(now)
        current = self.membership.get(pid)
        if current:
            current['members'][pid]['seen'] = now
        command_id = race_command.get('id') if isinstance(race_command, dict) else None
        if isinstance(command_id, str) and re.fullmatch(r'[a-z0-9-]{1,40}', command_id) and self.replies.get(pid, {}).get('id') != command_id:
            self.replies[pid] = {
                'id': command_id, 'error': self.command(pid, race_command, players, now), 'at': now,
            }
        room = self.membership.get(pid)
        own = room['members'][pid] if room else None
        if own:
            self.progress(room, own, pid, actor, now)
        reply = self.replies.get(pid)
        invites = [
            {'id': entry['id'], 'host': entry['host'], 'mode': entry['mode'], 'start': entry['points'][0]}
            for entry in self.rooms.values() if pid in entry['invitees']
        ] if own is None else []
        participants = []
        if room:
            for player_id, p in room['members'].items():
                finished_at = p.get('finished_at')
                participants.append({
                    'id': player_id, 'next': p['next'], 'left': bool(p.get('left')),
                    'ready': ready(room, players.get(player_id)),
                    'rank': room['finishers'].index(player_id) + 1 if finished_at else None,
                    'time': finished_at - room['starts_at'] if finished_at else None,
                })
        return {
            'ack': {'id': reply['id'], 'error': reply['error']} if reply else None,
            'invites': invites,
            'room': {
                'id': room['id'], 'host': room['host'], 'stage': room['stage'],
                'mode': room['mode'], 'points': room['points'], 'players': participants,
                'startsIn': max(0, room['starts_at'] - now), 'pending': len(room['invitees']),
                'offCourse': bool(own.get('off_course')),
            } if room else None,
        }
