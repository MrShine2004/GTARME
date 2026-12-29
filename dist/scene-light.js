// World axes are east and south. Height, camera lift and solar altitude are independent.
((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SceneLight = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  function sunlight(sun, direct, metres) {
    if (!(sun?.altitude > 0 && direct > 0.025)) return null;
    const length = Math.min(2.6, 1 / Math.tan(sun.altitude * Math.PI / 180)) / metres;
    return { x: -sun.east * length, y: sun.north * length, length,
      azimuth: Math.atan2(sun.north,-sun.east), strength: direct };
  }

  // Include off-screen casters only on the sunward side of the viewport.
  function extend(box, dx, dy) {
    return { left: box.left - Math.max(0, dx), right: box.right - Math.min(0, dx),
      top: box.top - Math.max(0, dy), bottom: box.bottom - Math.min(0, dy) };
  }

  // Prepare outward normals once per immutable footprint. OSM orientation
  // varies, and the walls facing a courtyard have the opposite winding.
  function edges(rings) {
    const result = [];
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      let area = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
      }
      if (!area) continue;
      const forward = (area > 0) === (r === 0);
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [x, y] = ring[forward ? j : i], [u, v] = ring[forward ? i : j];
        const dx = u - x, dy = v - y, length = Math.hypot(dx, dy);
        if (length > 0.001) result.push({ x, y, u, v, dx, dy, length, nx: dy/length, ny: -dx/length });
      }
    }
    return result;
  }

  // Only edges facing away from the sun sweep ground outside the footprint.
  // All quads wind the same way, so overlapping shadows can share one fill.
  function cast(path, sides, dx, dy) {
    for (const edge of sides) {
      if (edge.nx * dx + edge.ny * dy <= 0) continue;
      const { x, y, u, v } = edge;
      path.moveTo(x, y);
      path.lineTo(u, v);
      path.lineTo(u + dx, v + dy);
      path.lineTo(x + dx, y + dy);
      path.closePath();
    }
  }

  // Project the bounds in camera axes before drawing. The world-space box of
  // a diagonal survey can contain more than twice as much city as the screen.
  function viewport(pose, halfWidth, halfHeight) {
    const c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
    const ac = Math.abs(c), as = Math.abs(s);
    return (b, lift, sunX = 0, sunY = 0) => {
      const x = (b.left + b.right) / 2 - pose.x, y = (b.top + b.bottom) / 2 - pose.y;
      const w = (b.right - b.left) / 2, h = (b.bottom - b.top) / 2;
      const u = x*c - y*s, v = x*s + y*c;
      const du = sunX*c - sunY*s, dv = sunX*s + sunY*c;
      const right = halfWidth + w*ac + h*as, bottom = halfHeight + w*as + h*ac;
      return u + Math.min(0, du) <= right && u + Math.max(0, du) >= -right &&
        v + Math.min(-lift, dv) <= bottom && v + Math.max(0, dv) >= -bottom;
    };
  }

  // Screen-up extrusion expressed in world coordinates. At street scale each
  // facade uses a local 0..1 coordinate system, including its window panes.
  function facade(ctx, e, liftX, liftY, pixels, height, sun, direct, detail, powered, seed) {
    const incidence = e.nx * sun.east - e.ny * sun.north;
    const light = Math.max(0, incidence) * direct;
    ctx.fillStyle = light > 0.72 ? '#d4be9a' : light > 0.4 ? '#c0ad91' :
      light > 0.12 ? '#ac9f8b' : '#827f79';
    if (!detail || pixels < 7) {
      ctx.beginPath();
      ctx.moveTo(e.x, e.y); ctx.lineTo(e.u, e.v);
      ctx.lineTo(e.u+liftX, e.v+liftY); ctx.lineTo(e.x+liftX, e.y+liftY);
      ctx.closePath(); ctx.fill();
      return;
    }
    ctx.save();
    ctx.transform(e.dx, e.dy, -liftX, -liftY, e.x + liftX, e.y + liftY);
    ctx.fillRect(0, 0, 1, 1);
    const rows = Math.min(18, Math.max(1, Math.round(height / 3.1)));
    const columns = Math.min(24, Math.max(1, Math.round(e.length / 3.45)));
    ctx.fillStyle = '#18243252';
    ctx.fillRect(0, 0, 1, 0.19/rows);
    ctx.fillRect(0, 1-0.14/rows, 1, 0.14/rows);
    const lit = powered && sun.night > 0.22;
    for (let pass = 0; pass <= Number(lit); pass++) {
      ctx.beginPath();
      for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
        if (lit && (Math.abs((seed+i*17+j*11)%7) < 2) !== Boolean(pass)) continue;
        ctx.rect((i+0.29)/columns, (j+0.25)/rows, 0.42/columns, 0.48/rows);
      }
      ctx.fillStyle = pass ? '#ffd999' : light > 0.3 ? '#49606b' : '#37454e';
      ctx.fill();
    }
    if (pixels / rows > 13) {
      ctx.beginPath();
      for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++)
        ctx.rect((i+0.25)/columns, (j+0.73)/rows, 0.5/columns, 0.06/rows);
      ctx.fillStyle = '#f8ecd1ad';
      ctx.fill();
    }
    ctx.restore();
  }

  // Vehicle body and cabin projected onto the ground. Rotation of the car
  // changes its silhouette, never the sun's world-space direction.
  function vehicle(ctx, angle, length, width, height, light) {
    if (!light) return;
    const c = Math.cos(angle), s = Math.sin(angle);
    const dx = (light.x*c + light.y*s)*height, dy = (light.y*c - light.x*s)*height;
    const l = length/2, w = width/2;
    ctx.save();
    ctx.rotate(angle);
    ctx.globalAlpha *= light.strength*0.36;
    ctx.fillStyle = '#101e30';
    ctx.beginPath();
    ctx.rect(-l + dx*0.54, -w + dy*0.54, length, width);
    ctx.rect(-l*0.66 + dx, -w*0.86 + dy, length*0.59, width*0.86);
    ctx.fill();
    ctx.restore();
  }

  return { sunlight, extend, edges, cast, viewport, facade, vehicle };
});
