((root) => {
  'use strict';

  const turn = Math.PI * 2;
  const baseAngles = Array.from({ length: 144 }, (_, index) => index * turn / 144);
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
      if (!gaps.length) return [[x, y, dx, dy, surface]];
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

  function lowerAngle(angles, target) {
    let first = 0, end = angles.length;
    while (first < end) {
      const middle = (first + end) >>> 1;
      if (angles[middle] < target) first = middle + 1;
      else end = middle;
    }
    return first;
  }

  function castRays({ x, y, angle = 0, range, beamRange = range, beamCos = 0.82, cone = Math.PI, close = 0 }, edges, collect) {
    const maxRange = Math.max(range, beamRange);
    const angles = baseAngles.slice();
    const corners = new Map();
    const limit = (maxRange + 0.2) ** 2;
    function corner(px, py) {
      const distance = (px - x) ** 2 + (py - y) ** 2;
      if (distance > limit) return;
      corners.set(`${px.toFixed(3)},${py.toFixed(3)}`, { px, py, distance });
    }
    let endX, endY;
    for (const edge of edges) {
      const [ax, ay, dx, dy] = edge;
      // Consecutive walls usually share a vertex. Keep the rounded key for
      // non-adjacent walls and for corners reconstructed with rounding error.
      if (ax !== endX || ay !== endY) corner(ax, ay);
      endX = ax + dx;
      endY = ay + dy;
      corner(endX, endY);
    }
    for (const { px, py } of [...corners.values()].sort((a, b) => a.distance - b.distance).slice(0, 160)) {
      const corner = Math.atan2(py - y, px - x);
      angles.push(wrap(corner - 0.00015), wrap(corner + 0.00015));
    }
    for (const boundary of [cone, beamRange > range ? Math.acos(beamCos) : Math.PI]) {
      if (boundary === Math.PI) continue;
      for (const sign of [-1, 1]) {
        angles.push(wrap(angle + boundary * sign - 0.0002), wrap(angle + boundary * sign + 0.0002));
      }
    }
    const minCos = Math.cos(cone);
    angles.sort((a, b) => a - b);
    const cosines = angles.map((heading) => Math.cos(heading));
    const sines = angles.map((heading) => Math.sin(heading));
    const reaches = cone === Math.PI && maxRange === range ? new Array(angles.length).fill(range) : angles.map((heading) => {
      const facing = Math.cos(heading - angle) + 1e-9;
      return facing < minCos ? close : facing >= beamCos ? maxRange : range;
    });
    const blockers = collect ? new Array(angles.length) : null;

    function cast(first, last, rx, ry, sx, sy, blocker) {
      const epsilon = 1e-9;
      const distance = rx * sy - ry * sx;
      for (let i = lowerAngle(angles, first - epsilon); i < angles.length && angles[i] <= last + epsilon; i++) {
        const dx = cosines[i], dy = sines[i];
        const cross = dx * sy - dy * sx;
        if (Math.abs(cross) < epsilon) continue;
        const along = distance / cross;
        if (along < 0.01 || along >= reaches[i]) continue;
        const edge = (rx * dy - ry * dx) / cross;
        if (edge < 0 || edge > 1) continue;
        reaches[i] = along;
        if (blockers) blockers[i] = blocker;
      }
    }

    // A segment can only intersect rays within the shorter arc between its endpoints.
    // Check these rays in the original segment order so equal hits still pick the same surface.
    for (const segment of edges) {
      const [ax, ay, sx, sy, surface] = segment;
      const rx = ax - x, ry = ay - y;
      const start = wrap(Math.atan2(ry, rx)), end = wrap(Math.atan2(ry + sy, rx + sx));
      const first = Math.min(start, end), last = Math.max(start, end);
      const blocker = surface === true ? segment : surface;
      if (last - first <= Math.PI) cast(first, last, rx, ry, sx, sy, blocker);
      else {
        cast(0, first, rx, ry, sx, sy, blocker);
        cast(last, turn, rx, ry, sx, sy, blocker);
      }
    }
    const polygon = reaches.map((reach, index) => [x + cosines[index] * reach, y + sines[index] * reach]);
    return { polygon, headings: angles, blockers };
  }

  function trace(sight, edges, hits) {
    const { polygon, headings, blockers } = castRays(sight, edges, hits);
    if (hits) for (let i = 0; i < headings.length; i++) hits.push([headings[i], blockers[i]]);
    return polygon;
  }

  function visibleSurfaces(headings, blockers) {
    const surfaces = new Map();
    const split = (i) => {
      const left = i ? headings[i - 1] : headings[headings.length - 1] - turn;
      const right = i < headings.length ? headings[i] : headings[0] + turn;
      return (left + right) / 2;
    };
    for (let start = 0; start < headings.length;) {
      const surface = blockers[start];
      let end = start + 1;
      while (end < headings.length && blockers[end] === surface) end++;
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
    let last, polygon, surfaces, headings, blockers, feather;

    function update(sight, time, revision, getWalls) {
      if (!last || revision !== last.revision ||
          Math.hypot(sight.x - last.x, sight.y - last.y) > 0.13 && time - last.time >= 24 ||
          Math.cos((sight.angle || 0) - (last.angle || 0)) < 0.999 && time - last.time >= 24 ||
          sight.range !== last.range || sight.beamRange !== last.beamRange || sight.beamCos !== last.beamCos || sight.cone !== last.cone) {
        last = { ...sight, time, revision };
        ({ polygon, headings, blockers } = castRays(sight, getWalls(), true));
        surfaces = feather = null;
      }
    }

    function contains(point) {
      if (!last) return true;
      const x = point.x - last.x, y = point.y - last.y;
      if (x * x + y * y < 0.0004) return true;
      const after = lowerAngle(headings, wrap(Math.atan2(y, x)));
      const a = polygon[(after + polygon.length - 1) % polygon.length], b = polygon[after % polygon.length];
      const ax = a[0] - last.x, ay = a[1] - last.y;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const det = x * dy - y * dx;
      return Math.abs(det) > 1e-9 && (ax * dy - ay * dx) / det >= 1;
    }

    function shade(ctx, box) {
      if (!last) return;
      // The 3D view only calls contains(). Keep enough information to switch
      // to 2D on the same frame without asking the world for geometry again.
      if (!surfaces) {
        surfaces = visibleSurfaces(headings, blockers);
        blockers = null;
        feather = polygon.map(([x, y], index) => [x + Math.cos(headings[index]) * 1.2, y + Math.sin(headings[index]) * 1.2]);
      }
      ctx.save();
      function tint(outline, color) {
        ctx.beginPath();
        ctx.rect(box.left, box.top, box.right - box.left, box.bottom - box.top);
        ctx.moveTo(...outline[0]);
        for (let index = 1; index < outline.length; index++) ctx.lineTo(...outline[index]);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill('evenodd');
      }
      tint(polygon, '#192d3a29');
      tint(feather, '#192d3a32');
      ctx.restore();
      // Restore the visible face of the first solid surface along each ray.
      const radius = Math.max(last.range, last.beamRange || 0) + 0.2;
      for (const [surface, spans] of surfaces) {
        const wall = Array.isArray(surface);
        if (wall) {
          const [x, y, dx, dy] = surface;
          if (Math.max(x, x + dx) < box.left - 0.2 || Math.min(x, x + dx) > box.right + 0.2 ||
              Math.max(y, y + dy) < box.top - 0.2 || Math.min(y, y + dy) > box.bottom + 0.2) continue;
        }
        ctx.save();
        ctx.beginPath();
        for (const [from, to] of spans) {
          ctx.moveTo(last.x, last.y);
          ctx.arc(last.x, last.y, radius, from, to);
          ctx.closePath();
        }
        ctx.clip();
        if (wall) paintWall(ctx, surface);
        else surface.paint(ctx);
        ctx.restore();
      }
      for (const surface of surfaces.keys()) surface.label?.(ctx);
    }
    function paint(ctx, box, sight, time, revision, getWalls) {
      update(sight, time, revision, getWalls);
      shade(ctx, box);
    }
    return { update, contains, shade, paint };
  }

  const api = { create, rectangle, walls, trace };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WorldSight = api;
})(typeof window === 'object' ? window : globalThis);
