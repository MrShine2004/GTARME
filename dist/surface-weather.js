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

  const regionKey = (x, y) => `${Math.floor(x / 8500)}:${Math.floor(y / 8500)}`;

  function create({ ground, clear, sheltered, elevation, workBudgetMs = 0, clock = () => performance.now(),
    canvas = typeof document === 'undefined' ? null : () => document.createElement('canvas') }) {
    const patches = new Map(), regions = new Map(), terrainTiles = new Map();
    const unfinished = new Map();
    let current = { wet: 0, snow: 0, ice: 0, melt: 0, depth: 0 };

    function update(dt, x, y, weather) {
      const key = regionKey(x, y);
      if (!Number.isFinite(weather.temperature)) return;
      if (!regions.has(key)) {
        if (regions.size >= 24) regions.delete(regions.keys().next().value);
        regions.set(key, { wet: weather.wet || 0, snow: weather.snow || 0, ice: weather.ice || 0, melt: 0,
          depth: weather.snowDepth ?? (weather.snow || 0) * 0.06 });
      }
      current = regions.get(key);
      const { temperature } = weather;
      const melting = temperature > 0.5 && current.snow > 0.05;
      const targetSnow = (weather.snow || 0) * (melting ? Math.max(0.16, 1 - temperature / 12) : 1);
      const targetMelt = melting ? cap(current.snow * (0.45 + temperature * 0.11)) : 0;
      const target = { snow: targetSnow, melt: targetMelt,
        depth: (weather.snowDepth ?? (weather.snow || 0) * 0.06) * (melting ? Math.max(0.16, 1 - temperature / 12) : 1),
        wet: cap((weather.wet || 0) + targetMelt * 0.7),
        ice: cap((weather.ice || 0) + (temperature < -0.8 ? current.wet * 0.29 : 0)) };
      for (const kind in target) {
        const period = kind === 'snow' || kind === 'depth' ? (melting ? 40 : 26) : kind === 'wet' && target.wet < current.wet ? 42 : 12;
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

    function driftHeight(p, drift) {
      return Math.min(1.7, current.depth * (1 + drift * (2 + 2.5 * p.lee)));
    }
    const hasDrift = (p) => !p.paved && p.r <= 0.32;

    function snowHeightAt(x, y) {
      if (current.depth < 0.015 || !clear(x, y)) return 0;
      return at(x, y).snowDepth;
    }

    function at(x, y, material) {
      if (current.wet + current.snow + current.ice + current.melt < 0.015 && current.depth < 0.015) {
        return { wet: 0, snow: 0, ice: 0, slush: 0, snowDepth: 0 };
      }
      material ??= ground(x, y);
      const paved = material === 'asphalt' || material === 'stone';
      const depth = material === 'lakeIce' || current.depth < 0.015 ? 0 : current.depth;
      const result = { wet: current.wet * 0.36, snow: current.snow * (paved ? 0.15 : 0.37),
        ice: current.ice * 0.25, slush: 0, snowDepth: depth * (paved ? 0.22 : 0.84) };
      const ix = Math.floor(x / step), iy = Math.floor(y / step);
      for (let i = ix - 1; i <= ix + 1; i++) for (let j = iy - 1; j <= iy + 1; j++) {
        const p = get(i, j);
        const reach = Math.hypot(x - p.x, (y - p.y) / p.aspect) / p.radius;
        if (reach > 1 || p.radius <= 0.75) continue;
        const state = layers(p);
        result.wet = Math.max(result.wet, state.damp, reach < 0.69 ? cap(state.puddle * 2.3 + state.damp) : 0);
        result.snow = Math.max(result.snow, state.cover, reach < 0.53 ? cap(state.drift + state.cover) : 0);
        if (depth && !paved && hasDrift(p) && reach < 0.53 && state.drift > 0.055) {
          result.snowDepth = Math.max(result.snowDepth, driftHeight(p, state.drift) * (1 - 0.72 * (reach / 0.53) ** 2));
        }
        if (reach < 0.83) result.ice = Math.max(result.ice, state.ice);
        if (reach < 0.8) result.slush = Math.max(result.slush, state.slush);
      }
      return result;
    }

    const tileSize = 96;
    const pixels = 64;
    function texture(x, y) {
      const gx = Math.floor(x / 19), gy = Math.floor(y / 19);
      const tx = x / 19 - gx, ty = y / 19 - gy;
      const blend = (a, b, t) => a + (b - a) * t * t * (3 - 2 * t);
      return blend(blend(random(gx, gy, 31), random(gx + 1, gy, 31), tx),
        blend(random(gx, gy + 1, 31), random(gx + 1, gy + 1, 31), tx), ty);
    }

    function terrainTile(i, j, deadline) {
      const key = `${i}:${j}`;
      if (terrainTiles.has(key)) return terrainTiles.get(key);
      let tile = unfinished.get(key);
      if (!tile) {
        const snow = canvas(), wet = canvas();
        snow.width = snow.height = wet.width = wet.height = pixels;
        const snowCtx = snow.getContext('2d'), wetCtx = wet.getContext('2d');
        tile = { i, j, row: 0, snow, wet, snowCtx, wetCtx,
          snowImage: snowCtx.createImageData(pixels, pixels), wetImage: wetCtx.createImageData(pixels, pixels) };
        if (unfinished.size >= 8) unfinished.delete(unfinished.keys().next().value);
        unfinished.set(key, tile);
      }
      const { snowCtx, wetCtx, snowImage, wetImage } = tile;
      const snowData = snowImage.data, wetData = wetImage.data;
      while (tile.row < pixels) {
        const row = tile.row++;
        const y = (j + (row + 0.5) / pixels) * tileSize;
        for (let col = 0; col < pixels; col++) {
          const x = (i + (col + 0.5) / pixels) * tileSize;
          if (!clear(x, y)) continue;
          const material = ground(x, y), paved = material === 'asphalt' || material === 'stone';
          const t = texture(x, y), grain = random(i * pixels + col, j * pixels + row, 32);
          const pixel = (row * pixels + col) * 4, light = t * 14 + grain * 9;
          const shelter = sheltered(x, y);
          snowData[pixel] = 212 + light;
          snowData[pixel + 1] = 224 + light;
          snowData[pixel + 2] = 231 + light;
          snowData[pixel + 3] = paved ? 20 + t * 77 + shelter * 18 : 154 + t * 61 + shelter * 12;
          wetData[pixel] = 36 + light / 3;
          wetData[pixel + 1] = 53 + light / 3;
          wetData[pixel + 2] = 54 + light / 2;
          wetData[pixel + 3] = paved ? 114 + t * 47 : 65 + t * 58;
        }
        if (workBudgetMs && clock() >= deadline && tile.row < pixels) return null;
      }
      snowCtx.putImageData(snowImage, 0, 0);
      wetCtx.putImageData(wetImage, 0, 0);
      const ready = { i, j, snow: tile.snow, wet: tile.wet };
      unfinished.delete(key);
      if (terrainTiles.size >= 56) terrainTiles.delete(terrainTiles.keys().next().value);
      terrainTiles.set(key, ready);
      return ready;
    }

    function paint(ctx, box, coverIntensity = 1) {
      if (current.wet + current.snow + current.ice + current.melt < 0.015) return;
      const shapes = [
        ['damp', 1, '#273b3c', 0.55], ['cover', 1, '#e5edef', 0.94],
        ['puddle', 0.69, '#466675', 1], ['slush', 0.8, '#afb7b7', 0.78],
        ['ice', 0.83, '#9dd9eb', 0.67], ['drift', 0.53, '#f1f7fb', 1],
      ];
      ctx.save();
      if (canvas && coverIntensity > 0 && (current.snow > 0.025 || current.wet > 0.025)) {
        ctx.imageSmoothingEnabled = true;
        const left = Math.floor(box.left / tileSize), right = Math.floor(box.right / tileSize);
        const top = Math.floor(box.top / tileSize), bottom = Math.floor(box.bottom / tileSize);
        const deadline = workBudgetMs ? clock() + workBudgetMs : Infinity;
        for (let i = left; i <= right; i++) {
          for (let j = top; j <= bottom; j++) {
            const tile = terrainTiles.get(`${i}:${j}`) || (clock() < deadline ? terrainTile(i, j, deadline) : null);
            if (!tile) continue;
            for (const kind of ['wet', 'snow']) {
              if (current[kind] <= 0.025) continue;
              ctx.globalAlpha = coverIntensity * current[kind] ** (kind === 'snow' ? 0.84 : 1.15);
              ctx.drawImage(tile[kind], i * tileSize, j * tileSize, tileSize, tileSize);
            }
          }
        }
        // Build a small fringe before it enters the view, using the same frame budget.
        if (workBudgetMs && (right - left + 3) * (bottom - top + 3) < 56) {
          for (let i = left - 1; i <= right + 1 && clock() < deadline; i++) {
            for (let j = top - 1; j <= bottom + 1 && clock() < deadline; j++) {
              if (i < left || i > right || j < top || j > bottom) terrainTile(i, j, deadline);
            }
          }
        }
      }
      for (let i = Math.floor((box.left - step) / step); i <= Math.floor((box.right + step) / step); i++) {
        for (let j = Math.floor((box.top - step) / step); j <= Math.floor((box.bottom + step) / step); j++) {
          const p = get(i, j);
          if (p.radius <= 0.75) continue;
          if (p.x + p.radius < box.left || p.x - p.radius > box.right ||
              p.y + p.radius < box.top || p.y - p.radius > box.bottom) continue;
          const state = layers(p);
          for (const [kind, size, color, strength] of shapes) {
            if (kind === 'drift' && !hasDrift(p) || canvas && (kind === 'damp' || kind === 'cover')) continue;
            if (state[kind] < 0.055) continue;
            const intensity = kind === 'damp' || kind === 'cover' ? coverIntensity : 1;
            if (!intensity) continue;
            const radius = size * p.radius;
            const mound = kind === 'drift' ? driftHeight(p, state.drift) : 0;
            if (mound > 0.08) {
              ctx.save();
              ctx.fillStyle = '#678291';
              ctx.globalAlpha = Math.min(0.65, 0.18 + mound * 0.32);
              ctx.beginPath();
              ctx.ellipse(p.x + mound * 0.45, p.y + mound * 0.65, radius, radius * p.aspect, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
            ctx.globalAlpha = cap(state[kind] * strength) * intensity;
            ctx.fillStyle = color;
            if (mound>0.08 && ctx.createRadialGradient) {
              const bank=ctx.createRadialGradient(p.x-radius*0.18,p.y-radius*0.24,0,p.x,p.y,radius);
              bank.addColorStop(0,'#fffefa');
              bank.addColorStop(0.47,'#d7e5ef');
              bank.addColorStop(0.78,'#b1c8df99');
              bank.addColorStop(1,'#a1bdd000');
              ctx.fillStyle=bank;
            }
            ctx.beginPath();
            for (let angle = 0; angle < 12; angle++) {
              const scale = 0.78 + 0.22 * random(i, j, 36 + angle);
              const t = angle * Math.PI / 6;
              const x = p.x + Math.cos(t) * radius * scale, y = p.y + Math.sin(t) * radius * scale * p.aspect - mound * 0.42;
              if (angle) ctx.lineTo(x, y);
              else ctx.moveTo(x, y);
            }
            ctx.closePath();
            ctx.fill();
            if (kind === 'puddle' || kind === 'ice') {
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
    function invalidate(box) {
      if (!box) {
        patches.clear();
        terrainTiles.clear();
        unfinished.clear();
        return;
      }
      for (const [key, { x, y }] of patches) {
        if (x >= box.left - step && x <= box.right + step && y >= box.top - step && y <= box.bottom + step) patches.delete(key);
      }
      for (const tiles of [terrainTiles, unfinished]) {
        for (const [key, { i, j }] of tiles) {
          const x = i * tileSize, y = j * tileSize;
          if (x <= box.right + 5 && x + tileSize >= box.left - 5 && y <= box.bottom + 5 && y + tileSize >= box.top - 5) tiles.delete(key);
        }
      }
    }
    function resetClimate() {
      regions.clear();
      current = { wet: 0, snow: 0, ice: 0, melt: 0 };
    }
    return { update, at, snowHeightAt, paint, invalidate, resetClimate };
  }
  return { create, elevationAt, regionKey };
});
