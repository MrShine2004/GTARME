(() => {
  'use strict';

  function create({ manifest, attach, detach, fetchChunk, schedule = requestAnimationFrame, clock = () => performance.now() }) {
    const cache = new Map();
    const limit = 18;
    const batchSize = 64;
    const keyOf = ({ filename, region }) => `${region}:${filename}`;
    const decorative = new Set();
    for (const { id, decorationOnly, buildingTiles, tiles } of manifest.regions) {
      if (!decorationOnly && !buildingTiles) continue;
      const physicalTiles = new Set(buildingTiles);
      for (const [cell, filename] of Object.entries(tiles)) {
        if (decorationOnly || !physicalTiles.has(cell)) decorative.add(keyOf({ filename, region: id }));
      }
    }
    const jobs = [];
    let needed = new Set(), required = new Set(), scheduled = false;

    function queueWork() {
      if (scheduled || !jobs.length) return;
      scheduled = true;
      schedule(work);
    }

    function work() {
      scheduled = false;
      const deadline = clock() + 3;
      let batches = 0;
      while (jobs.length && batches++ < 10) {
        const urgent = jobs.findIndex(({ key, state }) => state === 'installing' && required.has(key));
        const index = Math.max(0, urgent);
        const entry = jobs[index];
        const end = Math.min(entry.offset + batchSize, entry.records.length);
        const apply = entry.state === 'installing' ? attach : detach;
        if (end > entry.offset) apply(entry.records.slice(entry.offset, end), entry.file.region);
        entry.offset = end;
        if (end === entry.records.length) {
          jobs.splice(index, 1);
          if (entry.state === 'retiring') cache.delete(entry.key);
          else entry.state = 'ready';
        }
        if (clock() >= deadline) break;
      }
      trim();
      queueWork();
    }

    function trim() {
      let retained = cache.size - jobs.filter(({ state }) => state === 'retiring').length;
      for (const [key, entry] of cache) {
        if (retained <= limit) break;
        if (needed.has(key)) continue;
        if (entry.state === 'failed') cache.delete(key);
        else if (entry.state === 'ready') {
          entry.state = 'retiring';
          entry.offset = 0;
          jobs.push(entry);
        } else continue;
        retained--;
      }
      queueWork();
    }

    // Reuse a query until one of its four sides crosses a source tile boundary.
    const grids = [...new Map(manifest.regions.map(({ cellSize, originX = 0, originY = 0 }) =>
      [[cellSize, originX, originY].join(':'), { cellSize, originX, originY }])).values()];
    function cachedQuery() {
      let ranges, files;
      const keys = ['left', 'right', 'top', 'bottom'];
      return (box) => {
        if (ranges && keys.every((key, i) => box[key] >= ranges[i][0] && box[key] < ranges[i][1])) return files;
        ranges = keys.map((key, i) => {
          let low = -Infinity, high = Infinity;
          for (const { cellSize, originX, originY } of grids) {
            const origin = i < 2 ? originX : originY;
            const start = origin + Math.floor((box[key] - origin) / cellSize) * cellSize;
            low = Math.max(low, start);
            high = Math.min(high, start + cellSize);
          }
          return [low, high];
        });
        files = window.DriveGeography.filesIn(manifest,box);
        return files;
      };
    }
    const visibleQuery = cachedQuery(), preloadQuery = cachedQuery();
    let lastVisible, lastPrefetch;
    function ensure(box, preload = box) {
      const visible = visibleQuery(box);
      const prefetch = preload === box ? visible : preloadQuery(preload);
      if (visible === lastVisible && prefetch === lastPrefetch) {
        let retry = false;
        for (const key of needed) {
          const entry = cache.get(key);
          if (!entry || entry.state === 'failed' && clock() >= entry.retryAt) {
            retry = true;
            break;
          }
        }
        if (!retry) {
          for (const key of required) if (cache.get(key)?.state !== 'ready') return false;
          return true;
        }
      }
      lastVisible = visible;
      lastPrefetch = prefetch;
      const files = visible.filter((file) => !decorative.has(keyOf(file)));
      const wanted = new Map([...files, ...visible, ...prefetch].map((file) => [keyOf(file), file]));
      required = new Set(files.map(keyOf));
      needed = new Set(wanted.keys());
      for (const [key, file] of wanted) {
        const current = cache.get(key);
        if (current && (current.state !== 'failed' || clock() < current.retryAt)) {
          cache.delete(key);
          cache.set(key, current);
          continue;
        }
        const entry = { key, file, state: 'loading', offset: 0 };
        cache.set(key, entry);
        Promise.resolve().then(() => fetchChunk(file.filename)).then((records) => {
          if (!Array.isArray(records)) throw new Error('Invalid geographic chunk');
          entry.records = records;
          entry.state = 'installing';
          jobs.push(entry);
        }).catch(() => {
          entry.state = 'failed';
          entry.retryAt = clock() + 2500;
        }).finally(trim);
      }
      trim();
      return files.every((file) => cache.get(keyOf(file))?.state === 'ready');
    }

    return { ensure };
  }

  window.DriveGeoChunks = { create };
})();
