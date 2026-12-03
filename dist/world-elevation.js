((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WorldElevation = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  function grid(data, projection) {
    if (!data) return { sample: () => null };
    const { columns, rows, scale = 1 } = data;
    const { x: left, y: top } = projection.toWorld(data.west, data.north);
    const { x: right, y: bottom } = projection.toWorld(data.east, data.south);
    const dx = (right - left) / (columns - 1), dy = (bottom - top) / (rows - 1);
    const unpack = data.curve === 'sqrt' ? (value) => (value * scale) ** 2 : (value) => value * scale;
    let values = data.heights;
    function decode() {
      if (values) return;
      const bytes = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(data.encoded) :
        Uint8Array.from(atob(data.encoded), (character) => character.charCodeAt(0));
      let cursor = 0, previous = 0;
      const decoded = new Uint16Array(columns * rows);
      for (let i = 0; i < decoded.length; i++) {
        const delta = bytes[cursor++];
        previous = delta === 255 ? bytes[cursor++] | bytes[cursor++] << 8 : previous + delta - 127;
        decoded[i] = previous;
      }
      if (data.packing !== 'delta-u8' || cursor !== bytes.length) throw new Error('Unexpected geographic grid size');
      values = decoded;
    }

    function sample(x, y) {
      if (x < left || x > right || y < top || y > bottom) return null;
      decode();
      const col = (x - left) / dx, row = (y - top) / dy;
      const ix = Math.min(columns - 2, Math.floor(col)), iy = Math.min(rows - 2, Math.floor(row));
      const t = col - ix, s = row - iy, i = iy * columns + ix;
      return (unpack(values[i]) * (1 - t) + unpack(values[i + 1]) * t) * (1 - s) +
        (unpack(values[i + columns]) * (1 - t) + unpack(values[i + columns + 1]) * t) * s;
    }
    return { sample };
  }

  function grade(height, metersPerUnit) {
    const span = 160 / metersPerUnit;
    return (x, y) => {
      const west = height(x - span, y), east = height(x + span, y);
      const north = height(x, y - span), south = height(x, y + span);
      return {
        x: west === null || east === null ? 0 : (east - west) / 320,
        y: north === null || south === null ? 0 : (south - north) / 320,
      };
    };
  }

  function walkingFactor(slope, dx, dy) {
    const length = Math.hypot(dx, dy);
    if (!slope || !length) return 1;
    const uphill = (slope.x * dx + slope.y * dy) / length;
    return Math.max(0.73, Math.min(1.07, 1 - uphill * 1.8));
  }

  return { grid, grade, walkingFactor };
});
