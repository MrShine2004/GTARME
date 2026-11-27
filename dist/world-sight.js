((root) => {
  'use strict';

  const turn = Math.PI * 2;
  const beamAngle = Math.acos(0.82);
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const wrap = (angle) => (angle % turn + turn) % turn;

  function rectangle(x, y, halfWidth, halfHeight, angle = 0) {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    return [[-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, halfHeight], [-halfWidth, halfHeight]]
      .map(([dx, dy]) => [x + dx * cos - dy * sin, y + dx * sin + dy * cos]);
  }

  function walls(rings, openings = [], surface = true) {
    const edges = [];
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [x, y] = ring[j], [endX, endY] = ring[i];
        const dx = endX - x, dy = endY - y;
        const length = Math.hypot(dx, dy);
        if (length < 0.001) continue;
        edges.push({ x, y, dx, dy, length, gaps: [] });
      }
    }
    for (const opening of openings) {
      let nearest, offset, bestGap = 0.72;
      for (const edge of edges) {
        const { x, y, dx, dy, length } = edge;
        if (Math.abs((dx * opening.tx + dy * opening.ty) / length) < 0.90) continue;
        const along = ((opening.x - x) * dx + (opening.y - y) * dy) / length;
        const t = clamp(along / length, 0, 1);
        const distance = Math.hypot(opening.x - x - dx * t, opening.y - y - dy * t);
        if (distance >= bestGap) continue;
        nearest = edge;
        offset = along;
        bestGap = distance;
      }
      nearest?.gaps.push([offset - opening.half, offset + opening.half]);
    }
    return edges.flatMap(({ x, y, dx, dy, length, gaps }) => {
      const pieces = [];
      let from = 0;
      for (const [start, end] of [...gaps, [length, length]].sort((a, b) => a[0] - b[0])) {
        const to = clamp(start / length, 0, 1);
        if (to > from) pieces.push([x + dx * from, y + dy * from, dx * (to - from), dy * (to - from), surface]);
        from = Math.max(from, clamp(end / length, 0, 1));
      }
      return pieces;
    });
  }

  function trace({ x, y, angle = 0, range, beamRange = range, cone = Math.PI, close = 0 }, edges, hits) {
    const maxRange = Math.max(range, beamRange);
    const angles = Array.from({ length: 144 }, (_, index) => index * turn / 144);
    const corners = new Map();
    for (const edge of edges) {
      const [ax, ay, dx, dy] = edge;
      for (const [px, py] of [[ax, ay], [ax + dx, ay + dy]]) {
        const distance = (px - x) ** 2 + (py - y) ** 2;
        if (distance > (maxRange + 0.2) ** 2) continue;
        corners.set(`${px.toFixed(3)},${py.toFixed(3)}`, { px, py, distance });
      }
    }
    for (const { px, py } of [...corners.values()].sort((a, b) => a.distance - b.distance).slice(0, 160)) {
      const corner = Math.atan2(py - y, px - x);
      angles.push(wrap(corner - 0.00015), wrap(corner + 0.00015));
    }
    for (const boundary of [cone, beamRange > range ? beamAngle : Math.PI]) {
      if (boundary === Math.PI) continue;
      for (const sign of [-1, 1]) {
        angles.push(wrap(angle + boundary * sign - 0.0002), wrap(angle + boundary * sign + 0.0002));
      }
    }
    const minCos = Math.cos(cone);
    return angles.sort((a, b) => a - b).map((heading) => {
      const dx = Math.cos(heading), dy = Math.sin(heading);
      const facing = Math.cos(heading - angle) + 1e-9;
      let reach = facing < minCos ? close : facing >= 0.82 ? maxRange : range;
      let blocker;
      for (const segment of edges) {
        const [ax, ay, sx, sy] = segment;
        const cross = dx * sy - dy * sx;
        if (Math.abs(cross) < 1e-9) continue;
        const rx = ax - x, ry = ay - y;
        const along = (rx * sy - ry * sx) / cross;
        if (along < 0.01 || along >= reach) continue;
        const edge = (rx * dy - ry * dx) / cross;
        if (edge >= 0 && edge <= 1) {
          reach = along;
          blocker = segment[4] === true ? segment : segment[4];
        }
      }
      if (hits) hits.push([heading, blocker]);
      return [x + dx * reach, y + dy * reach];
    });
  }

  function visibleSurfaces(hits) {
    const surfaces = new Map();
    const split = (i) => {
      const left = i ? hits[i - 1][0] : hits[hits.length - 1][0] - turn;
      const right = i < hits.length ? hits[i][0] : hits[0][0] + turn;
      return (left + right) / 2;
    };
    for (let start = 0; start < hits.length;) {
      const surface = hits[start][1];
      let end = start + 1;
      while (end < hits.length && hits[end][1] === surface) end++;
      if (surface) {
        if (!surfaces.has(surface)) surfaces.set(surface, []);
        surfaces.get(surface).push([split(start), split(end)]);
      }
      start = end;
    }
    return surfaces;
  }

  function paintWall(ctx, [x, y, dx, dy]) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y + dy);
    ctx.lineWidth = 0.34;
    ctx.strokeStyle = '#423a34';
    ctx.stroke();
    ctx.lineWidth = 0.14;
    ctx.strokeStyle = '#b2a087';
    ctx.stroke();
  }

  function create() {
    let last, polygon, surfaces;
    function paint(ctx, box, sight, time, revision, getWalls) {
      if (!last || revision !== last.revision ||
          Math.hypot(sight.x - last.x, sight.y - last.y) > 0.13 && time - last.time >= 24 ||
          Math.cos(sight.angle - last.angle) < 0.999 && time - last.time >= 24 ||
          sight.range !== last.range || sight.beamRange !== last.beamRange || sight.cone !== last.cone) {
        last = { ...sight, time, revision };
        const hits = [];
        polygon = trace(sight, getWalls(), hits);
        surfaces = visibleSurfaces(hits);
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(box.left, box.top, box.right - box.left, box.bottom - box.top);
      ctx.moveTo(...polygon[0]);
      for (const point of polygon.slice(1)) ctx.lineTo(...point);
      ctx.closePath();
      ctx.fillStyle = '#101a1ff7';
      ctx.fill('evenodd');
      ctx.restore();
      // Paint only the first surface struck by a ray. The original scene and actors stay masked behind it.
      const radius = Math.max(last.range, last.beamRange || 0) + 0.2;
      for (const [surface, spans] of surfaces) {
        ctx.save();
        ctx.beginPath();
        for (const [from, to] of spans) {
          ctx.moveTo(last.x, last.y);
          ctx.arc(last.x, last.y, radius, from, to);
          ctx.closePath();
        }
        ctx.clip();
        if (Array.isArray(surface)) paintWall(ctx, surface);
        else surface.paint(ctx);
        ctx.restore();
      }
      for (const surface of surfaces.keys()) surface.label?.(ctx);
    }
    return { paint };
  }

  const api = { create, rectangle, walls, trace };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WorldSight = api;
})(typeof window === 'object' ? window : globalThis);
