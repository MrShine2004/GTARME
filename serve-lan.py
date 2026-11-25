import argparse
import gzip
import ipaddress
import math
import re
import json
import threading
import time
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from races import RaceRooms


ROOT = Path(__file__).resolve().parent / 'dist'
SHOT_CELL_SIZE = 256
SHOT_OBSTACLE_GRID = {}
with (ROOT / 'shot-obstacles.json').open(encoding='utf-8') as obstacle_file:
    for ring, holes in json.load(obstacle_file):
        if len(ring) < 3:
            continue
        xs = [point[0] for point in ring]
        ys = [point[1] for point in ring]
        obstacle = (min(xs), min(ys), max(xs), max(ys), ring, holes)
        for cell_y in range(math.floor(obstacle[1] / SHOT_CELL_SIZE), math.floor(obstacle[3] / SHOT_CELL_SIZE) + 1):
            for cell_x in range(math.floor(obstacle[0] / SHOT_CELL_SIZE), math.floor(obstacle[2] / SHOT_CELL_SIZE) + 1):
                SHOT_OBSTACLE_GRID.setdefault((cell_x, cell_y), []).append(obstacle)


def point_in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i, (ax, ay) in enumerate(ring):
        bx, by = ring[j]
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            inside = not inside
        j = i
    return inside


def shot_blocked(x, y, angle, distance):
    cosine, sine = math.cos(angle), math.sin(angle)
    along = 0.12
    while along < distance:
        point_x, point_y = x + cosine * along, y + sine * along
        cell = (math.floor(point_x / SHOT_CELL_SIZE), math.floor(point_y / SHOT_CELL_SIZE))
        for left, top, right, bottom, ring, holes in SHOT_OBSTACLE_GRID.get(cell, ()):
            if point_x < left or point_x > right or point_y < top or point_y > bottom:
                continue
            if point_in_ring(point_x, point_y, ring) and not any(point_in_ring(point_x, point_y, hole) for hole in holes):
                return along
        along += 0.12
    return None

TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.webp': 'image/webp',
}
CAR_MODELS = (
    'vaz2107', 'rio', 'niva', 'solaris', 'logan', 'corolla', 'focus', 'vaz', 'polo', 'chevrolet-niva',
    'granta', 'priora', 'vesta', 'vaz2109', 'vaz2110', 'camry', 'octavia', 'duster', 'nexia', 'sandero',
    'sport', 'suv', 'taxi',
)
TRANSPORT_TYPES = ('bicycle', 'plane', 'helicopter', 'gyrocycle', 'skis')


@lru_cache(maxsize=4)
def compressed(path, _modified):
    return gzip.compress(path.read_bytes(), compresslevel=4, mtime=0)


class GameFiles(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.partition('?')[0] == '/multiplayer':
            self.multiplayer_snapshot()
            return
        self.serve_file()

    def do_POST(self):
        if self.path.partition('?')[0] != '/multiplayer' or ipaddress.ip_address(self.client_address[0]) not in self.server.network:
            self.send_error(404)
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 8192:
                self.send_error(413)
                return
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError()
            pid = data.get('id')
            if not isinstance(pid, str) or not re.fullmatch(r'[a-f0-9-]{16,40}', pid): raise ValueError()
            state = {key: data[key] for key in ('x', 'y', 'angle')}
            if not all(isinstance(value, (int, float)) and abs(value) < 10_000_000 for value in state.values()): raise ValueError()
            color = data.get('color', '#d98455')
            if not isinstance(color, str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', color): color = '#d98455'
            model = data.get('model', 'vaz')
            if model not in CAR_MODELS: model = 'vaz'
            transport = data['transport'] if data.get('transport') in TRANSPORT_TYPES else None
            mode = data.get('mode')
            if mode != 'foot' and (mode != 'transport' or not transport): mode = 'car'
            transport_id = data.get('transportId')
            if not isinstance(transport_id, str) or not re.fullmatch(r'[a-zA-Z0-9:_-]{1,80}', transport_id): transport_id = ''
            altitude = data.get('altitude')
            altitude = max(0, min(altitude, 2_000)) if type(altitude) in (int, float) and math.isfinite(altitude) else 0
            with self.server.players_lock:
                now = time.time()
                previous = self.server.players.get(pid, {})
                health = 3 if previous.get('health') == 0 and now >= previous.get('respawn_at', 0) else previous.get('health', 3)
                self.server.players[pid] = {
                    **state, 'color': color, 'model': model,
                    'carX': data.get('carX') if isinstance(data.get('carX'), (int, float)) else data['x'],
                    'carY': data.get('carY') if isinstance(data.get('carY'), (int, float)) else data['y'],
                    'carAngle': data.get('carAngle') if isinstance(data.get('carAngle'), (int, float)) else data['angle'],
                    'mode': mode, 'transport': transport if mode == 'transport' else None,
                    'nitroActive': mode == 'car' and health > 0 and data.get('nitroActive') is True,
                    'transportId': transport_id if mode == 'transport' else '', 'altitude': altitude if mode == 'transport' else 0,
                    'health': health, 'score': previous.get('score', 0),
                    'respawn_at': previous.get('respawn_at', 0) if health == 0 else 0,
                    'updated': now,
                }
                self.accept_shots(pid, data, now)
                self.server.players = {key: value for key, value in self.server.players.items() if now - value['updated'] < 5}
                snapshot = self._snapshot_unlocked(now)
                snapshot['race'] = self.server.races.sync(pid, data.get('raceCommand'), self.server.players, int(now * 1000))
            self.send_json(snapshot)
        except (ValueError, TypeError, KeyError, OverflowError):
            self.send_error(400)

    def send_json(self, payload):
        body = json.dumps(payload, separators=(',', ':')).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def multiplayer_snapshot(self):
        if ipaddress.ip_address(self.client_address[0]) not in self.server.network:
            self.send_error(403)
            return
        with self.server.players_lock:
            snapshot = self._snapshot_unlocked(time.time())
        self.send_json(snapshot)

    def _snapshot_unlocked(self, now):
        self.server.players = {key: value for key, value in self.server.players.items() if now - value['updated'] < 5}
        for player in self.server.players.values():
            if player['health'] == 0 and now >= player['respawn_at']:
                player['health'] = 3
                player['respawn_at'] = 0
        self.server.shots = {key: shot for key, shot in self.server.shots.items() if now - shot['created'] <= 0.26}
        self.server.processed_shots = {key: created for key, created in self.server.processed_shots.items() if now - created <= 30}
        players = [
            {'id': pid, **{key: value for key, value in player.items() if key not in ('updated', 'respawn_at')}}
            for pid, player in self.server.players.items()
        ]
        shots = [{key: value for key, value in shot.items() if key != 'created'} for shot in self.server.shots.values()]
        return {'players': players, 'shots': shots}

    def accept_shots(self, pid, data, now):
        if data.get('mode') != 'foot' or not isinstance(data.get('shots'), list): return
        for shot in data['shots'][:8]:
            if not isinstance(shot, dict): continue
            shot_id = shot.get('id')
            if not isinstance(shot_id, str) or not shot_id.startswith(f'{pid}-') or not re.fullmatch(r'[a-f0-9-]{16,40}-\d+', shot_id) or shot_id in self.server.processed_shots: continue
            try:
                x, y, angle = shot['x'], shot['y'], shot['angle']
                if not all(isinstance(value, (int, float)) and abs(value) < 10_000_000 for value in (x, y, angle)): continue
                if ((x - data['x']) ** 2 + (y - data['y']) ** 2) ** 0.5 > 3: continue
            except (KeyError, TypeError):
                continue
            self.server.processed_shots[shot_id] = now
            shooter = self.server.players[pid]
            cosine, sine = math.cos(angle), math.sin(angle)
            target = None
            nearest_along = 32
            for other_id, player in self.server.players.items():
                if other_id == pid or player['mode'] != 'foot' or player['health'] <= 0: continue
                dx, dy = player['x'] - x, player['y'] - y
                along = dx * cosine + dy * sine
                across = abs(dx * sine - dy * cosine)
                if 0 <= along < nearest_along and across < 1.2:
                    nearest_along, target = along, player
            obstruction = shot_blocked(x, y, angle, 32)
            self.server.shots[shot_id] = {'id': shot_id, 'x': x, 'y': y, 'angle': angle, 'length': min(28, obstruction if obstruction is not None else 28), 'color': shooter['color'], 'created': now}
            if target is not None and obstruction is not None and obstruction < nearest_along: continue
            if target is None: continue
            target['health'] = max(0, target['health'] - 1)
            if target['health'] == 0:
                target['respawn_at'] = now + 2.8
                shooter['score'] += 1

    def do_HEAD(self):
        self.serve_file()

    def serve_file(self):
        if ipaddress.ip_address(self.client_address[0]) not in self.server.network:
            self.send_error(403)
            return

        route = self.path.partition('?')[0]
        if not re.fullmatch(r'/[a-zA-Z0-9.-]*', route):
            self.send_error(404)
            return
        path = ROOT / (route[1:] or 'index.html')
        mime = TYPES.get(path.suffix)
        if not mime or not path.is_file() or path.is_symlink():
            self.send_error(404)
            return

        stat = path.stat()
        text = mime.startswith('text/')
        accepted = self.headers.get('Accept-Encoding', '').split(',')
        can_gzip = any(re.fullmatch(r'gzip(?:\s*;\s*q=(?!0(?:\.0*)?$)[\d.]+)?', item.strip(), re.I) for item in accepted)
        use_gzip = text and can_gzip and stat.st_size > 16_384
        encoding = 'gzip' if use_gzip else 'identity'
        etag = f'"{stat.st_mtime_ns:x}-{stat.st_size:x}-{encoding}"'
        unchanged = self.headers.get('If-None-Match') == etag
        body = None if unchanged else compressed(path, stat.st_mtime_ns) if use_gzip else path.read_bytes()

        self.send_response(304 if unchanged else 200)
        self.send_header('Content-Type', mime)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('ETag', etag)
        if text:
            self.send_header('Vary', 'Accept-Encoding')
        if use_gzip:
            self.send_header('Content-Encoding', 'gzip')
        if body is not None:
            self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if body is not None and self.command == 'GET':
            self.wfile.write(body)


def main():
    parser = argparse.ArgumentParser(description='Serve the driving game on a local IPv4 subnet.')
    parser.add_argument('address', type=ipaddress.IPv4Interface, help='Local address and prefix, e.g. 192.168.1.10/24')
    parser.add_argument('port', type=int, nargs='?', default=8080)
    args = parser.parse_args()
    if not args.address.ip.is_private or not 1024 <= args.port <= 65535:
        parser.error('Use a private IPv4 address and an unprivileged port.')

    with ThreadingHTTPServer((str(args.address.ip), args.port), GameFiles) as server:
        server.network = args.address.network
        server.players = {}
        server.races = RaceRooms()
        server.shots = {}
        server.processed_shots = {}
        server.players_lock = threading.Lock()
        url = f'http://{args.address.ip}:{args.port}'
        print(f'{url}/', flush=True)
        server.serve_forever()


if __name__ == '__main__':
    main()
