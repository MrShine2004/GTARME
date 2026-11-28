(() => {
  'use strict';

  function create(grid, sources, repaint) {
    const assets = sources.flatMap(({ tiles, ...source }) => tiles.map((tile) => {
      const bounds = window.DriveGeography.rasterBounds(grid, { ...tile, crs: source.crs });
      return { ...bounds, filename: tile.filename, source };
    })).sort((a, b) => b.source.resolutionM - a.source.resolutionM);
    const cache = new Map();
    const regionalAssets = new Map();
    let drawable;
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

    function regionalAsset(column, row, resolution, step) {
      const key = `${resolution}:${column}:${row}`;
      let asset = regionalAssets.get(key);
      if (asset) return asset;
      const x = column * step, y = row * step;
      const a = grid.toGeo(x, y), b = grid.toGeo(x + step, y + step);
      const params = new URLSearchParams({
        SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap',
        LAYERS: 'esa-worldcover-s2rgbnir-10m-2021-v2_tcc', STYLES: '', CRS: 'EPSG:4326',
        BBOX: [b.lat, a.lon, a.lat, b.lon].map((value) => value.toFixed(9)).join(','),
        WIDTH: '384', HEIGHT: '384', FORMAT: 'image/jpeg', TIME: '2021-01-01',
      });
      asset = {
        filename: `https://titiler.terrascope.be/wms?${params}`,
        left: x, top: y, width: step, height: step, regional: true,
        source: { id: 'worldcover-stream', resolutionM: resolution, date: '2021' },
      };
      regionalAssets.set(key, asset);
      if (regionalAssets.size > 128) regionalAssets.delete(regionalAssets.keys().next().value);
      return asset;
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
          tiles.push(regionalAsset(column, row, resolution, step));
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
        image.decoding = 'async';
        const request = { asset: { ...asset, image }, ready: false, retryAt: 0 };
        cache.set(asset.filename, request);
        function reveal() {
          if (cache.get(asset.filename) !== request) return;
          request.ready = true;
          drawable = null;
          repaint();
        }
        function retry() { request.retryAt = performance.now() + 30000; }
        image.addEventListener('load', () => {
          if (typeof image.decode === 'function') image.decode().then(reveal, retry);
          else reveal();
        });
        image.addEventListener('error', retry);
        image.src = asset.filename;
      }
      for (const filename of cache.keys()) {
        if (cache.size <= 32) break;
        if (!needed.has(filename)) {
          if (cache.get(filename).ready) drawable = null;
          cache.delete(filename);
        }
      }
    }

    function ready(view) {
      drawable ??= [...cache.values()].filter(({ ready }) => ready).map(({ asset }) => asset)
        .sort((a, b) => b.source.resolutionM - a.source.resolutionM || Number(!!b.regional) - Number(!!a.regional));
      return drawable.filter((asset) => visible(asset, view));
    }

    return { update, ready };
  }

  window.LocalImagery = { create };
})();
