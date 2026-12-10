'use strict';

const Fleet = require('./fleet.cjs');
const { buildingAt } = require('./building-geometry.cjs');
const { isWater } = require('./world-geography.cjs');

module.exports = class Exploration {
  constructor() {
    this.fleet = new Fleet({ exitClear: (point) => !isWater(point.x, point.y) && !buildingAt(point.x, point.y) });
    this.spawns = new Map();
    this.replies = new Map();
  }

  disconnect(id, now) {
    this.fleet.disconnect(id, now);
    const spawned = this.spawns.get(id);
    if (spawned) this.fleet.retire(spawned, now);
    this.spawns.delete(id);
    this.replies.delete(id);
  }

  update(id, player, data, previous, players, now) {
    const { fleet } = this;
    fleet.sync(id, player, data, previous, now, false);
    const request = data.exploreSpawn;
    if (request && typeof request.id === 'string' && request.id.length <= 64 && this.replies.get(id)?.id !== request.id) {
      const vehicle = this.spawn(id, player, request.type, request.model, now);
      this.replies.set(id, { id: request.id, vehicleId: vehicle?.id || null });
    }
    if (now >= fleet.nextRestock) fleet.tick(players, now);
    return { ...fleet.snapshot(id, player, data.playerScope === "near" ? 1600 : undefined), exploration: true, exploreAck: this.replies.get(id), npcReactions: [] };
  }

  spawn(id, player, type, model, now) {
    const { fleet } = this;
    if (!fleet.inWorld(player) || !fleet.sitesByType.has(type) || fleet.byPassenger.has(id)) return null;
    const current = fleet.drivenBy(id);
    const old = this.spawns.get(id);
    if (current && Object.keys(current.passengers).length ||
        old && (old.driver && old.driver !== id || Object.keys(old.passengers).length)) return null;
    const water = ['jetski', 'motorboat', 'kayak'].includes(type);
    let point = player;
    if (water) {
      let closest = Infinity;
      for (const site of fleet.sitesByType.get(type)) {
        const distance = Math.hypot(site.x - player.x, site.y - player.y);
        if (distance < closest) { closest = distance; point = site; }
      }
      if (!Number.isFinite(closest)) return null;
    } else {
      if (isWater(point.x, point.y) && Number.isFinite(current?.shoreX)) point = { x: current.shoreX, y: current.shoreY, angle: point.angle };
      if (isWater(point.x, point.y) || buildingAt(point.x, point.y) || player.altitude > 0.15) return null;
    }
    if (type !== 'car' && fleet.vehicles.size >= 96 && !fleet.vehicles.has(old?.id)) return null;

    fleet.release(id, now);
    if (old) fleet.retire(old, now);
    this.spawns.delete(id);
    const vehicle = type === 'car' ? fleet.personal.get(id) :
      fleet.spawn({ ...point, id: `explore:${id}`, name: 'Свободное исследование', type }, now);
    Object.assign(vehicle, { driver: id, drivenAt: now, speed: 0 });
    if (type === 'car') Object.assign(vehicle, { x: point.x, y: point.y, angle: point.angle, model, color: player.color, materialized: true });
    else {
      fleet.byDriver.set(id, vehicle);
      this.spawns.set(id, vehicle);
    }
    Object.assign(player, fleet.present(id, player));
    return vehicle;
  }
};
