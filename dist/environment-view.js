((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EnvironmentView = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const radianceGlow = (radiance) => Math.min(1, Math.log1p(Math.max(0, radiance || 0)) / Math.log(71));
  const urbanAmbient = (radiance) => 0.63 * radianceGlow(Math.max(0, (radiance || 0) - 0.18)) ** 2.3;

  function vehicleTilt(slope, angle) {
    if (!slope) return { pitch: 0, roll: 0 };
    const cos = Math.cos(angle), sin = Math.sin(angle);
    return { pitch: Math.atan(slope.x * cos + slope.y * sin), roll: Math.atan(-slope.x * sin + slope.y * cos) };
  }

  function landform(height, x, y, metersPerUnit = 1) {
    const radius = 130 / metersPerUnit;
    const center = height(x, y), west = height(x - radius, y), east = height(x + radius, y);
    const north = height(x, y - radius), south = height(x, y + radius);
    if ([center, west, east, north, south].some(z => !Number.isFinite(z))) return null;
    return {
      shade: ((east - west) + (south - north)) / (260 * Math.SQRT2),
      eastProfile: center - (east + west) / 2,
      northProfile: center - (north + south) / 2,
    };
  }

  function contours(height, bounds, step) {
    const lines = [];
    const columns = Math.ceil((bounds.right - bounds.left) / step), rows = Math.ceil((bounds.bottom - bounds.top) / step);
    const coords = Array.from({ length: rows + 1 }, (_, y) => Array.from({ length: columns + 1 }, (_, x) => {
      const px = bounds.left + x * step, py = bounds.top + y * step;
      return [px, py, height(px, py)];
    }));
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
      const nodes = [coords[y][x], coords[y][x + 1], coords[y + 1][x + 1], coords[y + 1][x]];
      const heights = nodes.map((node) => node[2]);
      if (heights.some((z) => z === null)) continue;
      const first = Math.floor(Math.min(...heights) / 10) * 10 + 10;
      const last = Math.max(...heights);
      for (let level = first; level <= last; level += 10) {
        const crossings = [];
        for (let i = 0; i < 4; i++) {
          const a = nodes[i], b = nodes[(i + 1) % 4];
          if ((a[2] < level) === (b[2] < level)) continue;
          const t = (level - a[2]) / (b[2] - a[2]);
          crossings.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
        if (crossings.length === 4 && (heights.reduce((sum, z) => sum + z, 0) / 4 < level) === (heights[0] < level)) {
          crossings.unshift(crossings.pop());
        }
        for (let i = 0; i + 1 < crossings.length; i += 2) lines.push({ level, from: crossings[i], to: crossings[i + 1] });
      }
    }
    return lines;
  }

  // Raster patches are tied to world coordinates and rebuilt only after crossing their padded bounds.
  function patch(makeCanvas, spacing, colorAt) {
    let previous;
    function prepare(box, key) {
      const span = Math.max(box.right - box.left, box.bottom - box.top);
      const step = spacing * Math.max(1, Math.ceil(span / (96 * spacing)));
      if (previous?.key === key && previous.step === step && box.left >= previous.left && box.top >= previous.top &&
          box.right <= previous.right && box.bottom <= previous.bottom) return previous;
      const left = Math.floor(box.left / step - 3) * step, top = Math.floor(box.top / step - 3) * step;
      const columns = Math.ceil((box.right - left) / step) + 3, rows = Math.ceil((box.bottom - top) / step) + 3;
      const canvas = previous?.canvas || makeCanvas();
      canvas.width = columns;
      canvas.height = rows;
      const context = canvas.getContext('2d');
      const pixels = context.createImageData(columns, rows);
      for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
        const color = colorAt(left + (column + 0.5) * step, top + (row + 0.5) * step, key);
        if (color) pixels.data.set(color, (row * columns + column) * 4);
      }
      context.putImageData(pixels, 0, 0);
      previous = { canvas, key, step, left, top, right: left + columns * step, bottom: top + rows * step };
      return previous;
    }

    return (ctx, box, opacity, key) => {
      if (opacity < 0.01) return;
      const { canvas, left, top, right, bottom } = prepare(box, key);
      ctx.save();
      ctx.globalAlpha *= clamp(opacity, 0, 1);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(canvas, left, top, right - left, bottom - top);
      ctx.restore();
    };
  }

  function create({ grade, height, radiance, metersPerUnit = 1, canvas = () => document.createElement('canvas') }) {
    let sunDirection;
    let contourPatch;
    const relief = patch(canvas, 150 / metersPerUnit, (x, y) => {
      const slope = grade(x, y);
      const shade = -(slope.x * sunDirection.x + slope.y * sunDirection.y);
      if (Math.abs(shade) < 0.001) return null;
      const alpha = Math.min(120, Math.abs(shade) * 560);
      return shade > 0 ? [238, 215, 164, alpha] : [15, 27, 44, alpha];
    });
    const form = patch(canvas, 65 / metersPerUnit, (x, y) => {
      const sample = landform(height, x, y, metersPerUnit);
      if (!sample) return null;
      const profile = (sample.eastProfile + sample.northProfile) / 2;
      const contrast = sample.shade * 420 + clamp(profile * 9, -72, 72);
      if (Math.abs(contrast) < 3) return null;
      return contrast > 0 ? [245, 231, 206, Math.min(115, contrast)] :
        [25, 38, 57, Math.min(145, -contrast)];
    });
    // Hillshade from local DEM normals, sampled independently of provider imagery.
    // Quantise the sun so that the cached patch remains valid between frames.
    const normals = patch(canvas, 36 / metersPerUnit, (x, y, key) => {
      const r = 28/metersPerUnit;
      const west=height(x-r,y), east=height(x+r,y), north=height(x,y-r), south=height(x,y+r);
      if ([west,east,north,south].some(h=>h==null)) return null;
      const bearing=key*Math.PI/12;
      const dx=(east-west)/56, dy=(south-north)/56;
      const incidence=(dx*Math.cos(bearing)+dy*Math.sin(bearing))/Math.hypot(dx,dy,1);
      const alpha=Math.min(92,Math.abs(incidence)*530);
      if (alpha<2) return null;
      return incidence>0 ? [18,31,53,alpha] : [255,238,202,alpha*0.68];
    });
    const sky = patch(canvas, 600 / metersPerUnit, (x, y) => {
      const spread = 850 / metersPerUnit;
      const local = urbanAmbient(radiance(x, y));
      const surrounding = (urbanAmbient(radiance(x - spread, y)) + urbanAmbient(radiance(x + spread, y)) +
        urbanAmbient(radiance(x, y - spread)) + urbanAmbient(radiance(x, y + spread))) / 4;
      const glow = local * 0.72 + surrounding * 0.28;
      return glow > 0.002 ? [0, 0, 0, glow * 255] : null;
    });

    return {
      surfaceNormals(ctx, box, sun) {
        const direction = sun?.altitude > 3 ? Math.atan2(-sun.north,sun.east) : -Math.PI*0.75;
        normals(ctx,box,0.82,Math.round(direction*12/Math.PI));
      },
      form(ctx, box) { form(ctx, box, 0.83, 0); },
      relief(ctx, box, sun, opacity) {
        const horizontal = Math.cos(clamp(sun.altitude, 0, 90) * Math.PI / 180);
        const x = Math.round(sun.east * horizontal * 24), y = Math.round(-sun.north * horizontal * 24);
        sunDirection = { x: x / 24, y: y / 24 };
        relief(ctx, box, opacity, `${x}:${y}`);
      },
      contours(ctx, box, mapScale) {
        const span = Math.max(box.right - box.left, box.bottom - box.top);
        const step = 56 / metersPerUnit * Math.max(1, Math.ceil(span * metersPerUnit / (40 * 56)));
        if (!contourPatch || contourPatch.step !== step || box.left < contourPatch.left || box.top < contourPatch.top ||
            box.right > contourPatch.right || box.bottom > contourPatch.bottom) {
          const bounds = { left: Math.floor(box.left / step - 2) * step, top: Math.floor(box.top / step - 2) * step,
            right: Math.ceil(box.right / step + 2) * step, bottom: Math.ceil(box.bottom / step + 2) * step };
          const paths = [new Path2D(), new Path2D()];
          for (const { level, from, to } of contours(height, bounds, step)) {
            const path = paths[Number(level % 50 === 0)];
            path.moveTo(...from);
            path.lineTo(...to);
          }
          contourPatch = { ...bounds, step, paths };
        }
        ctx.save();
        ctx.lineWidth = mapScale ? 0.6 / mapScale : 0.33 / metersPerUnit;
        ctx.strokeStyle = 'rgba(232,209,165,0.29)';
        ctx.stroke(contourPatch.paths[0]);
        ctx.lineWidth = mapScale ? 1.15 / mapScale : 0.64 / metersPerUnit;
        ctx.strokeStyle = 'rgba(230,199,147,0.40)';
        ctx.stroke(contourPatch.paths[1]);
        ctx.restore();
      },
      lights(ctx, box, opacity) { sky(ctx, box, opacity, 0); },
    };
  }

  return { create, radianceGlow, urbanAmbient, contours, vehicleTilt, landform };
});
