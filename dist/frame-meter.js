// Measure completed drawing passes, including browser scheduling delays between
// passes. This is not a GPU timer. Idle surveys intentionally skip callbacks.
((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FrameMeter = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  function create() {
    let mode, previous, start;
    let intervals = [];
    function reset() {
      previous = undefined;
      intervals.length = 0;
    }
    function record(now, scene) {
      if (previous == null || mode !== scene || now < previous) {
        reset();
        mode = scene;
        start = previous = now;
        return null;
      }
      if (now === previous) return null;
      intervals.push(now - previous);
      previous = now;
      const elapsed = now - start;
      if (elapsed < 1500 && intervals.length < 600) return;
      const count = intervals.length;
      intervals.sort((a,b) => a-b);
      const result = { fps: Math.round(1000*count/elapsed), p95: Math.round(intervals[Math.ceil(count*0.95)-1]) };
      intervals.length = 0;
      start = now;
      return result;
    }
    return { record, reset };
  }

  return { create };
});
