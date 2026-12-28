'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const geo = require('../dist/geography.js');
const regions = require('../dist/geography-regions.js');
const { shotBlocked } = require('../building-geometry.cjs');

const grid = geo.world({
  width: 283773, height: 170922,
  geoBounds: { west: 45.60421018709827, south: 55.81867705719446, east: 50.22252422206878, north: 57.35364119379083 },
});
const close = (a, b, tolerance = 1e-6) => assert(Math.abs(a - b) < tolerance, `${a} vs ${b}`);

test('Kozmodemyansk and Yoshkar-Ola retain their existing game coordinates', () => {
  for (const [lon, lat, x, y] of [
    [46.546286164123224, 56.332435001281425, 57886, 113713.8],
    [47.88688016708554, 56.6315555268365, 140259, 80406],
    [45.60421018709827, 57.35364119379083, 0, 0],
  ]) {
    const point = grid.toWorld(lon, lat);
    close(point.x, x); close(point.y, y);
    const roundTrip = grid.toGeo(point.x, point.y);
    close(roundTrip.lon, lon); close(roundTrip.lat, lat);
  }
});

test('a regional raster is clipped to its own coverage, including its pixel centers', () => {
  const source = { crs: 'EPSG:4326', west: 45.848, east: 46.846, north: 56.65, south: 56.02 };
  const box = geo.rasterBounds(grid, source);
  assert(box.left > 10000 && box.top > 70000 && box.width < 65000 && box.height < 75000);
  const sample = grid.toGeo(box.left + box.width * 0.37, box.top + box.height * 0.62);
  close(sample.lon, source.west + 0.37 * (source.east - source.west));
  close(sample.lat, source.north - 0.62 * (source.north - source.south));
  assert(grid.toWorld(47.8868, 56.6315).x > box.left + box.width);
  assert.throws(() => geo.rasterBounds(grid, { ...source, crs: 'EPSG:32638' }), /reprojected/);
});

test('the provider camera scales the projection independently on each axis', () => {
  const projection = { toGlobalPixels: ([lat, lon]) => [lon / 2, -lat] };
  for (const [lon, lat] of [[46.5463, 56.3324], [46.5531, 56.3401], [47.8869, 56.6316], [47.918, 56.6224]]) {
    const p = grid.toWorld(lon, lat);
    const view = geo.providerView(grid, projection, p.x, p.y, 7, 7);
    close(view.center[0], lat);
    close(view.center[1], lon);
    const base = projection.toGlobalPixels(view.center, 0);
    const point = grid.toGeo(p.x + 25, p.y + 15);
    const shifted = projection.toGlobalPixels([point.lat, point.lon], 0);
    close((shifted[0] - base[0]) * view.scaleX, 175, 1e-5);
    close((shifted[1] - base[1]) * view.scaleY, 105, 1e-5);
  }
});

test('detailed imagery is requested from Terrascope only for the visible region', () => {
  const requests = [];
  class Image {
    constructor() { this.handlers = {}; }
    addEventListener(name, callback) { this.handlers[name] = callback; }
    set src(url) { requests.push(url); this.handlers.load(); }
  }
  const window = { DriveGeography: geo, location: { protocol: 'https:' } };
  const scope = vm.createContext({ window, Image, URLSearchParams, performance });
  for (const script of ['satellite-sources.js', 'local-imagery.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../dist', script), 'utf8'), scope);
  }
  const imagery = window.LocalImagery.create(grid, window.SatelliteSources, () => {});
  const { x, y } = grid.toWorld(48.47, 56.674);
  const box = { left: x - 150, top: y - 150, right: x + 150, bottom: y + 150 };
  imagery.update([{ box, overview: true, detail: false, network: true }]);
  assert(requests.length && requests.every((name) => name.startsWith('worldcover-mari-el-')));
  const view = { box, detail: true, network: true, metersPerPixel: 1 };
  imagery.update([view]);
  const [remote] = imagery.ready(view).filter((tile) => tile.regional);
  assert(remote, 'detailed layer is available away from the bundled city archives');
  const url = new URL(remote.filename);
  assert.equal(url.hostname, 'titiler.terrascope.be');
  assert.equal(url.searchParams.get('CRS'), 'EPSG:4326');
  const [south, west, north, east] = url.searchParams.get('BBOX').split(',').map(Number);
  const topLeft = grid.toWorld(west, north);
  const bottomRight = grid.toWorld(east, south);
  close(topLeft.x, remote.left, 0.001);
  close(topLeft.y, remote.top, 0.001);
  close(bottomRight.x, remote.left + remote.width, 0.001);
  close(bottomRight.y, remote.top + remote.height, 0.001);
  const alreadyRequested = requests.length;
  imagery.update([view]);
  assert.equal(requests.length, alreadyRequested);
});

test('driving can continue while distant detail loads, but needs nearby geometry fully indexed', async () => {
  const window = { DriveGeography: geo };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/geo-chunks.js'), 'utf8'), { window });
  const manifest = { regions: [{ id: 'test', cellSize: 1000, tiles: { '0:0': 'a', '1:0': 'b' } }] };
  const scheduled = [], requested = [], batchSizes = [];
  let now = 0, releaseNext;
  const next = new Promise((resolve) => { releaseNext = resolve; });
  const loader = window.DriveGeoChunks.create({ manifest,
    schedule: (task) => scheduled.push(task), clock: () => now,
    fetchChunk: (file) => { requested.push(file); return file === 'a' ? [0] : next; },
    attach(records) { batchSizes.push(records.length); now += 3; }, detach: assert.fail,
  });
  const local = { left: 800, right: 940, top: 100, bottom: 200 };
  const crossing = { ...local, right: 1040 };
  assert.equal(loader.ensure(local, crossing), false);
  await new Promise(setImmediate);
  assert.deepEqual(requested, ['a', 'b']);
  scheduled.shift()();
  assert.equal(loader.ensure(local, crossing), true, 'network work ahead does not stop the car');
  assert.equal(loader.ensure(crossing), false, 'unloaded geometry at the car still blocks movement');
  releaseNext(Array.from({ length: 130 }, (_, i) => i));
  await new Promise(setImmediate);
  scheduled.shift()();
  assert.equal(loader.ensure(crossing), false, 'a partially indexed chunk is not ready');
  while (scheduled.length) scheduled.shift()();
  assert.equal(loader.ensure(crossing), true);
  assert.deepEqual(batchSizes, [1, 64, 64, 2]);
  assert.deepEqual(requested, ['a', 'b'], 'changing safety bounds reuses the existing request');
});

test('geometry prioritizes local chunks and reuses an in-progress eviction on return', async () => {
  const window = { DriveGeography: geo };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/geo-chunks.js'), 'utf8'), { window });
  const tiles = Object.fromEntries(Array.from({ length: 72 }, (_, i) => [`${i}:0`, `tile-${i}`]));
  const pending = [], requests = [], jobs = [], attached = new Set();
  let time = 0, detached;
  const chunks = window.DriveGeoChunks.create({
    manifest: { regions: [{ id: 'test', cellSize: 10, tiles }] },
    schedule: fn => jobs.push(fn), clock: () => time,
    fetchChunk(file) {
      requests.push(file);
      return new Promise(resolve => pending.push(() => resolve(Array.from({ length: 130 }, (_, i) => `${file}:${i}`))));
    },
    attach(records) { for (const record of records) attached.add(record); time += 4; },
    detach(records) { detached = records; for (const record of records) attached.delete(record); time += 4; },
  });
  const box = (i, end = i) => ({ left: i * 10 + 1, right: end * 10 + 8, top: 1, bottom: 8 });
  chunks.ensure(box(0), box(0, 47));
  await new Promise(setImmediate);
  assert.deepEqual(requests, ['tile-0', 'tile-1', 'tile-2', 'tile-3']);
  for (let pass = 0; pass < 11; pass++) {
    pending.splice(0).forEach(resolve => resolve());
    await new Promise(setImmediate);
  }
  while (jobs.length) jobs.shift()();
  chunks.ensure(box(50), box(50, 71));
  pending.shift()();
  await new Promise(setImmediate);
  assert.equal(requests.at(-1), 'tile-50');
  for (let pass = 0; pass < 9; pass++) {
    pending.splice(0).forEach(resolve => resolve());
    await new Promise(setImmediate);
  }
  while (jobs.length && !detached) jobs.shift()();
  assert(detached?.[0].startsWith('tile-0:'));
  chunks.ensure(box(0));
  while (jobs.length) jobs.shift()();
  assert.equal(chunks.ensure(box(0)), true);
  assert(attached.has('tile-0:0') && attached.has('tile-0:129'));
  assert.equal(requests.filter(file => file === 'tile-0').length, 1);
});

test('an archive image becomes drawable only after decoding', async () => {
  let finishDecode, redraws = 0;
  class Image {
    addEventListener(name, callback) { if (name === 'load') this.load = callback; }
    set src(_) { this.load(); }
    decode() { return new Promise((resolve) => { finishDecode = resolve; }); }
  }
  const window = { DriveGeography: geo, location: { protocol: 'https:' } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/local-imagery.js'), 'utf8'), { window, Image, performance });
  const sources = [{ id: 'archive', crs: 'EPSG:4326', resolutionM: 10, tiles: [
    { filename: 'archive.webp', west: 47, north: 57, east: 48, south: 56 },
  ] }];
  const imagery = window.LocalImagery.create(grid, sources, () => redraws++);
  const { x, y } = grid.toWorld(47.5, 56.5);
  const view = { box: { left: x - 10, top: y - 10, right: x + 10, bottom: y + 10 } };
  imagery.update([view]);
  assert.equal(imagery.ready(view).length, 0);
  finishDecode();
  await new Promise(setImmediate);
  assert.equal(redraws, 1);
  assert.equal(imagery.ready(view)[0]?.filename, 'archive.webp');
});

test('online imagery aims for device resolution and obeys the available zoom range', () => {
  const window = { DriveGeography: geo };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/yandex-imagery.js'), 'utf8'), { window, performance });
  const host = { style: {}, classList: { toggle() {} } };
  const layer = window.YandexImagery.create(host, grid, () => {});
  const projection = { toGlobalPixels: ([lat, lon], zoom) => [lon * 2 ** zoom, -lat * 2 ** zoom] };
  let max = 30;
  const zooms = [];
  layer.setMap({
    options: { get: () => projection }, zoomRange: { getCurrent: () => [0, max] },
    container: { fitToViewport() {} }, layers: { each() {} },
    setGlobalPixelCenter(_, zoom) { zooms.push(zoom); return Promise.resolve(); },
  });
  const center = grid.toWorld(47.8869, 56.6316);
  const camera = { ...center, scale: 7, width: 1200, height: 800, pixelRatio: 1 };
  layer.update(camera);
  const parseScale = () => host.style.transform.match(/scale\(([^,]+), ([^)]+)\)/).slice(1).map(Number);
  const flat = parseScale();
  layer.update({...camera,verticalScale:0.82});
  const tilted = parseScale();
  assert.equal(tilted[0],flat[0]);
  assert(Math.abs(tilted[1]/flat[1]-0.82)<0.0001);

  layer.update({ ...camera, pixelRatio: 2 });
  assert.equal(zooms[1], zooms[0] + 1, 'HiDPI targets one additional native zoom level');
  max = zooms[0] - 1;
  layer.update({ ...camera, pixelRatio: 2 });
  assert.equal(zooms[2], max);
});

test('Yandex follows subpixel motion without rebuilding the map and retains loaded coverage', () => {
  const window = { DriveGeography: geo };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/yandex-imagery.js'), 'utf8'), { window, performance });
  const host = { style: {}, classList: { toggle() {} } };
  const statuses = [];
  const layer = window.YandexImagery.create(host, grid, (stage) => statuses.push(stage));
  const projection = { toGlobalPixels: ([lat, lon], zoom) => [lon * 2 ** zoom, -lat * 2 ** zoom] };
  let center, zoom, sets = 0, fits = 0;
  let readyTiles = 20;
  layer.setMap({
    options: { get: () => projection }, zoomRange: { getCurrent: () => [1, 24] },
    layers: { each(visit) { visit({ getTileStatus: () => ({ totalTileNumber: 20, readyTileNumber: readyTiles }) }); } },
    container: { fitToViewport() { fits++; } },
    getZoom: () => zoom, getGlobalPixelCenter: () => center,
    setGlobalPixelCenter(point, level) {
      center = point.map(Math.round);
      zoom = level;
      sets++;
      return Promise.resolve();
    },
  });
  layer.reset(0);
  const position = grid.toWorld(47.8869, 56.6316);
  const camera = { ...position, scale: 8, width: 1200, height: 800, pixelRatio: 2 };
  const translateX = () => Number(host.style.transform.match(/\) translate\(([-.\de+]+)px,/)[1]);
  layer.update(camera, 0);
  const startX = translateX();
  for (let frame = 1; frame <= 20; frame++) layer.update({ ...camera, x: position.x + frame * 0.04 }, frame * 16);
  assert.equal(fits, 1);
  assert.equal(sets, 1);
  assert(Math.abs(translateX() - startX + 0.8 * camera.scale) < 0.001);
  layer.update(camera, 550);
  assert(layer.active);
  readyTiles = 19;
  for (let now = 700; now <= 9500; now += 150) layer.update(camera, now);
  assert(layer.active, 'one missing tile leaves the continuous background active');
  readyTiles = 1;
  layer.update(camera, 9700);
  assert(layer.active);
  layer.update(camera, 12700);
  assert.equal(layer.active, false);
  assert.equal(statuses.at(-1), 'tiles-unavailable');
  readyTiles = 20;
  for (let frame = 1; frame < 37; frame++) {
    layer.update({ ...camera, x: position.x + frame * 2.5 }, 12800 + frame * 16);
  }
  assert(layer.active, 'streaming movement can activate tiles after a brief loss of coverage');
  assert(sets > 1, 'the native map recenters when the camera leaves its guard');
  assert(sets <= 14, 'the compositor handles most driving frames without recentering the native map');
});

test('Yandex keeps the sharpest available tile visible when the game camera zooms farther in', async () => {
  const window = { DriveGeography: geo };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/yandex-imagery.js'), 'utf8'), { window, performance });
  const status = [];
  const host = { style: {}, classList: { toggle() {} } };
  const layer = window.YandexImagery.create(host, grid, (stage) => status.push(stage));
  const projection = { toGlobalPixels: ([lat, lon], zoom) => [lon * 2 ** zoom, -lat * 2 ** zoom] };
  const zooms = [];
  let surveys = 0;
  layer.setMap({
    options: { get: () => projection },
    zoomRange: { getCurrent: () => [1, 24], get() { surveys++; return Promise.resolve([1, 18]); } },
    layers: { each(visit) { visit({ getTileStatus: () => ({ totalTileNumber: 4, readyTileNumber: 4 }) }); } },
    container: { fitToViewport() {} },
    setGlobalPixelCenter(_, zoom) { zooms.push(zoom); return Promise.resolve(); },
  });
  layer.reset(0);
  const position = grid.toWorld(47.8869, 56.6316);
  const view = { ...position, scale: 1.3, width: 1200, height: 800, pixelRatio: 2 };
  layer.update(view, 0);
  await Promise.resolve();
  layer.update(view, 100);
  layer.update(view, 450);
  assert(layer.active);
  const close = { ...view, scale: 30 };
  layer.update(close, 900);
  assert.equal(zooms.at(-1), 18);
  const [xScale, yScale] = host.style.transform.match(/scale\(([^,]+), ([^)]+)\)/).slice(1).map(Number);
  assert(xScale > 1.55 && yScale > 1.55);
  assert(close.width + 96 <= parseFloat(host.style.width) * xScale && parseFloat(host.style.width) * xScale < close.width + 227);
  assert(close.height + 96 <= parseFloat(host.style.height) * yScale && parseFloat(host.style.height) * yScale < close.height + 227);
  layer.update(close, 4400);
  assert(layer.active);
  assert.equal(status.at(-1), 'online');
  layer.update(view, 4600);
  assert(layer.active);
  assert.equal(surveys, 1);
  assert(zooms.every((zoom) => zoom <= 18));
});

test('Google keeps the native satellite or hybrid view at its local zoom limit', async () => {
  const events = new Map(), cameras = [], types = [], renderers = [], timers = new Map();
  let timerId = 0;
  class GoogleMap {
    constructor(_, { center, zoom, mapTypeId, renderingType }) {
      cameras.push({ center, zoom });
      types.push(mapTypeId);
      renderers.push(renderingType);
    }
    addListener(event, callback) { events.set(event, callback); }
    moveCamera(camera) { cameras.push(camera); }
    setMapTypeId(type) { types.push(type); }
    getRenderingType() { return renderers.at(-1); }
  }
  class MaxZoomService {
    getMaxZoomAtLatLng() { return Promise.resolve({ zoom: 19 }); }
  }
  const window = { DriveGeography: geo, google: { maps: {
    importLibrary: async () => ({ Map: GoogleMap, MaxZoomService, RenderingType: { VECTOR: 'VECTOR', RASTER: 'RASTER' } }),
  } } };
  const document = { createElement: () => ({ style: {} }), head: { append() { window.gtaGoogleMapsReady(); } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/google-imagery.js'), 'utf8'), {
    window, document, URLSearchParams, AbortSignal, performance,
    fetch: async () => ({ ok: true, json: async () => ({ googleMapsKey: 'test' }) }),
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); },
  });
  const host = { style: {}, classList: { toggle() {} }, append() {} };
  const layer = window.GoogleImagery.create(host, grid, () => {});
  const view = { ...grid.toWorld(47.8869, 56.6316), scale: 3.2, width: 1200, height: 800 };
  layer.update('satellite', view);
  await new Promise(setImmediate);
  layer.update('satellite', view);
  await Promise.resolve();
  events.get('tilesloaded')();
  assert(layer.active);
  const close = { ...view, scale: 30 };
  layer.update('satellite', close);
  assert(layer.active, 'changing the game scale does not dismiss loaded native tiles');
  assert.equal(cameras.at(-1).zoom, 19);
  const [xScale, yScale] = host.style.transform.match(/scale\(([^,]+), ([^)]+)\)/).slice(1).map(Number);
  assert(xScale > 1.55 && yScale > 1.55);
  assert(Math.abs(parseFloat(host.style.width) * xScale - close.width) < 0.2);
  assert(Math.abs(parseFloat(host.style.height) * yScale - close.height) < 0.2);
  layer.update('satellite', { ...close, verticalScale:0.82 });
  const [tiltedX,tiltedY]=host.style.transform.match(/scale\(([^,]+), ([^)]+)\)/).slice(1).map(Number);
  assert.equal(tiltedX,xScale);
  assert(Math.abs(tiltedY/yScale-0.82)<0.0001);
  assert(Math.abs(parseFloat(host.style.height)*tiltedY-close.height)<0.2);
  layer.update('hybrid', close);
  events.get('tilesloaded')();
  assert(layer.active);
  assert.deepEqual(types, ['satellite', 'hybrid']);
  assert(cameras.every(({ zoom }) => zoom <= 19));

  const fast = { ...close, raster: true };
  layer.update('hybrid', fast);
  await new Promise(setImmediate);
  layer.update('hybrid', fast);
  assert.equal(layer.renderer, 'RASTER');
  assert.equal(cameras.at(-1).zoom, 19);
  events.get('tilesloaded')();
  assert(layer.active);
  assert.deepEqual(renderers, ['VECTOR', 'RASTER']);
  layer.update('hybrid', { ...fast, x: close.x + 8 });
  layer.update('hybrid', { ...fast, x: close.x + 16 });
  assert(layer.active, 'panning retains the background while fresh tiles load');
  for (const timeout of timers.values()) timeout();
  assert(layer.active, 'a slow request near the loaded view does not hide the map');
  events.get('tilesloaded')();
  for (let step = 3; step < 13; step++) layer.update('hybrid', { ...fast, x: close.x + step * 8 });
  for (const timeout of timers.values()) timeout();
  assert.equal(layer.active, false, 'prolonged missing tiles still allow the fallback');
});

test('building outlines and server shot obstacles agree at four real locations', () => {
  for (const [lon, lat, id] of [
    [46.5456, 56.3390, 'buildings-30853'],
    [46.5632, 56.3226, 'buildings-14720'],
    [47.8870, 56.6308, 'osm-way-108210901-0'],
    [47.9180, 56.6224, 'osm-way-1152336353-0'],
  ]) {
    const { x, y } = grid.toWorld(lon, lat);
    const chunks = geo.filesIn(regions, { left: x - 350, right: x + 350, top: y - 350, bottom: y + 350 });
    const building = chunks.flatMap(({ filename }) => JSON.parse(fs.readFileSync(path.join(__dirname, '../dist', filename))))
      .find((record) => record.layer === 'buildings' && record.id === id);
    assert(building, id);
    const rings = geo.ringsOf(building.geometry);
    const { left, top, bottom, right } = geo.boundsOf(rings[0]);
    const row = (top + bottom) / 2;
    const entry = geo.rayBuilding(rings, left - 1, row, 1, 0, right - left + 2);
    assert(entry > 0, id);
    assert(geo.containsBuilding(rings, left - 1 + entry + 0.01, row), id);
    const serverEntry = shotBlocked(left - 1, row, 0, entry + 0.1);
    assert(serverEntry !== null && serverEntry <= entry, id);
  }
});

test('a courtyard remains open until a ray reaches an actual wall', () => {
  const rings = [[[0, 0], [20, 0], [20, 20], [0, 20]], [[5, 5], [15, 5], [15, 15], [5, 15]]];
  assert.equal(geo.containsBuilding(rings, 10, 10), false);
  assert.equal(geo.containsBuilding(rings, 3, 10), true);
  assert.equal(geo.rayBuilding(rings, 10, 10, 1, 0, 4.9), null);
  assert.equal(geo.rayBuilding(rings, 10, 10, 1, 0, 8), 5);
});

test('Chuvashia adds playable streets and building collisions at both neighboring cities', () => {
  const { district, isWater } = require('../world-geography.cjs');
  const { buildingAt, buildingsIn } = require('../building-geometry.cjs');
  const { onWorld, spawnAt } = require('../survival-world.cjs');
  const { roads, regions: extra } = require('../dist/neighbor-geography.js');
  const world = onWorld({});
  const neighbor = extra.find(({ id }) => id === 'chuvash');
  const mapDir = path.join(__dirname, '../dist');
  const usedChunks = new Map();
  for (const [name, street] of [['Чебоксары', 'улица Карла Маркса'], ['Новочебоксарск', 'улица Винокурова']]) {
    const place = district.settlements.find((entry) => entry.name === name);
    assert(place, name);
    const spawn = spawnAt(place);
    assert(spawn && world.dry(spawn.x, spawn.y), `${name} spawn`);
    assert(Math.hypot(spawn.x - place.x, spawn.y - place.y) <= 80);
    assert(world.nearRoads(place, 220).some((road) => road.name === street), street);
    const box = { left: place.x - 250, top: place.y - 250, right: place.x + 250, bottom: place.y + 250 };
    const footprint = [...buildingsIn(box)].filter((building) => building.key.startsWith('chuvash:'));
    assert(footprint.length > 10, `${name} building polygons`);
    assert.equal(footprint.length, new Set(footprint.map(({ key }) => key)).size);
    const doors = world.nearDoors(box);
    assert(doors.some(({ id }) => id.includes(':chuvash:')), `${name} indoor geometry`);
    const crossing = footprint.flatMap(({ rings, bounds }) => {
      const y = (bounds.top + bounds.bottom) / 2;
      const x = bounds.left - 2;
      const hit = geo.rayBuilding(rings, x, y, 1, 0, bounds.right - x);
      return hit > 0 && geo.containsBuilding(rings, x + hit + 0.01, y) ? [{ x, y, hit }] : [];
    })[0];
    assert(crossing);
    assert(buildingAt(crossing.x + crossing.hit + 0.01, crossing.y));
    const hit = shotBlocked(crossing.x, crossing.y, 0, crossing.hit + 0.02);
    assert(hit !== null && hit <= crossing.hit);
    const addresses = geo.filesIn({ regions: [neighbor] }, box).flatMap(({ filename }) => {
      if (!usedChunks.has(filename)) usedChunks.set(filename, JSON.parse(fs.readFileSync(path.join(mapDir, filename))));
      return usedChunks.get(filename);
    }).filter(({ layer, geometry }) => layer === 'addresses' && typeof geometry.label === 'string' &&
      Math.hypot(geometry.point[0] - place.x, geometry.point[1] - place.y) < 240);
    assert(addresses.length > 10, `${name} mapped house numbers`);
  }
  const river = grid.toWorld(47.263, 56.165);
  assert(isWater(river.x, river.y), 'Volga surface near Cheboksary');
  const outlying = district.settlements.find(({ name }) => name === 'Цивильск');
  assert(outlying && roads.some(({ name, points }) => name === 'улица Гагарина' &&
    points.some(([x, y]) => Math.hypot(x - outlying.x, y - outlying.y) < 260)));
});

test('a decorative address chunk can load after collision geometry is ready', async () => {
  const window = { DriveGeography: geo };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/geo-chunks.js'), 'utf8'), { window });
  const manifest = { regions: [
    { id: 'roadside', cellSize: 100, tiles: { '0:0': 'obstacles' } },
    { id: 'labels', cellSize: 100, tiles: { '0:0': 'addresses' }, decorationOnly: true },
  ] };
  const pending = [], requests = [], installed = [];
  let loadAddresses;
  const addresses = new Promise((resolve) => { loadAddresses = resolve; });
  const chunks = window.DriveGeoChunks.create({ manifest, schedule: (work) => pending.push(work), clock: () => 0,
    fetchChunk(file) { requests.push(file); return file === 'obstacles' ? ['house'] : addresses; },
    attach(records) { installed.push(...records); }, detach: assert.fail,
  });
  const box = { left: 3, right: 70, top: 5, bottom: 86 };
  assert.equal(chunks.ensure(box), false);
  await new Promise(setImmediate);
  while (pending.length) pending.shift()();
  assert.equal(chunks.ensure(box), true);
  assert.deepEqual(requests, ['obstacles', 'addresses']);
  assert.deepEqual(installed, ['house']);
  loadAddresses(['42']);
  await new Promise(setImmediate);
  while (pending.length) pending.shift()();
  assert.deepEqual(installed, ['house', '42']);
});

test('the visible neighboring regions have real streets and dry spawns', () => {
  const { district } = require('../world-geography.cjs');
  const { onWorld, spawnAt } = require('../survival-world.cjs');
  const { corridors, settlements } = require('../dist/neighbor-geography.js');
  assert.deepEqual(corridors.map(({ id }) => id).sort(), ['kirov', 'nizhny-novgorod', 'tatarstan']);
  assert(corridors.every(({ roads, water, settlements: places }) => roads > 1000 && water > 100 && places > 100));
  assert(!settlements.some(({ name, kind }) => name === 'Волжск' && kind === 'town'), 'previously mapped towns are reused');
  const area = onWorld({});
  for (const [name, street] of [['Воротынец', 'Комсомольская улица'], ['Яранск', 'улица Кирова'], ['Арск', 'Школьная улица']]) {
    const place = district.settlements.find((entry) => entry.name === name);
    assert(place, name);
    const spawn = spawnAt(place);
    assert(spawn && area.dry(spawn.x, spawn.y), `${name} spawn`);
    const road = area.nearRoads(place, 200).find((segment) => segment.name === street);
    assert(road, street);
    assert.notEqual(area.roadSurface(road.x + road.dx * 0.5, road.y + road.dy * 0.5), 'grass');
    if (name !== 'Арск') {
      const box = { left: place.x - 1000, right: place.x + 1000, top: place.y - 1000, bottom: place.y + 1000 };
      assert(area.nearDoors(box).length > 100, `${name} detailed buildings generate usable entrances`);
    }
  }
});

test('spatial water checks preserve shorelines and islands in the largest Volga polygon', () => {
  const { sharedWater } = require('../dist/volga-client.js');
  const water = sharedWater.reduce((largest, entry) => (entry.holes?.length || 0) > (largest.holes?.length || 0) ? entry : largest);
  const rings = geo.ringsOf(water);
  assert(rings.length > 100);
  const indexed = geo.indexPolygon(rings);
  const samples = rings.slice(1, 31).flatMap((ring) => {
    const { left, top, right, bottom } = geo.boundsOf(ring);
    return [[(left + right) / 2, (top + bottom) / 2], [left - 0.1, top], [right + 6, bottom + 1]];
  });
  for (const [x, y] of samples) {
    const expected = rings.reduce((inside, ring) => geo.containsRing(ring, x, y) ? !inside : inside, false);
    assert.equal(indexed(x, y), expected, `${x}, ${y}`);
  }
});

test('Volga network chunks retain their source geometry and cover the city around a tile boundary', () => {
  const manifest = require('../dist/volga-client.js');
  const source = require('../dist/volga-geography.js');
  const place = manifest.settlements.find(({ name, kind }) => name === 'Казань' && kind === 'city');
  const size = manifest.regions[0].cellSize;
  const x = Math.round(place.x / size) * size;
  const box = { left: x - 62, top: place.y - 180, right: x + 62, bottom: place.y + 180 };
  const files = geo.filesIn(manifest, box);
  assert(files.length >= 2);
  const seen = new Set();
  let duplicate = false;
  for (const { filename } of files) {
    const records = JSON.parse(fs.readFileSync(path.join(__dirname, '../dist', filename), 'utf8'));
    assert(records.some(({ layer, geometry }) => layer === 'roads' && geometry.name));
    for (const { id, layer, geometry } of records) {
      assert.deepEqual(geometry, source[layer][Number(id.slice(1))]);
      duplicate ||= seen.has(id);
      seen.add(id);
    }
  }
  assert(duplicate, 'a boundary feature uses one id in neighboring files');
});

test('the expanded Volga map preserves the original projection and streams named cities and real building outlines', () => {
  const { district } = require('../world-geography.cjs');
  const { buildingsIn } = require('../building-geometry.cjs');
  const expanded = geo.world(district);
  const oldPoint = grid.toWorld(46.55, 56.33);
  const newPoint = expanded.toWorld(46.55, 56.33);
  close(oldPoint.x, newPoint.x); close(oldPoint.y, newPoint.y);
  const expansion = require('../dist/volga-geography.js');
  for (const [name, lon, lat, region] of [
    ['Чебоксары', 47.25, 56.14, 'chuvash'], ['Алатырь', 46.59, 54.84, 'chuvash'],
    ['Казань', 49.12, 55.79, 'tatarstan'], ['Набережные Челны', 52.40, 55.74, 'tatarstan'],
  ]) {
    const { x, y } = expanded.toWorld(lon, lat);
    assert(x >= 0 && y >= 0 && x < district.width && y < district.height, name);
    assert(new (require('../fleet.cjs'))().inWorld({ x, y, angle: 0 }), name);
    const box = { left: x - 1450, top: y - 1450, right: x + 1450, bottom: y + 1450 };
    const files = geo.filesIn(regions, box).filter((file) => file.region === region);
    assert(files.length > 0, name);
    assert([...buildingsIn(box)].filter(({ key }) => key.startsWith(`${region}:`)).length > 40, name);
    assert(district.settlements.some((place) => place.name === name), name);
    if (name !== 'Чебоксары') assert(expansion.roads.some((road) => road.name && road.points.some(([px, py]) =>
      px > box.left && px < box.right && py > box.top && py < box.bottom)), name);
  }
});

test('playable landmarks preserve regional coordinates, real collision geometry, altitude and local roads', () => {
  const { district } = require('../world-geography.cjs');
  const { spawnAt, onWorld } = require('../survival-world.cjs');
  const { buildingAt } = require('../building-geometry.cjs');
  const projection = geo.world(district);
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../dist/landmark-elevation.js'), 'utf8'), context);
  const elevation = context.window.LandmarkElevation.map((data) => require('../dist/world-elevation.js').grid(data, projection));
  const [giza, paris, yosemite] = district.locations.regions;
  for (const [region, min, max] of [[giza, 10, 160], [paris, 20, 120], [yosemite, 1100, 1700]]) {
    const position = spawnAt(region);
    assert(position, region.name);
    assert(onWorld(position).nearRoads(position, 180).length > 0);
    const { lon, lat } = projection.toGeo(position.x, position.y);
    const restored = projection.toWorld(lon, lat);
    close(restored.x, position.x); close(restored.y, position.y);
    const height = elevation.map((source) => source.sample(position.x, position.y)).find((value) => value !== null);
    assert(height >= min && height <= max, String(height));
  }
  const pyramid = projection.toWorld(31.1342, 29.9792);
  assert.equal(buildingAt(pyramid.x, pyramid.y)?.kind, 'pyramid');
  close(projection.toGeo(giza.left - 25, giza.y).lon, giza.bounds.west - 25 / giza.xScale);
  assert.equal(spawnAt({ x: (district.locations.primary.right + giza.left) / 2, y: giza.y }), null);
});

test('expanded destinations connect to real roads and stream their own small building tiles', () => {
  const { district, isWater } = require('../world-geography.cjs');
  const { spawnAt, onWorld } = require('../survival-world.cjs');
  const { buildingsIn } = require('../building-geometry.cjs');
  const projection = geo.world(district);
  const areas = district.locations.regions.slice(3);
  assert.equal(areas.length, 8);
  assert.equal(new Set(district.locations.regions.map(({ group }) => group)).size, 6);
  for (const area of areas) {
    const spawn = spawnAt(area);
    assert(spawn && onWorld(spawn).nearRoads(spawn, 230).length, area.name);
    const view = { left: spawn.x - 600, right: spawn.x + 600, top: spawn.y - 600, bottom: spawn.y + 600 };
    assert(geo.filesIn(regions, view).some(({ filename }) => filename.startsWith(`landmark-${area.id}-details-`)), area.name);
    assert([...buildingsIn(view)].some(({ key }) => key.startsWith(`landmark-${area.id}-details:`)), area.name);
    assert.equal(district.locations.locate(spawn.x, spawn.y)?.id, area.id);
  }
  for (const [lon, lat, wet] of [
    [151.215, -33.853, true], [151.2153, -33.8568, false], [-43.178, -22.981, true],
    [-43.1859, -22.9715, false], [-73.998, 40.773, true], [103.8545, 1.2845, true],
    [103.8494, 1.2857, false],
  ]) {
    const point = projection.toWorld(lon, lat);
    assert.equal(isWater(point.x, point.y), wet, `${lon}, ${lat}`);
  }
});

test('snapshot motion is even between irregular packets and never blends across a teleport', () => {
  const track = require('../dist/motion-track.js').create();
  const pose = {};
  for (const t of [0, 23, 62, 78, 123, 162]) track.add(t, { x: t / 10, y: 1, angle: -3.1 }, 'car');
  for (let t = 0; t <= 160; t += 8) {
    assert(track.sample(t, pose));
    close(pose.x, t / 10);
  }
  track.sample(1000, pose);
  assert(pose.x <= 20);
  track.add(170, { x: 1000, y: 21, angle: 0 }, 'car');
  track.sample(160, pose);
  close(pose.x, 1000);
});

test('remote playback absorbs sustained packet gaps without rewinding the player', () => {
  const motion = require('../dist/motion-track.js');
  const clock = motion.presentationClock(), track = motion.create(), pose = {};
  let time = 0, last;
  for (let frame = 0; frame < 360; frame++) {
    time += 10;
    const interval = time < 800 || time >= 2000 ? 30 : 120;
    if (time % interval === 0) {
      clock.observe(time);
      track.add(time, { x: time / 100, y: 1, angle: 0 }, 'car');
    }
    const playhead = clock.sample(time);
    if (last !== undefined) assert(playhead >= last);
    last = playhead;
    if (time === 600) close(time - playhead, 85);
    if (time === 1980) {
      assert(time - playhead > 150);
      assert(track.sample(playhead, pose));
      close(pose.x, playhead / 100);
    }
    if (time === 3600) assert(time - playhead < 100);
  }
});

test('delayed simulation snapshots keep moving between packets on the same clock', () => {
  const motion = require('../dist/motion-track.js');
  const clock = motion.presentationClock(185, 66);
  const track = motion.create(), pose = {};
  let previous;
  for (let now = 0; now < 3200; now += 10) {
    if (now % 40 === 0) {
      const stamp = now-80;
      clock.observe(stamp, now);
      track.add(stamp, { x: stamp/1000, y: 1, angle: 0 }, 'foot');
    }
    const display = clock.sample(now);
    track.sample(display, pose);
    if (now > 600) {
      assert(pose.x > previous);
      assert(now-display <= 185);
    }
    previous = pose.x;
  }
});

test('edge settlements load connected map layers and solid OSM footprints', () => {
  const edges = require('../dist/edge-client.js');
  const { buildingsIn, buildingAt } = require('../building-geometry.cjs');
  for (const name of ['Ульяновск','Димитровград','Ижевск','Сарапул','Воткинск','Нефтекамск']) {
    const {x,y} = edges.settlements.find(s=>s.name===name && s.kind==='city');
    const net = edges.regions[0];
    const file = net.tiles[Math.floor(x/net.cellSize)+':'+Math.floor(y/net.cellSize)];
    const records = require('../dist/'+file);
    assert.ok(records.some(r=>r.layer==='roads' && r.geometry.name),name);
    const houses = [...buildingsIn({left:x-650,top:y-650,right:x+650,bottom:y+650})].filter(b=>b.key.startsWith('edges:'));
    assert.ok(houses.length>10,name+' '+houses.length);
    assert.ok(houses.some(({bounds:b,key})=>buildingAt((b.left+b.right)/2,(b.top+b.bottom)/2)?.key===key),name);
  }
});

test('Yandex rechecks the generic startup range and reduces detail only for a stalled area',async()=>{
  const window={DriveGeography:geo};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dist/yandex-imagery.js'),'utf8'),{window,performance});
  const layer=window.YandexImagery.create({style:{},classList:{toggle(){}}},grid,()=>{});
  const zooms=[];
  let requests=0, ready=20;
  const projection={toGlobalPixels:([lat,lon],z)=>[lon*2**z,-lat*2**z]};
  layer.setMap({
    options:{get:()=>projection},container:{fitToViewport(){}},
    zoomRange:{get:async()=>{
      if(++requests===3)throw new Error('coverage not ready after travel');
      return [0,requests===1?23:19];
    },getCurrent:()=>[0,23]},
    layers:{each:fn=>fn({getTileStatus:()=>({totalTileNumber:20,readyTileNumber:ready})})},
    setGlobalPixelCenter(_,z){zooms.push(z);return Promise.resolve();}
  });
  layer.reset(0);
  const pose={...grid.toWorld(47.8869,56.6316),scale:50,width:390,height:844,compact:true,pixelRatio:2};
  layer.update(pose,0);
  await Promise.resolve();
  for(const t of [100,500,2000])layer.update(pose,t);
  await Promise.resolve();
  layer.update(pose,2200);
  assert.deepEqual(zooms,[18,19]);
  ready=19;
  layer.update(pose,3000);layer.update(pose,10100);
  assert.equal(layer.active,true);
  assert.equal(zooms.length,2);
  ready=1;
  for(const t of [10300,15900,16100])layer.update(pose,t);
  assert.deepEqual(zooms,[18,19,18]);
  ready=20;
  for(const t of [16500,17100])layer.update(pose,t);
  assert.equal(layer.active,true);
  layer.update(pose,62000);
  assert.equal(zooms.at(-1),19,'returns to best detail after cooldown');
  const next={...pose,x:pose.x+5000};
  layer.update(next,63000);
  await Promise.resolve();
  assert.equal(zooms.at(-1),18,'old coverage does not apply after travel');
  layer.update(next,68000);
  await Promise.resolve();
  layer.update(next,68500);
  assert.equal(zooms.at(-1),19,'retries a failed range query after travel');
});
