((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EnvironmentView = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const radianceGlow = (radiance) => Math.min(1, Math.log1p(Math.max(0, radiance || 0)) / Math.log(71));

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

  function create({ grade, radiance, metersPerUnit = 1, canvas = () => document.createElement('canvas') }) {
    let sunDirection;
    const relief = patch(canvas, 150 / metersPerUnit, (x, y) => {
      const slope = grade(x, y);
      const shade = -(slope.x * sunDirection.x + slope.y * sunDirection.y);
      if (Math.abs(shade) < 0.001) return null;
      const alpha = Math.min(95, Math.abs(shade) * 275);
      return shade > 0 ? [238, 215, 164, alpha] : [15, 27, 44, alpha];
    });
    const lights = patch(canvas, 600 / metersPerUnit, (x, y) => {
      const glow = radianceGlow(radiance(x, y));
      return glow ? [174, 135, 99, 68 * glow] : null;
    });

    return {
      relief(ctx, box, sun, opacity) {
        const horizontal = Math.cos(clamp(sun.altitude, 0, 90) * Math.PI / 180);
        const x = Math.round(sun.east * horizontal * 24), y = Math.round(-sun.north * horizontal * 24);
        sunDirection = { x: x / 24, y: y / 24 };
        relief(ctx, box, opacity, `${x}:${y}`);
      },
      lights(ctx, box, opacity) { lights(ctx, box, opacity, 0); },
    };
  }

  return { create, radianceGlow };
});
