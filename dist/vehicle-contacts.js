(function (root) {
  'use strict';

  const node = typeof module === 'object' && module.exports;
  const physics = node ? require('./driving-physics.js') : root.DrivePhysics;
  const cars = node ? require('./car-models.js') : root.DriveCars;
  const shape = (lengthM, widthM, massKg) => ({ lengthM, widthM, massKg });
  const types = {
    bicycle: shape(1.75, 0.55, 88), mountainbike: shape(1.8, 0.68, 92), scooter: shape(1.84, 0.7, 173),
    motorcycle: shape(2.16, 0.8, 213), van: shape(5.4, 2, 2020), tractor: shape(4.2, 1.98, 3900),
    plane: shape(7.3, 9.5, 990), helicopter: shape(7.2, 2.1, 1100), skis: shape(1.82, 0.55, 80),
    snowmobile: shape(3.1, 1.24, 305), snowcat: shape(4.0, 2.18, 2450),
    jetski: shape(3, 1.16, 330), motorboat: shape(4.4, 1.64, 550), kayak: shape(3.4, 0.72, 103),
  };
  const dimensions = (vehicle) => vehicle.type && vehicle.type !== 'car'
    ? types[vehicle.type] : cars.models[vehicle.model] || cars.models.vaz;

  function trafficContact(pose, model, obstacles, selfId, altitude, meters) {
    let deepest = null;
    for (const other of obstacles) {
      if (other.id === selfId || other.collision === false || Math.abs(altitude - (other.altitude || 0)) > 1.65 ||
          Math.abs(pose.x - other.x) > 12 || Math.abs(pose.y - other.y) > 12) continue;
      const size = dimensions(other);
      if (!size) continue;
      const hit = physics.vehicleContact(pose, model, other, size, meters);
      if (!hit || deepest && hit.depth <= deepest.depth) continue;
      deepest = { ...hit, mass: size.massKg, velocityX: Math.cos(other.angle) * (other.speed || 0),
        velocityY: Math.sin(other.angle) * (other.speed || 0) };
    }
    return deepest;
  }

  function moveBody(start, finish, model, actor, meters, clear) {
    const dx = finish.x - start.x, dy = finish.y - start.y;
    if (Math.hypot(dx, dy) < 0.008 || Math.abs(actor.x - finish.x) > 6 + Math.abs(dx) ||
        Math.abs(actor.y - finish.y) > 6 + Math.abs(dy)) return null;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) * meters / 0.42));
    const turn = Math.atan2(Math.sin(finish.angle - start.angle), Math.cos(finish.angle - start.angle));
    for (let index = 1; index <= steps; index++) {
      const t = index / steps;
      const pose = { x: start.x + dx * t, y: start.y + dy * t, angle: start.angle + turn * t };
      const hit = physics.boxContact(actor.x, actor.y, pose, model.lengthM * 0.5 / meters + 0.36, model.widthM * 0.5 / meters + 0.31);
      if (!hit) continue;
      const speed = Math.hypot(finish.speed || 0, finish.drift || 0) * meters;
      const force = Math.max(0.28, (dx * hit.nx + dy * hit.ny) / Math.hypot(dx, dy));
      const ordinal = (actor.x - pose.x) * Math.cos(pose.angle) + (actor.y - pose.y) * Math.sin(pose.angle);
      const push = hit.depth + Math.min(1.3, 0.39 + speed * 0.028);
      let moved = null;
      for (const side of [0, 0.64, -0.64]) {
        const point = { x: actor.x + (hit.nx - hit.ny * side) * push, y: actor.y + (hit.ny + hit.nx * side) * push };
        if (clear(point)) { moved = point; break; }
      }
      return { moved, pose, damage: Math.max(0, (speed - 1.65) * model.massKg / 11200 * force), frontal: ordinal > 0,
        factor: moved ? Math.max(0.7, 0.91 - speed * 0.003) : 0.22 };
    }
    return null;
  }

  const api = { dimensions, trafficContact, moveBody };
  if (node) module.exports = api;
  else root.VehicleContacts = api;
})(typeof window === 'object' ? window : globalThis);
