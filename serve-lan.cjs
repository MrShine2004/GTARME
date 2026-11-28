'use strict';

process.on('uncaughtException', (err) => {
  console.error('[FATAL ERROR] Необработанная ошибка:', err);
  process.exit(1);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('[FATAL ERROR] Необработанный Promise:', reason);
  process.exit(1);
});

const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream');
const { createGzip } = require('node:zlib');

console.log('[BOOT] Загрузка локальных модулей...');
const RaceRooms = require('./races.cjs');
const Fleet = require('./fleet.cjs');
const Exploration = require('./exploration.cjs');
const { isCommand: isBattleCommand } = require('./battle-sessions.cjs');
const Survival = require('./survival.cjs');
const { createSave } = require('./survival-save.cjs');
const NpcTransport = require('./npc-transport.cjs');
const TransportServices = require('./transport-services.cjs');
const PoliceDispatch = require('./police-dispatch.cjs');
const CivilianActors = require('./civilian-actors.cjs');
const { nearestActor } = require('./actor-targeting.cjs');
const { shotBlocked } = require('./building-geometry.cjs');
const { district, isWater } = require('./world-geography.cjs');
const conditionsAt = require('./world-weather.cjs').create(district);
console.log('[BOOT] Модули успешно загружены.');

const [hostArgument, portArgument = '8080'] = process.argv.slice(2);
const isCloud = Boolean(process.env.PORT);

let host, port;

if (isCloud) {
  host = '0.0.0.0';
  port = Number(process.env.PORT);
  console.log(`[BOOT] Облачный режим Layero. Слушаем: ${host}:${port}`);
} else {
  const adapters = Object.values(os.networkInterfaces()).flat().filter((address) => address.family === 'IPv4' && !address.internal);
  const privateAddresses = [...new Set(adapters.map(({ address }) => address)
    .filter((address) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)))];
  
  if (hostArgument === '--lan' && privateAddresses.length !== 1) {
    console.error('Choose your LAN IPv4 address and pass it explicitly:', privateAddresses.join(', ') || 'no private IPv4 address found');
    process.exit(1);
  }
  
  host = hostArgument === '--lan' ? privateAddresses[0] : (hostArgument || '127.0.0.1');
  port = Number(portArgument);
  console.log(`[BOOT] Локальный режим. Слушаем: ${host}:${port}`);
}

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`[FATAL] Неверный порт: ${port}`);
  process.exit(1);
}

let root = path.join(__dirname, 'public');
if (!fs.existsSync(root)) {
  root = path.join(__dirname, 'dist');
}
console.log(`[BOOT] Папка со статикой: ${root}`);

// --- ГЛОБАЛЬНЫЕ ПЕРЕМЕННЫЕ ---
let players, save, survival, closing, overworld, exploration, races, fleet, npc, services, police, civilians, worldShots, processedShots;
let isReady = false;
let npcShotCounter = 0;
const tagRange = 28;

const mime = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.webp', 'image/webp'],
]);
const carModels = new Set([
  'vaz2107', 'rio', 'niva', 'solaris', 'logan', 'corolla', 'focus', 'vaz', 'polo', 'chevrolet-niva',
  'granta', 'priora', 'vesta', 'vaz2109', 'vaz2110', 'camry', 'octavia', 'duster', 'nexia', 'sandero',
  'sport', 'suv', 'taxi',
]);
const transportTypes = new Set(['bicycle', 'mountainbike', 'scooter', 'motorcycle', 'van', 'tractor',
  'plane', 'helicopter', 'skis', 'jetski', 'motorboat', 'kayak']);

// --- ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ---
function ipv4Bits(address) {
  return address.split('.').reduce((bits, octet) => (bits << 8) | Number(octet), 0);
}

function prunePlayers(now) {
  for (const [id, player] of players) {
    if (now - player.updated > 5000) {
      players.delete(id);
      if (!survival.membership.get(id)?.battle) survival.leave(id, now);
      if (player.exploring) exploration.disconnect(id, now);
      else fleet.disconnect(id, now);
      services.forget(id);
    }
    else if (player.health === 0 && now >= player.respawnAt) {
      player.health = 3;
      player.respawnAt = 0;
    }
  }
}

function activePlayers(now, exploring = false) {
  prunePlayers(now);
  const active = [];
  for (const [id, state] of players) {
    if (survival.membership.has(id) || Boolean(state.exploring) !== exploring) continue;
    const { updated, respawnAt, sessionToken, exploring: mode, lastShotAt, ...player } = state;
    active.push({ id, ...(exploring ? exploration.fleet : fleet).present(id, player) });
  }
  return active;
}

function receiveTag(player, now) {
  if (player.health <= 0) return false;
  player.health--;
  if (player.health > 0) return false;
  player.respawnAt = now + 2800;
  return true;
}

function acceptShots(data, now) {
  const shooter = players.get(data.id);
  if (shooter.mode !== 'foot' || shooter.health <= 0 || !fleet.inWorld(shooter) ||
      now - shooter.lastShotAt < 160 || !Array.isArray(data.shots)) return;
  for (const shot of data.shots.slice(0, 8)) {
    if (!shot || typeof shot.id !== 'string' || !shot.id.startsWith(`${data.id}-`) || !/^[a-f0-9-]{16,40}-\d+$/.test(shot.id) || processedShots.has(shot.id)) continue;
    if (![shot.x, shot.y, shot.angle].every(Number.isFinite) || !fleet.inWorld(shot) ||
        Math.hypot(shot.x - shooter.x, shot.y - shooter.y) > 3) continue;
    processedShots.set(shot.id, now);
    shooter.lastShotAt = now;
    const cosine = Math.cos(shot.angle);
    const sine = Math.sin(shot.angle);
    const obstruction = shotBlocked(shot.x, shot.y, shot.angle, tagRange);
    const playerHit = nearestActor(shot, cosine, sine, obstruction ?? tagRange, overworld().values(), 1.2,
      (player) => player !== shooter && player.mode === 'foot' && player.health > 0);
    const civilianHit = civilians.target(shot, cosine, sine, playerHit.reach);
    const officerHit = police.target(shot, cosine, sine, civilianHit.reach);
    if (officerHit.target) police.hit(officerHit.target, data.id, shot, now);
    else if (civilianHit.target) civilians.hit(civilianHit.target, data.id, shot, now);
    else if (playerHit.target && receiveTag(playerHit.target, now)) shooter.score++;
    civilians.witness(data.id, shot, now, officerHit.target ? null : civilianHit.target);
    worldShots.set(shot.id, { id: shot.id, x: shot.x, y: shot.y, angle: shot.angle,
      length: officerHit.reach, color: shooter.color, created: now });
    break;
  }
}

function multiplayerSnapshot(now = Date.now()) {
  for (const [id, shot] of worldShots) if (now - shot.created > 260) worldShots.delete(id);
  for (const [id, created] of processedShots) if (now - created > 30000) processedShots.delete(id);
  const activeShots = [...worldShots.values()].map(({ created, ...shot }) => shot);
  return { players: activePlayers(now), shots: activeShots, policeCalls: police.snapshot(), worldTime: now };
}

// --- СЕТЕВЫЕ НАСТРОЙКИ ДЛЯ LAN ---
const loopback = !isCloud && host === '127.0.0.1';
let mask = 0;
let subnet = 0;

if (!isCloud) {
  const adapter = Object.values(os.networkInterfaces()).flat().find(({ address }) => address === host);
  mask = loopback ? 0xffffffff : (adapter ? ipv4Bits(adapter.netmask) : 0);
  subnet = ipv4Bits(host) & mask;
}

// --- СОЗДАНИЕ HTTP СЕРВЕРА ---
console.log('[BOOT] Создание HTTP-сервера...');
const server = http.createServer((request, response) => {
  if (!isCloud) {
    const remote = request.socket.remoteAddress;
    if (!net.isIPv4(remote) || (ipv4Bits(remote) & mask) !== subnet) {
      response.writeHead(403).end();
      return;
    }
  }
  
  const pathname = request.url.split('?')[0];
  
  // МГНОВЕННЫЙ ОТВЕТ ДЛЯ LAYERO
  if (pathname === '/' && !isReady) {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<h1>Server is starting, please wait...</h1>');
    return;
  }

  if (pathname === '/healthz') {
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('ok');
    return;
  }
  
  if (pathname === '/multiplayer' && !isReady) {
    response.writeHead(503, { 'Content-Type': 'text/plain' }).end('Starting...');
    return;
  }

  if (pathname === '/map-config.js' && request.method === 'GET') {
    const googleOnly = process.env.MAP_PROFILE === 'google';
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(`window.DriveMapConfig = ${JSON.stringify({ googleOnly })};`);
    return;
  }
  if (pathname === '/map-config' && request.method === 'GET') {
    const googleMapsKey = process.env.MAP_PROFILE === 'google' || process.env.GOOGLE_MAPS_PERMITTED === 'true'
      ? process.env.GOOGLE_MAPS_BROWSER_KEY?.trim() || '' : '';
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ googleMapsKey }));
    return;
  }
  
  if (pathname === '/multiplayer') {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (request.method === 'GET') {
      response.end(JSON.stringify({ ...multiplayerSnapshot(), ...fleet.snapshot() }));
      return;
    }
    if (request.method === 'POST') {
      let body = '';
      request.on('data', (chunk) => { body += chunk; if (body.length > 8192) request.destroy(); });
      request.on('end', async () => {
        try {
          const data = JSON.parse(body);
          if (typeof data.id !== 'string' || !/^[a-f0-9-]{16,40}$/.test(data.id) || !['x', 'y', 'angle'].every((key) => Number.isFinite(data[key]) && Math.abs(data[key]) < 10000000)) throw new Error('invalid state');
          const now = Date.now();
          prunePlayers(now);
          const previous = players.get(data.id);
          if (typeof data.sessionToken !== 'string' || !/^[a-f0-9]{48}$/.test(data.sessionToken) ||
              previous && previous.sessionToken !== data.sessionToken || !survival.battleSessions.authenticate(data.id, data)) {
            response.writeHead(403).end();
            return;
          }
          const color = typeof data.color === 'string' && /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : '#d98455';
          const model = carModels.has(data.model) ? data.model : 'vaz';
          const transport = transportTypes.has(data.transport) ? data.transport : null;
          const mode = data.mode === 'foot' || data.mode === 'passenger' ? data.mode :
            data.mode === 'transport' && transport ? 'transport' : 'car';
          const transportId = typeof data.transportId === 'string' && /^[a-z0-9:_-]{1,80}$/i.test(data.transportId) ? data.transportId : '';
          const altitude = Number.isFinite(data.altitude) ? Math.max(0, Math.min(data.altitude, 2_000)) : 0;
          const health = previous?.health === 0 && now >= previous.respawnAt ? 3 : previous?.health ?? 3;
          const carX = Number.isFinite(data.carX) ? data.carX : data.x;
          const carY = Number.isFinite(data.carY) ? data.carY : data.y;
          const carAngle = Number.isFinite(data.carAngle) ? data.carAngle : data.angle;
          const player = {
            sessionToken: data.sessionToken,
            x: data.x, y: data.y, angle: data.angle, color, model,
            carX, carY, carAngle,
            nitroActive: mode === 'car' && health > 0 && data.nitroActive === true,
            mode, transport: mode === 'transport' ? transport : null, transportId: mode === 'transport' ? transportId : '', altitude: mode === 'transport' ? altitude : 0,
            health, score: previous?.score || 0,
            respawnAt: health === 0 ? previous.respawnAt : 0,
            lastShotAt: previous?.lastShotAt ?? 0,
            updated: now,
          };
          const room = races.membership.get(data.id);
          const locked = room && ['countdown', 'running'].includes(room.stage) && !room.members.get(data.id)?.finishedAt;
          const oldSession = survival.membership.get(data.id);
          const wasSurviving = Boolean(oldSession);
          const battleRequest = isBattleCommand(data.survivalCommand);
          if (data.exploring === true && !wasSurviving && !locked) {
            if (!previous?.exploring) {
              if (room) races.leave(room, data.id);
              fleet.disconnect(data.id, now);
              services.forget(data.id);
            }
            Object.assign(player, { exploring: true, health: 3, score: 0, respawnAt: 0 });
            players.set(data.id, player);
            if (data.exploreSpawn && typeof data.exploreSpawn === 'object' && !carModels.has(data.exploreSpawn.model)) data.exploreSpawn.model = model;
            const snapshot = exploration.update(data.id, player, data, previous?.exploring ? previous : undefined, explorers(), now);
            response.end(JSON.stringify({ ...snapshot, players: activePlayers(now, true), worldTime: now,
              weather: conditionsAt(player.x, player.y, now) }));
            return;
          }
          if (previous?.exploring) exploration.disconnect(data.id, now);
          let survivalError, battleError;
          const coop = survival.sync(data.id, data, now, !room && !fleet.byDriver.has(data.id) && !fleet.byPassenger.has(data.id),
            (reason) => { if (battleRequest) battleError = reason; else survivalError = reason; });
          const joinedSession = survival.membership.get(data.id);
          if (coop || joinedSession?.battle) {
            if (!wasSurviving) {
              fleet.disconnect(data.id, now);
              services.forget(data.id);
            }
            players.set(data.id, player);
            const battle = joinedSession.battle ? survival.battleSessions.snapshot(joinedSession, data.id, now) : undefined;
            response.end(JSON.stringify({ ...(coop ? { survival: coop, weather: conditionsAt(coop.mapFocus.x, coop.mapFocus.y, now) } : {}),
              battle, battleError, worldTime: now }));
            return;
          }
          fleet.sync(data.id, player, data, previous?.exploring ? undefined : previous, now, locked);
          services.sync(data.id, data, now, locked);
          players.set(data.id, player);
          if (now >= fleet.nextRestock) fleet.tick(overworld(), now);
          acceptShots(data, now);
          const race = races.sync(data.id, data.raceCommand, data.raceCommand ? overworld() : players, now);
          const snapshot = { ...multiplayerSnapshot(now), ...fleet.snapshot(data.id, player),
            pedestrians: [...civilians.around(player), ...police.officersAround(player)], wanted: police.wantedFor(data.id, now),
            services: services.snapshot(data.id, player), race, weather: conditionsAt(player.x, player.y, now), survivalError, battleError };
          if (save && wasSurviving && !oldSession.battle && data.survivalCommand?.action === 'leave' && !await save.flush(survival.rooms, now)) {
            snapshot.survivalError = 'save';
          }
          response.end(JSON.stringify(snapshot));
        } catch { response.writeHead(400).end(); }
      });
      return;
    }
    response.writeHead(405, { Allow: 'GET, POST' }).end();
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  const filename = pathname === '/' ? 'index.html' : pathname.slice(1);
  const type = mime.get(path.extname(filename));
  if (!/^\/[a-z0-9._-]*$/i.test(pathname) || !type) {
    response.writeHead(404).end();
    return;
  }

  const file = path.join(root, filename);
  fs.lstat(file, (error, stat) => {
    if (error || !stat.isFile()) {
      response.writeHead(404).end();
      return;
    }

    const text = type.startsWith('text/') || type.startsWith('application/json');
    const acceptsGzip = (request.headers['accept-encoding'] || '').split(',').some((item) => {
      const [encoding, ...parameters] = item.trim().split(';');
      return encoding === 'gzip' && !parameters.some((parameter) => /^\s*q=0(?:\.0*)?\s*$/.test(parameter));
    });
    const gzip = text && stat.size > 16384 && acceptsGzip;
    const etag = `"${stat.size}-${stat.mtimeMs}-${gzip ? 'gzip' : 'plain'}"`;
    const headers = {
      'Content-Type': type,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      ETag: etag,
    };
    if (text) headers.Vary = 'Accept-Encoding';
    if (gzip) headers['Content-Encoding'] = 'gzip';
    if (request.headers['if-none-match'] === etag) {
      response.writeHead(304, headers).end();
      return;
    }
    if (!gzip) headers['Content-Length'] = stat.size;
    response.writeHead(200, headers);
    if (request.method === 'HEAD') {
      response.end();
      return;
    }

    const source = fs.createReadStream(file);
    const streams = gzip ? [source, createGzip({ level: 4 }), response] : [source, response];
    pipeline(streams, (failure) => {
      if (failure && failure.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(failure.message);
    });
  });
});

// --- ИНИЦИАЛИЗАЦИЯ ИГРЫ ---
function initGame() {
  console.log('[BOOT] Инициализация Survival...');
  players = new Map();
  save = process.env.SURVIVAL_SAVE_FILE ? createSave(process.env.SURVIVAL_SAVE_FILE) : null;
  survival = new Survival(conditionsAt, { save });
  
  console.log('[BOOT] Инициализация RaceRooms...');
  closing = false;
  overworld = () => new Map([...players].filter(([id, player]) => !player.exploring && !survival.membership.has(id)));
  exploration = new Exploration();
  races = new RaceRooms();
  
  console.log('[BOOT] Инициализация Fleet...');
  fleet = new Fleet({ exitClear: (point) => !isWater(point.x, point.y) && shotBlocked(point.x, point.y, 0, 0) === null });
  
  console.log('[BOOT] Инициализация Npc...');
  npc = new NpcTransport(fleet);
  fleet.npc = npc;
  
  console.log('[BOOT] Инициализация Services...');
  services = new TransportServices(npc);
  npc.services = services;
  
  console.log('[BOOT] Инициализация Police...');
  police = new PoliceDispatch(npc);
  npc.police = police;
  civilians = new CivilianActors({ routes: npc.routes, clear: (x, y) => fleet.inWorld({ x, y, angle: 0 }) && fleet.exitClear({ x, y }),
    wall: shotBlocked, onReport: (witness, position, now, offender) => police.report(witness, position, now, offender),
    onCounterTag(actor, offender, player, now) {
      receiveTag(player, now);
      const id = `npc-${++npcShotCounter}`;
      worldShots.set(id, { id, x: actor.x, y: actor.y, angle: actor.angle,
        length: Math.hypot(player.x - actor.x, player.y - actor.y), color: '#a9d5ef', created: now });
    } });
  
  worldShots = new Map();
  processedShots = new Map();

  console.log('[BOOT] Запуск таймеров...');
  setInterval(() => {
    const now = Date.now();
    prunePlayers(now);
    fleet.tick(overworld(), now);
    exploration.fleet.tick(explorers(), now);
  }, 1000).unref();

  setInterval(() => {
    const now = Date.now();
    const roaming = overworld();
    npc.update(roaming, now);
    civilians.update(roaming, now, [...fleet.vehicles.values()].filter((vehicle) => vehicle.altitude < 2));
    police.track(roaming, now, (offender, officer, arrestedAt) => {
      const player = roaming.get(offender);
      if (!player) return;
      player.health = 0;
      player.respawnAt = arrestedAt + 2800;
    });
    if (!closing) save?.tick(survival.rooms, now);
  }, 80).unref();
  setInterval(() => survival.tick(Date.now()), 33).unref();

  isReady = true;
  console.log('[SUCCESS] Игра успешно инициализирована и готова к работе!');
}

function explorers() {
  return new Map([...players].filter(([, player]) => player.exploring));
}

server.on('error', (error) => {
  console.error('[SERVER ERROR]', error.message);
  process.exitCode = 1;
});

if (save) {
  const shutdown = () => {
    if (closing) return;
    closing = true;
    server.close();
    save.flush(survival.rooms, Date.now()).then(() => process.exit(process.exitCode || 0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

console.log('[BOOT] Попытка запустить сервер...');
server.listen(port, host, () => {
  const boundPort = server.address().port;
  const base = isCloud ? `[SUCCESS] Слушаем порт ${boundPort}` : `http://${host}:${boundPort}/`;
  console.log(base);
  
  // ХАК: Ждем 5 секунд, чтобы Layero успел получить ответ 200 OK на свой GET /.
  // Только потом запускаем тяжелую инициализацию, которая заморозит сервер на 10-15 секунд.
  setTimeout(initGame, 5000); 
});
