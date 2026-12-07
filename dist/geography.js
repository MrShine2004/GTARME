((root, factory) => {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DriveGeography = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  function world(district) {
    const b = district.geoBounds;
    const locations = district.locations;
    const xPerDegree = (locations?.primary.right || district.width) / (b.east - b.west);
    const yPerDegree = (locations?.primary.bottom || district.height) / (b.north - b.south);
    function projectionAt(x, y) {
      // Camera lead and the edge of a visible satellite view can extend beyond the playable area.
      return locations?.regions.find((region) => x >= region.left - 1200 && x <= region.right + 1200 &&
        y >= region.top - 1200 && y <= region.bottom + 1200);
    }
    return {
      regionAt: projectionAt,
      toWorld(lon, lat) {
        const region = locations?.regions.find(({ bounds }) => lon >= bounds.west && lon <= bounds.east && lat >= bounds.south && lat <= bounds.north);
        return region ? { x: region.left + (lon - region.bounds.west) * region.xScale, y: region.top + (region.bounds.north - lat) * region.yScale }
          : { x: (lon - b.west) * xPerDegree, y: (b.north - lat) * yPerDegree };
      },
      toGeo(x, y, region = projectionAt(x, y)) {
        return region?.bounds ? { lon: region.bounds.west + (x - region.left) / region.xScale, lat: region.bounds.north - (y - region.top) / region.yScale }
          : { lon: b.west + x / xPerDegree, lat: b.north - y / yPerDegree };
      },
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
    const region = grid.regionAt?.(x, y);
    const geo = grid.toGeo(x, y, region);
    const east = grid.toGeo(x + 100, y, region);
    const north = grid.toGeo(x, y - verticalSpan / 2, region);
    const south = grid.toGeo(x, y + verticalSpan / 2, region);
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

  function indexRing(ring, cellSize = 64) {
    if (ring.length < 110) return (x, y) => containsRing(ring, x, y);
    const rows = new Map();
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      let [ax, ay] = ring[j];
      let [bx, by] = ring[i];
      if (ay === by) continue;
      if (ay > by) {
        [ax, bx] = [bx, ax];
        [ay, by] = [by, ay];
      }
      const edge = { ax, ay, by, slope: (bx - ax) / (by - ay), left: Math.min(ax, bx), right: Math.max(ax, bx) };
      for (let row = Math.floor(ay / cellSize); row <= Math.floor(by / cellSize); row++) {
        if (!rows.has(row)) rows.set(row, []);
        rows.get(row).push(edge);
      }
    }
    const cache = new Map();
    return (x, y) => {
      const col = Math.floor(x / cellSize), row = Math.floor(y / cellSize);
      const edges = rows.get(row);
      if (!edges) return false;
      const key = `${col}:${row}`;
      let cell = cache.get(key);
      if (!cell) {
        const left = col * cellSize, top = row * cellSize;
        const right = left + cellSize, bottom = top + cellSize;
        const local = [], crossings = [];
        let initial = false;
        // A ray crosses every edge strictly east of the cell whenever its y spans that edge.
        for (const edge of edges) {
          if (edge.right < left) continue;
          if (edge.left < right) {
            local.push(edge);
            continue;
          }
          const { ay, by } = edge;
          if (ay <= top && by > top) initial = !initial;
          if (ay > top && ay < bottom) crossings.push(ay);
          if (by > top && by < bottom) crossings.push(by);
        }
        crossings.sort((a, b) => a - b);
        cell = { initial, local, crossings };
        if (cache.size >= 24) cache.delete(cache.keys().next().value);
      } else cache.delete(key);
      cache.set(key, cell);
      const { initial, local, crossings } = cell;
      let low = 0, high = crossings.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (crossings[middle] <= y) low = middle + 1;
        else high = middle;
      }
      let inside = low % 2 ? !initial : initial;
      for (const { ax, ay, by, slope } of local) {
        if (y >= ay && y < by && x < ax + (y - ay) * slope) inside = !inside;
      }
      return inside;
    };
  }

  function indexPolygon(rings) {
    const outer = indexRing(rings[0]);
    if (rings.length === 1) return outer;
    const cells = new Map(), wideHoles = [];
    const cellSize = 1024;
    for (const ring of rings.slice(1)) {
      const bounds = boundsOf(ring);
      const minX = Math.floor(bounds.left / cellSize), maxX = Math.floor(bounds.right / cellSize);
      const minY = Math.floor(bounds.top / cellSize), maxY = Math.floor(bounds.bottom / cellSize);
      const hole = { bounds, contains: indexRing(ring) };
      if ((maxX - minX + 1) * (maxY - minY + 1) > 64) {
        wideHoles.push(hole);
        continue;
      }
      for (let row = minY; row <= maxY; row++) for (let col = minX; col <= maxX; col++) {
        const key = `${col}:${row}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(hole);
      }
    }
    function insideHoles(holes, x, y, inside) {
      for (const { bounds, contains } of holes) {
        if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom && contains(x, y)) inside = !inside;
      }
      return inside;
    }
    return (x, y) => {
      let inside = outer(x, y);
      const nearby = cells.get(`${Math.floor(x / cellSize)}:${Math.floor(y / cellSize)}`);
      if (nearby) inside = insideHoles(nearby, x, y, inside);
      return insideHoles(wideHoles, x, y, inside);
    };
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

  return { world, rasterBounds, providerView, ringsOf, boundsOf, containsRing, indexPolygon, containsBuilding, rayBuilding, filesIn };
});
