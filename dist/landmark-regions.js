((root) => {
  'use strict';

  const places = [
    { id: 'giza', name: 'Пирамиды Гизы · Египет', ground: 'sand', west: 31.115, east: 31.158, south: 29.957, north: 30.000, start: [31.1403, 29.9799] },
    { id: 'paris', name: 'Париж · Эйфелева башня', west: 2.284, east: 2.313, south: 48.850, north: 48.871, start: [2.295, 48.8585] },
    { id: 'yosemite', name: 'Долина Йосемити · США', west: -119.644, east: -119.556, south: 37.724, north: 37.767, start: [-119.5910, 37.7445] },
  ];
  const stride = 8192;

  function layout(base) {
    const regions = places.map(({ west, east, north, south, start, ...place }, index) => {
      const bounds = { west, east, north, south };
      const xScale = 111320 * Math.cos((north + south) * Math.PI / 360);
      const yScale = 111196;
      const left = stride * (122 + index * 2);
      const top = stride;
      const right = left + (east - west) * xScale, bottom = top + (north - south) * yScale;
      return { ...place, bounds, left, top, right, bottom, xScale, yScale,
        x: left + (start[0] - west) * xScale, y: top + (north - start[1]) * yScale };
    });
    const primary = { id: 'volga', name: 'Поволжье', left: 0, top: 0, right: base.width, bottom: base.height };
    const within = (box, x, y) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    const locate = (x, y) => within(primary, x, y) ? primary : regions.find((region) => within(region, x, y));
    const manifest = (layer) => ({ regions: regions.map(({ id, left, top }) => ({ id: `landmark-${id}-${layer}`, cellSize: stride,
      originX: left, originY: top, tiles: { '0:0': `landmark-${id}-${layer}.json` } })) });
    return { primary, regions, locate, manifest, width: Math.ceil(regions.at(-1).right), height: base.height };
  }

  const api = { layout };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LandmarkRegions = api;
})(typeof window === 'object' ? window : globalThis);
