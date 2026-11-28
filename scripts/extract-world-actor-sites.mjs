import { readFileSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { extractPbf } from '../outputs/pbf-region.mjs';

const [source = 'outputs/region-mari-el.pbf'] = process.argv.slice(2);
const context = { window: {} };
runInNewContext(readFileSync('dist/district-data.js', 'utf8'), context);
const district = context.window.DistrictData;
const bounds = district.geoBounds;
const inBounds = (lat, lon) => lat >= bounds.south && lat <= bounds.north && lon >= bounds.west && lon <= bounds.east;
const project = ({ lat, lon }) => [
  (lon - bounds.west) * district.width / (bounds.east - bounds.west),
  (bounds.north - lat) * district.height / (bounds.north - bounds.south),
];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const nameOf = (tags) => tags['name:ru'] || tags.name || '';
const restricted = (tags) => /^(no|private|military)$/.test(tags.access) || tags.disused === 'yes' || tags.abandoned === 'yes';
const matches = (_type, tags) => /^(aerodrome|runway|helipad)$/.test(tags.aeroway) ||
  /^(bicycle_rental|bicycle_parking|marketplace)$/.test(tags.amenity) || tags.shop === 'bicycle' ||
  tags.sport === 'skiing' || /^(nordic|downhill)$/.test(tags['piste:type']) ||
  tags.leisure === 'park' && Boolean(nameOf(tags));

function contains(x, y, ring) {
  let inside = false;
  for (let index = 0, last = ring.length - 1; index < ring.length; last = index++) {
    const [ax, ay] = ring[index];
    const [bx, by] = ring[last];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

function pointsOf(element) {
  if (element.type === 'node') return [project(element)];
  if (element.type === 'way') return element.geometry.map(project);
  return element.members.filter((member) => member.role !== 'inner').flatMap((member) => (member.geometry || []).map(project));
}

function center(points) {
  const [x, y] = points.reduce(([sumX, sumY], point) => [sumX + point[0], sumY + point[1]], [0, 0]);
  return [x / points.length, y / points.length];
}

function longestChord(points) {
  let length = 0;
  let chord;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const span = distance(points[i], points[j]);
      if (span <= length) continue;
      length = span;
      chord = [points[i], points[j]];
    }
  }
  return chord;
}

function closestTo(points, location) {
  return points.reduce((best, point) => !best || distance(location, point.point) < distance(location, best.point) ? point : best, null);
}

const { snapshot, elements } = extractPbf(source, inBounds, matches);
const features = elements.flatMap((element) => {
  const points = pointsOf(element);
  if (!points.length) return [];
  const point = center(points);
  if (!district.boundary.some((polygon) => contains(...point, polygon))) return [];
  return [{ ...element, points, point }];
});
const populated = district.settlements.filter((place) => place.kind === 'city' || place.kind === 'town')
  .map((place) => ({ name: place.name, point: [place.x, place.y] }));
const aerodromes = features.filter(({ tags }) => tags.aeroway === 'aerodrome');
const militaryFields = aerodromes.filter(({ tags }) => tags.landuse === 'military' || tags.military);
const sources = [];
const sites = [];

function add(type, feature, point, name, separation, extra = {}) {
  if (sites.some((site) => site.type === type && distance([site.x, site.y], point) < separation)) return;
  const [x, y] = point.map((value) => Math.round(value * 10) / 10);
  const id = `${feature.type}-${feature.id}`;
  sites.push({ type, id: `${type}-${id}`, name, x, y, ...extra });
  sources.push({ type, feature: id });
}

for (const feature of features) {
  const { tags, point, points } = feature;
  if (restricted(tags) || tags.landuse === 'military' || tags.military) continue;
  if (tags.aeroway === 'runway' || tags.aeroway === 'helipad') {
    if (militaryFields.some((field) => distance(point, field.point) < 2600)) continue;
    const airport = closestTo(aerodromes, point);
    const place = closestTo(populated, point);
    const name = airport && distance(airport.point, point) < 2500 && nameOf(airport.tags) || `Окрестности: ${place.name}`;
    if (tags.aeroway === 'helipad') {
      add('helicopter', feature, point, nameOf(tags) || name, 2300);
    } else {
      const [start, end] = longestChord(points) || [];
      if (!start || distance(start, end) < 260) continue;
      const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
      const base = [start[0] + (end[0] - start[0]) * 0.055, start[1] + (end[1] - start[1]) * 0.055];
      const runway = [start, end].map((item) => item.map(Math.round));
      add('plane', feature, base, name, 1900, { angle, runway, paved: /^(paved|asphalt|concrete)$/.test(tags.surface) });
    }
  }
}

const groundFeatures = features.filter(({ tags }) => !restricted(tags));
const sorted = (accept) => groundFeatures.filter(accept).sort((a, b) => nameOf(b.tags).length - nameOf(a.tags).length);
for (const feature of [
  ...sorted(({ tags }) => tags.amenity === 'bicycle_rental'),
  ...sorted(({ tags }) => tags.shop === 'bicycle'),
  ...sorted(({ tags }) => tags.amenity === 'bicycle_parking'),
]) {
  if (sites.filter((site) => site.type === 'bicycle').length >= 32) break;
  const place = closestTo(populated, feature.point);
  add('bicycle', feature, feature.point, nameOf(feature.tags) || place.name, 480);
}

for (const feature of sorted(({ tags }) => tags.leisure === 'park').slice(0, 20)) {
  add('mountainbike', feature, feature.points[0], nameOf(feature.tags), 1200);
}

const start = [district.spawn.x, district.spawn.y];
const parks = groundFeatures.filter(({ tags }) => tags.leisure === 'park');
const startPark = closestTo(parks, start);
if (startPark && distance(startPark.point, start) < 500) {
  const [first, ...otherPoints] = startPark.points;
  const point = otherPoints.find((candidate) => distance(candidate, first) > 9) || startPark.point;
  add('bicycle', startPark, point, `${nameOf(startPark.tags)} · игровая стоянка`, 200, { fallback: true });
}

for (const feature of sorted(({ tags }) => tags.sport === 'skiing' || /^(nordic|downhill)$/.test(tags['piste:type']))) {
  if (sites.filter((site) => site.type === 'skis').length >= 18) break;
  if (nameOf(feature.tags).includes('роллер')) continue;
  const [start, next] = feature.points;
  const angle = next ? Math.atan2(next[1] - start[1], next[0] - start[0]) : 0;
  const place = closestTo(populated, start);
  add('skis', feature, start, nameOf(feature.tags) || `Лыжная трасса · ${place.name}`, 1800, { angle });
}

for (const feature of sorted(({ tags }) => tags.amenity === 'marketplace' || tags.leisure === 'park').slice(0, 42)) {
  const market = feature.tags.amenity === 'marketplace';
  const name = nameOf(feature.tags) || (market ? 'Рынок' : 'Парк');
  add(market ? 'vendor' : 'guide', feature, feature.point, name, 950);
}

const provenance = `// OpenStreetMap contributors, ODbL 1.0 · ${snapshot}\n` +
  '// The features inform game spawn locations; the vehicles and people are fictional.\n';
writeFileSync('dist/world-actors-data.js', `${provenance}(typeof module === 'object' && module.exports ? module.exports : window).WorldActorSites = [\n${sites.map((site, index) =>
  `  ${JSON.stringify(site)}, // https://www.openstreetmap.org/${sources[index].feature.replace('-', '/')}`,
).join('\n')}\n];\n`);
