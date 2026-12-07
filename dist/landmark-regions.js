((root) => {
  'use strict';

  const places = [
    { id: 'giza', name: 'Пирамиды Гизы · Египет', group: 'Африка', ground: 'sand', west: 31.115, east: 31.158, south: 29.957, north: 30.000, start: [31.1403, 29.9799] },
    { id: 'paris', name: 'Париж · Эйфелева башня', group: 'Европа', west: 2.284, east: 2.313, south: 48.850, north: 48.871, start: [2.295, 48.8585] },
    { id: 'yosemite', name: 'Долина Йосемити · США', group: 'Северная Америка', west: -119.644, east: -119.556, south: 37.724, north: 37.767, start: [-119.5910, 37.7445] },
    { id: 'rome', name: 'Рим · Колизей и Форум', group: 'Европа', west: 12.478, east: 12.512, south: 41.879, north: 41.907, start: [12.4914, 41.8884] },
    { id: 'kyoto', name: 'Киото · Арасияма', group: 'Азия', west: 135.655, east: 135.700, south: 35.001, north: 35.032, start: [135.6771, 35.0107] },
    { id: 'singapore', name: 'Сингапур · Марина-Бэй', group: 'Азия', west: 103.839, east: 103.875, south: 1.268, north: 1.302, start: [103.8494, 1.2857] },
    { id: 'sydney', name: 'Сидней · гавань', group: 'Океания', west: 151.194, east: 151.229, south: -33.875, north: -33.850, start: [151.2088, -33.8598] },
    { id: 'rio', name: 'Рио-де-Жанейро · Копакабана', group: 'Южная Америка', west: -43.203, east: -43.147, south: -22.997, north: -22.938, start: [-43.1859, -22.9715] },
    { id: 'cape-town', name: 'Кейптаун · Столовая гора', group: 'Африка', west: 18.382, east: 18.447, south: -33.976, north: -33.926, start: [18.409, -33.936] },
    { id: 'samarkand', name: 'Самарканд · Регистан', group: 'Азия', west: 66.951, east: 66.998, south: 39.637, north: 39.666, start: [66.975, 39.654] },
    { id: 'new-york', name: 'Нью-Йорк · Манхэттен', group: 'Северная Америка', west: -73.999, east: -73.966, south: 40.744, north: 40.779, start: [-73.983, 40.758] },
  ];
  const zones = {
    giza: 'Africa/Cairo', paris: 'Europe/Paris', yosemite: 'America/Los_Angeles', rome: 'Europe/Rome', kyoto: 'Asia/Tokyo',
    singapore: 'Asia/Singapore', sydney: 'Australia/Sydney', rio: 'America/Sao_Paulo', 'cape-town': 'Africa/Johannesburg',
    samarkand: 'Asia/Samarkand', 'new-york': 'America/New_York',
  };
  const stride = 8192;
  const legacyDetails = new Set(['giza', 'paris', 'yosemite']);

  function layout(base) {
    const regions = places.map(({ west, east, north, south, start, ...place }, index) => {
      const bounds = { west, east, north, south };
      const xScale = 111320 * Math.cos((north + south) * Math.PI / 360);
      const yScale = 111196;
      const left = stride * (122 + index * 2);
      const top = stride;
      const right = left + (east - west) * xScale, bottom = top + (north - south) * yScale;
      return { ...place, timeZone: zones[place.id], bounds, left, top, right, bottom, xScale, yScale,
        x: left + (start[0] - west) * xScale, y: top + (north - start[1]) * yScale };
    });
    const primary = { id: 'volga', name: 'Поволжье', timeZone: 'Europe/Moscow', left: 0, top: 0, right: base.width, bottom: base.height };
    const within = (box, x, y) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    const locate = (x, y) => within(primary, x, y) ? primary : regions.find((region) => within(region, x, y));
    function manifest(layer) {
      return { regions: regions.map(({ id, left, top, right, bottom }) => {
        const prefix = `landmark-${id}-${layer}`;
        const subdivide = layer === 'details' && !legacyDetails.has(id);
        const cellSize = subdivide ? 2048 : stride;
        const tiles = {};
        for (let row = 0; row < Math.ceil((bottom - top) / cellSize); row++) {
          for (let col = 0; col < Math.ceil((right - left) / cellSize); col++) {
            tiles[`${col}:${row}`] = subdivide ? `${prefix}-${col}_${row}.json` : `${prefix}.json`;
          }
        }
        return { id: prefix, cellSize, originX: left, originY: top, tiles };
      }) };
    }
    return { primary, regions, locate, manifest, width: Math.ceil(regions.at(-1).right), height: base.height };
  }

  const api = { layout };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandmarkRegions = api;
})(typeof window === 'object' ? window : globalThis);
