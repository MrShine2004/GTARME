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
  layer.update({ ...camera, pixelRatio: 2 });
  assert.equal(zooms[1], zooms[0] + 1, 'HiDPI targets one additional native zoom level');
  max = zooms[0] - 1;
  layer.update({ ...camera, pixelRatio: 2 });
  assert.equal(zooms[2], max);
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
