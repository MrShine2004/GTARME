((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SurfaceWeather = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  const step = 8;
  const cap = (x) => Math.max(0, Math.min(1, x));
  const random = (x, y, salt) => {
    const value = Math.imul(x ^ salt, 1597334677) ^ Math.imul(y + salt, 3812015801);
    return (Math.imul(value ^ (value >>> 16), 2246822507) >>> 0) / 4294967296;
  };

  function elevationAt(data, bounds, x, y) {
    if (!data || x < bounds.left || y < bounds.top || x > bounds.left + bounds.width || y > bounds.top + bounds.height) return null;
    const col = (x - bounds.left) / bounds.width * (data.columns - 1);
    const row = (y - bounds.top) / bounds.height * (data.rows - 1);
    const ix = Math.min(data.columns - 2, Math.floor(col)), iy = Math.min(data.rows - 2, Math.floor(row));
    const t = col - ix, s = row - iy, i = iy * data.columns + ix;
    const values = data.heights;
    return (values[i] * (1 - t) + values[i + 1] * t) * (1 - s) +
      (values[i + data.columns] * (1 - t) + values[i + data.columns + 1] * t) * s;
  }

  function create({ ground, clear, sheltered, elevation }) {
    const patches = new Map(), regions = new Map();
    let current = { wet: 0, snow: 0, ice: 0, melt: 0 };

    function update(dt, x, y, weather) {
      const key = `${Math.floor(x / 8500)}:${Math.floor(y / 8500)}`;
      if (!Number.isFinite(weather.temperature)) return;
      if (!regions.has(key)) {
        if (regions.size >= 24) regions.delete(regions.keys().next().value);
        regions.set(key, { wet: weather.wet || 0, snow: weather.snow || 0, ice: weather.ice || 0, melt: 0 });
      }
      current = regions.get(key);
      const { temperature } = weather;
      const melting = temperature > 0.5 && current.snow > 0.05;
      const targetSnow = (weather.snow || 0) * (melting ? Math.max(0.16, 1 - temperature / 12) : 1);
      const targetMelt = melting ? cap(current.snow * (0.45 + temperature * 0.11)) : 0;
      const target = { snow: targetSnow, melt: targetMelt,
        wet: cap((weather.wet || 0) + targetMelt * 0.7),
        ice: cap((weather.ice || 0) + (temperature < -0.8 ? current.wet * 0.29 : 0)) };
      for (const kind in target) {
        const period = kind === 'snow' ? (melting ? 40 : 26) : kind === 'wet' && target.wet < current.wet ? 42 : 12;
        current[kind] += (target[kind] - current[kind]) * (1 - Math.exp(-dt / period));
      }
    }

    function get(i, j) {
      const key = `${i}:${j}`;
      if (patches.has(key)) return patches.get(key);
      const x = (i + 0.5) * step + (random(i, j, 10) - 0.5) * 3;
      const y = (j + 0.5) * step + (random(i, j, 11) - 0.5) * 3;
      const r = random(i, j, 13), aspect = 0.58 + random(i, j, 14) * 0.38;
      const material = ground(x, y);
      const paved = material === 'asphalt' || material === 'stone';
      let radius = paved ? 3.7 + r * 1.8 : 4.9 + r * 2.7;
      for (; radius > 0.75; radius *= 0.62) {
        if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]
          .every(([dx, dy]) => clear(x + dx * radius, y + dy * radius))) break;
      }
      const h = elevation(x, y);
      const edges = [[-100, 0], [100, 0], [0, -100], [0, 100]].map(([dx, dy]) => elevation(x + dx, y + dy));
      const relief = h == null || edges.some((e) => e == null) ? 0.54 :
        cap(0.66 + (edges.reduce((a, b) => a + b, 0) / 4 - h) * 0.24 - (Math.max(...edges) - Math.min(...edges)) * 0.035);
      const lee = sheltered(x, y);
      const point = { x, y, radius, aspect, r, relief, lee, paved };
      if (patches.size >= 6000) patches.delete(patches.keys().next().value);
      patches.set(key, point);
      return point;
    }

    function layers(p) {
      const { r, relief, paved, lee } = p;
      return {
        damp: cap(current.wet * (0.42 + relief * 0.54 + r * 0.15)),
        puddle: cap(current.wet * (0.42 + relief * 0.76) - (0.46 + r * 0.22)),
        cover: cap(current.snow * (paved ? 0.52 : 1.16) + current.snow * lee * 0.35 - r * 0.31),
        drift: cap(current.snow * lee * 1.35 - (paved ? 0.73 : 0.38)),
        ice: cap(current.ice * (0.48 + relief * 0.65) - r * 0.23),
        slush: cap(current.melt * (paved ? 1 : 0.67) + current.melt * relief * 0.37 - r * 0.19),
      };
    }

    function at(x, y) {
      if (current.wet + current.snow + current.ice + current.melt < 0.015) return { wet: 0, snow: 0, ice: 0, slush: 0 };
      const result = { wet: current.wet * 0.36, snow: 0, ice: current.ice * 0.25, slush: 0 };
      const ix = Math.floor(x / step), iy = Math.floor(y / step);
      for (let i = ix - 1; i <= ix + 1; i++) for (let j = iy - 1; j <= iy + 1; j++) {
        const p = get(i, j);
        const reach = Math.hypot(x - p.x, (y - p.y) / p.aspect) / p.radius;
        if (reach > 1 || p.radius <= 0.75) continue;
        const state = layers(p);
        result.wet = Math.max(result.wet, state.damp, reach < 0.69 ? cap(state.puddle * 2.3 + state.damp) : 0);
        result.snow = Math.max(result.snow, state.cover, reach < 0.53 ? cap(state.drift + state.cover) : 0);
        if (reach < 0.83) result.ice = Math.max(result.ice, state.ice);
        if (reach < 0.8) result.slush = Math.max(result.slush, state.slush);
      }
      return result;
    }

    function paint(ctx, box) {
      if (current.wet + current.snow + current.ice + current.melt < 0.015) return;
      const shapes = [
        ['damp', 1, '#273b3c', 0.55], ['cover', 1, '#e5edef', 0.94],
        ['puddle', 0.69, '#466675', 1], ['slush', 0.8, '#afb7b7', 0.78],
        ['ice', 0.83, '#9dd9eb', 0.67], ['drift', 0.53, '#f1f7fb', 1],
      ];
      ctx.save();
      for (let i = Math.floor((box.left - step) / step); i <= Math.floor((box.right + step) / step); i++) {
        for (let j = Math.floor((box.top - step) / step); j <= Math.floor((box.bottom + step) / step); j++) {
          const p = get(i, j);
          if (p.radius <= 0.75) continue;
          const state = layers(p);
          for (const [kind, size, color, strength] of shapes) {
            if (state[kind] < 0.055) continue;
            ctx.globalAlpha = cap(state[kind] * strength);
            ctx.fillStyle = color;
            const radius = size * p.radius;
            ctx.beginPath();
            for (let angle = 0; angle < 12; angle++) {
              const scale = 0.78 + 0.22 * random(i, j, 36 + angle);
              const t = angle * Math.PI / 6;
              const x = p.x + Math.cos(t) * radius * scale, y = p.y + Math.sin(t) * radius * scale * p.aspect;
              if (angle) ctx.lineTo(x, y);
              else ctx.moveTo(x, y);
            }
            ctx.closePath();
            ctx.fill();
            if (kind === 'puddle' || kind === 'ice' || kind === 'drift') {
              ctx.strokeStyle = kind === 'drift' ? '#f8fcff' : '#c6e1e9';
              ctx.lineWidth = 0.13;
              ctx.beginPath();
              ctx.moveTo(p.x - radius * 0.55, p.y - radius * 0.05);
              ctx.lineTo(p.x + radius * 0.26, p.y - radius * 0.17);
              ctx.stroke();
            }
          }
        }
      }
      ctx.restore();
    }
    return { update, at, paint, invalidate: () => patches.clear() };
  }
  return { create, elevationAt };
});
