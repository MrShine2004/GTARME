'use strict';

const { distance } = require('./road-routes.cjs');
const { shotBlocked } = require('./building-geometry.cjs');

const reserveLimit = 24;
const pickupRange = 4;
const districtCenters = new Set(['Килемары', 'Медведево', 'Оршанка', 'Советский', 'Морки', 'Сернур', 'Новый Торъял', 'Параньга', 'Мари-Турек']);

function createSupplies(district, routes, isClear) {
  const places = [{ ...district.spawn, name: 'Козьмодемьянск' }, ...district.settlements.filter(({ kind, name }) =>
    kind === 'city' || kind === 'town' || districtCenters.has(name))];
  const supplies = [];
  for (const place of places) {
    if (supplies.length >= 32) break;
    const radius = 235;
    const roads = routes.nearby({ left: place.x - radius, top: place.y - radius, right: place.x + radius, bottom: place.y + radius });
    const candidates = [...roads].filter(({ road, length }) => length >= 8 && road.width >= 4.1 && !road.bridge && !road.tunnel &&
      !/^(motorway|trunk)/.test(road.kind || '')).map((segment) => {
      const { x, y, dx, dy, length } = segment;
      const t = Math.min(0.83, Math.max(0.17, ((place.x - x) * dx + (place.y - y) * dy) / length ** 2));
      const center = { x: x + t * dx, y: y + t * dy };
      return { segment, center, gap: distance(place, center) };
    }).sort((a, b) => a.gap - b.gap);
    let selected;
    for (const { segment, center, gap } of candidates.slice(0, 25)) {
      if (gap > radius || !isClear(center)) continue;
      const angle = Math.atan2(segment.dy, segment.dx);
      const offset = segment.road.width / 2 + 1.4;
      for (const outward of [angle + Math.PI / 2, angle - Math.PI / 2]) {
        const point = { x: center.x + Math.cos(outward) * offset, y: center.y + Math.sin(outward) * offset };
        if (!isClear(point) || shotBlocked(center.x, center.y, outward, offset) !== null ||
            supplies.some((other) => distance(other, point) < 340)) continue;
        selected = { id: `supplies:${supplies.length}`, ...point, area: place.name, street: segment.road.name || null };
        break;
      }
      if (selected) break;
    }
    if (selected) supplies.push(selected);
  }
  for (const region of require('./dist/landmark-activities.js')) {
    const site = region.sites.find(s => s.id === region.pickup);
    if (site) supplies.push({ id: 'supplies:'+region.id, x:site.x, y:site.y, area:district.locations.regions.find(r=>r.id===region.id).name, street:site.name });
  }
  return supplies;
}

function refillAmmo(player, supplies, id) {
  const site = supplies.find((point) => point.id === id);
  if (!site || distance(player, site) > pickupRange || shotBlocked(player.x, player.y,
    Math.atan2(site.y - player.y, site.x - player.x), distance(player, site)) !== null) {
    return 'Подойдите к пункту снабжения. Он отмечен на карте.';
  }
  const missing = reserveLimit - player.combat.ammo;
  if (missing <= 0) return 'Запас патронов полный.';
  player.combat.ammo = reserveLimit;
  return `Патроны получены · +${missing}.`;
}

module.exports = { createSupplies, refillAmmo, reserveLimit, pickupRange };
