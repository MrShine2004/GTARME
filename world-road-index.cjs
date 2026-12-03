'use strict';

const { readRoads, roadCapacity } = require('./world-geography.cjs');
const { pavement } = require('./dist/traffic.js');
const size = 300;
const cellKey = (x, y) => x * 65536 + y;
let index;

function build() {
  const roads = [];
  const capacity = roadCapacity();
  const xs = new Float64Array(capacity * 2);
  const ys = new Float64Array(capacity * 2);
  const heads = new Int32Array(capacity * 2).fill(-1);
  const start = new Uint32Array(capacity), end = new Uint32Array(capacity), owner = new Uint32Array(capacity);
  const lengths = new Float64Array(capacity);
  const next = new Int32Array(capacity * 2);
  let cellEdges = new Uint32Array(Math.max(1, capacity));
  let cellNext = new Int32Array(cellEdges.length);
  let nodeCount = 0, edgeCount = 0, cellCount = 0;
  const cells = new Map();
  let nodeSlots = new Uint32Array(2 ** Math.ceil(Math.log2(capacity * 4)));
  const mask = nodeSlots.length - 1;
  function node(x, y) {
    let slot = (Math.imul(Math.round(x * 10), 0x9e3779b1) ^ Math.imul(Math.round(y * 10), 0x85ebca77)) & mask;
    while (nodeSlots[slot]) {
      const id = nodeSlots[slot] - 1;
      if (xs[id] === x && ys[id] === y) return id;
      slot = (slot + 1) & mask;
    }
    const id = nodeCount++;
    nodeSlots[slot] = id + 1;
    xs[id] = x;
    ys[id] = y;
    return id;
  }
  function addCell(x, y, edge) {
    if (cellCount === cellEdges.length) {
      const values = new Uint32Array(Math.ceil(cellCount * 1.5) + 1);
      const links = new Int32Array(values.length);
      values.set(cellEdges);
      links.set(cellNext);
      cellEdges = values;
      cellNext = links;
    }
    const key = cellKey(x, y);
    cellEdges[cellCount] = edge;
    cellNext[cellCount] = cells.get(key) ?? -1;
    cells.set(key, cellCount++);
  }
  for (const { points, ...source } of readRoads()) {
    const r = roads.length;
    const padding = Math.max(1, source.width || 4) / 2;
    roads.push({ ...source, width: source.width || (source.name ? 7 : 4.5), paving: pavement(source), surfaceWidth: padding });
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1], [ex, ey] = points[i];
      const length = Math.hypot(ex - x, ey - y);
      if (!length) continue;
      if (edgeCount >= capacity) throw new Error('Road source exceeds estimated index capacity');
      const id = edgeCount++;
      const a = node(x, y), b = node(ex, ey);
      start[id] = a;
      end[id] = b;
      owner[id] = r;
      lengths[id] = length;
      next[id * 2] = heads[a];
      next[id * 2 + 1] = heads[b];
      heads[a] = id * 2;
      heads[b] = id * 2 + 1;
      for (let cx = Math.floor((Math.min(x, ex) - padding) / size); cx <= Math.floor((Math.max(x, ex) + padding) / size); cx++) {
        for (let cy = Math.floor((Math.min(y, ey) - padding) / size); cy <= Math.floor((Math.max(y, ey) + padding) / size); cy++) {
          addCell(cx, cy, id);
        }
      }
    }
  }
  nodeSlots = null;
  const coordinate = (id) => ({ x: xs[id], y: ys[id] });
  const cache = new Map();
  function segment(id) {
    if (id < 0 || id >= edgeCount) return;
    const item = cache.get(id);
    if (item) return item;
    const a = start[id], b = end[id], x = xs[a], y = ys[a], endX = xs[b], endY = ys[b];
    const result = { id, a, b, x, y, endX, endY, dx: endX - x, dy: endY - y, length: lengths[id], road: roads[owner[id]] };
    if (cache.size >= 8192) cache.delete(cache.keys().next().value);
    cache.set(id, result);
    return result;
  }
  function nearby({ left, top, right, bottom }) {
    const ids = new Set();
    for (let x = Math.floor(left / size); x <= Math.floor(right / size); x++) {
      for (let y = Math.floor(top / size); y <= Math.floor(bottom / size); y++) {
        for (let i = cells.get(cellKey(x, y)) ?? -1; i !== -1; i = cellNext[i]) ids.add(cellEdges[i]);
      }
    }
    return [...ids].sort((a, b) => a - b).map(segment);
  }
  function surfaceAt(x, y, bridgeOnly) {
    let closest = Infinity, best = -1;
    for (let i = cells.get(cellKey(Math.floor(x / size), Math.floor(y / size))) ?? -1; i !== -1; i = cellNext[i]) {
      const id = cellEdges[i], road = roads[owner[id]];
      if (bridgeOnly && !road.bridge) continue;
      const a = start[id], b = end[id], rx = x - xs[a], ry = y - ys[a], dx = xs[b] - xs[a], dy = ys[b] - ys[a];
      const t = Math.max(0, Math.min(1, (rx * dx + ry * dy) / (dx * dx + dy * dy)));
      const gap = (rx - t * dx) ** 2 + (ry - t * dy) ** 2;
      if (gap <= road.surfaceWidth ** 2 && (gap < closest || gap === closest && id < best)) {
        closest = gap;
        best = id;
      }
    }
    return best < 0 ? undefined : roads[owner[best]].paving;
  }
  function* links(id) {
    const entries = [];
    for (let at = heads[id]; at !== -1; at = next[at]) entries.push(at);
    for (let i = entries.length - 1; i >= 0; i--) {
      const at = entries[i], edge = at >>> 1, forward = !(at & 1);
      yield { segment: segment(edge), forward, to: forward ? end[edge] : start[edge] };
    }
  }
  return { nearby, surfaceAt, coordinate, segment, links, edgeCount };
}

module.exports = { roadIndex: () => index ||= build() };
