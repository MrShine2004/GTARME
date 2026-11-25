(() => {
  'use strict';

  function create(grid, sources, repaint) {
    const assets = sources.flatMap(({ tiles, ...source }) => tiles.map((tile) => {
      const bounds = window.DriveGeography.rasterBounds(grid, { ...tile, crs: source.crs });
      return { ...bounds, filename: tile.filename, source };
    })).sort((a, b) => b.source.resolutionM - a.source.resolutionM);
    const cache = new Map();
    const intersects = (asset, left, top, right, bottom) => asset.left < right && asset.top < bottom &&
      asset.left + asset.width > left && asset.top + asset.height > top;
    const overviewTiles = assets.filter((asset) => asset.source.overviewOnly);
    const region = {
      left: Math.min(...overviewTiles.map((tile) => tile.left)),
      top: Math.min(...overviewTiles.map((tile) => tile.top)),
      right: Math.max(...overviewTiles.map((tile) => tile.left + tile.width)),
      bottom: Math.max(...overviewTiles.map((tile) => tile.top + tile.height)),
    };

    function visible(asset, { box, overview = false, detail = true }) {
      if (asset.source.overviewOnly ? !overview : !detail) return false;
      return intersects(asset, box.left, box.top, box.right, box.bottom);
    }

    function regionalTiles({ box, detail = true, network, metersPerPixel = 10 }) {
      if (!detail || !network || !/^https?:$/.test(window.location.protocol)) return [];
      const resolution = metersPerPixel >= 40 ? 40 : metersPerPixel >= 20 ? 20 : 10;
      const step = resolution * 384;
      const left = Math.max(box.left, region.left), right = Math.min(box.right, region.right);
      const top = Math.max(box.top, region.top), bottom = Math.min(box.bottom, region.bottom);
      if (left >= right || top >= bottom) return [];
      const tiles = [];
      for (let row = Math.floor(top / step); row < Math.ceil(bottom / step); row++) {
        for (let column = Math.floor(left / step); column < Math.ceil(right / step); column++) {
          const x = column * step, y = row * step;
          const needed = { left: Math.max(left, x), right: Math.min(right, x + step),
            top: Math.max(top, y), bottom: Math.min(bottom, y + step) };
          if (assets.some((asset) => asset.source.resolutionM <= resolution &&
              asset.left <= needed.left && asset.left + asset.width >= needed.right &&
              asset.top <= needed.top && asset.top + asset.height >= needed.bottom)) continue;
          const a = grid.toGeo(x, y), b = grid.toGeo(x + step, y + step);
          const params = new URLSearchParams({
            SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap',
            LAYERS: 'esa-worldcover-s2rgbnir-10m-2021-v2_tcc', STYLES: '', CRS: 'EPSG:4326',
            BBOX: [b.lat, a.lon, a.lat, b.lon].map((value) => value.toFixed(9)).join(','),
            WIDTH: '384', HEIGHT: '384', FORMAT: 'image/jpeg', TIME: '2021-01-01',
          });
          tiles.push({
            filename: `https://titiler.terrascope.be/wms?${params}`,
            left: x, top: y, width: step, height: step, regional: true,
            source: { id: 'worldcover-stream', resolutionM: resolution, date: '2021' },
          });
        }
      }
      return tiles;
    }

    function update(views) {
      const needed = new Set();
      const requested = assets.filter((asset) => views.some((view) => visible(asset, view)));
      requested.push(...views.flatMap(regionalTiles));
      for (const asset of requested) {
        needed.add(asset.filename);
        const entry = cache.get(asset.filename);
        if (entry && (!entry.retryAt || performance.now() < entry.retryAt)) {
          cache.delete(asset.filename);
          cache.set(asset.filename, entry);
          continue;
        }
        const image = new Image();
        const request = { image, asset, ready: false, retryAt: 0 };
        cache.set(asset.filename, request);
        image.addEventListener('load', () => {
          request.ready = true;
          repaint();
        });
        image.addEventListener('error', () => { request.retryAt = performance.now() + 30000; });
        image.src = asset.filename;
      }
      for (const filename of cache.keys()) {
        if (cache.size <= 32) break;
        if (!needed.has(filename)) cache.delete(filename);
      }
    }

    function ready(view) {
      return [...cache.values()].filter(({ asset, ready }) => ready && visible(asset, view))
        .sort((a, b) => b.asset.source.resolutionM - a.asset.source.resolutionM || Number(!!b.asset.regional) - Number(!!a.asset.regional))
        .map(({ asset, image }) => ({ ...asset, image }));
    }

    return { update, ready };
  }

  window.LocalImagery = { create };
})();
