(() => {
  'use strict';

  function create(grid, sources, repaint) {
    const assets = sources.flatMap(({ tiles, ...source }) => tiles.map((tile) => {
      const bounds = window.DriveGeography.rasterBounds(grid, { ...tile, crs: source.crs });
      return { ...bounds, filename: tile.filename, source };
    }));
    const cache = new Map();
    const intersects = (asset, left, top, right, bottom) => asset.left < right && asset.top < bottom &&
      asset.left + asset.width > left && asset.top + asset.height > top;
    let current = [];

    function update(boxes, season) {
      current = [];
      const seasons = season === 'summer' ? ['summer'] : ['summer', season];
      for (const candidate of seasons) {
        for (const asset of assets) {
          if (asset.source.season !== candidate ||
              !boxes.some(({ left, top, right, bottom }) => intersects(asset, left, top, right, bottom))) continue;
          current.push(asset);
          const entry = cache.get(asset.filename);
          if (entry && (!entry.retryAt || performance.now() < entry.retryAt)) {
            cache.delete(asset.filename);
            cache.set(asset.filename, entry);
            continue;
          }
          const image = new Image();
          const request = { image, ready: false, retryAt: 0 };
          cache.set(asset.filename, request);
          image.addEventListener('load', () => {
            request.ready = true;
            repaint();
          });
          image.addEventListener('error', () => { request.retryAt = performance.now() + 30000; });
          image.src = asset.filename;
        }
      }
      const needed = new Set(current.map(({ filename }) => filename));
      for (const filename of cache.keys()) {
        if (cache.size <= 16) break;
        if (!needed.has(filename)) cache.delete(filename);
      }
    }

    function ready(left, top, right, bottom) {
      return current.filter((asset) => cache.get(asset.filename)?.ready && intersects(asset, left, top, right, bottom))
        .map((asset) => ({ ...asset, image: cache.get(asset.filename).image }));
    }

    return { update, ready };
  }

  window.LocalImagery = { create };
})();
