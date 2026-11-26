'use strict';

const { distance } = require('./road-routes.cjs');

function advance(vehicle, trip, now, dt, obstacles) {
  if (trip.done || now < trip.waitUntil) return;
  const next = trip.points[trip.index];
  if (!next) {
    vehicle.speed = 0;
    trip.done = true;
    return;
  }
  const length = distance(vehicle, next);
  const angle = Math.atan2(next.y - vehicle.y, next.x - vehicle.x);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const barrier = obstacles.some((actor) => {
    if (actor === vehicle || actor.vehicleId === vehicle.id) return false;
    const x = actor.x - vehicle.x, y = actor.y - vehicle.y;
    const ahead = x * cos + y * sin;
    return ahead > 0 && ahead < Math.max(3.5, vehicle.speed * 1.2) &&
      Math.abs(x * sin - y * cos) < (trip.water ? 2.1 : 1.55);
  });
  const slowing = trip.stops?.[trip.index] || trip.index === trip.points.length - 1;
  const desired = vehicle.brakingForNpcExit || barrier ? 0 : slowing ? Math.min(trip.speed, Math.sqrt(5 * length)) : trip.speed;
  vehicle.speed += Math.max(-5 * dt, Math.min(2.2 * dt, desired - vehicle.speed));
  if (vehicle.speed <= 0.01) return;
  const step = Math.min(length, vehicle.speed * dt);
  Object.assign(vehicle, { x: vehicle.x + cos * step, y: vehicle.y + sin * step, angle });
  if (length - step > 0.08) return;
  Object.assign(vehicle, next);
  if (slowing) {
    vehicle.speed = 0;
    trip.waitUntil = now + (trip.stops?.[trip.index] || trip.dwell || 0);
    trip.arrived = trip.index;
  }
  trip.index++;
}

function trip(points, options) {
  return { points, index: 1, waitUntil: 0, ...options };
}

function reverse(run, now) {
  run.points.reverse();
  run.index = 1;
  run.done = false;
  run.arrived = null;
  run.waitUntil = Math.max(now, run.waitUntil);
}

module.exports = { advance, trip, reverse };
