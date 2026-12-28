'use strict';

const { randomUUID } = require('node:crypto');
const { capacity, boardingRange, exitPositions } = require('./dist/vehicle-seats.js');
const { dimensions, trafficContact } = require('./dist/vehicle-contacts.js');
const { resolveMotion } = require('./dist/driving-physics.js');
const { WinterTransport } = require('./dist/winter-transport.js');
const defaults = require('./fleet-sites.json');
const { extent } = require('./dist/volga-regions.js');
const locations = require('./dist/landmark-regions.js').layout(extent);
const allSites = [...defaults.sites, ...require('./dist/water-transport.js'), ...require('./dist/neighborhood-transport.js'),
  ...require('./dist/utility-transport.js'), ...require('./dist/river-transport.js'), ...WinterTransport.sites,
  ...require('./dist/landmark-activities.js').flatMap(region => region.sites)];
const caps = { car: 24, bicycle: 16, scooter: 10, motorcycle: 12, van: 8, tractor: 6,
  mountainbike: 12, skis: 14, plane: 10, helicopter: 10, jetski: 12, motorboat: 12, kayak: 12, snowmobile: 6, snowcat: 4 };
const localRanges = { car: 2500, bicycle: 1800, scooter: 1500, motorcycle: 2000, van: 2200, tractor: 2900,
  jetski: 2300, motorboat: 2300, kayak: 1900, snowmobile: 3200, snowcat: 3200 };
const carModels = ['vaz2107', 'rio', 'niva', 'solaris', 'logan', 'corolla', 'focus', 'vaz', 'polo', 'duster'];
const colors = ['#72584a', '#4a696b', '#a9a092', '#8b6e64'];
const airborne = (type) => type === 'plane' || type === 'helicopter';
const watercraft = (vehicle) => Number.isFinite(vehicle.shoreX) && Number.isFinite(vehicle.shoreY);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const pose = ({ x, y, angle }) => ({ x, y, angle });
const localReserve = new Set(['car', 'bicycle', 'mountainbike', 'scooter', 'motorcycle', 'van', 'tractor', 'jetski', 'motorboat', 'kayak']);
const parkedAtSite = (vehicle, site) => site && distance(vehicle, site) <= (watercraft(vehicle) ? 8 : 35);
const maxSiteVehicles = 56;
const maxWinterVehicles = 6;

class Fleet {
  constructor({ sites = allSites, width = locations.width, height = locations.height, idleMs = 180000, exitClear = () => true } = {}) {
    Object.assign(this, { sites, width, height, idleMs, exitClear });
    this.siteById = new Map(sites.map((site) => [site.id, site]));
    this.sitesByType = new Map(Object.keys(caps).map((type) => [type, sites.filter((site) => site.type === type)]));
    this.vehicles = new Map();
    this.byDriver = new Map();
    this.byPassenger = new Map();
    this.personal = new Map();
    this.personalById = new Map();
    this.replies = new Map();
    this.cooldown = new Map();
    this.nextRestock = 0;
  }

  inWorld(p) {
    return p && [p.x, p.y, p.angle].every(Number.isFinite) && p.x >= 0 && p.y >= 0 && p.x <= this.width && p.y <= this.height &&
      (this.width !== locations.width || this.height !== locations.height || Boolean(locations.locate(p.x, p.y)));
  }

  spawn(site, now, id = randomUUID()) {
    const index = this.sites.indexOf(site);
    const vehicle = {
      id, siteId: site.id, siteName: site.name, type: site.type, ...pose(site), altitude: 0,
      driver: null, passengers: {}, locked: false, speed: 0, parkedAt: now, drivenAt: 0,
    };
    if (site.type === 'car') Object.assign(vehicle, { model: carModels[index % carModels.length], color: colors[index % colors.length] });
    if (watercraft(site)) Object.assign(vehicle, { shoreX: site.shoreX, shoreY: site.shoreY });
    this.vehicles.set(vehicle.id, vehicle);
    return vehicle;
  }

  retire(vehicle, now) {
    if (vehicle.towed || vehicle.storedBy || vehicle.driver || Object.keys(vehicle.passengers).length) return;
    this.vehicles.delete(vehicle.id);
    if (vehicle.siteId) this.cooldown.set(vehicle.siteId, now + 2500);
  }

  availableAtSite(vehicle) {
    const site = this.siteById.get(vehicle.siteId);
    return !vehicle.driver && !vehicle.locked && !Object.keys(vehicle.passengers).length && parkedAtSite(vehicle, site);
  }

  release(id, now, returnHome = false) {
    const vehicle = this.drivenBy(id);
    if (!vehicle) return;
    this.byDriver.delete(id);
    vehicle.driver = null;
    vehicle.speed = 0;
    vehicle.parkedAt = now;
    if (!vehicle.owner && !Object.keys(vehicle.passengers).length) vehicle.locked = !!vehicle.storedBy;
    if (!vehicle.owner && (returnHome || vehicle.altitude > 0.15)) this.retire(vehicle, now);
  }

  disconnect(id, now) {
    this.leavePassenger(id);
    const vehicle = this.drivenBy(id);
    const offshore = vehicle && watercraft(vehicle) && distance(vehicle, { x: vehicle.shoreX, y: vehicle.shoreY }) > 8;
    this.release(id, now, offshore);
    const personal = this.personal.get(id);
    if (personal) personal.orphaned = true;
    this.replies.delete(id);
  }

  drivenBy(id) {
    const personal = this.personal.get(id);
    return this.byDriver.get(id) || (personal?.driver === id ? personal : null);
  }

  leavePassenger(id) {
    const ride = this.byPassenger.get(id);
    if (!ride) return;
    delete ride.vehicle.passengers[ride.seat];
    if (!ride.vehicle.owner && !ride.vehicle.driver && !Object.keys(ride.vehicle.passengers).length) ride.vehicle.locked = false;
    this.byPassenger.delete(id);
  }

  putPassenger(id, vehicle, seat) {
    vehicle.passengers[seat] = id;
    this.byPassenger.set(id, { vehicle, seat });
  }

  updatePose(vehicle, player, now, useContacts = true) {
    const elapsed = Math.max(0.025, (now - vehicle.drivenAt) / 1000);
    const gap = distance(vehicle, player);
    const angle = Math.atan2(player.y - vehicle.y, player.x - vehicle.x);
    const altitude = airborne(vehicle.type) ? Math.min(180, player.altitude || 0) : 0;
    const from = pose(vehicle);
    const target = { ...pose(player), speed: vehicle.drivenAt ? gap / elapsed : 0, drift: 0 };
    let result = target;
    const model = dimensions(vehicle);
    if (useContacts && vehicle.drivenAt && gap > 0.004 && gap < 75 && model) {
      const moving = { ...target, speed: target.speed * Math.cos(angle - target.angle), drift: target.speed * Math.sin(angle - target.angle) };
      const nearby = [];
      for (const collection of [this.vehicles, this.personal]) for (const other of collection.values()) {
        if (other !== vehicle && (!other.owner || other.materialized) && Math.abs(other.x - from.x) <= gap + 12 &&
            Math.abs(other.y - from.y) <= gap + 12) nearby.push(other);
      }
      const meters = defaults.metersPerUnit || 1;
      const contactAt = (point) => trafficContact(point, model, nearby, vehicle.id, altitude, meters);
      if (nearby.length) result = resolveMotion({ ...from, speed: vehicle.speed, drift: 0 }, moving, model, elapsed, meters, contactAt).pose;
      const struck = altitude < 1 && this.bodyContact?.(vehicle, player, model, from, result, now);
      if (struck || distance(result, target) > 0.025) {
        if(vehicle.speed>12 && this.npc?.services?.life){
          const hit=nearby.find(v=>v.traffic && distance(v,result)<5);
          if(hit) this.npc.services.life.breakdown(hit,now);
        }
        const car = vehicle.type === 'car';
        const speed = car ? result.speed : Math.sign(result.speed) * Math.hypot(result.speed, result.drift);
        player.vehicleCorrection = { vehicleId: vehicle.id, ...pose(result), speed, drift: car ? result.drift : 0 };
      }
    }
    if (vehicle.type === 'car' || vehicle.type === 'van') {
      vehicle.engineOff = player.engineOff === true;
      vehicle.headlightsOff = player.headlightsOff === true;
    }
    Object.assign(vehicle, pose(result), { speed: Math.hypot(result.speed || 0, result.drift || 0), drivenAt: now, altitude });
  }

  present(id, player) {
    const riding = this.byPassenger.get(id);
    if (riding) {
      const { vehicle, seat } = riding;
      return { ...player, ...pose(vehicle), mode: 'passenger', vehicleId: vehicle.id, vehicleSpeed: vehicle.speed,
        transport: vehicle.type, altitude: vehicle.altitude, seat, engineOff: vehicle.engineOff,
        headlightsOff: vehicle.headlightsOff === true, nitroActive: false };
    }
    const vehicle = this.drivenBy(id);
    if (!vehicle) return player;
    return { ...player, ...pose(vehicle), mode: vehicle.type === 'car' ? 'car' : 'transport',
      model: vehicle.model || player.model, color: vehicle.color || player.color, vehicleId: vehicle.id,
      transport: vehicle.type === 'car' ? null : vehicle.type, transportId: vehicle.type === 'car' ? '' : vehicle.id,
      altitude: vehicle.altitude, seat: 0, engineOff: vehicle.engineOff === true, headlightsOff: vehicle.headlightsOff === true,
      nitroActive: vehicle.type === 'car' && !vehicle.engineOff && player.nitroActive };
  }

  command(id, player, data, previous, now, lockReturn) {
    const { action, vehicleId, seat, exit } = data.vehicleCommand;
    const target = this.vehicles.get(vehicleId) || this.personalById.get(vehicleId);
    const driving = this.drivenBy(id);
    const riding = this.byPassenger.get(id);
    if (target?.storedBy && !target.driver && target.storedBy!==id) return 'unavailable';
    if (!target || player.health <= 0) return 'unavailable';
    if (action === 'takeover' && this.npc && !lockReturn && !driving && !riding && previous?.mode === 'foot' && this.inWorld(player)) {
      return this.npc.stage(target, id, data.vehicleCommand.id, player, now);
    }
    if (action === 'access' && driving === target) {
      target.locked = !target.locked;
      return 'updated';
    }
    if (action === 'handoff' && driving === target && !lockReturn && target.speed <= 1 && target.altitude <= 0.15) {
      const next = target.passengers[seat];
      const ownerAllows = !target.owner || target.owner === id || target.owner === next;
      if (next && ownerAllows && this.byPassenger.get(next)?.vehicle === target) {
        this.leavePassenger(next);
        this.release(id, now);
        target.driver = next;
        target.drivenAt = now;
        this.byDriver.set(next, target);
        this.putPassenger(id, target, seat);
        return 'transferred';
      }
    }
    if (riding?.vehicle === target) {
      if (action === 'take-wheel' && !target.driver && (!target.owner || target.owner === id) && !lockReturn) {
        this.leavePassenger(id);
        target.driver = id;
        target.drivenAt = now;
        if (target.owner !== id) this.byDriver.set(id, target);
        return 'claimed';
      }
      if (action === 'board' && Number.isInteger(seat) && seat > 0 && seat < capacity(target) && !target.passengers[seat]) {
        this.leavePassenger(id);
        this.putPassenger(id, target, seat);
        return 'boarded';
      }
      if (action === 'release' && target.speed <= 1.1 && target.altitude <= 0.15 &&
          (target.service?.kind !== 'shuttle' || target.service.atStop) && this.inWorld(exit) &&
          exitPositions(target).some((point) => distance(point, exit) < 0.85) && this.exitClear(exit)) {
        this.leavePassenger(id);
        Object.assign(player, pose(exit), { mode: 'foot' });
        return 'released';
      }
    }
    const canBoard = !lockReturn && !driving && !riding && previous?.mode === 'foot' && player.mode === 'foot' &&
      this.inWorld(player) && target.altitude <= 0.15 && target.speed <= 1.75 &&
      distance(player, target) <= boardingRange(target);
    if (canBoard && action === 'board' && !target.locked && Number.isInteger(seat) &&
        seat > 0 && seat < capacity(target) && !target.passengers[seat]) {
      this.putPassenger(id, target, seat);
      return 'boarded';
    }
    if (canBoard && action === 'claim' && !target.driver && (!target.owner || target.owner === id) &&
        (!target.locked || target.owner === id || target.storedBy===id)) {
      target.driver = id;
      target.drivenAt = now;
      if (!target.owner || target.owner !== id) this.byDriver.set(id, target);
      return 'claimed';
    }
    if (driving === target && action === 'release' && target.altitude <= 0.15) {
      this.release(id, now);
      return 'released';
    }
    if (driving === target && action === 'return' && !lockReturn && !target.cargoJob && !Object.keys(target.passengers).length) {
      this.release(id, now, target.altitude > 0.15 || watercraft(target));
      return 'released';
    }
    return 'unavailable';
  }

  tick(players, now) {
    if (now < this.nextRestock) return;
    this.nextRestock = now + 1000;
    const everyone = [...players.values()].filter((player) => this.inWorld(player));
    for (const [site, until] of this.cooldown) if (until <= now) this.cooldown.delete(site);
    for (const [owner, vehicle] of this.personal) {
      if (!vehicle.orphaned || vehicle.driver || Object.keys(vehicle.passengers).length) continue;
      this.personal.delete(owner);
      this.personalById.delete(vehicle.id);
    }
    for (const vehicle of this.vehicles.values()) {
      if (vehicle.towed || vehicle.storedBy || vehicle.driver || Object.keys(vehicle.passengers).length || now - vehicle.parkedAt < this.idleMs) continue;
      const near = everyone.some((player) => distance(vehicle, player) <
        (airborne(vehicle.type) ? 16000 : localRanges[vehicle.type] || 8000));
      const site = this.siteById.get(vehicle.siteId);
      const displaced = !parkedAtSite(vehicle, site);
      if (!near || displaced) this.retire(vehicle, now);
    }
    const demand = [];
    for (const [type, cap] of Object.entries(caps)) {
      const range = localRanges[type] || (airborne(type) ? 22000 : 8000);
      const cellSize = localRanges[type] || 8000;
      const regions = new Map();
      for (const player of everyone) {
        const key = `${Math.floor(player.x / cellSize)}:${Math.floor(player.y / cellSize)}`;
        if (!regions.has(key)) regions.set(key, []);
        regions.get(key).push(player);
      }
      for (const region of regions.values()) demand.push({ type, cap, range, region });
    }
    // Give small groups a chance to get a vehicle before stocking larger groups.
    demand.sort((a, b) => a.region.length - b.region.length);
    let siteBudget = maxSiteVehicles, winterBudget = maxWinterVehicles;
    for (const vehicle of this.vehicles.values()) {
      if (!this.siteById.has(vehicle.siteId)) continue;
      if (WinterTransport.types[vehicle.type]) winterBudget--;
      else siteBudget--;
    }
    for (const { type, cap, range, region } of demand) {
      const winter = Boolean(WinterTransport.types[type]);
      const budget = winter ? winterBudget : siteBudget;
      if (budget <= 0) continue;
      const nearby = (point) => region.reduce((best, player) => Math.min(best, distance(point, player)), Infinity);
      const live = [...this.vehicles.values()].filter((vehicle) => vehicle.type === type);
      const candidates = this.sitesByType.get(type)
        .map((site) => ({ site, distance: nearby(site), used: live.some((vehicle) => vehicle.siteId === site.id) }))
        .filter((entry) => entry.distance <= range);
      if (!candidates.length) continue;
      const nearSite = candidates.reduce((a, b) => a.distance <= b.distance ? a : b).site;
      const cluster = candidates.filter(({ site }) => distance(nearSite, site) <= (airborne(type) ? 2500 : 320)).length;
      const stock = live.filter((vehicle) => this.availableAtSite(vehicle) && nearby(vehicle) <= range).length;
      const base = localReserve.has(type) || airborne(type) ? 2 : 1;
      const target = Math.min(airborne(type) ? 6 : 12, Math.max(base, cluster) +
        Math.floor(region.length / (airborne(type) ? 5 : 2)));
      let deficit = Math.min(target - stock, cap - live.length, budget, 72 - this.vehicles.size);
      if (deficit <= 0) continue;
      candidates
        .sort((a, b) => a.distance + Number(a.used) * 150 - b.distance - Number(b.used) * 150);
      for (const { site } of candidates) {
        const clearance = airborne(type) ? 75 : 10;
        if (!this.cooldown.has(site.id) && !this.npc?.reservesSite?.(site) &&
            (!winter || this.exitClear(site)) &&
            ![...this.vehicles.values()].some((vehicle) => distance(vehicle, site) < clearance) &&
            ![...this.personal.values()].some((vehicle) => vehicle.materialized && distance(vehicle, site) < clearance) &&
            !everyone.some((player) => distance(player, site) < 2)) {
          this.spawn(site, now);
          if (winter) winterBudget--;
          else siteBudget--;
          if (!--deficit) break;
        }
      }
    }
  }

  sync(id, player, data, previous, now, lockReturn) {
    let personal = this.personal.get(id);
    if (!personal) {
      personal = { id: randomUUID(), owner: id, type: 'car', ...pose(player), driver: null, passengers: {},
        locked: false, speed: 0, altitude: 0, drivenAt: 0, model: player.model, color: player.color };
      this.personal.set(id, personal);
      this.personalById.set(personal.id, personal);
    }
    personal.orphaned = false;
    const old = this.drivenBy(id);
    const ride = this.byPassenger.get(id);
    const ownCarPacket = !ride && !this.byDriver.has(id) && !data.vehicleId;
    if (ownCarPacket && (!personal.driver || personal.driver === id)) {
      if (!Object.keys(personal.passengers).length) {
        Object.assign(personal, { model: player.model, color: player.color });
      }
      if (player.mode === 'car' && player.health > 0 && this.inWorld(player)) {
        this.updatePose(personal, player, now, !data.exploring || data.exploreCollisions !== false);
        personal.driver = id;
        personal.materialized = true;
      } else if (personal.driver === id && !data.vehicleCommand) this.release(id, now);
      if (personal.driver !== id && !Object.keys(personal.passengers).length) {
        const parked = { x: player.carX, y: player.carY, angle: player.carAngle };
        if (Number.isFinite(data.carX) && Number.isFinite(data.carY) && this.inWorld(parked)) {
          Object.assign(personal, parked, { materialized: true });
        }
      }
    } else if (old && data.vehicleId === old.id && player.health > 0 && this.inWorld(player) &&
        (old.type === 'car' ? player.mode === 'car' : player.mode === 'transport')) {
      this.updatePose(old, player, now, !data.exploring || data.exploreCollisions !== false);
    } else if (old && !data.vehicleCommand && now - old.drivenAt > 6000) this.release(id, now);

    const command = data.vehicleCommand;
    if (command && typeof command.id === 'string' && command.id.length <= 64 && this.replies.get(id)?.id !== command.id) {
      const status = this.command(id, player, data, previous, now, lockReturn);
      this.replies.set(id, { id: command.id, status });
    }
    if (player.health <= 0) {
      this.leavePassenger(id);
      this.release(id, now);
    }
    if (!this.drivenBy(id) && !this.byPassenger.has(id) &&
        (player.mode !== 'foot' || data.vehicleId || data.mode === 'passenger')) {
      player.mode = 'foot';
      player.transport = null;
      player.transportId = '';
      player.altitude = 0;
      player.nitroActive = false;
    }
    Object.assign(player, this.present(id, player));
    player.carX = personal.x;
    player.carY = personal.y;
    player.carAngle = personal.angle;
    player.personalVehicleId = personal.id;
    player.personalModel = personal.model;
    player.personalColor = personal.color;
  }

  snapshot(id, player, range = 24000) {
    const vehicles = [];
    const ride = this.byPassenger.get(id)?.vehicle;
    const rangeSquared = range * range;
    for (const collection of id ? [this.vehicles, this.personal] : [this.vehicles]) {
      for (const entry of collection.values()) {
        if (player && entry.owner !== id && entry.driver !== id && entry !== ride &&
          (entry.x - player.x) ** 2 + (entry.y - player.y) ** 2 >= rangeSquared) continue;
        const { drivenAt, parkedAt, orphaned, passengers, segment, forward, progress, style, npcResistance, cargoJob,
          materialized, ...vehicle } = entry;
        if (entry.owner) vehicle.collision = Boolean(materialized);
        const seats = [vehicle.driver];
        const availableSeats = capacity(vehicle);
        for (let seat = 1; seat < availableSeats; seat++) seats.push(passengers[seat] || null);
        if (vehicle.owner) vehicle.ownerOnline = !orphaned;
        vehicle.seats = seats;
        vehicles.push(vehicle);
      }
    }
    const ack = this.replies.get(id);
    return { vehicles, npcReactions: player && this.npc ? this.npc.snapshot(player) : [],
      vehicleAck: ack ? { ...ack, vehicle: this.drivenBy(id)?.id || this.byPassenger.get(id)?.vehicle.id || null } : null };
  }
}

module.exports = Fleet;
