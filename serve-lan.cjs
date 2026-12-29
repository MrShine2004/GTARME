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
const { createGzip, gzip: gzipBody } = require('node:zlib');
const { createHash, timingSafeEqual } = require('node:crypto');

try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const browserMapKey = process.env.GOOGLE_MAPS_BROWSER_KEY?.trim() || '';
const googleOnly = process.env.MAP_PROFILE === 'google' && Boolean(browserMapKey);

function serverInteger(name, fallback, min, max) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (Number.isInteger(value) && value >= min && value <= max) return value;
  console.warn(`${name}: ожидается целое число от ${min} до ${max}. Используется ${fallback}.`);
  return fallback;
}

const gameSettings = {
  trafficDensity: serverInteger('GAME_TRAFFIC_DENSITY', 35, 0, 100),
  policeMaxCrews: serverInteger('GAME_POLICE_MAX_CREWS', 8, 1, 12),
  wantedSeconds: serverInteger('GAME_WANTED_SECONDS', 180, 30, 900),
};
const adminDigest = (value) => createHash('sha256').update(value).digest();
const adminPassword = process.env.GAME_ADMIN_PASSWORD;
const adminKey = adminPassword?.length >= 12 ? adminDigest(adminPassword) : null;
const adminAttempts = new Map();

function manageGame(request, response) {
  const reply = (status, body) => response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
  }).end(JSON.stringify(body));
  if (!adminKey) return reply(404, { error: 'Админ-доступ не настроен.' });
  if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json' ||
      request.headers['sec-fetch-site'] === 'cross-site') return reply(405, { error: 'Недопустимый запрос.' });
  const now = Date.now();
  for (const [address, attempt] of adminAttempts) if (attempt.until <= now) adminAttempts.delete(address);
  const address = request.socket.remoteAddress;
  const attempt = adminAttempts.get(address) || { count: 0, until: now + 30000 };
  if (attempt.count >= 8 || (!adminAttempts.has(address) && adminAttempts.size >= 256)) {
    return reply(429, { error: 'Слишком много попыток. Повторите через 30 секунд.' });
  }
  attempt.count++;
  adminAttempts.set(address, attempt);
  let body = '';
  request.setEncoding('utf8');
  request.on('data', (chunk) => {
    body += chunk;
    if (body.length > 4096) request.destroy();
  });
  request.on('end', () => {
    let data;
    try { data = JSON.parse(body); } catch { return reply(400, { error: 'Недопустимый запрос.' }); }
    if (typeof data?.password !== 'string' || !timingSafeEqual(adminDigest(data.password), adminKey)) {
      return reply(403, { error: 'Неверный пароль.' });
    }
    adminAttempts.delete(address);
    if (!isReady) return reply(503, { error: 'Сервер запускается.' });
    if (data.settings !== undefined) {
      const { trafficDensity, policeMaxCrews, wantedSeconds } = data.settings || {};
      const valid = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
      if (!valid(trafficDensity, 0, 100) || !valid(policeMaxCrews, 1, 12) || !valid(wantedSeconds, 30, 900)) {
        return reply(400, { error: 'Проверьте диапазоны настроек.' });
      }
      if (trafficDensity !== gameSettings.trafficDensity) npc.road.setDensity(trafficDensity);
      police.maxCrews = policeMaxCrews;
      police.wantedTtl = wantedSeconds * 1000;
      Object.assign(gameSettings, { trafficDensity, policeMaxCrews, wantedSeconds });
    }
    reply(200, gameSettings);
  });
}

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
const { finishReload, weaponAction, pelletAngles } = require('./weapon-action.cjs');
const weaponItems = require('./dist/survival-items.js');
const { shotBlocked } = require('./building-geometry.cjs');
const { district, isWater } = require('./world-geography.cjs');
const { moveBody } = require('./dist/vehicle-contacts.js');
const { createSupplies, refillAmmo, reserveLimit, pickupRange } = require('./street-supplies.cjs');
const { WorldActorSites } = require('./dist/world-actors-data.js');
const conditionsAt = require('./world-weather.cjs').create(district);
console.log('[BOOT] Модули успешно загружены.');

const [hostArgument, portArgument = '8080'] = process.argv.slice(2);
const environmentHost = process.env.HOST?.trim();
const isCloud = Boolean(process.env.PORT || environmentHost);

let host, port;
const lanSubnets = new Map();

if (isCloud) {
  host = environmentHost || '0.0.0.0';
  port = Number(process.env.PORT || portArgument);
  console.log(`[BOOT] Серверный режим. Слушаем: ${host}:${port}`);
} else {
  // Loopback uses its own fixed mask and works even in restricted containers.
  const adapters = !hostArgument || hostArgument === '127.0.0.1' ? [] :
    Object.values(os.networkInterfaces()).flat().filter(({ family }) => family === 'IPv4');
  const addresses = hostArgument === '--lan' ?
    ['127.0.0.1', ...adapters.filter(({ address, internal }) => !internal &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(address)).map(({ address }) => address)] :
    (hostArgument || '127.0.0.1').split(',').map((address) => address.trim());
  for (const address of addresses) {
    const adapter = adapters.find((entry) => entry.address === address);
    const mask = address === '127.0.0.1' ? 0xffffffff : adapter && ipv4Bits(adapter.netmask);
    if (!mask || !net.isIPv4(address)) {
      console.error(`IP-адрес не назначен локальному адаптеру: ${address}`);
      process.exit(1);
    }
    lanSubnets.set(address, { mask, subnet: ipv4Bits(address) & mask });
  }
  host = lanSubnets.size > 1 ? '0.0.0.0' : addresses[0];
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
let players, save, survival, closing, overworld, exploration, races, fleet, npc, services, police, civilians, worldShots, ammoSupplies;
let isReady = false;
let combatSerial = 0;
let bodySerial = 0;
let nextPlayerPrune = Infinity;

const mime = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.mp3', 'audio/mpeg'],
  ['.webp', 'image/webp'],
]);
const carModels = new Set([
  'vaz2107', 'rio', 'niva', 'solaris', 'logan', 'corolla', 'focus', 'vaz', 'polo', 'chevrolet-niva',
  'granta', 'priora', 'vesta', 'vaz2109', 'vaz2110', 'camry', 'octavia', 'duster', 'nexia', 'sandero',
  'sport', 'suv', 'taxi',
]);
const transportTypes = new Set(['bicycle', 'mountainbike', 'scooter', 'motorcycle', 'van', 'tractor',
  'plane', 'helicopter', 'skis', 'jetski', 'motorboat', 'kayak', ...Object.keys(require('./dist/winter-transport.js').WinterTransport.types)]);

// --- ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ ---
function ipv4Bits(address) {
  return address.split('.').reduce((bits, octet) => (bits << 8) | Number(octet), 0);
}

const excursions = new (require('./excursions.cjs'))((from, to) =>
  npc.routes.path(from, to, { type: 'car', maxDistance: 1700 }));
function prunePlayers(now) {
  if (now < nextPlayerPrune) return;
  nextPlayerPrune = Infinity;
  for (const [id, player] of players) {
    if (now - player.updated > 5000) {
      players.delete(id);
      if (!survival.membership.get(id)?.battle) survival.leave(id, now);
      if (player.exploring) exploration.disconnect(id, now);
      else fleet.disconnect(id, now);
      services.forget(id);
      excursions.forget(id);
      continue;
    }
    else if (player.health === 0 && now >= player.respawnAt) {
      player.health = 3;
      player.respawnAt = 0;
      player.combat = streetKit();
    }
    nextPlayerPrune = Math.min(nextPlayerPrune, player.updated + 5001, player.respawnAt || Infinity);
  }
}

function storePlayer(id, player) {
  players.set(id, player);
  nextPlayerPrune = Math.min(nextPlayerPrune, player.updated + 5001, player.respawnAt || Infinity);
}

function activePlayers(exploring = false, viewer, far) {
  const active = [];
  for (const [id, state] of players) {
    if (survival.membership.has(id) || Boolean(state.exploring) !== exploring) continue;
    if (viewer && Math.hypot(viewer.x - state.x, viewer.y - state.y) > 1600) {
      far?.push({id, x:state.x, y:state.y, angle:state.angle, color:state.color, name:state.name, marker:true});
      continue;
    }
    const { updated, respawnAt, sessionToken, exploring: mode, combat, vehicleCorrection, policeImpact, ...player } = state;
    active.push({ id, poseTime: updated, ...(exploring ? exploration.fleet : fleet).present(id, player),
      held: player.mode === 'foot' && player.health > 0 ? ((!exploring && combat?.weapon) || (player.flashlightOn ? 'flashlight' : null)) : null });
  }
  return active;
}

function streetKit() {
  return { weapon: 'pistol', ammo: reserveLimit, gear: { pistol: { rounds: weaponItems.pistol.weapon.magazine, condition: 100 },
    bat: { rounds: 0, condition: 100 } }, lastShot: -Infinity, reload: null, recent: new Set(), ack: null };
}

function combatSnapshot(player) {
  const { weapon, ammo, gear, reload, ack } = player.combat;
  return { weapon: weapon || 'fists', ammo: weapon === 'pistol' ? ammo : null,
    rounds: weapon === 'pistol' ? gear.pistol.rounds : null, reloading: Boolean(reload), canRefill: ammo < reserveLimit, ack };
}

function receiveCombatHit(player, damage, now) {
  if (player.health <= 0) return false;
  player.health = Math.max(0, player.health - damage);
  if (player.health > 0) return false;
  if (player.combat) player.combat.reload = null;
  player.respawnAt = now + 2800;
  nextPlayerPrune = Math.min(nextPlayerPrune, player.respawnAt);
  return true;
}

function vehicleBodyContact(vehicle, driver, model, from, to, now) {
  const meters = district.metersPerUnit || 1;
  const source = vehicle.driver || vehicle.owner;
  if (!source) return;
  let struck = false;
  function check(actor, damage) {
    if (!actor) return;
    const contact = moveBody(from, to, model, actor, meters, (point) => {
      const angle = Math.atan2(point.y - actor.y, point.x - actor.x);
      return fleet.inWorld({ ...point, angle }) && fleet.exitClear(point) &&
        shotBlocked(actor.x, actor.y, angle, Math.hypot(point.x - actor.x, point.y - actor.y)) === null;
    });
    if (!contact) return;
    struck = true;
    if (contact.moved) {
      Object.assign(actor, contact.moved);
      if (actor.sessionToken) actor.bodyCorrection = ++bodySerial;
    }
    Object.assign(to, contact.moved ? contact.pose : from);
    to.speed *= contact.factor;
    to.drift *= contact.factor;
    if (actor.health <= 0 || contact.damage < 0.16 || actor.impactUntil > now) return;
    actor.impactUntil = now + 640;
    damage(Math.min(3, contact.damage));
  }
  for (const [id, actor] of overworld()) {
    if (id !== vehicle.driver && actor !== driver && actor.mode === 'foot') check(actor, (damage) => receiveCombatHit(actor, damage, now));
  }
  for (const actor of civilians.actors.values()) {
    if(actor.ride) continue;
    check(actor, (damage) => {
      civilians.hit(actor, source, from, now, damage);
      civilians.witness(source, from, now, actor, 24);
    });
  }
  for (const actor of npc.displaced.values()) check(actor, (damage) => npc.hitDisplaced(actor, source, from, now, damage));
  for (const { officer } of police.calls.values()) check(officer, (damage) => police.hit(officer, source, from, now, damage));
  return struck;
}

function combatEffect({ x, y, angle }, now, details) {
  const id = `effect-${++combatSerial}`;
  worldShots.set(id, { id, x, y, angle, created: now, ...details });
}

function npcAttack(actor, offender, player, now, weapon) {
  const spec = weaponItems[weapon].weapon;
  receiveCombatHit(player, spec.ammo && inVehicle(player) ? spec.damage * cabinDamage : spec.damage, now);
  combatEffect(actor, now, { length: Math.hypot(player.x - actor.x, player.y - actor.y),
    sourceId: actor.id, weapon, sound: weapon, melee: !spec.ammo });
}

const cabinDamage = 0.65;
const inVehicle = (player) => player.vehicleId && ['car', 'transport', 'passenger'].includes(player.mode);

function acceptCombat(data, shooter, now) {
  const combat = shooter.combat;
  combat.health = shooter.health;
  finishReload(combat, now);
  const command = data.combatCommand;
  if (!command || typeof command.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(command.id) || combat.recent.has(command.id)) return;
  if (!['fire', 'reload', 'equip', 'resupply'].includes(command.action)) return;
  combat.recent.add(command.id);
  if (combat.recent.size > 64) combat.recent.delete(combat.recent.values().next().value);
  const acknowledge = (message) => { combat.ack = { id: command.id, message }; };
  if (shooter.mode !== 'foot' || shooter.health <= 0 || !fleet.inWorld(shooter)) {
    acknowledge(command.action === 'resupply' ? 'Остановитесь и подойдите пешком.' : 'Оружие доступно пешком.');
    return;
  }
  if (command.action === 'resupply') {
    acknowledge(refillAmmo(shooter, ammoSupplies, command.item));
    return;
  }
  if (command.action === 'equip') {
    if (command.item !== 'fists' && !Object.hasOwn(combat.gear, command.item)) { acknowledge('Этого оружия нет.'); return; }
    combat.weapon = command.item === 'fists' ? null : command.item;
    combat.reload = null;
    acknowledge('');
    return;
  }
  const origin = { x: shooter.x, y: shooter.y, angle: shooter.angle };
  const result = weaponAction(combat, command.action, now, (sound) => combatEffect(origin, now, { sound, length: 0 }));
  const { item, weapon } = result;
  acknowledge(result.message || '');
  if (!weapon) return;
  const targets = [...overworld().values()].filter((player) => player !== shooter && player.health > 0);
  const occupants = targets.filter((player) => inVehicle(player) && (player.altitude ?? 0) < 1)
    .sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0));
  let direct;
  const angles = pelletAngles(weapon, origin.angle, false, combatSerial);
  for (const [index, angle] of angles.entries()) {
    const cosine = Math.cos(angle), sine = Math.sin(angle);
    const obstruction = shotBlocked(origin.x, origin.y, angle, weapon.range);
    const footHit = nearestActor(origin, cosine, sine, obstruction ?? weapon.range, targets, weapon.ammo ? 0.75 : 0.62,
      (player) => player.mode === 'foot');
    const occupied = weapon.ammo && nearestActor(origin, cosine, sine, footHit.reach, occupants, 1.1, () => true);
    const playerHit = occupied?.target ? occupied : footHit;
    const civilianHit = civilians.target(origin, cosine, sine, playerHit.reach);
    const officerHit = police.target(origin, cosine, sine, civilianHit.reach);
    const driverHit = npc.targetDisplaced(origin, cosine, sine, officerHit.reach);
    if (driverHit.target) npc.hitDisplaced(driverHit.target, data.id, origin, now, weapon.damage);
    else if (officerHit.target) police.hit(officerHit.target, data.id, origin, now, weapon.damage);
    else if (civilianHit.target) {
      civilians.hit(civilianHit.target, data.id, origin, now, weapon.damage);
      direct = civilianHit.target;
    } else if (playerHit.target && receiveCombatHit(playerHit.target, weapon.damage * (occupied?.target ? cabinDamage : 1), now)) shooter.score++;
    combatEffect({ ...origin, angle }, now, { length: driverHit.reach, weapon: item, melee: !weapon.ammo,
      sourceId: data.id, projectile: weapon.projectile, sound: index === 0 ? item : null });
  }
  civilians.witness(data.id, origin, now, direct, weapon.ammo ? weapon.noise : direct ? 8 : 0);
}

function multiplayerSnapshot(now = Date.now(), viewer, scoped, far) {
  prunePlayers(now);
  const activeShots = [];
  for (const [id, entry] of worldShots) {
    if (now - entry.created > 260) worldShots.delete(id);
    else if (!viewer || Math.abs(entry.x - viewer.x) <= 165 && Math.abs(entry.y - viewer.y) <= 165) {
      const { created, ...shot } = entry;
      activeShots.push(shot);
    }
  }
  return { players: activePlayers(false, scoped ? viewer : null, far), farPlayers: far, shots: activeShots, policeCalls: police.snapshot(), worldTime: now,
    gameSettings: { trafficDensity: gameSettings.trafficDensity } };
}

function acceptsGzip(request) {
  return (request.headers['accept-encoding'] || '').split(',').some((item) => {
    const [encoding, ...parameters] = item.trim().toLowerCase().split(';');
    return encoding === 'gzip' && !parameters.some((parameter) => /^\s*q=0(?:\.0*)?\s*$/.test(parameter));
  });
}

let snapshotCompressing = 0;
function sendGameSnapshot(request, response, snapshot) {
  const body = JSON.stringify(snapshot);
  response.setHeader('Vary', 'Accept-Encoding');
  function finish(payload, compressed) {
    if (response.destroyed) return;
    if (compressed) response.setHeader('Content-Encoding', 'gzip');
    response.setHeader('Content-Length', Buffer.byteLength(payload));
    response.end(payload);
  }
  if (body.length < 2048 || snapshotCompressing >= 4 || !acceptsGzip(request)) return finish(body, false);
  snapshotCompressing++;
  gzipBody(body, { level: 1 }, (error, compressed) => {
    snapshotCompressing--;
    if (error || compressed.length >= Buffer.byteLength(body)) finish(body, false);
    else finish(compressed, true);
  });
}

// --- СОЗДАНИЕ HTTP СЕРВЕРА ---
console.log('[BOOT] Создание HTTP-сервера...');
const server = http.createServer((request, response) => {
  if (!isCloud) {
    const remote = request.socket.remoteAddress;
    const network = lanSubnets.get(request.socket.localAddress);
    if (!network || !net.isIPv4(remote) || (ipv4Bits(remote) & network.mask) !== network.subnet) {
      response.writeHead(403).end();
      return;
    }
  }
  
  const pathname = request.url.split('?')[0];
  if (pathname === '/game-admin') return manageGame(request, response);
  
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
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(`window.DriveMapConfig = ${JSON.stringify({ googleOnly })};`);
    return;
  }
  if (pathname === '/map-config' && request.method === 'GET') {
    const googleMapsKey = googleOnly || process.env.GOOGLE_MAPS_PERMITTED === 'true' ? browserMapKey : '';
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ googleMapsKey }));
    return;
  }
  
  if (pathname === '/multiplayer') {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (request.method === 'GET') {
      sendGameSnapshot(request, response, { ...multiplayerSnapshot(), ...fleet.snapshot() });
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
          const name = typeof data.name === 'string' ? Array.from(data.name.normalize('NFC').replace(/[^\p{L}\p{N}\p{M} _.-]/gu, '').trim()).slice(0,24).join('') : previous?.name;
          data.name = name;
          const far = data.playerScope === 'map' ? [] : undefined;
          const scoped = far || data.playerScope === 'near';
          const motorControls = mode === 'car' || mode === 'transport' && transport === 'van';
          const player = { name,
            sessionToken: data.sessionToken,
            x: data.x, y: data.y, angle: data.angle, color, model,
            carX, carY, carAngle,
            engineOff: motorControls && data.engineOff === true,
            headlightsOff: motorControls && data.headlightsOff === true,
            flashlightOn: mode === 'foot' && health > 0 && data.flashlightOn === true,
            nitroActive: !data.engineOff && mode === 'car' && health > 0 && data.nitroActive === true,
            mode, transport: mode === 'transport' ? transport : null, transportId: mode === 'transport' ? transportId : '', altitude: mode === 'transport' ? altitude : 0,
            health, score: previous?.score || 0,
            respawnAt: health === 0 ? previous.respawnAt : 0,
            impactUntil: previous?.impactUntil || 0,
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
            storePlayer(data.id, player);
            if (data.exploreSpawn && typeof data.exploreSpawn === 'object' && !carModels.has(data.exploreSpawn.model)) data.exploreSpawn.model = model;
            const snapshot = exploration.update(data.id, player, data, previous?.exploring ? previous : undefined, explorers(), now);
            sendGameSnapshot(request, response, { ...snapshot, excursion: excursions.sync(data.id,player,data.excursion,exploration.fleet,players,now,data.liveCalendar!==false), players: activePlayers(true, scoped ? player : null, far), farPlayers: far, vehicleCorrection: player.vehicleCorrection, worldTime: now,
              survey: surveySnapshot(data, player, now), weather: conditionsAt(player.x, player.y, now) });
            return;
          }
          if (previous?.exploring) exploration.disconnect(data.id, now);
          let survivalError, battleError;
          const coop = survival.sync(data.id, data, now, !room && !fleet.byDriver.has(data.id) && !fleet.byPassenger.has(data.id),
            (reason) => { if (battleRequest) battleError = reason; else survivalError = reason; });
          const joinedSession = survival.membership.get(data.id);
          if (coop || joinedSession?.battle) {
            excursions.forget(data.id);
            if (!wasSurviving) {
              fleet.disconnect(data.id, now);
              services.forget(data.id);
            }
            storePlayer(data.id, player);
            const battle = joinedSession.battle ? survival.battleSessions.snapshot(joinedSession, data.id, now) : undefined;
            sendGameSnapshot(request, response, { ...(coop ? { survival: coop, weather: conditionsAt(coop.mapFocus.x, coop.mapFocus.y, now) } : {}),
              battle, battleError, worldTime: now });
            return;
          }
          if (mode === 'foot' && previous?.bodyCorrection && previous.bodyCorrection !== data.bodyAck) {
            Object.assign(player, { x: previous.x, y: previous.y, bodyCorrection: previous.bodyCorrection });
          }
          fleet.sync(data.id, player, data, previous?.exploring ? undefined : previous, now, locked);

          storePlayer(data.id, player);
          if (now >= fleet.nextRestock) fleet.tick(overworld(), now);
          player.combat = previous?.combat || streetKit();
          acceptCombat(data, player, now);
          services.sync(data.id,data,now,locked,player);
          const race = races.sync(data.id, data.raceCommand, data.raceCommand ? overworld() : players, now);
          const impact = previous?.policeImpact;
          const driven = impact && fleet.drivenBy(data.id);
          if (driven?.id === impact?.vehicleId && impact && now - impact.at < 1200) {
            player.vehicleCorrection = { vehicleId: driven.id, x: driven.x, y: driven.y, angle: driven.angle,
              speed: 0, drift: 0 };
            driven.speed = 0;
          }
          const snapshot = { ...multiplayerSnapshot(now, player, scoped, far), ...fleet.snapshot(data.id, player, data.playerScope === "near" ? 1600 : undefined),
            pedestrians: [...civilians.around(player), ...police.officersAround(player)], wanted: police.wantedFor(data.id, now),
            combat: combatSnapshot(player), combatSupplies: data.supplyMap === 1 ? undefined : { points: ammoSupplies, radius: pickupRange },
            vehicleCorrection: player.vehicleCorrection,
            excursion: excursions.sync(data.id,player,data.excursion,fleet,players,now), services: services.snapshot(data.id, player, now, data.servicesOpen===true,data.knownLines), race, weather: conditionsAt(player.x, player.y, now), survivalError, battleError };
          if (save && wasSurviving && !oldSession.battle && data.survivalCommand?.action === 'leave' && !await save.flush(survival.rooms, now)) {
            snapshot.survivalError = 'save';
          }
          if (data.survey) snapshot.survey = surveySnapshot(data, player, now);
          sendGameSnapshot(request, response, snapshot);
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
    // A navigation or cancelled map tile may close the socket while stat runs.
    if (response.destroyed || response.writableEnded || response.socket?.destroyed) return;
    if (error || !stat.isFile()) {
      response.writeHead(404).end();
      return;
    }

    const text = type.startsWith('text/') || type.startsWith('application/json');
    const gzip = text && stat.size > 16384 && acceptsGzip(request);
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
  races = new RaceRooms((start, finish) => npc.routes.path(start, finish, { type: 'car', goalOnRoad: true, maxDistance: 9000 }));
  
  console.log('[BOOT] Инициализация Fleet...');
  fleet = new Fleet({ exitClear: (point) => !isWater(point.x, point.y) && shotBlocked(point.x, point.y, 0, 0) === null });
  
  console.log('[BOOT] Инициализация Npc...');
  npc = new NpcTransport(fleet, (x, y, now) => conditionsAt(x, y, now)?.weather);
  npc.road.setDensity(gameSettings.trafficDensity);
  npc.onAttack = npcAttack;
  fleet.npc = npc;
  
  console.log('[BOOT] Инициализация Services...');
  services = new TransportServices(npc);
  npc.services = services;
  
  console.log('[BOOT] Инициализация Police...');
  police = new PoliceDispatch(npc, { maxCrews: gameSettings.policeMaxCrews, wantedSeconds: gameSettings.wantedSeconds,
    onAttack: npcAttack, onRam: (id, target, cruiser, now) => {
      const driver = players.get(id);
      if (!driver || driver.health <= 0 || now - (driver.policeImpact?.at ?? -Infinity) < 1200) return;
      driver.policeImpact = { vehicleId: target.id, at: now };
      receiveCombatHit(driver, Math.min(0.7, cruiser.speed * 0.045), now);
    },
  });
  npc.police = police;
  const { x, y, angle } = district.spawn;
  ammoSupplies = createSupplies(district, npc.routes, fleet.exitClear);
  const serviceSites = WorldActorSites.filter(({ type }) => type === 'guide' || type === 'vendor');
  serviceSites.push({ id: 'guide-start', type: 'guide', name: 'Игровой помощник',
    x: x - Math.sin(angle) * 10 + Math.cos(angle) * 15, y: y + Math.cos(angle) * 10 + Math.sin(angle) * 15 });
  civilians = new CivilianActors({ routes: npc.routes, sites: serviceSites,
    clear: (x, y) => fleet.inWorld({ x, y, angle: 0 }) && fleet.exitClear({ x, y }),
    wall: shotBlocked, onReport: (witness, position, now, offender) => police.report(witness, position, now, offender),
    onAttack: npcAttack });
  services.life=new (require('./street-life.cjs'))({fleet,civilians,police,players,routes:npc.routes,
    destinations:require('./excursions.cjs').destinations,wall:shotBlocked});
  police.assist=(...args)=>services.life.assist(...args);
  fleet.bodyContact = vehicleBodyContact;
  
  worldShots = new Map();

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
      nextPlayerPrune = Math.min(nextPlayerPrune, player.respawnAt);
    });
    if (!closing) save?.tick(survival.rooms, now);
  }, 80).unref();
  setInterval(() => survival.tick(Date.now()), 33).unref();

  isReady = true;
  console.log('[SUCCESS] Игра успешно инициализирована и готова к работе!');
}

// A camera never joins the simulation. Only read already active entities.
// Session membership, not a graphics setting, determines the allowed actors.
const surveyTimes = new Map();
function surveySnapshot(data, viewer, now) {
  const point = data.survey;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
      !district.locations.locate(point.x,point.y) || survival.membership.has(data.id)) return;
  if (now - (surveyTimes.get(data.id) || 0) < 150) return;
  if (surveyTimes.size >= 512) surveyTimes.delete(surveyTimes.keys().next().value);
  surveyTimes.set(data.id, now);
  const race = races.membership.get(data.id);
  const allowed = !excursions.games.players.has(data.id) && (viewer.exploring || race ||
    process.env.GAME_REMOTE_VIEW === '1');
  const result = { scope: !allowed ? 'land' : race ? 'race' : 'live', actors: [] };
  if (!allowed) return result;
  const fleetView = viewer.exploring ? exploration.fleet : fleet;
  const near = a => Math.abs(a.x-point.x)<900 && Math.abs(a.y-point.y)<900;
  function add(id, a, type) {
    if (result.actors.length >= 80 || !near(a)) return;
    result.actors.push({id, x:a.x, y:a.y, angle:a.angle, type, color:a.color, model:a.model,
      altitude:a.altitude, speed:a.speed, driver:Boolean(a.driver), headlightsOff:a.headlightsOff,
      flashlightOn:a.flashlightOn, held:a.held || (!viewer.exploring && a.combat?.weapon) || undefined, name:a.name});
  }
  for (const [id,p] of players) {
    if (!!p.exploring!==!!viewer.exploring || !p.health || survival.membership.has(id) ||
        (race && races.membership.get(id)!==race) || p.mode==='passenger') continue;
    const ride=fleetView.drivenBy(id);
    if (ride) add(ride.id, {...ride,name:p.name},ride.type);
    else if(p.mode==='foot') add(id,p,'foot');
  }
  if (!race) {
    for (const vehicles of [fleetView.vehicles,fleetView.personal]) for(const v of vehicles.values()) {
      if ((!v.owner || v.materialized) && (!v.driver || v.npcDriver)) add(v.id,v,v.type);
    }
    if (!viewer.exploring) for(const [id,p] of civilians.actors)
      if (p.health>0 && !p.ride) add(id,p,'foot');
  }
  return result;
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
  const base = isCloud ? `[SUCCESS] Слушаем порт ${boundPort} — http://${net.isIPv6(host) ? `[${host}]` : host}:${boundPort}/` :
    [...lanSubnets.keys()].map((address) => `http://${address}:${boundPort}/`).join('\n');
  console.log(base);
  
  // ХАК: Ждем 5 секунд, чтобы Layero успел получить ответ 200 OK на свой GET /.
  // Только потом запускаем тяжелую инициализацию, которая заморозит сервер на 10-15 секунд.
  if (isCloud && !environmentHost) setTimeout(initGame, 5000);
  else setImmediate(initGame);
});
