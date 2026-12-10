'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { extent } = require('../dist/volga-regions.js');
const { layout } = require('../dist/landmark-regions.js');
const geo = require('../dist/geography.js');

const widths = { motorway: 13, trunk: 11, primary: 10, secondary: 8, tertiary: 7, residential: 6, service: 4.5, track: 3.8, footway: 1.8, steps: 1.2, path: 1.5 };
const pyramids = { 4420397: 'Пирамида Хеопса', 4420396: 'Пирамида Хефрена', 4420398: 'Пирамида Микерина' };
const landmarkNames = {
  ...pyramids, 540058405: 'Большой сфинкс', 5013364: 'Эйфелева башня', 1834818: 'Колизей',
  519319727: 'Мост Тогэцу-кё', 17656638: 'Бамбуковая роща Арасияма', 116801004: 'Marina Bay Sands',
  171142595: 'Цветочный купол', 9596872: 'Сиднейский оперный театр', 371926003: 'Форт Копакабана',
  26543847: 'Убежище на Столовой горе', 34633854: 'Эмпайр-стейт-билдинг',
};
const round = (n) => Math.round(n * 10) / 10;
const equal = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];

function joinedPaths(lines) {
  const remaining = lines.filter((line) => line.length > 1);
  const rings = [];
  while (remaining.length) {
    const points = [...remaining.pop()];
    while (!equal(points[0], points.at(-1))) {
      const last = points.at(-1);
      const i = remaining.findIndex((line) => equal(last, line[0]) || equal(last, line.at(-1)));
      if (i < 0) break;
      const [next] = remaining.splice(i, 1);
      points.push(...(equal(last, next[0]) ? next.slice(1) : next.reverse().slice(1)));
    }
    if (points.length >= 4 && equal(points[0], points.at(-1))) rings.push(points.slice(0, -1));
  }
  return rings;
}

function build(input, region, ocean) {
  const { bounds, left, top, right, bottom, xScale, yScale } = region;
  const project = ({ lon, lat }) => [round(left + (lon - bounds.west) * xScale), round(top + (bounds.north - lat) * yScale)];
  const overlaps = (points) => {
    const box = geo.boundsOf(points);
    return box.left <= right && box.right >= left && box.top <= bottom && box.bottom >= top;
  };
  const network = [], details = [];
  const elements = input.elements.filter((element) => element.geometry || element.members);
  for (const { id, geometry, members, tags = {} } of elements) {
    const name = landmarkNames[id] || tags['name:ru'] || tags['name:en'] || tags.name;
    const points = geometry?.map(project);
    if (tags.highway && points) {
      // Short ways preserve their original vertices and junctions. Very long ways are cut at the area's outskirts.
      let part = [];
      const flush = () => {
        if (part.length < 2) return;
        network.push({ id: `r${id}:${network.length}`, layer: 'roads', geometry: { points: tags.oneway === '-1' ? part.slice().reverse() : part, kind: tags.highway,
          width: widths[tags.highway] || 4.5, name, surface: tags.surface, bridge: tags.bridge && tags.bridge !== 'no' || undefined,
          tunnel: tags.tunnel && tags.tunnel !== 'no' || undefined, oneway: ['yes','1','true','-1'].includes(tags.oneway) || tags.junction === 'roundabout' && tags.oneway !== 'no' || undefined } });
      };
      for (let i = 1; i < points.length; i++) {
        const segment = [points[i - 1], points[i]];
        if (overlaps(segment) && segment.every(([x,y]) => x >= left - 800 && x <= right + 800 && y >= top - 800 && y <= bottom + 800)) {
          if (!part.length) part.push(segment[0]);
          part.push(segment[1]);
        } else { flush(); part = []; }
      }
      flush();
    }
    const landmark = pyramids[id] || id === 540058405 || id === 5013364;
    const layer = (tags.building || landmark) ? 'buildings' : tags.natural === 'water' ? 'water' :
      tags.natural === 'wood' || tags.landuse === 'forest' ? 'forests' : tags.leisure === 'park' ? 'parks' :
        tags.waterway === 'river' ? 'streams' : null;
    if (!layer) continue;
    const rings = points ? (equal(points[0], points.at(-1)) ? [points.slice(0, -1)] : []) :
      joinedPaths(members.filter(({ role, geometry }) => role !== 'inner' && geometry).map(({ geometry }) => geometry.map(project)));
    if (layer === 'streams' && points?.length >= 2 && overlaps(points)) {
      network.push({ id: `s${id}`, layer, geometry: { points, width: 4, name } });
      continue;
    }
    const holes = members ? joinedPaths(members.filter(({ role, geometry }) => role === 'inner' && geometry).map(({ geometry }) => geometry.map(project))) : [];
    for (const [i, ring] of rings.entries()) {
      if (ring.length < 3 || !overlaps(ring)) continue;
      const kind = pyramids[id] ? 'pyramid' : landmark ? 'monument' : layer === 'water' ? tags.water : tags.building;
      const geometry = { points: ring, kind, name, roof: tags['roof:shape'], height: parseFloat(tags.height) || undefined,
        levels: parseFloat(tags['building:levels']) || undefined, holes: holes.filter((hole) => geo.containsRing(ring, ...hole[0])) };
      (layer === 'buildings' ? details : network).push({ id: `${points ? 'w' : 'rel'}${id}:${i}`, layer, geometry });
      if (landmarkNames[id]) {
        const { left, right, top, bottom } = geo.boundsOf(ring);
        details.push({ id: `label${id}:${i}`, layer: 'addresses', geometry: { point: [(left + right) / 2, (top + bottom) / 2], name, kind: 'landmark' } });
      }
    }
  }
  for (const [index, geometry] of ocean.entries()) {
    const ring = (vertices) => vertices.map(([lon, lat]) => project({ lon, lat }));
    network.push({ id: `sea${index}`, layer: 'water', geometry: { kind: 'sea', points: ring(geometry.points), holes: geometry.holes.map(ring) } });
  }
  return { network, details };
}

function restoreRelations(source, input, id) {
  const prefix = `poi-${id}-relation-`;
  for (const filename of fs.readdirSync(input).filter((file) => file.startsWith(prefix) && file.endsWith('.json'))) {
    const id = Number(filename.slice(prefix.length, -5));
    const data = JSON.parse(fs.readFileSync(path.join(input, filename), 'utf8')).elements;
    const nodes = new Map(data.filter((entry) => entry.type === 'node').map((entry) => [entry.id, { lat: entry.lat, lon: entry.lon }]));
    const ways = new Map(data.filter((entry) => entry.type === 'way').map((entry) => [entry.id, entry.nodes]));
    const relation = data.find((entry) => entry.type === 'relation' && entry.id === id);
    if (!relation) throw Error(`Missing relation ${id} in ${filename}`);
    source.elements = source.elements.filter((entry) => entry.type !== 'relation' || entry.id !== id);
    source.elements.push({ ...relation, members: relation.members.filter((member) => ways.has(member.ref))
      .map((member) => ({ ...member, geometry: ways.get(member.ref).map((node) => nodes.get(node)) })) });
  }
}

function writeDetails(records, region) {
  const { originX, originY, cellSize, tiles } = region;
  const chunks = new Map(Object.entries(tiles).map(([key]) => [key, []]));
  for (const record of records) {
    const { left, top, right, bottom } = geo.boundsOf(record.geometry.points || [record.geometry.point]);
    for (let row = Math.floor((top - originY) / cellSize); row <= Math.floor((bottom - originY) / cellSize); row++) {
      for (let col = Math.floor((left - originX) / cellSize); col <= Math.floor((right - originX) / cellSize); col++) {
        chunks.get(`${col}:${row}`)?.push(record);
      }
    }
  }
  for (const [key, filename] of Object.entries(tiles)) {
    fs.writeFileSync(path.join('dist', filename), JSON.stringify(chunks.get(key)));
  }
}

const input = process.argv[2] || 'outputs';
const locations = layout(extent);
const details = locations.manifest('details');
for (const [index, region] of locations.regions.entries()) {
  const source = JSON.parse(fs.readFileSync(path.join(input, `poi-${region.id}.json`), 'utf8'));
  restoreRelations(source, input, region.id);
  const coastline = path.join(input, `poi-${region.id}-ocean.json`);
  const data = build(source, region, fs.existsSync(coastline) ? JSON.parse(fs.readFileSync(coastline, 'utf8')) : []);
  if (!data.network.length || !data.details.length) throw Error(`Missing geometry for ${region.id}`);
  fs.writeFileSync(path.join('dist', `landmark-${region.id}-network.json`), JSON.stringify(data.network));
  writeDetails(data.details, details.regions[index]);
  console.log(region.id, source.osm3s.timestamp_osm_base, data.network.length, data.details.length);
}
