import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import geo from '../dist/geography.js';

export function buildVolgaClient(destination = 'dist', neighbor = false) {
  const prefix = neighbor ? 'neighbor' : 'volga';
  const source = fs.readFileSync(path.join(destination, prefix + '-geography.js'), 'utf8');
  return buildNetwork(destination, prefix, JSON.parse(source.match(/const data = (.*);/)[1]));
}

export function buildNetwork(destination, prefix, { roads, water, settlements, regions: detailRegions }) {
  const neighbor = prefix === 'neighbor';
  const cellSize = prefix === 'edge' ? 6000 : 12000;
  const tiles = {};
  const chunks = new Map();
  const sharedWater = [];
  const overviewWater = [];
  const overviewRoads = [];

  function cellsFor(geometry, padding) {
    const { left, top, right, bottom } = geo.boundsOf(geometry.points);
    const cells = [];
    for (let row = Math.floor((top - padding) / cellSize); row <= Math.floor((bottom + padding) / cellSize); row++) {
      for (let col = Math.floor((left - padding) / cellSize); col <= Math.floor((right + padding) / cellSize); col++) {
        cells.push(`${col}:${row}`);
      }
    }
    return cells;
  }

  function add(cells, record) {
    for (const cell of cells) {
      if (!chunks.has(cell)) chunks.set(cell, []);
      chunks.get(cell).push(record);
    }
  }

  roads.forEach((geometry, index) => {
    add(cellsFor(geometry, 62), { id: `r${index}`, layer: 'roads', geometry });
    if (!/^(motorway|trunk|primary|secondary)(?:_link)?$/.test(geometry.kind)) return;
    const { kind, width, points } = geometry;
    overviewRoads.push({ kind, width, points: thinLine(points, 100) });
  });
  water.forEach((geometry, index) => {
    const cells = cellsFor(geometry, 5);
    // Store regional rivers and reservoirs once. Whole rings and holes are used for collision tests.
    if (cells.length > 4) sharedWater.push(geometry);
    else {
      add(cells, { id: `w${index}`, layer: 'water', geometry });
      const { left, top, right, bottom } = geo.boundsOf(geometry.points);
      if (Math.max(right - left, bottom - top) >= 900) {
        const ring = thinLine(geometry.points, 120);
        if (ring.length >= 3) overviewWater.push(ring);
      }
    }
  });

  for (const name of fs.readdirSync(destination)) {
    if (prefix === 'volga' && /^volga-network--?\d+_-?\d+\.json$/.test(name)) fs.unlinkSync(path.join(destination, name));
  }
  for (const [cell, records] of chunks) {
    const filename = `${prefix}-network-${cell.replace(':', '_')}.json`;
    tiles[cell] = filename;
    fs.writeFileSync(path.join(destination, filename), JSON.stringify(records));
  }
  const data = { regions: [{ id: prefix + '-network', cellSize, tiles }], sharedWater, overviewWater, overviewRoads, settlements };
  if (prefix === 'edge') {
    data.details = detailRegions;
    data.capacity = roads.reduce((n, road) => n + road.points.length, 0);
    data.waterFiles = [...chunks].filter(([,records]) => records.some(r => r.layer === 'water')).map(([cell]) => tiles[cell]);
  }
  if (neighbor) Object.assign(data, { networkRegions: data.regions, regions: detailRegions, roads: [] });
  fs.writeFileSync(path.join(destination, prefix + '-client.js'),
    `'use strict';\n{\n  const data = ${JSON.stringify(data)};\n  ${neighbor ? 'data.water = data.sharedWater;\n  ' : ''}if (typeof module === 'object' && module.exports) module.exports = data;\n  else window.${neighbor ? 'NeighborGeography' : prefix === 'edge' ? 'EdgeClient' : 'VolgaClient'} = data;\n}\n`);
  return { cells: chunks.size, roads: roads.length, water: water.length };
}

function thinLine(points, step) {
  const result = [points[0]];
  for (const point of points.slice(1, -1)) {
    const [x, y] = result.at(-1);
    if (Math.hypot(point[0] - x, point[1] - y) >= step) result.push(point);
  }
  result.push(points.at(-1));
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  console.log(buildVolgaClient(process.argv[2], process.argv[3] === 'neighbor'));
}
