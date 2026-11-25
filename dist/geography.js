((root, factory) => {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DriveGeography = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  function world(district) {
    const b = district.geoBounds;
    const xPerDegree = district.width / (b.east - b.west);
    const yPerDegree = district.height / (b.north - b.south);
    return {
      toWorld: (lon, lat) => ({ x: (lon - b.west) * xPerDegree, y: (b.north - lat) * yPerDegree }),
      toGeo: (x, y) => ({ lon: b.west + x / xPerDegree, lat: b.north - y / yPerDegree }),
    };
  }

  function rasterBounds(grid, source) {
    if (source.crs && source.crs !== 'EPSG:4326') throw new Error(`Raster must be reprojected to EPSG:4326: ${source.crs}`);
    if (![source.west, source.east, source.north, source.south].every(Number.isFinite) ||
        source.west >= source.east || source.south >= source.north) throw new Error('Invalid raster coverage');
    const a = grid.toWorld(source.west, source.north);
    const b = grid.toWorld(source.east, source.south);
    return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y };
  }

  // Fit the provider's own projection to the local east/north slopes around the camera.
  function providerView(grid, projection, x, y, cssScaleX, cssScaleY, verticalSpan = 200) {
    const geo = grid.toGeo(x, y);
    const east = grid.toGeo(x + 100, y);
    const north = grid.toGeo(x, y - verticalSpan / 2);
    const south = grid.toGeo(x, y + verticalSpan / 2);
    const center = [geo.lat, geo.lon];
    const p0 = projection.toGlobalPixels(center, 0);
    const pe = projection.toGlobalPixels([east.lat, east.lon], 0);
    const ps = projection.toGlobalPixels([south.lat, south.lon], 0);
    const xAtZero = Math.abs(pe[0] - p0[0]) / 100;
    const pn = projection.toGlobalPixels([north.lat, north.lon], 0);
    const yAtZero = Math.abs(ps[1] - pn[1]) / verticalSpan;
    const zoom = Math.log2(cssScaleX / xAtZero);
    return { center, zoom, scaleX: cssScaleX / xAtZero, scaleY: cssScaleY / yAtZero };
  }

  function ringsOf(geometry) {
    if (Array.isArray(geometry)) return typeof geometry[0]?.[0] === 'number' ? [geometry] : geometry;
    return geometry.rings || (geometry.points ? [geometry.points, ...(geometry.holes || [])] : []);
  }

  function boundsOf(points) {
    const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const [x, y] of points) {
      bounds.left = Math.min(bounds.left, x); bounds.right = Math.max(bounds.right, x);
      bounds.top = Math.min(bounds.top, y); bounds.bottom = Math.max(bounds.bottom, y);
    }
    return bounds;
  }

  function containsRing(ring, x, y) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  }

  function containsBuilding(rings, x, y) {
    return Boolean(rings.length && containsRing(rings[0], x, y) && !rings.slice(1).some((ring) => containsRing(ring, x, y)));
  }

  function rayBuilding(rings, x, y, dx, dy, limit) {
    if (containsBuilding(rings, x, y)) return 0;
    let nearest = null;
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, ay] = ring[j];
        const [bx, by] = ring[i];
        const ex = bx - ax, ey = by - ay;
        const cross = dx * ey - dy * ex;
        if (Math.abs(cross) < 1e-9) continue;
        const rx = ax - x, ry = ay - y;
        const along = (rx * ey - ry * ex) / cross;
        const edge = (rx * dy - ry * dx) / cross;
        if (along >= 0 && along <= (nearest ?? limit) && edge >= 0 && edge <= 1) nearest = along;
      }
    }
    return nearest;
  }

  function filesIn(manifest, box) {
    const files = [];
    for (const region of manifest.regions) {
      const x = region.originX || 0, y = region.originY || 0;
      const { cellSize } = region;
      for (let row = Math.floor((box.top - y) / cellSize); row <= Math.floor((box.bottom - y) / cellSize); row++) {
        for (let col = Math.floor((box.left - x) / cellSize); col <= Math.floor((box.right - x) / cellSize); col++) {
          const filename = region.tiles[`${col}:${row}`];
          if (filename) files.push({ filename, region: region.id });
        }
      }
    }
    return files;
  }

  return { world, rasterBounds, providerView, ringsOf, boundsOf, containsRing, containsBuilding, rayBuilding, filesIn };
});
