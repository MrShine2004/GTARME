'use strict';

const { roadIndex } = require('./world-road-index.cjs');
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function createRoadRoutes(safe) {
  const index = roadIndex();
  function nearby({ left, top, right, bottom }) {
    return index.nearby({ left, top, right, bottom });
  }
  function clear(a, b) {
    const n = Math.max(1, Math.ceil(distance(a, b) / 3));
    for (let i = 0; i <= n; i++) {
      if (!safe({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n })) return false;
    }
    return true;
  }
  function allowed(segment, type) {
    const { kind, oneway } = segment.road;
    return segment.length >= 0.02 && segment.road.width >= (type === 'police' ? 4.1 : type === 'van' ? 3.3 : 2.6) &&
      (kind !== 'track' || !['van', 'police'].includes(type)) && !oneway && !kind.includes('_link');
  }
  function snaps(point, range, type, link) {
    const { x, y } = point;
    return [...nearby({ left: x - range, right: x + range, top: y - range, bottom: y + range })]
      .filter((segment) => allowed(segment, type)).map((segment) => {
        const t = Math.max(0, Math.min(1, ((x - segment.x) * segment.dx + (y - segment.y) * segment.dy) / segment.length ** 2));
        const snap = { x: segment.x + t * segment.dx, y: segment.y + t * segment.dy };
        return { snap, t, segment, gap: distance(snap, point) };
      }).filter((item) => item.gap <= range).sort((a, b) => a.gap - b.gap).slice(0, 12)
      .filter(({ snap }) => link ? clear(point, snap) : safe(snap)).slice(0, 3);
  }
  const checked = new Uint8Array(index.edgeCount);
  function usable(segment) {
    if (!checked[segment.id]) checked[segment.id] = clear(index.coordinate(segment.a), index.coordinate(segment.b)) ? 1 : 2;
    return checked[segment.id] === 1;
  }
  function path(from, to, { type, goalOnRoad = false, maxDistance = 10000 } = {}) {
    const starts = snaps(from, 18, type, true);
    const ends = snaps(to, goalOnRoad ? 120 : 22, type, !goalOnRoad);
    if (!starts.length || !ends.length) return null;
    const queue = new MinQueue();
    const g = new Map(), back = new Map(), finish = {};
    function add(toNode, cost, previous) {
      if (cost >= (g.get(toNode) ?? maxDistance)) return;
      g.set(toNode, cost);
      back.set(toNode, previous);
      queue.push({ node: toNode, cost, score: cost + (toNode === finish ? 0 : Math.max(0,
        distance(index.coordinate(toNode), to) - (goalOnRoad ? 120 : 0))) });
    }
    const goals = new Map();
    for (const entry of ends) {
      for (const node of [entry.segment.a, entry.segment.b]) {
        const point = index.coordinate(node);
        if (!clear(point, entry.snap)) continue;
        const cost = distance(point, entry.snap) + (goalOnRoad ? 0 : entry.gap);
        if (cost < (goals.get(node)?.cost ?? Infinity)) goals.set(node, { ...entry, cost });
      }
    }
    for (const start of starts) {
      for (const end of ends) if (end.segment.id === start.segment.id && clear(start.snap, end.snap)) {
        add(finish, start.gap + distance(start.snap, end.snap) + (goalOnRoad ? 0 : end.gap),
          { nodes: [from, start.snap, end.snap, ...(goalOnRoad ? [] : [to])] });
      }
      for (const node of [start.segment.a, start.segment.b]) {
        const point = index.coordinate(node);
        if (clear(start.snap, point)) add(node, start.gap + distance(start.snap, point), { nodes: [from, start.snap] });
      }
    }
    for (let inspected = 0; queue.items.length && inspected < 9500; inspected++) {
      const { node, cost } = queue.pop();
      if (g.get(node) !== cost) continue;
      if (node === finish) {
        const remaining = back.get(finish);
        const result = remaining.nodes.slice();
        for (let cursor = remaining.previous; cursor !== undefined; cursor = back.get(cursor).previous) result.unshift(...back.get(cursor).nodes);
        return result.map(({ x, y }) => ({ x, y })).filter((point, index, all) => !index || distance(point, all[index - 1]) > 0.2);
      }
      const goal = goals.get(node);
      const point = index.coordinate(node);
      if (goal) add(finish, cost + goal.cost, { previous: node, nodes: [point, goal.snap, ...(goalOnRoad ? [] : [to])] });
      for (const { to, segment } of index.links(node)) {
        if (allowed(segment, type) && usable(segment)) add(to, cost + segment.length, { previous: node, nodes: [point] });
      }
    }
    return null;
  }
  function roadPoint(point, type) {
    return snaps(point, 60, type, false)[0]?.snap;
  }
  return { nearby, path, roadPoint, connections: (segment, forward) => index.links(forward ? segment.b : segment.a) };
}

class MinQueue {
  items = [];
  push(item) {
    let i = this.items.length;
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (this.items[parent].score <= item.score) break;
      this.items[i] = this.items[parent];
      i = parent;
    }
    this.items[i] = item;
  }
  pop() {
    const result = this.items[0], last = this.items.pop();
    if (!this.items.length) return result;
    let i = 0;
    while (i * 2 + 1 < this.items.length) {
      let child = i * 2 + 1;
      if (this.items[child + 1]?.score < this.items[child].score) child++;
      if (last.score <= this.items[child].score) break;
      this.items[i] = this.items[child];
      i = child;
    }
    this.items[i] = last;
    return result;
  }
}

module.exports = { createRoadRoutes, distance };
