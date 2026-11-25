(() => {
  'use strict';

  function create({ manifest, attach, detach, fetchChunk }) {
    const cache = new Map();
    const needed = new Set();
    const limit = 18;

    function trim() {
      for (const [filename, entry] of cache) {
        if (cache.size <= limit) break;
        if (needed.has(filename) || entry.loading) continue;
        if (entry.records) detach(entry.records, entry.file.region);
        cache.delete(filename);
      }
    }

    function ensure(box) {
      const files = window.DriveGeography.filesIn(manifest, box);
      needed.clear();
      for (const { filename } of files) needed.add(filename);
      let ready = true;
      for (const file of files) {
        const { filename } = file;
        const current = cache.get(filename);
        if (current) {
          cache.delete(filename);
          cache.set(filename, current);
          if (current.records) continue;
          if (current.loading || performance.now() < current.retryAt) {
            ready = false;
            continue;
          }
        }
        ready = false;
        const entry = { file, loading: true };
        cache.set(filename, entry);
        Promise.resolve().then(() => fetchChunk(filename)).then((records) => {
          if (!Array.isArray(records)) throw new Error('Invalid geographic chunk');
          attach(records, file.region);
          entry.records = records;
        }).catch(() => { entry.retryAt = performance.now() + 2500; })
          .finally(() => { entry.loading = false; trim(); });
      }
      trim();
      return ready;
    }

    return { ensure };
  }

  window.DriveGeoChunks = { create };
})();
