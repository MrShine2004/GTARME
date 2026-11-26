'use strict';

const { randomUUID } = require('node:crypto');
const defaults = require('./fleet-sites.json');
const allSites = [...defaults.sites, ...require('./dist/water-transport.js'), ...require('./dist/neighborhood-transport.js'),
  ...require('./dist/utility-transport.js'), ...require('./dist/river-transport.js')];
const caps = { car: 24, bicycle: 16, scooter: 10, motorcycle: 12, van: 8, tractor: 6,
  mountainbike: 10, skis: 14, plane: 6, helicopter: 8, jetski: 8, motorboat: 6, kayak: 8 };
const localRanges = { car: 2500, bicycle: 1800, scooter: 1500, motorcycle: 2000, van: 2200, tractor: 2900,
  motorboat: 2300, kayak: 1900 };
const carModels = ['vaz2107', 'rio', 'niva', 'solaris', 'logan', 'corolla', 'focus', 'vaz', 'polo', 'duster'];
const colors = ['#72584a', '#4a696b', '#a9a092', '#8b6e64'];
const airborne = (type) => type === 'plane' || type === 'helicopter';
const watercraft = (vehicle) => Number.isFinite(vehicle.shoreX) && Number.isFinite(vehicle.shoreY);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const pose = ({ x, y, angle }) => ({ x, y, angle });

class Fleet {
  constructor({ sites = allSites, width = defaults.width, height = defaults.height, idleMs = 180000 } = {}) {
    Object.assign(this, { sites, width, height, idleMs });
    this.siteById = new Map(sites.map((site) => [site.id, site]));
    this.sitesByType = new Map(Object.keys(caps).map((type) => [type, sites.filter((site) => site.type === type)]));
    this.vehicles = new Map();
    this.byDriver = new Map();
    this.personal = new Map();
    this.replies = new Map();
    this.cooldown = new Map();
    this.nextRestock = 0;
  }

  inWorld(p) {
    return p && [p.x, p.y, p.angle].every(Number.isFinite) && p.x >= 0 && p.y >= 0 && p.x <= this.width && p.y <= this.height;
  }

  spawn(site, now) {
    const index = this.sites.indexOf(site);
    const vehicle = {
      id: randomUUID(), siteId: site.id, siteName: site.name, type: site.type, ...pose(site), altitude: 0,
      driver: null, parkedAt: now, drivenAt: 0,
    };
    if (site.type === 'car') Object.assign(vehicle, { model: carModels[index % carModels.length], color: colors[index % colors.length] });
    if (watercraft(site)) Object.assign(vehicle, { shoreX: site.shoreX, shoreY: site.shoreY });
    this.vehicles.set(vehicle.id, vehicle);
  }

  retire(vehicle, now) {
    if (vehicle.driver) return;
    this.vehicles.delete(vehicle.id);
    this.cooldown.set(vehicle.siteId, now + 2500);
  }

  release(id, now, returnHome = false) {
    const vehicle = this.byDriver.get(id);
    if (!vehicle) return;
    this.byDriver.delete(id);
    vehicle.driver = null;
    vehicle.parkedAt = now;
    if (returnHome || vehicle.altitude > 0.15) this.retire(vehicle, now);
  }

  disconnect(id, now) {
    const vehicle = this.byDriver.get(id);
    const offshore = vehicle && watercraft(vehicle) && distance(vehicle, { x: vehicle.shoreX, y: vehicle.shoreY }) > 8;
    this.release(id, now, offshore);
    this.personal.delete(id);
    this.replies.delete(id);
  }

  tick(players, now) {
    if (now < this.nextRestock) return;
    this.nextRestock = now + 1000;
    const everyone = [...players.values()].filter((player) => this.inWorld(player));
    for (const [site, until] of this.cooldown) if (until <= now) this.cooldown.delete(site);
    for (const vehicle of this.vehicles.values()) {
      if (vehicle.driver || now - vehicle.parkedAt < this.idleMs) continue;
      const near = everyone.some((player) => distance(vehicle, player) <
        (airborne(vehicle.type) ? 16000 : localRanges[vehicle.type] || 8000));
      const displaced = distance(vehicle, this.siteById.get(vehicle.siteId)) > 35;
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
    for (const { type, cap, range, region } of demand) {
      const nearby = (point) => region.reduce((best, player) => Math.min(best, distance(point, player)), Infinity);
      const live = [...this.vehicles.values()].filter((vehicle) => vehicle.type === type);
      const stock = live.filter((vehicle) => !vehicle.driver && nearby(vehicle) <= range).length;
      const target = Math.min(airborne(type) ? 2 : 4, 1 + Math.floor(region.length / (airborne(type) ? 5 : 2)));
      let deficit = Math.min(target - stock, cap - live.length, 72 - this.vehicles.size);
      if (deficit <= 0) continue;
      // A vehicle driven away can be replenished once the site itself is clear.
      const candidates = this.sitesByType.get(type).filter((site) => !this.cooldown.has(site.id))
        .map((site) => ({ site, distance: nearby(site) })).filter((entry) => entry.distance <= range)
        .sort((a, b) => a.distance - b.distance);
      for (const { site } of candidates) {
        if (![...this.vehicles.values()].some((vehicle) => distance(vehicle, site) < (airborne(type) ? 75 : 10)) &&
            !everyone.some((player) => distance(player, site) < 2) &&
            live.filter((vehicle) => vehicle.siteId === site.id).length < 2) {
          this.spawn(site, now);
          if (!--deficit) break;
        }
      }
    }
  }

  sync(id, player, data, previous, now, lockReturn) {
    let old = this.byDriver.get(id);
    if (old && data.vehicleId === old.id && player.health > 0 && this.inWorld(player) &&
        (old.type === 'car' ? player.mode === 'car' : player.mode === 'transport')) {
      Object.assign(old, pose(player), { altitude: airborne(old.type) ? Math.min(180, player.altitude) : 0 });
      old.drivenAt = now;
    } else if (old && !data.vehicleCommand && now - old.drivenAt > 6000) {
      this.release(id, now);
      old = null;
    }
    const command = data.vehicleCommand;
    if (command && typeof command.id === 'string' && command.id.length <= 64 && this.replies.get(id)?.id !== command.id) {
      const target = this.vehicles.get(command.vehicleId);
      let status = 'unavailable';
      if (command.action === 'claim' && target && !target.driver && !old && previous?.mode === 'foot' &&
          player.mode === 'foot' && player.health > 0 && this.inWorld(player) && distance(player, target) <=
          (airborne(target.type) ? 10 : watercraft(target) ? 8 : 5.5)) {
        target.driver = id;
        target.drivenAt = now;
        this.byDriver.set(id, target);
        status = 'claimed';
      } else if (old && old === target && command.action === 'release' && old.altitude <= 0.15) {
        this.release(id, now);
        status = 'released';
      } else if (old && old === target && command.action === 'return' && !lockReturn) {
        this.release(id, now, old.altitude > 0.15 || watercraft(old));
        status = 'released';
      }
      this.replies.set(id, { id: command.id, status });
    }
    if (player.health <= 0) this.release(id, now);
    const driven = this.byDriver.get(id);
    if (driven && data.vehicleId === driven.id) {
      player.vehicleId = driven.id;
      Object.assign(player, pose(driven));
      player.mode = driven.type === 'car' ? 'car' : 'transport';
      if (driven.type === 'car') {
        player.model = driven.model;
        player.color = driven.color;
      } else {
        player.transport = driven.type;
        player.transportId = driven.id;
        player.altitude = driven.altitude;
        player.nitroActive = false;
      }
    } else if (player.mode === 'transport' || data.vehicleId) {
      player.mode = 'foot';
      player.transport = null;
      player.transportId = '';
      player.altitude = 0;
      player.nitroActive = false;
    }
    let personal = this.personal.get(id);
    if (!personal) {
      personal = { id: randomUUID() };
      this.personal.set(id, personal);
    }
    Object.assign(personal, {
      x: player.carX, y: player.carY, angle: player.carAngle,
      model: driven?.type === 'car' && previous ? previous.personalModel : player.model,
      color: driven?.type === 'car' && previous ? previous.personalColor : player.color,
      driver: player.mode === 'car' && !player.vehicleId ? id : null,
    });
    player.personalVehicleId = personal.id;
    player.personalModel = personal.model;
    player.personalColor = personal.color;
    if (player.mode === 'car' && !player.vehicleId) player.vehicleId = personal.id;
  }

  snapshot(id, player) {
    const vehicles = [];
    for (const { drivenAt, parkedAt, ...vehicle } of this.vehicles.values()) {
      if (!player || vehicle.driver === id || distance(vehicle, player) < 24000) vehicles.push(vehicle);
    }
    const ack = this.replies.get(id);
    return { vehicles, vehicleAck: ack ? { ...ack, vehicle: this.byDriver.get(id)?.id || null } : null };
  }
}

module.exports = Fleet;
