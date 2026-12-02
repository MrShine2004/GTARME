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
  const horizontal = distance(vehicle, next);
  const rise = (next.altitude || 0) - (vehicle.altitude || 0);
  const length = trip.flight ? Math.hypot(horizontal, rise) : horizontal;
  const angle = horizontal > 0.01 ? Math.atan2(next.y - vehicle.y, next.x - vehicle.x) : vehicle.angle;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const barrier = obstacles.some((actor) => {
    if (actor === vehicle || actor.vehicleId === vehicle.id || Math.abs((actor.altitude || 0) - (vehicle.altitude || 0)) > 5 ||
        trip.flight && horizontal <= 0.01 && next.altitude > 0) return false;
    const x = actor.x - vehicle.x, y = actor.y - vehicle.y;
    const ahead = x * cos + y * sin;
    return ahead > 0 && ahead < Math.max(3.5, vehicle.speed * 1.2) &&
      Math.abs(x * sin - y * cos) < (trip.water ? 2.1 : 1.55);
  });
  const slowing = trip.stops?.[trip.index] || trip.index === trip.points.length - 1;
  const limit = trip.flight && horizontal < 0.01 ? 7 :
    trip.flight && rise < 0 && !next.altitude ? Math.min(28, trip.speed) : trip.speed;
  const desired = vehicle.brakingForNpcExit || barrier ? 0 : slowing ? Math.min(limit, Math.sqrt(5 * length)) : limit;
  vehicle.speed += Math.max(-5 * dt, Math.min((trip.flight ? 4.2 : 2.2) * dt, desired - vehicle.speed));
  if (vehicle.speed <= 0.01) return;
  const step = Math.min(length, vehicle.speed * dt);
  const ratio = length ? step / length : 1;
  Object.assign(vehicle, { x: vehicle.x + (next.x - vehicle.x) * ratio, y: vehicle.y + (next.y - vehicle.y) * ratio,
    angle: trip.flight ? vehicle.angle + Math.atan2(Math.sin(angle - vehicle.angle), Math.cos(angle - vehicle.angle)) * Math.min(1, 1.8 * dt) : angle });
  if (trip.flight) vehicle.altitude = (vehicle.altitude || 0) + rise * ratio;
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
