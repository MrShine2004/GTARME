((root) => {
  'use strict';

  const paints = ['#c5c1b6', '#6a777e', '#60544d', '#692d31', '#355262', '#a19c82', '#303439'];
  const distance = (x, y, point) => Math.hypot(x - point.x, y - point.y);
  const allowed = (segment) => segment.road.width >= 4.5 && segment.road.kind !== 'track' && ['asphalt', 'stone', 'gravel'].includes(segment.road.paving);
  const key = (x, y) => `${x},${y}`;
  const nodeKey = (segment, forward) => forward ? key(segment.endX, segment.endY) : key(segment.x, segment.y);

  function pavement(road) {
    const surface = road.surface || '';
    if (/gravel|fine_gravel|compacted|pebblestone/.test(surface)) return 'gravel';
    if (surface === 'mud' || surface === 'sand' || surface === 'grass') return surface;
    if (/ground|dirt|earth|unpaved/.test(surface)) return 'dirt';
    if (/sett|paving_stones|cobblestone|concrete/.test(surface)) return 'stone';
    return !surface && road.kind === 'track' ? 'dirt' : 'asphalt';
  }

  function createTraffic(segments, nearby, safe, {
    cars = root.DriveCars, spawnMin = 70, spawnMax = 360, onSpawn = () => true, onRemove = () => {},
    preserve = () => false, connections,
  } = {}) {
    const vehicles = [];
    let nodes = null;
    let density = 35;
    let spawnDelay = 0;

    function connectRoads() {
      nodes = new Map();
      for (const segment of segments) {
        if (!allowed(segment)) continue;
        const start = nodeKey(segment, false);
        const end = nodeKey(segment, true);
        if (!nodes.has(start)) nodes.set(start, []);
        if (!nodes.has(end)) nodes.set(end, []);
        nodes.get(start).push({ segment, forward: true });
        nodes.get(end).push({ segment, forward: false });
      }
    }

    function actualLimit(segment) {
      const road = segment.road;
      if (road.paving === 'gravel') return 11;
      return road.width >= 8 ? 17.5 : 12.5;
    }

    function placement(segment, forward, progress) {
      const t = forward ? progress / segment.length : 1 - progress / segment.length;
      const direction = forward ? 1 : -1;
      const angle = Math.atan2(segment.dy * direction, segment.dx * direction);
      const lane = Math.max(0.92, segment.road.width / 4);
      return {
        x: segment.x + segment.dx * t - Math.sin(angle) * lane,
        y: segment.y + segment.dy * t + Math.cos(angle) * lane,
        angle,
      };
    }

    function spawn(player) {
      const options = [...nearby({ left: player.x - spawnMax, top: player.y - spawnMax, right: player.x + spawnMax, bottom: player.y + spawnMax })].filter(allowed);
      if (!options.length) return;
      for (let attempt = 0; attempt < 22; attempt++) {
        const segment = options[Math.floor(Math.random() * options.length)];
        const forward = Math.random() < 0.5;
        const progress = segment.length * (0.13 + Math.random() * 0.74);
        const position = placement(segment, forward, progress);
        const away = distance(position.x, position.y, player);
        if (away < spawnMin || away > spawnMax || !safe(position.x, position.y)) continue;
        if (vehicles.some((vehicle) => distance(position.x, position.y, vehicle) < 15)) continue;
        const color = paints[Math.floor(Math.random() * paints.length)];
        const catalog = cars.catalog;
        const model = catalog[Math.floor(Math.random() * catalog.length)];
        const vehicle = { ...position, segment, forward, progress, speed: actualLimit(segment) * 0.6, color, model, style: 0.83 + Math.random() * 0.24 };
        if (!onSpawn(vehicle)) return;
        vehicles.push(vehicle);
        return;
      }
    }

    function continuation(vehicle) {
      const candidates = connections ? connections(vehicle.segment, vehicle.forward) :
        nodes.get(nodeKey(vehicle.segment, vehicle.forward)) || [];
      const straight = [];
      const turns = [];
      for (const candidate of candidates) {
        if (candidate.segment === vehicle.segment || connections &&
            ((vehicle.segment.id != null && candidate.segment.id === vehicle.segment.id) || !allowed(candidate.segment))) continue;
        const direction = candidate.forward ? 1 : -1;
        const angle = Math.atan2(candidate.segment.dy * direction, candidate.segment.dx * direction);
        const delta = Math.acos(Math.cos(angle - vehicle.angle));
        if (delta > 2.37) continue;
        (candidate.segment.road === vehicle.segment.road || delta < 0.33 ? straight : turns).push(candidate);
      }
      const choice = straight.length && (!turns.length || Math.random() < 0.77) ? straight : turns;
      return choice[Math.floor(Math.random() * choice.length)] || null;
    }

    function targetSpeed(vehicle, obstacles, grip) {
      if (vehicle.brakingForNpcExit) return 0;
      const cosine = Math.cos(vehicle.angle);
      const sine = Math.sin(vehicle.angle);
      let speed = actualLimit(vehicle.segment) * vehicle.style * grip;
      for (const other of obstacles) {
        if (other === vehicle) continue;
        const dx = other.x - vehicle.x;
        const dy = other.y - vehicle.y;
        const ahead = dx * cosine + dy * sine;
        const offset = Math.abs(dy * cosine - dx * sine);
        if (ahead > 0.05 && ahead < 17 / grip && offset < 1.65) speed = Math.min(speed, Math.max(0, (ahead - 5.5) * grip));
      }
      return speed;
    }

    function remove(vehicle, retained = false) {
      const index = vehicles.indexOf(vehicle);
      if (index >= 0) {
        vehicles.splice(index, 1);
        if(!retained) onRemove(vehicle);
      }
    }

    function update(dt, player, weather, playerModel = null, viewers = [player], actors = [player]) {
      if (!density && !vehicles.length) return;
      if (!nodes && !connections) connectRoads();
      const maximum = density ? Math.max(1, Math.round(density * 0.22)) : 0;
      const grip = weather ? Math.max(0.38, 1 - weather.wet * 0.18 - weather.snow * 0.26 - weather.ice * 0.42) : 1;
      const obstacles = [...vehicles, ...actors];
      for (let index = vehicles.length - 1; index >= 0; index--) {
        const vehicle = vehicles[index];
        if (!preserve(vehicle) && (!viewers.some((viewer) => distance(vehicle.x, vehicle.y, viewer) <= 420) || index >= maximum)) {
          remove(vehicle);
          continue;
        }
        const target = targetSpeed(vehicle, obstacles, grip);
        vehicle.speed += (target - vehicle.speed) * Math.min(1, dt * grip * (target < vehicle.speed ? 4 : 1.5));
        let nextSegment = vehicle.segment, nextForward = vehicle.forward;
        let nextProgress = vehicle.progress + vehicle.speed * dt;
        if (nextProgress > vehicle.segment.length) {
          const next = continuation(vehicle) || (preserve(vehicle) ? { segment: vehicle.segment, forward: !vehicle.forward } : null);
          if (!next) {
            remove(vehicle);
            continue;
          }
          nextProgress = Math.min(next.segment.length, nextProgress - vehicle.segment.length);
          nextSegment = next.segment;
          nextForward = next.forward;
        }
        const nextPosition = placement(nextSegment, nextForward, nextProgress);
        const difference = Math.atan2(Math.sin(nextPosition.angle - vehicle.angle), Math.cos(nextPosition.angle - vehicle.angle));
        const proposed = {
          angle: vehicle.angle + difference * Math.min(1, dt * 11),
          x: vehicle.x + (nextPosition.x - vehicle.x) * Math.min(1, dt * 18),
          y: vehicle.y + (nextPosition.y - vehicle.y) * Math.min(1, dt * 18),
        };
        if (playerModel) {
          const npcModel = cars.models[vehicle.model];
          const test = root.DrivePhysics.vehicleContact;
          const overlap = test(proposed, npcModel, player, playerModel);
          if (overlap && overlap.depth >= (test(vehicle, npcModel, player, playerModel)?.depth ?? 0)) {
            vehicle.speed = 0;
            continue;
          }
        }
        Object.assign(vehicle, proposed, { progress: nextProgress, segment: nextSegment, forward: nextForward });
      }
      spawnDelay -= dt;
      if (player && vehicles.length < maximum && spawnDelay <= 0) {
        spawnDelay = Math.max(0.19, 0.77 - density * 0.0054);
        spawn(player);
      }
    }

    function contact(pose, playerModel, metersPerUnit, population = vehicles) {
      let deepest = null;
      for (const vehicle of population) {
        const model = cars.models[vehicle.model];
        const overlap = root.DrivePhysics.vehicleContact(pose, playerModel, vehicle, model, metersPerUnit);
        if (!overlap || (deepest && deepest.depth >= overlap.depth)) continue;
        deepest = { ...overlap, mass: model.massKg, velocityX: Math.cos(vehicle.angle) * vehicle.speed,
          velocityY: Math.sin(vehicle.angle) * vehicle.speed };
      }
      return deepest;
    }

    function setDensity(nextDensity) {
      density = Math.min(100, Math.max(0, Number(nextDensity) || 0));
      if (!density) for (const vehicle of [...vehicles]) if (!preserve(vehicle)) remove(vehicle);
      spawnDelay = 0;
    }

    function reset() {
      vehicles.length = 0;
      spawnDelay = 0;
    }

    return { update, contact, reset, setDensity, remove, vehicles };
  }

  const api = { create: createTraffic, pavement };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RoadTraffic = api;
})(typeof window === 'object' ? window : globalThis);
