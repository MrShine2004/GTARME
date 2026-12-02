'use strict';

const { distance } = require('./road-routes.cjs');
const { WorldActorSites } = require('./dist/world-actors-data.js');
const runways = new Map(WorldActorSites.filter(({ runway }) => runway).map((site) => [site.id, site.runway]));

const offset = (site, length, altitude = 0) => ({
  x: site.x + Math.cos(site.angle) * length, y: site.y + Math.sin(site.angle) * length, altitude,
});

function runwayEnd(site, fleet) {
  const runway = runways.get(site.id);
  if (!runway) return null;
  const end = { x: runway[1][0], y: runway[1][1] };
  if (distance(site, end) < 205) return null;
  for (let length = 0; length <= 165; length += 5) {
    const point = offset(site, length);
    if (!fleet.inWorld({ ...point, angle: site.angle }) || !fleet.exitClear(point)) return null;
  }
  return [offset(site, 0), offset(site, 120), offset(site, 205, 35), offset(site, 470, 90)];
}

function flightRoute(fleet, site) {
  if (!site) return null;
  const plane = site.type === 'plane';
  const pattern = (point) => plane ? runwayEnd(point, fleet) :
    fleet.exitClear(point) ? [offset(point, 0), offset(point, 0, 60)] : null;
  const start = pattern(site);
  if (!start) return null;
  const destinations = fleet.sitesByType.get(site.type).filter((target) => {
    const gap = distance(site, target);
    return gap > (plane ? 1500 : 450) && gap < (plane ? 25000 : 7000);
  }).sort((a, b) => distance(site, a) - distance(site, b));
  for (const target of destinations.slice(0, 8)) {
    if ([...fleet.vehicles.values()].some((other) => distance(other, target) < 65)) continue;
    const finish = pattern(target);
    if (!finish) continue;
    const path = [...start, ...finish.reverse()];
    if (path.every((point) => fleet.inWorld({ ...point, angle: 0 }))) return path;
  }
  return null;
}

module.exports = { flightRoute };
