((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WaterIce = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  // The map has untagged water outlines. Use compact basins only and leave channels open.
  function suitable(ring, { left, top, right, bottom }, kind) {
    if (kind !== undefined && !['lake', 'pond', 'basin', 'reservoir', 'water'].includes(kind)) return false;
    const width = right - left, height = bottom - top;
    const length = Math.max(width, height), breadth = Math.min(width, height);
    if (length > 1800 || breadth < 9 || breadth / length < 0.31) return false;
    let area = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x, y] = ring[i], [px, py] = ring[j];
      area += (x - left) * (py - top) - (px - left) * (y - top);
    }
    return Math.abs(area) / 2 >= width * height * 0.24;
  }

  // Cold and thaw balance for the game. Use complete past hours and give thaw more weight.
  function strength(hourly, nowSeconds) {
    const temperatures = hourly?.temperature_2m, times = hourly?.time;
    if (!Array.isArray(times) || !Array.isArray(temperatures) || !Number.isFinite(nowSeconds)) return 0;
    const hour = Math.floor(nowSeconds / 3600) * 3600;
    let balance = 0, count = 0, previous = -Infinity;
    for (let i = 0; i < times.length; i++) {
      const time = times[i], temperature = temperatures[i];
      if (time >= hour || time < hour - 12 * 86400) continue;
      if (!Number.isFinite(temperature) || time - previous !== 3600) { balance = 0; count = 0; }
      previous = time;
      if (!Number.isFinite(temperature)) continue;
      count++;
      balance = Math.max(0, Math.min(1000, balance + Math.max(0, -temperature - 1) - Math.max(0, temperature) * 2.2));
    }
    if (count < 72 || hour - previous > 3600) return 0;
    return balance / 1000;
  }

  function stage(body, weather) {
    if (!body?.canFreeze || !Number.isFinite(weather?.waterFreeze)) return 0;
    const value = weather.waterFreeze;
    return value >= 0.78 ? 3 : value >= 0.42 ? 2 : value >= 0.2 ? 1 : 0;
  }

  return { suitable, strength, stage };
});
