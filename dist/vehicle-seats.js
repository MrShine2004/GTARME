((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VehicleSeats = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  const capacities = Object.freeze({
    car: 5, bicycle: 1, mountainbike: 1, scooter: 2, motorcycle: 2, van: 3, tractor: 1,
    skis: 1, plane: 2, helicopter: 4, jetski: 2, motorboat: 4, kayak: 2, snowmobile: 2, snowcat: 3,
  });

  function capacity(vehicle) {
    if (vehicle.service?.kind === 'shuttle') return 8;
    if (vehicle.type === 'car' && vehicle.model === 'niva') return 4;
    return capacities[vehicle.type] || 1;
  }

  function boardingRange(vehicle) {
    if (vehicle.type === 'plane' || vehicle.type === 'helicopter') return 10;
    return Number.isFinite(vehicle.shoreX) ? 8 : 5.5;
  }

  function exitPositions(vehicle) {
    const water = Number.isFinite(vehicle.shoreX);
    const result = [];
    if (water && Math.hypot(vehicle.x - vehicle.shoreX, vehicle.y - vehicle.shoreY) <= 8) {
      result.push({ x: vehicle.shoreX, y: vehicle.shoreY, angle: vehicle.angle });
    }
    const offsets = water ? Array.from({ length: 16 }, (_, i) => i * Math.PI / 8) :
      [Math.PI / 2, -Math.PI / 2, Math.PI];
    for (const radius of water ? [2, 4, 6, 7.5] : [Math.min(boardingRange(vehicle) - 1, 3.2), 4.4]) {
      for (const offset of offsets) {
        result.push({ x: vehicle.x + Math.cos(vehicle.angle + offset) * radius,
          y: vehicle.y + Math.sin(vehicle.angle + offset) * radius, angle: vehicle.angle });
      }
    }
    return result;
  }

  return Object.freeze({ capacities, capacity, boardingRange, exitPositions });
});
