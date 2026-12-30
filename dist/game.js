(() => {
  'use strict';

  const district = window.DistrictData;
  if (window.NeighborGeography) {
    for (const layer of ['roads', 'water', 'settlements']) district[layer].push(...window.NeighborGeography[layer]);
  }
  const volga = window.VolgaClient;
  if (volga && window.EdgeClient) {
    for (const layer of ['regions','settlements','sharedWater','overviewWater','overviewRoads'])
      for (const entry of window.EdgeClient[layer]) volga[layer].push(entry);
  }
  if (volga && window.VolgaRegions) {
    Object.assign(district, window.VolgaRegions.extent);
    district.settlements.push(...volga.settlements);
    district.water.push(...volga.sharedWater);
  }
  const locations = window.LandmarkRegions.layout(district);
  Object.assign(district, { locations, width: locations.width });
  district.settlements.push(...locations.regions.map(({ id, x, y, name }) => ({ x, y, name, kind: 'town', landmarkRegion: id })));
  const art = window.CityArt;
  const geoGrid = window.DriveGeography.world(district);
  const byId = (id) => document.getElementById(id);
  const canvas = byId('gameCanvas');
  const view = canvas.getContext('2d', { alpha: true });
  view.imageSmoothingQuality = 'high';
  const miniMap = byId('miniMap');
  const miniMapToggle = byId('miniMapToggle');
  let wideMiniMap = false;
  const overview = byId('overviewCanvas');
  const mapPanel = byId('mapPanel');
  const mapButton = byId('mapButton');
  const closeMapButton = byId('closeMapButton');
  const soundButton = byId('soundButton');
  const audioVolume = byId('audioVolume');
  const vehicleVolume=byId('vehicleVolume'),natureVolume=byId('natureVolume');
  const softPeaks=byId('softPeaks');
  softPeaks.checked=readPreference('hm-soft-peaks')!=='off';
  softPeaks.addEventListener('change',()=>storePreference('hm-soft-peaks',softPeaks.checked?'on':'off'));
  const windVolume = byId('windVolume');
  const weatherCover = byId('weatherCover');
  const weatherEffects = byId('weatherEffects');
  const terrainContours = byId('terrainContours');
  terrainContours.checked = readPreference('hm-drive-terrain-contours') !== 'off';
  terrainContours.addEventListener('change', () => storePreference('hm-drive-terrain-contours', terrainContours.checked ? 'on' : 'off'));
  const graphicsQualityInput = byId('graphicsQuality');
  const manualGearboxInput = byId('manualGearbox');
  const gearControls = byId('gearControls');
  let requestedGear = 0;
  const graphicsProfiles = {
    performance: { pixelLimit: 1, tileScale: 3, roofDetail: 0, treeDetail: 0, specks: 65, particles: 0.4, lightLimit: 560 },
    balanced: { pixelLimit: 1.5, tileScale: 5, roofDetail: 1, treeDetail: 1, specks: 210, particles: 1, lightLimit: 900 },
    detail: { pixelLimit: 2, tileScale: 7, roofDetail: 2, treeDetail: 2, specks: 350, particles: 1.22, lightLimit: 1050 },
  };
  const storedGraphics = readPreference('hm-drive-graphics');
  const compactTouch = (window.matchMedia?.('(pointer: coarse)').matches ?? false);
  const calmCamera = byId('calmCamera');
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const calmPreference = readPreference('hm-calm-camera');
  calmCamera.checked = calmPreference == null ? compactTouch || reducedMotion : calmPreference === 'on';
  calmCamera.addEventListener('change', () => storePreference('hm-calm-camera', calmCamera.checked ? 'on' : 'off'));
  const shoulderCamera=byId('shoulderCamera');
  const shoulderPreference=readPreference('hm-shoulder-camera');
  shoulderCamera.checked=shoulderPreference==null?!reducedMotion:shoulderPreference==='on';
  shoulderCamera.addEventListener('change',()=>storePreference('hm-shoulder-camera',shoulderCamera.checked?'on':'off'));
  const defaultGraphics = compactTouch ? 'performance' : 'balanced';
  let graphics = graphicsProfiles[Object.hasOwn(graphicsProfiles, storedGraphics) ? storedGraphics : defaultGraphics];
  const deviceRatio = () => Math.min(2, window.devicePixelRatio || 1);
  const depthSelect = byId('worldDepth');
  const depthModes = ['auto', 'flat', 'models', 'terrain'];
  const savedDepth = readPreference('hm-world-depth');
  depthSelect.value = depthModes.includes(savedDepth) ? savedDepth : 'auto';
  const volumeEnabled = () => depthSelect.value !== 'flat' &&
    (depthSelect.value !== 'auto' || graphics !== graphicsProfiles.performance || Number(tiltInput.value)>0);
  const heightFactor = byId('heightFactor');
  heightFactor.value = ['0','2','3'].includes(readPreference('hm-height-factor')) ? readPreference('hm-height-factor') : '1';
  heightFactor.addEventListener('change',()=>storePreference('hm-height-factor',heightFactor.value));
  const tiltInput = byId('cameraTilt');
  const followCamera = byId('followCamera');
  const cameraNorth = byId('cameraNorth');
  const flightMath=window.SurveyCamera;
  let manualUntil=0, tiltDrag=null;
  let driveView=null;
  followCamera.checked=readPreference('hm-camera-follow')==='on';
  function setFollow(value) {
    followCamera.checked=value;
    manualUntil=0;
    if(!gpuWanted)storePreference('hm-camera-follow',value?'on':'off');
    updateNorthButton();
  }
  followCamera.addEventListener('change',()=>setFollow(followCamera.checked));
  const storedTilt = readPreference('hm-camera-tilt');
  const tiltValue = byId('tiltValue');
  function setTilt(value) {
    tiltInput.value=String(Math.max(0,Math.min(Number(tiltInput.max)||60,Math.round(Number(value)||0))));
    tiltValue.textContent=tiltInput.value+'°';
  }
  setTilt(storedTilt);
  tiltInput.addEventListener('input',()=>setTilt(tiltInput.value));
  tiltInput.addEventListener('change', () => {
    setTilt(tiltInput.value);
    storePreference(gpuWanted?'hm-gpu-tilt':'hm-camera-tilt', tiltInput.value);
  });
  tiltInput.disabled = depthSelect.value === 'flat';
  depthSelect.addEventListener('change', () => {
    tiltInput.disabled = depthSelect.value === 'flat';
    storePreference('hm-world-depth', depthSelect.value);
  });
  let projection = window.WorldVolume.cameraProjection(0);
  const cameraSteps = [0.58, 0.76, 1, 1.36, 1.85, 2.55, 3.3, 4.25, 5.6, 7.2];
  const speedValue = byId('speedValue');
  const speedDial = speedValue.closest('.dashboard');
  const gearValue = byId('gearValue');
  const locationValue = byId('districtValue');
  const width = district.width;
  const height = district.height;
  const landmarks = district.landmarks || [];
  const settlements = district.settlements || [];
  const bundledYandexApiKey = '60e508c7-6120-451a-9fd7-30255130d9f2';
  const metersPerUnit = district.metersPerUnit || 1;
  const tau = Math.PI * 2;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const distance = (x, y, otherX, otherY) => Math.hypot(x - otherX, y - otherY);
  const isNamed = (road) => typeof road.name === 'string' && road.name.trim();
  const prepareRoad = (road) => ({
    ...road,
    width: road.width || (isNamed(road) ? 7 : 4.5),
    paving: window.RoadTraffic.pavement(road),
  });
  const roads = district.roads.map(prepareRoad);


  const tileSize = 128;
  const tileColumns = Math.ceil(width / tileSize);
  const tileRows = Math.ceil(height / tileSize);
  const tiles = new Map();
  const primaryColumns = Math.ceil(locations.primary.right / tileSize);
  const emptyTile = { segments: [], buildings: [], props: [], addresses: [] };
  const tileKey = (x, y) => x < primaryColumns ? y * primaryColumns + x : -1 - y * tileColumns - x;
  const columnAt = (x) => clamp(Math.floor(x / tileSize), 0, tileColumns - 1);
  const rowAt = (y) => clamp(Math.floor(y / tileSize), 0, tileRows - 1);
  const tileAt = (x, y) => tiles.get(tileKey(columnAt(x), rowAt(y))) || emptyTile;

  function useTiles(x, y, endX, endY, visit, create = true, prune = false) {
    const minY = rowAt(y);
    const maxY = rowAt(endY);
    const minX = columnAt(x);
    const maxX = columnAt(endX);
    for (let row = minY; row <= maxY; row++) {
      for (let col = minX; col <= maxX; col++) {
        const key = tileKey(col, row);
        let tile = tiles.get(key);
        if (!tile && create) {
          tile = { segments: [], buildings: [], props: [], addresses: [] };
          tiles.set(key, tile);
        }
        if (tile) {
          visit(tile);
          if (prune && !tile.segments.length && !tile.buildings.length && !tile.props.length && !tile.addresses.length) tiles.delete(key);
        }
      }
    }
  }

  function visitRoadTiles({ x, y, endX, endY }, visit, create = true) {
    useTiles(Math.min(x, endX) - 62, Math.min(y, endY) - 62, Math.max(x, endX) + 62, Math.max(y, endY) + 62, visit, create, !create);
  }

  function indexRoad(road, visit) {
    let startAt = 0;
    for (let i = 1; i < road.points.length; i++) {
      const [x, y] = road.points[i - 1];
      const [endX, endY] = road.points[i];
      const dx = endX - x;
      const dy = endY - y;
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      const segment = { x, y, endX, endY, dx, dy, length, road, startAt };
      startAt += length;
      visitRoadTiles(segment, (tile) => tile.segments.push(segment));
      visit(segment);
    }
  }
  const segments = [];
  for (const road of roads) indexRoad(road, (segment) => segments.push(segment));

  function pointInPolygon(x, y, coordinates) {
    let inside = false;
    for (let i = 0, j = coordinates.length - 1; i < coordinates.length; j = i++) {
      const [ax, ay] = coordinates[i];
      const [bx, by] = coordinates[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  }

  function segmentPosition(x, y, segment) {
    return clamp(((x - segment.x) * segment.dx + (y - segment.y) * segment.dy) / (segment.length * segment.length), 0, 1);
  }

  function segmentDistance(x, y, segment) {
    const along = segmentPosition(x, y, segment);
    return distance(x, y, segment.x + along * segment.dx, segment.y + along * segment.dy);
  }

  function roadClearance(x, y) {
    let clearance = Infinity;
    for (const segment of tileAt(x, y).segments) {
      clearance = Math.min(clearance, segmentDistance(x, y, segment) - segment.road.width / 2);
    }
    return clearance;
  }

  function closestStreet(x, y) {
    let nearest = null;
    let best = 55;
    for (const segment of tileAt(x, y).segments) {
      if (!isNamed(segment.road)) continue;
      const away = segmentDistance(x, y, segment);
      if (away >= best) continue;
      best = away;
      nearest = segment.road;
    }
    return nearest;
  }

  function roadUnder(x, y) {
    let best = Infinity;
    let road = null;
    for (const segment of tileAt(x, y).segments) {
      const clearance = segmentDistance(x, y, segment) - segment.road.width / 2;
      if (clearance > 0 || clearance >= best) continue;
      best = clearance;
      road = segment.road;
    }
    return road;
  }

  function surfaceAt(x, y) {
    const road = roadUnder(x, y);
    if (road) return road.paving;
    if (frozenWaterAt(x, y) >= 2) return 'lakeIce';
    const cell = Math.floor(y / landCellSize) * landColumns + Math.floor(x / landCellSize);
    for (const feature of landIndex.get(cell) || []) {
      if (feature.layer === 'fields' && containsLand(feature, x, y)) return 'dirt';
    }
    const cover = worldCoverClassAt(x, y);
    return cover === 60 ? 'sand' : cover === 40 ? 'dirt' : locations.locate(x, y)?.ground || 'grass';
  }

  let seed = 382017;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  function path(ctx, points, close = false) {
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    if (close) ctx.closePath();
  }

  function shape(ctx, points, fill) {
    ctx.beginPath();
    path(ctx, points, true);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function boundsOf(points) {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const [x, y] of points) {
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
    return { left, top, right, bottom };
  }

  const landCellSize = 1536;
  const landColumns = Math.ceil(width / landCellSize) + 2;
  const landIndex = new Map();
  const landLayers = ['fields', 'forests', 'parks', 'streams', 'water', 'boundary', 'districtBoundary'];
  const land = Object.fromEntries(landLayers.map((layer) => [layer, []]));

  function useLandCells(left, top, right, bottom, visit) {
    const maxY = Math.floor(bottom / landCellSize);
    const maxX = Math.floor(right / landCellSize);
    for (let y = Math.floor(top / landCellSize); y <= maxY; y++) {
      for (let x = Math.floor(left / landCellSize); x <= maxX; x++) visit(y * landColumns + x);
    }
  }

  function geometryRings(geometry) {
    if (Array.isArray(geometry)) return typeof geometry[0]?.[0] === 'number' ? [geometry] : geometry;
    return geometry.rings || (geometry.points ? [geometry.points, ...(geometry.holes || [])] : []);
  }

  function indexLand(layer, geometry, overviewOnly = false, streamed = false) {
      const rings = geometryRings(geometry).filter((ring) => ring.length >= (layer === 'streams' ? 2 : 3));
      if (!rings.length) return null;
      const bounds = boundsOf(rings[0]);
      const feature = { rings, bounds, layer, kind: geometry.kind, width: Number(geometry.width) || 1.1 };
      if (layer === 'water' && !overviewOnly) {
        feature.contains = window.DriveGeography.indexPolygon(rings);
        feature.canFreeze = window.WaterIce.suitable(rings[0], bounds, geometry.kind);
      }
      if (!streamed && (overviewOnly || layer === 'water' || layer === 'boundary' || layer === 'districtBoundary')) land[layer].push(feature);
      if (overviewOnly || layer === 'boundary' || layer === 'districtBoundary') return null;
      useLandCells(bounds.left - 5, bounds.top - 5, bounds.right + 5, bounds.bottom + 5, (key) => {
        if (!landIndex.has(key)) landIndex.set(key, []);
        landIndex.get(key).push(feature);
      });
      return feature;
  }
  for (const layer of landLayers) for (const geometry of district[layer] || []) indexLand(layer, geometry);
  for (const geometry of district.overviewForests || []) indexLand('forests', geometry, true);
  for (const geometry of [...volga?.overviewWater || [], ...window.NeighborGeography?.overviewWater || []]) indexLand('water', geometry, true);

  function drawPath(feature) {
    if (feature.path) return feature.path;
    const result = new Path2D();
    for (const ring of feature.rings || lightRings(feature)) if (ring.length) path(result, ring, feature.layer !== 'streams');
    feature.path = result;
    return result;
  }

  function landIn(left, top, right, bottom) {
    const result = new Set();
    useLandCells(left, top, right, bottom, (key) => {
      for (const feature of landIndex.get(key) || []) {
        const b = feature.bounds;
        if (b.right + 5 >= left && b.left - 5 <= right && b.bottom + 5 >= top && b.top - 5 <= bottom) result.add(feature);
      }
    });
    return result;
  }

  function containsLand(feature, x, y) {
    const { left, top, right, bottom } = feature.bounds;
    if (x < left || x > right || y < top || y > bottom) return false;
    if (feature.contains) return feature.contains(x, y);
    let inside = false;
    for (const ring of feature.rings) if (pointInPolygon(x, y, ring)) inside = !inside;
    return inside;
  }

  function waterAt(x, y) {
    const key = Math.floor(y / landCellSize) * landColumns + Math.floor(x / landCellSize);
    return (landIndex.get(key) || []).find((feature) => feature.layer === 'water' && containsLand(feature, x, y));
  }

  function dry(x, y) { return !waterAt(x, y); }

  function frozenWaterAt(x, y) {
    const conditions = activeWeather();
    if (!(conditions.waterFreeze >= 0.2)) return 0;
    return window.WaterIce.stage(waterAt(x, y), conditions);
  }

  function paintFrozenWater(box) {
    const conditions = activeWeather();
    if (!(conditions.waterFreeze >= 0.2)) return;
    for (const feature of landIn(box.left, box.top, box.right, box.bottom)) {
      if (feature.layer !== 'water') continue;
      const stage = window.WaterIce.stage(feature, conditions);
      if (!stage) continue;
      view.fillStyle = ['transparent', '#a3ccdc74', '#9fc9d9c9', '#c5dfe4e6'][stage];
      view.fill(drawPath(feature), 'evenodd');
      view.strokeStyle = '#d9ece971';
      view.lineWidth = 0.55;
      view.stroke(drawPath(feature));
    }
  }

  function indexBuilding(building) {
    const { x, y, width, height, points } = building;
    const radius = Math.hypot(width, height) / 2;
    const bounds = points ? boundsOf(points) : { left: x - radius, top: y - radius, right: x + radius, bottom: y + radius };
    building.radius = radius;
    building.bounds = bounds;
    useTiles(bounds.left - 5, bounds.top - 5, bounds.right + 5, bounds.bottom + 5, (tile) => tile.buildings.push(building));
  }

  function addBuilding(entry, style) {
      const { left, top, right, bottom } = boundsOf(entry.points);
      const building = {
        ...entry,
        rings: geometryRings(entry),
        x: (left + right) / 2,
        y: (top + bottom) / 2,
        width: right - left,
        height: bottom - top,
        heightMeters: entry.height,
        variant: style,
      };
      indexBuilding(building);
      return building;
  }

  const vegetation = new Map();

  function worldCoverClassAt(x, y) {
    const data = terrain?.landCover;
    if (!data || !terrain?.west || !terrain?.east || !terrain?.north || !terrain?.south) return null;
    const districtBounds = district.geoBounds;
    const longitude = districtBounds.west + x / width * (districtBounds.east - districtBounds.west);
    const latitude = districtBounds.north - y / height * (districtBounds.north - districtBounds.south);
    if (longitude < terrain.west || longitude > terrain.east || latitude < terrain.south || latitude > terrain.north) return null;
    const column = clamp(Math.floor((longitude - terrain.west) / (terrain.east - terrain.west) * data.columns), 0, data.columns - 1);
    const row = clamp(Math.floor((terrain.north - latitude) / (terrain.north - terrain.south) * data.rows), 0, data.rows - 1);
    return data.classes[row * data.columns + column];
  }

  function treesForTile(column, row) {
    const index = tileKey(column, row);
    if (vegetation.has(index)) return vegetation.get(index);
    const x = column * tileSize;
    const y = row * tileSize;
    const tile = tiles.get(index) || emptyTile;
    const cover = [...landIn(x, y, x + tileSize, y + tileSize)];
    const woods = cover.filter((feature) => feature.layer === 'parks' || feature.layer === 'forests');
    const fields = cover.filter((feature) => feature.layer === 'fields');
    const water = cover.filter((feature) => feature.layer === 'water');
    const attempts = woods.length ? 140 : 32;
    const trees = [];
    const oldSeed = seed;
    seed = (527861 + Math.imul(index, 6679303)) >>> 0;
    for (let i = 0; i < attempts; i++) {
      const treeX = x + random() * tileSize;
      const treeY = y + random() * tileSize;
      const size = 1.35 + random() * 3.55;
      if (treeX >= width || treeY >= height) continue;
      const wooded = woods.some((feature) => containsLand(feature, treeX, treeY));
      const coverClass = worldCoverClassAt(treeX, treeY);
      if (!wooded && coverClass !== 10) continue;
      if (fields.some((feature) => containsLand(feature, treeX, treeY))) continue;
      if (water.some((feature) => containsLand(feature, treeX, treeY))) continue;
      if (roadClearance(treeX, treeY) < size + 0.75) continue;
      if (tile.buildings.some((building) => distance(treeX, treeY, building.x, building.y) < building.radius + size + 0.6)) continue;
      trees.push({ x: treeX, y: treeY, size, variant: Math.floor(random() * 8) });
    }
    seed = oldSeed;
    vegetation.set(index, trees);
    if (vegetation.size > 420) vegetation.delete(vegetation.keys().next().value);
    return trees;
  }

  const worldColors = {
    fields: '#76754e',
    forests: '#354f3e',
    parks: '#465b44',
    streams: '#396677',
    water: '#315a65',
  };

  function terrainHash(x, y, seed) {
    let value = Math.imul(x ^ seed, 0x45d9f3b);
    value = Math.imul(value ^ y, 0x45d9f3b);
    value ^= value >>> 16;
    return (value >>> 0) / 4294967295;
  }

  function valueNoise(x, y, cells, seed) {
    const gridX = x / 256 * cells;
    const gridY = y / 256 * cells;
    const left = Math.floor(gridX);
    const top = Math.floor(gridY);
    const smoothX = (gridX - left) ** 2 * (3 - 2 * (gridX - left));
    const smoothY = (gridY - top) ** 2 * (3 - 2 * (gridY - top));
    const a = terrainHash(left % cells, top % cells, seed);
    const b = terrainHash((left + 1) % cells, top % cells, seed);
    const c = terrainHash(left % cells, (top + 1) % cells, seed);
    const d = terrainHash((left + 1) % cells, (top + 1) % cells, seed);
    const upper = a + (b - a) * smoothX;
    const lower = c + (d - c) * smoothX;
    return upper + (lower - upper) * smoothY;
  }

  function createTerrainPattern(colors, seed) {
    const size = graphics === graphicsProfiles.performance ? 128 : 256;
    const texture = document.createElement('canvas');
    texture.width = size;
    texture.height = size;
    const context = texture.getContext('2d');
    const pixels = context.createImageData(size, size);
    const shades = colors.map((color) => [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16)));
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x * 256 / size, v = y * 256 / size;
        const broad = valueNoise(u, v, 4, seed) * 0.42;
        const medium = valueNoise(u, v, 16, seed + 13) * 0.28;
        const small = valueNoise(u, v, 64, seed + 29) * 0.20;
        const grain = valueNoise(u, v, 256, seed + 47) * 0.10;
        // Material-specific grain is baked once into the repeating surface.
        let value = broad + medium + small + grain;
        if(seed===1123) value=0.5+(value-.5)*.42+grain*1.23-.0615;
        if(seed===1297) value+=grain*3-0.15;
        if(seed===1601 && (y%8===0 || (x+(y&8))%16===0)) value*=0.56;
        if(seed===907) value+=0.08*Math.sin(v*1.47+medium*26);
        const shade = value < 0.5 ? 0 : 1;
        const amount = Math.min(0.58, Math.abs(value - 0.5) * 2.05);
        const offset = (y * size + x) * 4;
        for (let channel = 0; channel < 3; channel++) {
          const from = shades[1][channel];
          const to = shades[shade === 0 ? 0 : 2][channel];
          pixels.data[offset + channel] = Math.round(from + (to - from) * amount);
        }
        pixels.data[offset + 3] = 255;
      }
    }
    context.putImageData(pixels, 0, 0);
    return context.createPattern(texture, 'repeat');
  }

  const terrainPatterns = {
    ground: createTerrainPattern(['#44573b', '#63794e', '#829254'], 191),
    fields: createTerrainPattern(['#625d3d', '#76754e', '#92865b'], 307),
    forests: createTerrainPattern(['#2c4236', '#354f3e', '#4a674a'], 491),
    parks: createTerrainPattern(['#3a523b', '#465b44', '#647a52'], 733),
    water: createTerrainPattern(['#294653', '#315a65', '#467483'], 907),
    asphalt: createTerrainPattern(['#42484b', '#5a6266', '#727977'], 1123),
    gravel: createTerrainPattern(['#6c5e4e', '#897a63', '#a08a69'], 1297),
    dirt: createTerrainPattern(['#64553c', '#857353', '#a18a5e'], 1451),
    stone: createTerrainPattern(['#50524e', '#70716b', '#898982'], 1601),
  };

  function geographicLayer(image, source) {
    return { image, ...window.DriveGeography.rasterBounds(geoGrid, source) };
  }

  const terrain = window.AdvancedData;
  const coverageColors = {
    10: [43, 75, 49, 138], 20: [76, 91, 50, 110], 30: [106, 115, 63, 107],
    40: [131, 119, 67, 130], 50: [129, 120, 107, 78], 60: [146, 124, 89, 103],
    80: [45, 83, 100, 95], 90: [65, 100, 71, 97],
  };
  let imageryMode = 'auto';
  const googleProfile = window.DriveMapConfig?.googleOnly === true;
  // The provider stays locked for maps in this profile. An independent
  // local 3D scene temporarily replaces both online layers.
  let googleOnly = googleProfile;
  let overviewImageryView = null;
  let worldFallbackAt = 0, overviewFallbackAt = 0;
  // Do not decode a second provider in parallel on a phone. Cached images
  // remain drawable and the vector background is available immediately.
  function fallbackDue(now, deadline) {
    return imageryMode === 'archive' || !compactTouch || now >= deadline;
  }
  const localImagery = window.LocalImagery.create(geoGrid, [
    ...(terrain?.satellite ? [{
      id: 'gornomariysky-summer', season: 'summer', crs: 'EPSG:4326',
      date: '2025-07-10', resolutionM: 25, tiles: [{ ...terrain, filename: terrain.satellite.filename }],
    }] : []),
    ...window.SatelliteSources,
  ], () => {
    lastMap = 0;
    redrawOverview();
  });

  function buildLandCover() {
    if (!terrain?.landCover) return null;
    const { columns, rows, classes } = terrain.landCover;
    const image = document.createElement('canvas');
    image.width = columns;
    image.height = rows;
    const context = image.getContext('2d');
    const pixels = context.createImageData(columns, rows);
    for (let i = 0; i < classes.length; i++) {
      const rgba = coverageColors[classes[i]];
      if (rgba) pixels.data.set(rgba, i * 4);
    }
    context.putImageData(pixels, 0, 0);
    return geographicLayer(image, terrain);
  }

  const landCover = buildLandCover();

  function paintRaster(ctx, layer, left, top, right, bottom) {
    if (!layer) return;
    const x = Math.max(left, layer.left);
    const y = Math.max(top, layer.top);
    const spanX = Math.min(right, layer.left + layer.width) - x;
    const spanY = Math.min(bottom, layer.top + layer.height) - y;
    if (spanX <= 0 || spanY <= 0) return;
    const factorX = (layer.image.naturalWidth || layer.image.width) / layer.width;
    const factorY = (layer.image.naturalHeight || layer.image.height) / layer.height;
    ctx.drawImage(layer.image, (x - layer.left) * factorX, (y - layer.top) * factorY,
      spanX * factorX, spanY * factorY, x, y, spanX, spanY);
  }

  function paintLand(ctx, x, y, extent=tileSize) {
    const features = [...landIn(x, y, x + extent, y + extent)];
    for (const layer of landLayers) {
      if (layer === 'boundary') continue;
      ctx.fillStyle = terrainPatterns[layer] || worldColors[layer];
      for (const feature of features) {
        if (feature.layer !== layer) continue;
        const geometry = drawPath(feature);
        if (layer === 'streams') {
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = worldColors.streams;
          ctx.lineWidth = feature.width;
          ctx.stroke(geometry);
          continue;
        }
        ctx.fill(geometry, 'evenodd');
        if (layer === 'fields') {
          ctx.save();
          ctx.clip(geometry, 'evenodd');
          ctx.strokeStyle = '#d1bb8033';
          ctx.lineWidth = 0.24;
          ctx.beginPath();
          for (let line = Math.floor((y - x - extent) / 5) * 5; line <= y - x + extent; line += 5) {
            ctx.moveTo(x, x + line);
            ctx.lineTo(x + extent, x + extent + line);
          }
          ctx.stroke();
          ctx.restore();
        }
        if (layer === 'water') {
          ctx.strokeStyle = '#a8c0aa49';
          ctx.lineWidth = 0.85;
          ctx.stroke(geometry);
        }
      }
    }
    if (!features.some((feature) => feature.layer === 'water')) return;
    ctx.save();
    const waves = new Path2D();
    for (let i = 0; i < 40; i++) {
      const startX = x + random() * (extent - 16);
      const startY = y + random() * (extent - 2) + 1;
      const length = 2 + random() * 13;
      if (dry(startX, startY) || dry(startX + length, startY - 0.6)) continue;
      waves.moveTo(startX, startY);
      waves.quadraticCurveTo(startX + length * 0.45, startY + 0.6, startX + length, startY - 0.6);
    }
    ctx.strokeStyle = '#dce9df42';
    ctx.lineWidth = 0.27;
    ctx.stroke(waves);
    ctx.restore();
  }

  function paintParkedCar(ctx, prop, shadow = true) {
    ctx.save();
    ctx.translate(prop.x, prop.y);
    ctx.rotate(prop.angle);
    if (shadow) {
      ctx.fillStyle = '#262d2caa';
      ctx.fillRect(-2.1, -0.65, 4.5, 2.05);
    }
    ctx.fillStyle = prop.color;
    ctx.fillRect(-2.12, -0.89, 4.24, 1.78);
    ctx.fillStyle = '#354748';
    ctx.fillRect(-1.15, -0.72, 0.85, 1.44);
    ctx.fillRect(0.55, -0.72, 0.66, 1.44);
    ctx.restore();
  }

  const roofs = ['#8a6552', '#796653', '#818278', '#667772', '#786155', '#9a7c63', '#8c9082', '#676e64'];

  function traceBuilding(ctx, building) {
    ctx.beginPath();
    for (const ring of building.rings) path(ctx, ring, true);
  }

  function paintBuilding(ctx, building) {
    const { points, x, y, width, height, angle, variant } = building;
    if (!points) {
      art.drawBuilding(ctx, x, y, width, height, angle || 0, variant || 0);
      return;
    }
    if (building.kind === 'pyramid') {
      const facets = ['#e7c68b', '#d2a96f', '#af804d', '#c99459'];
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length];
        const aspect = Math.atan2(by - ay, bx - ax);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ax, ay); ctx.lineTo(bx, by); ctx.closePath();
        ctx.fillStyle = facets[(Math.round(aspect / (Math.PI / 2)) + 4) % 4];
        ctx.fill();
      }
      return;
    }
    paintRoof(ctx, building);
  }

  function paintRoof(ctx, building, outline=true, sun=null, direct=0) {
    const { points, x, y, width, height, variant=0 } = building;
    const roof = drawPath(building);
    const mappedColor = /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(building.color || '') ? building.color : null;
    ctx.fillStyle = mappedColor || (building.kind === 'church' ? '#c3b18b' : building.kind === 'industrial' ? '#8b9087' : roofs[variant % roofs.length]);
    ctx.fill(roof,'evenodd');
    if (graphics.roofDetail && width + height > 7) {
      const light = ctx.createLinearGradient(x - width / 2, y - height / 2, x + width / 2, y + height / 2);
      light.addColorStop(0, building.roof === 'flat' ? '#ecd8a72b' : '#fff0cc44');
      light.addColorStop(0.46, '#fff0cc00');
      light.addColorStop(1, '#2531423d');
      ctx.fillStyle = light;
      ctx.fill(roof,'evenodd');
    }
    if(outline) {
      ctx.strokeStyle = '#2d372d77';
      ctx.lineWidth = 0.36;
      ctx.stroke(roof);
    }
    if (building.roof === 'flat') return;
    ctx.save();
    ctx.clip(roof,'evenodd');
    ctx.fillStyle = '#221e2133';
    if (building.ridgeDirection == null) {
      let longest = 0, angle = 0;
      for (const edge of buildingSides(building)) {
        if (edge.length <= longest) continue;
        longest = edge.length;
        angle = Math.atan2(edge.dy, edge.dx);
      }
      building.ridgeDirection = angle;
    }
    let direction = building.ridgeDirection;
    if (sun && direct > 0.05) {
      const incidence = Math.sin(direction)*sun.east + Math.cos(direction)*sun.north;
      if (incidence < 0) direction += Math.PI;
      ctx.fillStyle = 'rgba(19,31,45,' + (0.10 + 0.27*direct*Math.abs(incidence)) + ')';
    }
    const roofSpan = width + height;
    ctx.translate(x, y);
    ctx.rotate(direction);
    ctx.fillRect(-roofSpan / 2, 0, roofSpan, roofSpan / 2);
    ctx.fillStyle = '#eadac158';
    ctx.fillRect(-roofSpan / 2, -0.16, roofSpan, 0.32);
    if (graphics.roofDetail === 2 && Math.min(width, height) > 5) {
      const interval = Math.max(1.65, roofSpan / 17);
      ctx.fillStyle = '#302a262c';
      for (let seam = -roofSpan / 2; seam < roofSpan / 2; seam += interval) {
        ctx.fillRect(seam, -roofSpan / 2, 0.08, roofSpan);
      }
    }
    ctx.restore();
  }

  function paintBuildingFootprint(ctx, building, fill) {
    const outline = satelliteOverlays.outlines;
    if (!outline && !fill) return;
    ctx.save();
    ctx.fillStyle = 'rgba(214, 194, 160, .36)';
    ctx.strokeStyle = fill ? 'rgba(34, 44, 39, .9)' : 'rgba(252, 226, 174, .85)';
    ctx.lineWidth = 0.42;
    if (building.points) {
      traceBuilding(ctx, building);
      if (fill) ctx.fill('evenodd');
      if (outline) ctx.stroke();
    } else {
      ctx.translate(building.x, building.y);
      ctx.rotate(building.angle || 0);
      if (fill) ctx.fillRect(-building.width / 2, -building.height / 2, building.width, building.height);
      if (outline) ctx.strokeRect(-building.width / 2, -building.height / 2, building.width, building.height);
    }
    ctx.restore();
  }

  function paintRoadTile(ctx, tile, mask=null) {
    const groups = new Map();
    for (const segment of tile.segments) {
      const { width, paving } = segment.road;
      const key = `${width}:${paving}`;
      if (!groups.has(key)) groups.set(key, { width, paving, lines: new Path2D() });
      const { lines } = groups.get(key);
      lines.moveTo(segment.x, segment.y);
      lines.lineTo(segment.endX, segment.endY);
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if(mask){
      // A light stone verge and kerb. Paint all of them before the
      // carriageways so crossings stay open.
      for(const {width,paving,lines} of groups.values()){
        if(paving!=='asphalt'||width<5)continue;
        ctx.strokeStyle='#4f5144';ctx.lineWidth=width+3.46;ctx.stroke(lines);
        ctx.strokeStyle='#ada798';ctx.lineWidth=width+3.18;ctx.stroke(lines);
        ctx.strokeStyle='#928f83';ctx.lineWidth=width+1.6;ctx.stroke(lines);
      }
    }
    for (const { width: roadWidth, lines } of groups.values()) {
      ctx.strokeStyle = '#333f35';
      ctx.lineWidth = roadWidth + (mask ? .84 : 1.8);
      ctx.stroke(lines);
      ctx.strokeStyle = mask ? '#ccc7b4' : '#827f72';
      ctx.lineWidth = roadWidth + (mask ? .5 : 1.05);
      ctx.stroke(lines);
    }
    const narrowFirst = [...groups.values()].sort((a, b) => a.width - b.width);
    const textures = {
      asphalt: terrainPatterns.asphalt, gravel: terrainPatterns.gravel, dirt: terrainPatterns.dirt, stone: terrainPatterns.stone,
      grass: terrainPatterns.ground, sand: '#a19267', mud: '#55463a',
    };
    if(mask){
      // A filtered distance ramp in the red channel lets the GPU place a
      // crisp kerb even at low resolution. Paint every verge before any
      // interior, otherwise intersecting streets would be edged across.
      // Green identifies paved verges. Blue is reserved for water.
      const paved=narrowFirst.filter(g=>g.paving==='asphalt' && g.width>=5);
      for(const [extra,ink] of [[3.3,'#25ff00'],[1.9,'#52ff00'],[.65,'#80ff00'],
        [-.65,'#aeff00'],[-1.95,'#dfff00'],[-3.4,'#ffff00']]){
        mask.strokeStyle=ink;
        for(const {width,lines} of paved){
          mask.lineWidth=width+extra;mask.stroke(lines);
        }
      }
      for(const {width,paving,lines} of narrowFirst){
        if(paving==='asphalt' && width>=5)continue;
        mask.strokeStyle='#950000';mask.lineWidth=width;mask.stroke(lines);
        if(width>2.5){
          mask.strokeStyle='#ca0000';mask.lineWidth=width*.72;mask.stroke(lines);
          mask.strokeStyle='#f00';mask.lineWidth=width*.32;mask.stroke(lines);
        }
      }
    }
    for (const { width: roadWidth, paving, lines } of narrowFirst) {
      ctx.strokeStyle = textures[paving] || textures.asphalt;
      ctx.lineWidth = roadWidth;
      ctx.stroke(lines);
      if(roadWidth>2.5 && (paving==='dirt'||paving==='gravel')){
        // Worn wheel paths either side of the raised centre.
        ctx.strokeStyle='#402e2240';ctx.lineWidth=2.05;ctx.stroke(lines);
        ctx.strokeStyle=textures[paving];ctx.lineWidth=1.13;ctx.stroke(lines);
      } else if(paving==='asphalt' && roadWidth>=5){
        // Keep the edges of the road readable against the verge, even in shadow.
        ctx.strokeStyle='#20293238';ctx.lineWidth=roadWidth;ctx.stroke(lines);
        ctx.strokeStyle=mask?'#efead46a':'#c3c2b135';ctx.lineWidth=roadWidth-.38;ctx.stroke(lines);
        ctx.strokeStyle=textures.asphalt;ctx.lineWidth=roadWidth-.8;ctx.stroke(lines);
        if(graphics!==graphicsProfiles.performance){
          ctx.strokeStyle='#dee7ec16';ctx.lineWidth=roadWidth*.69;ctx.stroke(lines);
          ctx.strokeStyle='#20283212';ctx.lineWidth=roadWidth*.41;ctx.stroke(lines);
        }
      }
    }
    if(mask)return; // The near 3D mesh owns the lane markings.
    ctx.lineCap = 'butt';
    ctx.setLineDash([1.8, 2.05]);
    ctx.strokeStyle = '#ddd6b184';
    ctx.lineWidth = 0.2;
    for (const { width: roadWidth, paving, lines } of narrowFirst) {
      if (roadWidth >= 6.5 && paving === 'asphalt') ctx.stroke(lines);
    }
    ctx.setLineDash([]);
  }

  const sceneCache = new Map();
  const satelliteSceneCache = new Map();
  const satelliteOverlays = {
    roads: readPreference('hm-drive-overlay-roads') !== 'off',
    outlines: readPreference('hm-drive-overlay-outlines') !== 'off',
    buildings: readPreference('hm-drive-overlay-buildings') !== 'off',
    trees: readPreference('hm-drive-overlay-trees') !== 'off',
  };

  function makeSceneTile(column, row, satelliteOverlay = false) {
    const index = tileKey(column, row);
    const content = tiles.get(index) || emptyTile;
    const scene = document.createElement('canvas');
    const tileResolution = graphics.tileScale;
    // One texel of real neighbouring terrain keeps diagonal seams closed.
    // Never overlap translucent satellite overlays.
    const gutter = satelliteOverlay ? 0 : 1;
    scene.width = scene.height = tileSize * tileResolution + 2*gutter;
    // The overlay draws only game objects; transparent pixels must reveal map tiles.
    const ctx = scene.getContext('2d', { alpha: true });
    ctx.imageSmoothingQuality = graphics.roofDetail ? 'high' : 'low';
    const x = column * tileSize;
    const y = row * tileSize;
    ctx.setTransform(tileResolution, 0, 0, tileResolution, gutter-x * tileResolution, gutter-y * tileResolution);
    if (!satelliteOverlay) {
      ctx.fillStyle = locations.locate(x + tileSize / 2, y + tileSize / 2)?.ground === 'sand' ? '#b5a078' : terrainPatterns.ground;
      ctx.fillRect(x - 1, y - 1, tileSize + 2, tileSize + 2);
      paintRaster(ctx, landCover, x-1, y-1, x+tileSize+1, y+tileSize+1);
      const oldSeed = seed;
      seed = 170581 + index * 12227;
      paintLand(ctx, x, y);
      for (let i = 0; i < graphics.specks; i++) {
        const speckX = x + random() * tileSize;
        const speckY = y + random() * tileSize;
        ctx.fillStyle = ['#bbaa7a20', '#31423630', '#a4ab8022'][i % 3];
        ctx.fillRect(speckX, speckY, 0.25 + random() * 1.15, 0.2 + random() * 0.8);
      }
      seed = oldSeed;
    }
    if (!satelliteOverlay || !googleOnly && satelliteOverlays.roads) paintRoadTile(ctx, content);
    for (const prop of content.props) paintParkedCar(ctx, prop);
    for (const building of content.buildings) {
      if (satelliteOverlay) paintBuildingFootprint(ctx, building, satelliteOverlays.buildings);
      else paintBuilding(ctx, building);
    }
    return scene;
  }

  function visibleTrees(bounds, satellite) {
    const nearby = [];
    if (satellite && !satelliteOverlays.trees) return nearby;
    const { left, top, right, bottom } = bounds;
    for (let row = rowAt(top - 8); row <= rowAt(bottom + 8); row++) {
      for (let column = columnAt(left - 8); column <= columnAt(right + 8); column++) {
        for (const tree of treesForTile(column, row)) {
          const reach = tree.size * 1.35;
          if (tree.x + reach >= left && tree.x - reach <= right &&
              tree.y + reach >= top && tree.y - reach <= bottom) nearby.push(tree);
        }
      }
    }
    return nearby;
  }

  const crownHeight = (tree) => 1.7 + tree.size * metersPerUnit * 2.6;

  function treeSeason(focus,now){
    if(matchClimate && matchClimate.season!=='live')return matchClimate.season;
    if(exploring && explorationSeason.value!=='live')return explorationSeason.value;
    return window.WeatherView.seasonAt(viewTime(now,focus),geoGrid.toGeo(focus.x,focus.y).lat);
  }
  const firLights=[];
  function paintOverhead(trees, airborne, focus, focusAltitude) {
    firLights.length=0;
    if (!trees.length && !airborne.length) return;
    const season=treeSeason(focus,lastFrame||performance.now());
    const snow = activeWeather().snow || 0;
    const clearance = playerMode === 'foot' && !survivalWorld?.self.vehicle ? 0.65 : 2.1;
    airborne.sort((a, b) => a.height - b.height);
    const {s,c}=driveView;
    trees.sort((a, b) => a.size - b.size || (a.x-b.x)*s+(a.y-b.y)*c);
    let next = 0;
    for (const tree of trees) {
      const height = crownHeight(tree);
      while (next < airborne.length && airborne[next].height < height) airborne[next++].paint();
      const rise = tree.size*camera.zoom > 3 ? height*projection.rise/metersPerUnit : 0;
      const along=clamp((tree.x-focus.x)*s+(tree.y-focus.y)*c,0,rise/projection.scaleY);
      const gap=distance(focus.x,focus.y,tree.x-s*along,tree.y-c*along);
      if (rise) {
        view.save();
        view.translate(tree.x,tree.y);
        view.rotate(-camera.yaw);
        view.scale(1,1/projection.scaleY);
        view.translate(-tree.x,-tree.y);
      }
      const cover = focusAltitude < height ? clamp((tree.size + clearance - gap) / (clearance + 0.5), 0, 1) : 0;
      const opacity = 1 - 0.85 * cover * cover * (3 - 2 * cover);
      if (rise) {
        const trunk = Math.max(0.09, tree.size*0.09);
        view.save();
        view.globalAlpha *= opacity;
        view.fillStyle='#412f24';
        view.fillRect(tree.x-trunk,tree.y-rise,2*trunk,rise);
        view.fillStyle='#967351';
        view.fillRect(tree.x-trunk,tree.y-rise,trunk*0.65,rise);
        if (rise*camera.zoom>18 && Math.trunc(tree.variant)%3 && season==='winter') {
          view.strokeStyle='#504337';
          view.lineWidth=trunk;
          view.beginPath();
          for(const side of [-1,1]) {
            const base=tree.y-rise*(side>0?0.46:0.58);
            const tip=tree.x+side*tree.size*0.57;
            view.moveTo(tree.x,base);
            view.lineTo(tip,tree.y-rise*0.89);
            view.lineTo(tip+side*tree.size*0.27,tree.y-rise*1.1);
          }
          view.stroke();
        }
        view.restore();
      }
      const conifer = rise && Math.abs(Math.trunc(tree.variant))%3===0;
      if (conifer) {
        // Reuse the same cached crown at two elevations, broad lower branches first.
        const mask=art.drawTree(view, tree.x, tree.y-rise*0.57, tree.size, tree.variant, season, snow,
          graphics.treeDetail, opacity*0.94, camera.zoom*ratio, festival, true);
        const shift=rise*.57/projection.scaleY;
        if(mask)firLights.push({mask,x:tree.x-s*shift,y:tree.y-c*shift,r:tree.size*art.crownMargin,opacity,sy:projection.scaleY});
      }
      const size=conifer ? tree.size*.66 : tree.size;
      const mask=art.drawTree(view, tree.x, tree.y-rise, size, tree.variant, season, snow, graphics.treeDetail, opacity, camera.zoom * ratio, festival);
      if(mask) {
        const shift=rise/projection.scaleY;
        firLights.push({mask,x:tree.x-s*shift,y:tree.y-c*shift,r:size*art.crownMargin,opacity,sy:rise?projection.scaleY:0});
      }
      if (rise) view.restore();
    }
    while (next < airborne.length) airborne[next++].paint();
  }

  function sceneTile(column, row, satelliteOverlay = false) {
    const key = tileKey(column, row);
    const cache = satelliteOverlay ? satelliteSceneCache : sceneCache;
    const cached = cache.get(key);
    if (cached) {
      cache.delete(key);
      cache.set(key, cached);
      return cached;
    }
    const scene = makeSceneTile(column, row, satelliteOverlay);
    cache.set(key, scene);
    const cacheLimit = Math.max(16, Math.floor(15_000_000 / (tileSize * graphics.tileScale) ** 2));
    if (cache.size > cacheLimit) cache.delete(cache.keys().next().value);
    return scene;
  }

  const installedDetails = new Map();
  const propBounds = ({ x, y }) => ({ left: x - 3, top: y - 3, right: x + 3, bottom: y + 3 });
  function attachDetails(records, region) {
    const changes = [];
    for (const { id, layer, geometry } of records) {
      const key = `${region}:${id}`;
      const known = installedDetails.get(key);
      if (known) {
        known.references++;
        continue;
      }
      let feature;
      if (layer === 'roads') {
        feature = { bounds: boundsOf(geometry.points), segments: [] };
        indexRoad(prepareRoad(geometry), (segment) => feature.segments.push(segment));
      } else if (layer === 'buildings') {
        const style = [...id].reduce((hash, char) => Math.imul(hash, 31) + char.charCodeAt(0), 0) >>> 0;
        feature = addBuilding(geometry, style % 8);
      } else if (layer === 'addresses') {
        const [x, y] = geometry.point;
        installedDetails.set(key, { feature: geometry, references: 1 });
        useTiles(x, y, x, y, (tile) => tile.addresses.push(geometry));
        continue;
      } else if (layer === 'props') {
        const { x, y } = geometry;
        feature = geometry;
        useTiles(x - 3, y - 3, x + 3, y + 3, (tile) => tile.props.push(feature));
      } else feature = indexLand(layer, geometry, false, true);
      if (feature) {
        installedDetails.set(key, { feature, references: 1 });
        changes.push(layer === 'props' ? propBounds(feature) : feature.bounds);
      }
    }
    invalidateDetails(changes);
    if (mapOpen) redrawOverview();
  }

  function detachDetails(records, region) {
    const changes = [];
    for (const { id, layer } of records) {
      const key = `${region}:${id}`;
      const entry = installedDetails.get(key);
      if (!entry || --entry.references > 0) continue;
      const { feature } = entry;
      installedDetails.delete(key);
      if (layer === 'addresses') {
        const [x, y] = feature.point;
        useTiles(x, y, x, y, (tile) => { tile.addresses = tile.addresses.filter((item) => item !== feature); }, false, true);
        continue;
      }
      changes.push(layer === 'props' ? propBounds(feature) : feature.bounds);
      if (layer === 'roads') {
        for (const segment of feature.segments) {
          visitRoadTiles(segment, (tile) => {
            const index = tile.segments.indexOf(segment);
            if (index >= 0) tile.segments.splice(index, 1);
          }, false);
        }
      } else if (layer === 'buildings') {
        const { left, top, right, bottom } = feature.bounds;
        useTiles(left - 5, top - 5, right + 5, bottom + 5, (tile) => { tile.buildings = tile.buildings.filter((item) => item !== feature); }, false, true);
      } else if (layer === 'props') {
        const { x, y } = feature;
        useTiles(x - 3, y - 3, x + 3, y + 3, (tile) => { tile.props = tile.props.filter((item) => item !== feature); }, false, true);
      } else {
        const { left, top, right, bottom } = feature.bounds;
        useLandCells(left - 5, top - 5, right + 5, bottom + 5, (cell) => {
          const rest = (landIndex.get(cell) || []).filter((item) => item !== feature);
          if (rest.length) landIndex.set(cell, rest);
          else landIndex.delete(cell);
        });
      }
    }
    invalidateDetails(changes);
  }

  let geometryRevision = 0;
  function invalidateDetails(changes) {
    if (!changes.length) return;
    geometryRevision++;
    const area = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const { left, top, right, bottom } of changes) {
      area.left = Math.min(area.left, left);
      area.top = Math.min(area.top, top);
      area.right = Math.max(area.right, right);
      area.bottom = Math.max(area.bottom, bottom);
      for (let row = rowAt(top - 5); row <= rowAt(bottom + 5); row++) {
        for (let col = columnAt(left - 5); col <= columnAt(right + 5); col++) {
          const key = tileKey(col, row);
          sceneCache.delete(key);
          satelliteSceneCache.delete(key);
          vegetation.delete(key);
        }
      }
    }
    groundWeather.invalidate(area);
    gpu.invalidate(area);
  }

  const elevationGrid = window.WorldElevation.grid(window.ElevationData, geoGrid);
  const landmarkHeights = (window.LandmarkElevation || []).map((data) => window.WorldElevation.grid(data, geoGrid));
  function groundHeight(x, y) {
    const height = elevationGrid.sample(x, y);
    if (height !== null) return height;
    for (const grid of landmarkHeights) {
      const local = grid.sample(x, y);
      if (local !== null) return local;
    }
    return null;
  }
  const terrainMesh = window.TerrainMesh.create(canvas, groundHeight, metersPerUnit, {
    stage:byId('worldSurface'),field:byId('reliefField'),shift:byId('reliefShift')
  });
  function projectGround(enabled,box,pose,bearing,online,now) {
    const rise=projection.lift*Number(heightFactor.value);
    const economy=compactTouch || graphics===graphicsProfiles.performance;
    terrainMesh.render(enabled && rise>0 && (!online || terrainMesh.satellite),box,pose,rise,bearing,
      online ? {now,width:viewportWidth,height:viewportHeight,economy} : null, economy);
  }
  const gradeAt = window.WorldElevation.grade(groundHeight, metersPerUnit);
  const measuredRadiance = window.WorldElevation.grid(window.NightRadianceData, geoGrid).sample;
  // Outside VIIRS coverage estimate urban glow only from loaded features.
  function radianceAt(x,y) {
    const measured = measuredRadiance(x,y);
    if (measured !== null) return measured;
    const tile = tileAt(x,y);
    let density = 0;
    for (const building of tile.buildings) {
      if (/shed|garage|ruins|barn/.test(building.kind)) continue;
      density += Math.min(7, 0.6 + building.width * building.height / 280 + (building.levels || 0) * 0.5);
      if (density >= 22) break;
    }
    return Math.min(52, density * 2.2 + (tile.segments.some(segment => segment.road.lit === 'yes') ? 6 : 0));
  }
  const environment = { grade: gradeAt, metersPerUnit, height: groundHeight, radiance: radianceAt };
  const terrainWeather = window.EnvironmentView.create(environment);
  const mapTerrain = window.EnvironmentView.create(environment);
  const mapReliefSun = { altitude: 35, east: -Math.SQRT1_2, north: Math.SQRT1_2 };
  const nightScene = window.NightScene.create({ layout: nightFixtures, walls: lightWalls, ambient: terrainWeather.lights });
  const groundWeather = window.SurfaceWeather.create({
    workBudgetMs: 3,
    ground: surfaceAt,
    clear: (x, y) => x >= 0 && y >= 0 && x < width && y < height && dry(x, y) && !hitsBuilding(x, y),
    elevation: groundHeight,
    sheltered: (x, y) => {
      for (const { bounds } of tileAt(x, y).buildings) {
        if (x >= bounds.left - 5 && x <= bounds.right + 5 && y >= bounds.top - 5 && y <= bounds.bottom + 5) return 1;
      }
      return worldCoverClassAt(x, y) === 10 ? 0.65 : 0.18;
    },
  });
  function createChunks(manifest) {
    return window.DriveGeoChunks.create({
      manifest, attach: attachDetails, detach: detachDetails,
      async fetchChunk(filename) {
        const response = await fetch(filename, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error(`Geography HTTP ${response.status}`);
        return response.json();
      },
    });
  }
  const detailChunks = createChunks(window.GeographyRegions);
  const networkChunks = createChunks({ regions: [...volga?.regions || [], ...window.NeighborGeography?.networkRegions || [], ...locations.manifest('network').regions] });
  let pendingDeparture = null;
  let detailsLoading = false;
  let geographyWaitSince = null;

  function detailAround({ x, y }, margin = 460, preload = margin) {
    const box = (reach) => ({ left: x - reach, right: x + reach, top: y - reach, bottom: y + reach });
    const local = box(margin);
    return ensureGeography(local, preload === margin ? local : box(preload));
  }

  function ensureGeography(local, preload) {
    const networkReady = networkChunks.ensure(local, preload);
    return detailChunks.ensure(local, preload) && networkReady;
  }

  const stoppedCar = { speed: 0, drift: 0, accel: 0, yawRate: 0, steering: 0, tyreSlip: 0, contact: [] };
  let flashlightOn = false;
  const car = { x: 0, y: 0, angle: 0, ...stoppedCar };
  const pedestrian = { x: 0, y: 0, angle: 0 };
  let exploring = false, exploreSpawn = null;
  const explorationPanel = byId('explorationPanel'), explorationButton = byId('explorationButton');
  const explorationWeather = byId('explorationWeather'), explorationSeason = byId('explorationSeason');
  const explorationTime = byId('explorationTime'), explorationCollision = byId('explorationCollision');
  const explorationVehicle = byId('explorationVehicle');
  const explorationPresets=window.WeatherView.presets;
  let matchClimate=null;
  function activeWeather() {
    return explorationPresets[matchClimate?.weather] || (exploring && explorationPresets[explorationWeather.value]) || weather.current;
  }
  function viewTime(now,focus){
    const actual=worldClock.now(now);
    if(!matchClimate && !exploring) return actual;
    const actor=focus || activeActor();
    const {lat,lon}=geoGrid.toGeo(actor.x,actor.y);
    return window.WeatherView.climateTime(actual,matchClimate || {season:explorationSeason.value,time:explorationTime.value},lat,lon);
  }
  const weatherStatus = byId('weatherStatus');
  const weather = window.DriveWeather.create(geoGrid, (conditions) => {
    if (explorationPresets[matchClimate?.weather] || exploring && explorationPresets[explorationWeather.value]) return;
    weatherStatus.textContent = conditions.label;
    weatherStatus.title = conditions.windSpeed ? `Ветер ${Math.round(conditions.windSpeed)} м/с · Open-Meteo` : 'Погода от Open-Meteo';
  });
  const atmosphere = window.WeatherView.create(reducedMotion);
  const worldClock = window.WeatherView.clock(Date.now(), performance.now());
  const timeLabel = byId('worldTime');
  let displayedMinute;
  let playerMode = 'car';
  let playerHealth = 3;
  let playerScore = 0;
  let deathTimer = 0;
  let combatCommand = null;
  let streetCombat = null;
  let ammoSupplyMap = null;
  const findAmmoButton = byId('findAmmoButton');
  const ammoMapLegend = byId('ammoMapLegend');
  let bodyAck = null;
  let motionEpoch = 0;
  const visibleShots = [];
  const seenShots = new Set();
  const { models: carModels, catalog: carCatalog, normalizeId } = window.DriveCars;
  const races = window.MariElRaces;
  const nickname = byId('playerNickname');
  nickname.value = readPreference('hm-player-name') || '';
  nickname.addEventListener('change', () => {
    nickname.value = nickname.value.normalize('NFC').replace(/[^\p{L}\p{N}\p{M} _.-]/gu, '').trim().slice(0,24);
    storePreference('hm-player-name', nickname.value);
  });
  let selectedCar = 'vaz';
  const driftToggle = byId('driftToggle');
  const driftStatus = byId('driftStatus');
  let driftChain = 0;
  let driftGrace = 0;
  let driftBest = Math.max(0, Number(readPreference('hm-drive-drift-best')) || 0);
  let nitroCharge = 100;
  let nitroActive = false;
  // The range that works at walking speed is too narrow for fast traffic.
  // Keep the user's framing for each, and let the existing camera ease between them.
  function storedZoom(key, fallback) {
    const value = Number.parseInt(readPreference(key), 10);
    return Number.isInteger(value) && value>=0 && value<cameraSteps.length ? value : fallback;
  }
  const carZoomKey = 'hm-driving-zoom-step';
  const footZoomKey = 'hm-walking-zoom-step';
  const camera = { x: 0, y: 0, yaw:0, zoom: 6, mode: storedZoom(carZoomKey,3), walkingMode:storedZoom(footZoomKey,4) };
  const worldSight = window.WorldSight.create();
  let yandexReady = false;
  let yandexApiLoading = false;
  let yandexOverviewCreated = false;
  const keys = new Set();
  const touch = new Map();
  const stick = { id: null, x: 0, y: 0 };
  const touchStick = byId('touchStick'), touchKnob = byId('touchKnob');
  let aimPointer = null, aimTouch=null;
  function releaseAim(){
    if(!aimTouch) return;
    touch.delete(aimTouch.id);
    aimTouch=null;
    byId('touchFire').classList.remove('is-pressed');
  }
  const particles = [];
  const skidMarks = [];
  const multiplayerPlayers = new Map();
  let multiplayerId = '';
  let multiplayerTimer = 0;
  const codeActions = {
    KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
    KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'brake',
    ShiftLeft: 'nitro', ShiftRight: 'nitro',
    KeyX: 'slow',
  };
  function buttonAction(name) {
    for (const key of keys) if (codeActions[key] === name) return true;
    for (const pressed of touch.values()) if (pressed === name) return true;
    return false;
  }
  function axis(positive, negative, value) {
    return clamp(value + Number(buttonAction(positive)) - Number(buttonAction(negative)), -1, 1);
  }
  function drivePedal() {
    const gas = buttonAction('up'), back = buttonAction('down');
    if (gas || back) return Number(gas) - Number(back);
    if (playerMode === 'car' && !survivalWorld) {
      for (const pressed of touch.values()) if (pressed === 'nitro') return 1;
    }
    return -stick.y;
  }
  function action(name) {
    if(name==='nitro' && stick.sprint && playerMode==='foot' && !survivalWorld?.self.vehicle) return true;
    return buttonAction(name) || (name === 'up' ? stick.y < -0.28 : name === 'down' ? stick.y > 0.28 :
      name === 'left' ? stick.x < -0.28 : name === 'right' && stick.x > 0.28);
  }
  function resetStick() {
    stick.sprint=false;
    touchStick.classList.remove('is-sprinting');
    stick.id = null;
    stick.x = stick.y = 0;
    touchKnob.style.transform = 'translate(-50%, -50%)';
  }
  function clearTouch() {
    releaseAim();
    touch.clear();
    resetStick();
  }
  let mapOpen = false;
  let lastFrame = 0;
  let lastMap = 0;
  let lastHud = 0;
  let lastStreet = '';
  let dustTime = 0;
  let viewportWidth = 1;
  let viewportHeight = 1;
  let ratio = 1;
  let audio = null;
  let muted = readPreference('hm-drive-muted') === 'on';
  let soundPosition = null;
  const footsteps=window.GameAudio.createFootfalls();
  let soundWalking = 0, lastMotor;
  let soundElapsed = 0;
  let engineSound = {};
  let selectedStart = district.spawn;
  let crossing = null;
  const ferryRoutes = [];
  const traffic = window.RoadTraffic.create(segments, lineworkIn, (x, y) => dry(x, y) && !hitsBuilding(x, y), {
    connections(segment, forward) {
      const x = forward ? segment.endX : segment.x;
      const y = forward ? segment.endY : segment.y;
      const connections = [];
      for (const other of tileAt(x, y).segments) {
        if (other.x === x && other.y === y) connections.push({ segment: other, forward: true });
        if (other.endX === x && other.endY === y) connections.push({ segment: other, forward: false });
      }
      return connections;
    },
  });
  const settingsButton = byId('settingsButton');
  const settingsPanel = byId('settingsPanel');
  const closeSettingsButton = byId('closeSettingsButton');
  const colorInput = byId('carColor');
  const freeAssist=byId('freeAssist');
  const savedAssist=readPreference('hm-free-assist');
  freeAssist.value=['arcade','realistic'].includes(savedAssist)?savedAssist:'balanced';
  freeAssist.addEventListener('change',()=>storePreference('hm-free-assist',freeAssist.value));
  const carModelInput = byId('carModel');
  const densityInput = byId('trafficDensity');
  const densityValue = byId('trafficDensityValue');
  const ferryPrompt = byId('ferryPrompt');
  const ferryButton = byId('ferryButton');
  const ferryStatus = byId('ferryStatus');
  const activityHint = byId('activityHint');
  let settingsOpen = false;
  let ferryNearby = null;
  let carColor = colorInput.value || '#b64833';
  let activityNotice = '';
  let activityNoticeUntil = 0;
  const nitroFill = byId('nitroFill');
  const nitroPercent = byId('nitroPercent');
  const nitroReadout = document.querySelector('.nitro-readout');
  let vehicleCommand = null;
  let sharedVehicleId = null;
  let personalCar = null;
  let sharedFleetOnline = false;
  let fleetById = new Map();
  let ownedVehicle = null;
  let passenger = null;
  let networkTraffic = null;
  let npcReactions = [];
  const streetPedestrians = new Map();
  let policeCalls = [];
  let wanted = null;
  let localPoliceCall = null;
  let lastPoliceStatus = '';
  const policeStatus = byId('policeStatus');
  let survivalWorld = null;
  let survivalCommand = null;
  let survivalFireAt = 0;
  const survivalPoses = new Map();
  const survivalVehicleTracks = new Map();
  const heardSurvival = new Set();
  const survivorMotion = new Map();
  let survivalPlayback;
  const survivalButton = byId('survivalButton');
  const survivalMenu = byId('survivalMenu');
  const survivalStatus = byId('survivalStatus');
  let choosingBattleSpawn = false;
  let previousBattleMapHint = '';
  const battleUI = window.BattleUI.create({ get: byId, playerId: () => multiplayerId,
    playerName: (id) => races.playerName(id),
    pickSpawn: (kind) => {
      if (survivalCommand || battleUI.state?.phase !== 'lobby') return;
      choosingBattleSpawn = kind;
      previousBattleMapHint = spawnStatus.textContent;
      spawnStatus.textContent = kind === 'zone' ? 'Отметьте точку, которая должна войти в первую зону.' :
        'Щёлкните по карте. Сервер выберет ближайший свободный старт в зоне матча.';
      battleUI.setOpen(false);
      setMap(true);
    },
    request: (action, code, options) => {
      if (action === 'battle-create') {
        const { x, y } = activeActor();
        const area = locations.locate(x, y);
        if (area && area !== locations.primary) options = { ...options, spawn: { x, y } };
      }
      requestSurvival(action, code, null, options);
    },
    admit: (action) => {
      if (!multiplayerId) return 'Подключитесь к игровому серверу.';
      if (survivalCommand) return 'Дождитесь ответа сервера.';
      if (action === 'leave') return '';
      if (exploring || survivalWorld && !survivalWorld.battle || sharedVehicleId || passenger ||
          vehicleCommand || crossing || races.teleportLocked()) return 'Выйдите из другого режима, общего транспорта или гонки.';
      return '';
    },
    show: () => {
      setGameMenu(false);
      survivalMenu.hidden = true;
      survivalButton.setAttribute('aria-expanded', 'false');
      setInventory(false);
      clearTouch();
      keys.clear();
    },
    play: () => { if (!muted && !document.hidden) audio?.play('battle-warning', 0.8); },
  });
  const survivalResumeButton = byId('survivalResume');
  const survivalImport = byId('survivalImport');
  const survivalExport = byId('survivalExport');
  const validProfile = (key) => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
  const profilePreference = 'hm-survival-profile';
  const profileTab = 'hm-survival-tab-profile';
  const resumeTab = 'hm-survival-tab-active';
  function readTab(key) {
    try { return window.sessionStorage.getItem(key); } catch { return null; }
  }
  function writeTab(key, value) {
    try {
      if (value) window.sessionStorage.setItem(key, value);
      else window.sessionStorage.removeItem(key);
    } catch {}
  }
  let survivalProfile = readTab(profileTab);
  const gameMenu = byId('gameMenu');
  const gameMenuButton = byId('gameMenuButton');
  const closeGameMenu = byId('closeGameMenu');
  const fullscreenButton = byId('fullscreenButton');
  const fullscreenHint = byId('fullscreenHint');
  const fullscreenRoot = document.documentElement;
  const fullscreenActive = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const canFullscreen = () => fullscreenRoot?.requestFullscreen ? document.fullscreenEnabled !== false :
    !!fullscreenRoot?.webkitRequestFullscreen && document.webkitFullscreenEnabled !== false;
  function syncFullscreen() {
    const active = fullscreenActive();
    const app = window.navigator?.standalone || window.matchMedia?.('(display-mode: standalone)').matches;
    fullscreenButton.textContent = active ? 'В оконный режим' : 'На весь экран';
    fullscreenButton.setAttribute('aria-pressed',String(active));
    fullscreenButton.hidden = !active && !canFullscreen();
    fullscreenHint.hidden = !fullscreenButton.hidden;
    if (fullscreenButton.hidden) fullscreenHint.textContent = app ?
      'Игра уже открыта отдельным приложением.' :
      'Браузер не поддерживает полный экран для игры. На телефоне добавьте игру на экран «Домой» через меню браузера и запустите с иконки.';
  }
  async function toggleFullscreen() {
    if (fullscreenButton.disabled) return;
    if (!fullscreenActive() && !canFullscreen()) {
      showActivityNotice('Полный экран недоступен в этом браузере.');
      return;
    }
    fullscreenButton.disabled = true;
    try {
      // Include dialogs, touch controls and the SDK surfaces in the same viewport.
      if (fullscreenActive()) {
        await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      } else if (fullscreenRoot.requestFullscreen) {
        await fullscreenRoot.requestFullscreen({navigationUI:'hide'});
      } else {
        await fullscreenRoot.webkitRequestFullscreen();
      }
      if (gameMenu.open) setGameMenu(false);
    } catch {
      fullscreenError();
    } finally {
      fullscreenButton.disabled = false;
    }
  }
  function fullscreenError() {
    syncFullscreen();
    const message = 'Браузер отклонил переключение полного экрана. Откройте игру в отдельной вкладке и повторите.';
    if (gameMenu.open) {
      fullscreenHint.textContent = message;
      fullscreenHint.hidden = false;
    } else showActivityNotice(message);
  }
  const hudRegion = byId('hudRegion');
  let settingsFromMenu = false;

  function setGameMenu(open) {
    if (Boolean(gameMenu.open) === open) return;
    gameMenuButton.setAttribute('aria-expanded', String(open));
    if (open) {
      if (welcomeUntil > 0) {
        welcomeUntil = -1;
        storePreference(welcomeKey, 'seen');
      }
      clearInput();

      gameMenu.hidden = false;
      syncFullscreen();
      byId('menuRegion').textContent = byId('hudRegion').textContent;
      window.WorldVolume.landscape(byId('menuLandscape'), carModels[selectedCar], carColor);
      gameMenu.showModal();
      closeGameMenu.focus();
    } else {
      gameMenu.close();
      gameMenu.hidden = true;
      gameMenuButton.focus();
    }
  }

  function clearInput() {
    keys.clear();
    clearTouch();
    for (const button of document.querySelectorAll('[data-action]')) button.classList.remove('is-pressed');
  }
  const survivalDifficulty = byId('survivalDifficulty');
  const survivalMapPick = byId('survivalMapPick');
  const survivalMapPickStatus = byId('survivalMapPickStatus');
  const survivalMapConfirm = byId('survivalMapConfirm');
  const survivalSpawnStatus = byId('survivalSpawnStatus');
  const survivalClearSpawn = byId('survivalClearSpawn');
  let choosingSurvivalSpawn = false;
  let survivalSpawnCandidate = null;
  let survivalSpawn = null;
  const scenarios = window.SurvivalScenarios;
  for (const [id, { label }] of Object.entries(scenarios.difficulty)) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = label;
    survivalDifficulty.append(option);
  }
  const inventoryButton = byId('inventoryButton');
  const windowButton = byId('survivalWindow');
  const inventoryPanel = byId('survivalInventory');
  const inventoryUI = window.GameInventory.create({
    get: byId, request: (action, item, options) => requestSurvival(action, null, item, options),
    read: readPreference, write: storePreference,
  });
  const paceLabel = byId('survivalPace');
  const paceName = byId('survivalPaceName');
  const touchPace = byId('touchSurvivalPace');
  const touchBrake = byId('touchBrake');
  const touchDodge = byId('touchDodge');
  const touchWeapon = byId('touchWeapon');
  const touchSwap = byId('touchSwap');
  const paceNames = { walk: 'Шаг', slow: 'Тихий шаг', crouch: 'Крадётесь', sprint: 'Бег', run: 'Бег' };
  const touchPaces = ['walk', 'slow', 'crouch'];
  let walkingStance = 'walk';
  const survivalItems = window.SurvivalItems;

  function survivalPace(controlsOpen = true) {
    if (survivalWorld?.self.vehicle) return 'walk';
    if (walkingStance === 'crouch') return 'crouch';
    if (controlsOpen && action('nitro')) return 'sprint';
    if (walkingStance === 'slow' || controlsOpen && action('slow')) return 'slow';
    return 'walk';
  }

  function updateSurvivalPace() {
    const onFoot = Boolean(survivalWorld && !survivalWorld.self.vehicle);
    paceLabel.hidden = touchPace.hidden = !onFoot;
    touchDodge.hidden = !onFoot;
    touchDodge.disabled = !survivalWorld?.self.dodgeReady;
    const held = survivalWorld ? survivalWorld.self.weapon : streetCombat?.weapon;
    const spec = survivalItems[held]?.weapon;
    const attackName = spec?.ammo ? 'Огонь' : 'Удар';
    const attack = byId('touchFire');
    if (attack.textContent !== attackName) {
      attack.textContent = attackName;
      attack.setAttribute('aria-label', attackName);
    }
    const armedOnStreet = !exploring && !survivalWorld && playerMode === 'foot' && Boolean(streetCombat);
    touchSwap.hidden = !armedOnStreet;
    touchWeapon.hidden = survivalWorld ? !onFoot || !spec : !armedOnStreet || !spec?.ammo;
    touchWeapon.textContent = spec?.ammo ? 'Зарядить' : 'Бросить';
    const riding = survivalWorld?.self.vehicle;
    const airborne = survivalWorld?.self.airborne;
    touchBrake.hidden = survivalWorld ? !riding || survivalWorld.self.seat !== 0 : playerMode === 'foot' || Boolean(passenger || crossing);
    byId('touchNitro').hidden = Boolean(riding || airborne || passenger || crossing);
    if (airborne) {
      touchPace.hidden = touchDodge.hidden = touchWeapon.hidden = paceLabel.hidden = true;
      return;
    }
    if (!onFoot) return;
    const label = paceNames[survivalWorld.self.gait] || paceNames[survivalPace()];
    if (paceName.textContent !== label) paceName.textContent = label;
    const selected = paceNames[walkingStance];
    if (touchPace.textContent !== `${selected} ↻`) {
      touchPace.textContent = `${selected} ↻`;
      touchPace.setAttribute('aria-label', `${selected}. Сменить походку`);
    }
  }

  function equippedWeapon(self) {
    const tool = self.handItem || (self.optics ? 'binoculars' : null);
    if (tool && !survivalItems[tool]?.weapon) return survivalItems[tool]?.label || 'Без оружия';
    if (!self.weapon) return 'Без оружия';
    const item = survivalItems[self.weapon];
    const gear = self.equipment[self.weapon];
    if (self.reloading) return `${item.label} · перезарядка`;
    const status = item.weapon.ammo ? `${gear.rounds}/${self.inventory[item.weapon.ammo] || 0}` : `${gear.condition}%`;
    return `${item.label} · ${status}`;
  }

  function setInventory(open) {
    inventoryPanel.hidden = !(open && survivalWorld && (!survivalWorld.battle || survivalWorld.self.health > 0));
    gameRoot.classList.toggle('pack-open', !inventoryPanel.hidden);
    inventoryButton.setAttribute('aria-expanded', String(!inventoryPanel.hidden));
    inventoryUI.closeContext();
    byId('inventoryFeedback').hidden = true;
    if (!inventoryPanel.hidden) {
      clearTouch();
      inventoryPanel.scrollTop = 0;
      survivalMenu.hidden = true;
      survivalButton.setAttribute('aria-expanded', 'false');
      battleUI.setOpen(false);
      updateInventory();
    }
  }

  function updateInventory() {
    const self = survivalWorld?.self;
    inventoryButton.hidden = !self;
    inventoryUI.render(survivalWorld);
    const down = byId('survivalDown');
    down.hidden = !self || self.health > 0 || Boolean(survivalWorld?.battle);
    if (!down.hidden) {
      byId('survivalDownText').textContent = survivalWorld.phase === 'lost' ?
        'Группа погибла. Можно выйти в меню и начать новую сессию.' :
        self.assisted?'Напарник помогает вам. Дождитесь окончания.':
        'Вы на земле. Вас можно унести и поднять аптечкой. Зов слышат и заражённые.';
      const call=byId('survivalCall');
      call.hidden=survivalWorld.phase==='lost' || !!self.assisted;
      call.disabled=self.callWait>0;
      const caption=self.callWait?'Повторить через '+self.callWait+' с':'Позвать на помощь';
      if(call.textContent!==caption) call.textContent=caption;
    }
    if (!self) { if (!inventoryPanel.hidden) setInventory(false); return; }
    if (inventoryPanel.hidden) return;
    byId('recordCache').hidden=!!survivalWorld.battle || !survivalWorld.container || !self.inside;
    const carried = Object.entries(self.inventory);
    const outerwear = survivalItems[self.outerwear]?.label;
    const values = { Weapon: equippedWeapon(self),
      Coat: outerwear || (self.coat ? 'Зимняя куртка' : self.baseLayer ? 'Тёплая одежда' : 'Лёгкая одежда'),
      Pack: self.pack ? survivalItems.backpack.label : 'Без рюкзака',
      Weight: `${carried.length}/${self.slots} · ${self.weight.toFixed(1)}/${self.capacity} кг`,
      Fed: `${Math.round(self.needs.fed)}%`, Thirst: `${Math.round(self.needs.thirst)}%`,
      Warmth: `${Math.round(self.needs.warmth)}%`, Stamina: `${Math.round(self.needs.stamina)}%`,
      Wounds: self.needs.wounds ? String(self.needs.wounds) : 'Нет' };
    for (const [field, text] of Object.entries(values)) {
      const value = byId('inventory' + field);
      if (value.textContent !== text) value.textContent = text;
    }
  }
  const gameRoot = document.querySelector('main');

  function requestSurvival(action, code, item, options = {}) {
    if (survivalCommand) return;
    if (battleUI.state && ['join', 'create', 'resume'].includes(action)) return;
    if (survivalWorld?.battle && survivalWorld.self.health <= 0 && !['leave','battle-rematch'].includes(action)) return;
    if (!survivalWorld && (sharedVehicleId || passenger || vehicleCommand || crossing || races.teleportLocked())) {
      survivalStatus.textContent = 'Выйдите из общего транспорта или завершите гонку.';
      return;
    }
    if (['join', 'create'].includes(action) && !validProfile(options.profileKey)) {
      const profileKey = validProfile(survivalProfile) ? survivalProfile :
        Array.from(window.crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
      options = { ...options, profileKey };
    }
    survivalCommand = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, action, code, item, ...options,
      ...(survivalSpawn && ['join', 'create'].includes(action) ? { spawn: survivalSpawn } : {}),
      ...(!code && ['join', 'create'].includes(action) ? { level: survivalDifficulty.value } : {}) };
  }

  function survivalGoal() {
    const self = survivalWorld.self;
    if (self.airborne === 'plane') return compactTouch ? 'На борту · нажмите «Прыжок»' : 'На борту · E — выпрыгнуть';
    if (self.airborne && compactTouch) return Math.round(self.dropHeight)+' м · стик для управления · '+
      (self.airborne==='fall' ? 'нажмите «Купол»' : 'парашют раскрыт');
    if (self.airborne) return `${Math.round(self.dropHeight)} м · WASD — управление${self.airborne === 'fall' ? ' · E — раскрыть парашют' : ' · парашют раскрыт'}`;
    if (self.downed) return `Вы сбиты · помощь напарника · ${Math.ceil(self.bleedTime / 1000)} с`;
    if (self.reviveTime) return `Поднимаете напарника · ${Math.ceil(self.reviveTime / 1000)} с`;
    if (survivalWorld.battle?.flight) return 'Идёт высадка · ищите снаряжение';
    if (survivalWorld.battle) return battleUI.summary();
    if(self.work) return self.work.label+' · '+(self.work.left/1000).toFixed(1)+' с · шаг отменит';
    if(self.workNote) return self.workNote;
    if(self.carrying) return 'Несёте напарника · опустить в рюкзаке';
    if(self.distress){
      const call=self.distress;
      const direction=['востоке','юго-востоке','юге','юго-западе','западе','северо-западе','севере','северо-востоке'][(call.bearing+8)%8];
      return call.name+' зовёт на помощь '+(call.range<5?'рядом':'на '+direction+' · около '+call.range+' м');
    }
    if(self.casualty) return 'Напарник упал · откройте рюкзак для эвакуации';
    if(self.patient) return 'Рядом раненый · помощь в рюкзаке';
    if(survivalWorld.radio) return survivalWorld.radio.from+' · '+survivalWorld.radio.message+' · метка на карте';
    if(!self.health && survivalWorld.phase!=='lost') return self.assisted?'Напарник рядом':'Позовите на помощь';
    const { phase, population } = survivalWorld;
    if (phase === 'lost') return 'Группа погибла';
    return population.residents ? `Местные заражённые: ${population.residents}` :
      population.total ? 'Местные заражённые погибли · возможны орды' : 'Местные заражённые не замечены';
  }

  function receiveSurvival(state, pending, error, battlePacket = false) {
    if (survivalCommand === pending) survivalCommand = null;
    if (!state) {
      if (survivalWorld) {
        const endedBattle = Boolean(survivalWorld.battle);
        survivalWorld = null;
        survivalPoses.clear();
        survivalVehicleTracks.clear();
        survivorMotion.clear();
        heardSurvival.clear();
        walkingStance = 'walk';
        gameRoot.classList.remove('is-survival');
        byId('gameModeLabel').textContent = 'Свободная поездка';
        document.title = 'Поволжье · Свободная поездка';
        playerHealth = 3;
        reset();
        if (!endedBattle && pending?.action !== 'leave' && validProfile(survivalProfile)) {
          requestSurvival('resume', null, null, { profileKey: survivalProfile });
        }
      }
      if (!battlePacket && pending?.action === 'leave') {
        writeTab(resumeTab, null);
        survivalStatus.textContent = error === 'save' ? 'Игрок вышел, но сервер не смог записать сохранение на диск.' : 'Персонаж оставлен в сессии.';
      }
      if (pending && ['join', 'create', 'resume'].includes(pending.action)) {
        const errors = { busy: 'Выйдите из общего транспорта или завершите гонку.',
          online: 'Персонаж уже в игре. Закройте другую вкладку и повторите через несколько секунд.',
          invalid: 'Проверьте код персонажа.', full: 'Сессия заполнена.', lost: 'Группа погибла.',
          spawn: 'Рядом с отметкой нет проходимой суши. Выберите другое место на карте.',
          missing: pending.action === 'resume' ? 'Сохранение персонажа на этом сервере не найдено.' : 'Сессия не найдена.' };
        survivalStatus.textContent = errors[error] || 'Сессия недоступна.';
      }
      return;
    }
    const entering = !survivalWorld;
    if (entering) {
      if (!state.battle) setSurvivalSpawn(null);
      gameRoot.classList.add('is-survival');
      const modeLabel = state.battle?.practice ? 'Тренировка' : state.battle ? 'Королевская битва' : 'Зомби-выживание';
      byId('gameModeLabel').textContent = modeLabel;
      document.title = `Поволжье · ${modeLabel}`;
      survivalMenu.hidden = true;
      survivalButton.setAttribute('aria-expanded', 'false');
      setMap(false);
      combatCommand = streetCombat = null;
      visibleShots.length = 0;
      multiplayerPlayers.clear();
      networkTraffic = [];
      clearStreetLife();
      worldActors.setFleet([]);
      worldActors.travel();
      playerMode = 'foot';
    }
    if (pending && state.self.ack?.id === pending.id && state.self.ack.message) {
      showActivityNotice(state.self.ack.message);
      if (!inventoryPanel.hidden) {
        const feedback = byId('inventoryFeedback');
        feedback.hidden = false;
        feedback.textContent = state.self.ack.message;
      }
      if (!state.battle && validProfile(pending.profileKey)) {
        survivalProfile = pending.profileKey;
        writeTab(profileTab, survivalProfile);
        storePreference(profilePreference, survivalProfile);
        survivalImport.value = '';
      }
    }
    if (entering && !state.battle && validProfile(survivalProfile)) writeTab(resumeTab, '1');
    if (!state.buildings) state.buildings = survivalWorld?.buildings || [];
    if (!state.vehicles) state.vehicles = [];
    survivalWorld = state;
    if (state.battle && state.self.health <= 0 && !inventoryPanel.hidden) setInventory(false);
    for (const { id, kind, level, pan } of state.sounds || []) {
      if (heardSurvival.has(id)) continue;
      heardSurvival.add(id);
      if (!muted && !document.hidden) audio?.play(kind, level, pan);
    }
    while (heardSurvival.size > 120) heardSurvival.delete(heardSurvival.values().next().value);
    if (pending?.action === 'inspect' && state.self.ack?.id === pending.id && state.container) setInventory(true);
    inventoryUI.render(survivalWorld);
    const stamp = state.simulationTime ?? worldClock.now(performance.now());
    if (entering) survivalPlayback = window.MotionTrack.presentationClock(185, 66);
    survivalPlayback.observe(stamp, worldClock.now(performance.now()));
    const people = [...state.team.filter((actor) => actor.id !== state.self.id), ...state.zombies, state.self];
    const visibleIds = new Set(people.map(({ id }) => id));
    for (const id of survivorMotion.keys()) if (!visibleIds.has(id)) survivorMotion.delete(id);
    for (const actor of people) {
      const location = `${actor.inside || ''}:${actor.vehicle || ''}:${actor.airborne || ''}`;
      let pose = survivorMotion.get(actor.id);
      if (!pose || pose.location !== location) {
        pose = { x: actor.x, y: actor.y, angle: actor.angle, step: 0, speed: 0, location, id: actor.id, track: window.MotionTrack.create() };
        survivorMotion.set(actor.id, pose);
      }
      pose.track.add(stamp, actor, location);
    }
    const streamed = new Set(state.vehicles.map(({ id }) => id));
    for (const id of survivalPoses.keys()) if (!streamed.has(id)) survivalPoses.delete(id);
    for (const vehicle of state.vehicles) {
      if (!survivalPoses.has(vehicle.id)) survivalPoses.set(vehicle.id, { x: vehicle.x, y: vehicle.y, angle: vehicle.angle });
      const pose = survivalPoses.get(vehicle.id);
      const track = survivalVehicleTracks.get(vehicle.id) || window.MotionTrack.create();
      survivalVehicleTracks.set(vehicle.id, track);
      track.add(stamp, vehicle, vehicle.driver);
    }
    for (const id of survivalVehicleTracks.keys()) if (!streamed.has(id)) survivalVehicleTracks.delete(id);
    const room = state.buildings.find((site) => site.id === state.self.inside);
    const outside = room ? window.RoomGeometry.toWorld(room, state.self.x, state.self.y) : state.self;
    if (entering) {
      Object.assign(pedestrian, { x: outside.x, y: outside.y });
      Object.assign(camera, { x: outside.x, y: outside.y });
      pedestrian.angle = state.self.angle;
    }
  }

  function animateSurvivors(now, dt) {
    const time = survivalPlayback.sample(worldClock.now(now));
    for (const actor of survivorMotion.values()) {
      const { x, y } = actor;
      actor.track.sample(time, actor);
      const moved = distance(x, y, actor.x, actor.y);
      actor.step += moved < 4 ? moved * 4.8 : 0;
      actor.speed = moved < 4 ? moved / Math.max(dt, 0.001) : 0;
    }
    for (const [id, pose] of survivalPoses) survivalVehicleTracks.get(id)?.sample(time, pose);
    const self = survivalWorld.self;
    if (!self.vehicle) {
      const pose = survivorMotion.get(self.id) || self;
      const room = survivalWorld.buildings.find(({ id }) => id === self.inside);
      Object.assign(pedestrian, room ? window.RoomGeometry.toWorld(room, pose.x, pose.y) : { x: pose.x, y: pose.y });
    }
  }

  function drawSurvivor(actor) {
    const pose = survivorMotion.get(actor.id);
    return { ...actor, x: pose?.x ?? actor.x, y: pose?.y ?? actor.y, step: pose?.step || 0,
      moving: Boolean(pose?.speed), angle: actor.id === survivalWorld.self.id ? pedestrian.angle : pose?.angle ?? actor.angle };
  }
  const policeLabels = { received: 'Вызов принят', dispatched: 'Экипаж в пути', arrived: 'Экипаж прибыл',
    busy: 'Все экипажи заняты', unreachable: 'Нет доступного подъезда' };
  const wantedLabels = { reported: 'Поступило сообщение', responding: 'Экипаж выехал', searching: 'Полиция ищет вас',
    pursuing: 'Полиция преследует вас', detaining: 'Полиция задерживает вас', detained: 'Вы задержаны' };
  const streetColors = { civilian: '#977961', worker: '#587b63', security: '#596754', police: '#405a87' };

  function clearStreetLife() {
    transportServices = serviceCommand = null;
    fleetById.clear();
    personalDoor = null;
    streetPedestrians.clear();
    worldActors.setPeople([]);
    npcReactions = [];
    policeCalls = [];
    wanted = null;
    lastPoliceStatus = '';
  }

  function receiveStreetLife(data) {
    const active = new Set();
    worldActors.setPeople(data.pedestrians || []);
    for (const person of data.pedestrians || []) {
      const { id, role, x, y, angle } = person;
      if (typeof id !== 'string' || !Object.hasOwn(streetColors, role) ||
          !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(angle)) continue;
      active.add(id);
      const previous = streetPedestrians.get(id);
      const continuity = previous && Math.hypot(previous.x - x, previous.y - y) < 18 &&
        !(previous.health === 0 && person.health > 0);
      const draw = continuity ? previous.draw : { x, y, angle, step: (person.look || 0) * 0.55 };
      streetPedestrians.set(id, { ...person, draw, color: /^#[\da-f]{6}$/i.test(person.color) ? person.color : streetColors[role] });
    }
    for (const id of streetPedestrians.keys()) {
      if (!active.has(id)) streetPedestrians.delete(id);
    }
    wanted = Object.hasOwn(wantedLabels, data.wanted?.stage) ? data.wanted : null;
  }
  let transportServices = null, knownLines, shuttleLines;
  let excursionCommand = null, excursion = {}, nearbySignature;
  const tours = (window.LandmarkActivities || []).flatMap(region => region.tours);
  const tourOf = id => tours.find(t => t.id === id);
  const sendExcursion = (action, tour, to) => { excursionCommand = {id:newPlayerCommandId(),action,tour,to}; };
  function newPlayerCommandId() { return Date.now().toString(36) + Math.random().toString(36).slice(2,8); }
  const nearbyList = byId('nearbyList');
  const trialTime = (ms) => {
    const tenths = Math.round(ms / 100);
    return `${Math.floor(tenths / 600)}:${(tenths % 600 / 10).toFixed(1).padStart(4, '0')}`;
  };
  function holidayLights() {
    if (!festival || survivalWorld || battleUI.state || excursion.lights?.key!==festival.key) return null;
    return excursion.lights;
  }
  function lightHint(actor) {
    const lights=holidayLights();
    if (!lights?.joined || lights.total===lights.points.length) return '';
    const meters=Math.round(metersPerUnit*Math.min(...lights.points.filter(p=>!p.lit).map(p=>distance(actor.x,actor.y,p.x,p.y))));
    return '✧ '+lights.total+'/'+lights.points.length+' · '+(lights.holding?'Зажигаем…':meters+' м · задержитесь на секунду');
  }
  const streetTitles = {
    lap:'Круг по району · старт, две точки и обратно на время',
    signal:'Тайники · пешком по сигналу, подсказка стоит 15 с',
    cargo:'Хрупкий груз · остановки у стрелок, берегите груз после 60 км/ч',
    grid:'Вдвоём · запитайте все узлы, заряд держится 21 с',
    crown:'Дуэль · отберите корону сближением и удерживайте 30 с',
    blocks:'Дуэль · стойте 2,5 с для захвата, каждый квартал даёт 1 очко/с'
  };
  function inStreetEvent(){
    const game=streetGame();
    return game?.kind && !game.end;
  }
  function streetGame(){
    return !survivalWorld && !battleUI.state && excursion.game;
  }
  let lapResult='';
  const roundNames={grid:'Энергосеть',crown:'Погоня',blocks:'Кварталы'};
  // Keep the remaining part of the current road leg, including bends, in world coordinates.
  let lapGuide=null;
  function acceptGuide(match) {
    if(!match?.guide) lapGuide=null;
    else if(match.guide!==lapGuide?.id && match.path){
      const segments=[];
      for(let i=1;i<match.path.length;i++){
        const a=match.path[i-1], b=match.path[i], dx=b.x-a.x, dy=b.y-a.y;
        const length=Math.hypot(dx,dy);
        if(length>0) segments.push({x:a.x,y:a.y,dx,dy,length,end:b});
      }
      lapGuide={id:match.guide,segments};
    }
    if(lapGuide) followGuide(activeActor(),lapGuide);
  }
  function followGuide(actor,guide) {
    const {segments}=guide;
    let best=Infinity, index=0, t=0;
    for(let i=0;i<segments.length;i++){
      const s=segments[i], d=segmentDistance(actor.x,actor.y,s);
      if(d<best){best=d;index=i;t=segmentPosition(actor.x,actor.y,s);}
    }
    guide.ahead=null;
    if(best>19) return;
    const s=segments[index];
    guide.index=index;
    guide.x=s.x+s.dx*t;
    guide.y=s.y+s.dy*t;
    let ahead=clamp(14+Math.abs(actor.speed||0)*0.7,14,34);
    let remaining=0;
    for(let i=index;i<segments.length;i++){
      const part=segments[i], start=i===index?t:0;
      const length=(1-start)*part.length;
      remaining+=length;
      if(!guide.ahead && (ahead<=length || i===segments.length-1)){
        const at=Math.min(1,start+ahead/part.length);
        guide.ahead={x:part.x+at*part.dx,y:part.y+at*part.dy};
      }
      ahead-=length;
    }
    guide.meters=Math.round((remaining+best)*metersPerUnit);
  }
  function paintGuide(ctx,left,top,scale,unit) {
    const g=lapGuide;
    if(!g?.ahead || !byId('showHints').checked || streetGame()?.guide!==g.id) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(left+g.x*scale,top+g.y*scale);
    for(let i=g.index;i<g.segments.length;i++){
      const p=g.segments[i].end;
      ctx.lineTo(left+p.x*scale,top+p.y*scale);
    }
    ctx.lineJoin='round';ctx.lineCap='round';
    ctx.strokeStyle='#132439b0';ctx.lineWidth=5*unit;ctx.stroke();
    ctx.strokeStyle='#68f3de';ctx.lineWidth=2.5*unit;ctx.stroke();
    ctx.restore();
  }

  // Point at the next bend for a guided lap, otherwise at the visible objective.
  function paintObjective(actor) {
    const goal=transportServices?.life?.goal;
    const game=streetGame() || (goal && {marks:[goal]});
    if(!game?.marks?.length || game.end || !byId('showHints').checked) return;
    let target, nearest=Infinity;
    for(const mark of game.marks){
      if(mark.own || mark.label==='★') continue;
      const d=distance(actor.x,actor.y,mark.x,mark.y);
      if(d<nearest){ nearest=d; target=mark; }
    }
    if(!target || nearest<12) return;
    if(game.guide && lapGuide?.id===game.guide && lapGuide.ahead) target=lapGuide.ahead;
    const a=screenHeading(Math.atan2(target.y-actor.y,target.x-actor.x));
    const {x,y}=driveView.screen(actor);
    const offset=Math.min(nearest*camera.zoom,Math.max(48,Math.min(viewportWidth,viewportHeight)*0.16));
    view.save();
    view.setTransform(ratio,0,0,ratio,x*ratio,y*ratio);
    view.rotate(a);
    view.translate(offset,0);
    view.fillStyle='#ffcb70'; view.strokeStyle='#17242b'; view.lineWidth=2.5;
    view.beginPath();view.moveTo(11,0);view.lineTo(-8,-9);view.lineTo(-4,0);view.lineTo(-8,9);
    view.closePath();view.fill();view.stroke();view.restore();
  }
  function streetMarker(ctx,p,x,y,r){
    ctx.save();
    ctx.fillStyle=p.enemy?'#b93247':p.own?'#117153':'#6d409c';
    ctx.strokeStyle='#ffe397';ctx.lineWidth=r*0.14;
    ctx.beginPath();ctx.arc(x,y,r,0,tau);ctx.fill();ctx.stroke();
    ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';
    if(ctx===view)flightMath.upright(ctx,x,y);
    ctx.font='bold '+r*1.25+'px sans-serif';ctx.fillText(p.label,x,y,r*1.7);
    ctx.restore();
  }
  function paintNearby() {
    if (nearbyList.hidden || !mapOpen) return;
    const actor = activeActor(), place = locations.locate(actor.x,actor.y);
    const localTours = (window.LandmarkActivities || []).find(r=>r.id===place?.id)?.tours || [];
    const peers = [...multiplayerPlayers.values()].filter(p=>distance(actor.x,actor.y,p.x,p.y)<8000);
    const signature = JSON.stringify([festival?.key,place?.id,Math.round(actor.x/10),Math.round(actor.y/10), {...excursion,game:excursion.game && [excursion.game.kind,excursion.game.end]},peers.map(p=>[p.id,p.name]),transportServices?.orders?.map(o=>o.id),!!survivalWorld,survivalWorld?.shelter,survivalWorld?.radio,survivalWorld?.notes]);
    if (signature===nearbySignature) return;
    nearbySignature=signature;
    nearbyList.replaceChildren();
    function add(label,handler) {
      const b=document.createElement('button'); b.type='button'; b.textContent=label;
      b.addEventListener('click',handler); nearbyList.append(b);
    }
    function target(label,p) {
      const meters=Math.round(distance(actor.x,actor.y,p.x,p.y)*metersPerUnit);
      add(label+' · '+meters+' м',()=>showServicePoint({...p,name:label}));
    }
    if (survivalWorld) {
      if(survivalWorld.shelter) target('Убежище группы',survivalWorld.shelter);
      if(survivalWorld.radio) target(survivalWorld.radio.message+' · '+survivalWorld.radio.from,survivalWorld.radio);
      else nearbyList.textContent='Войдите в дом и отметьте убежище в рюкзаке.';
      for(const pin of survivalWorld.notes||[]){
        const stock=Object.entries(pin.items).map(([id,count])=>survivalItems[id].label+' ×'+count).join(', ');
        const clock=new Date(pin.seen).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
        target(pin.place+' · '+pin.label+' · '+pin.from+' в '+clock+' · '+stock,pin);
      }
      return;
    }
    if (!battleUI.state && location.protocol!=='file:') {
      const g=streetGame();
      const play=action=>()=>{sendExcursion(action);setMap(false);};
      if(g?.kind){
        if(g.end) {
          if(g.kind==='lap' && playerMode==='car') add((lapResult||g.end)+' · Ещё круг',play('retry'));
          const record=Number(readPreference('street-best-'+g.kind))||0;
          add(g.end+(g.result?' · '+g.result+' очков · рекорд '+record:'')+' · Закрыть',()=>sendExcursion('quit'));
        } else {
          if(g.kind==='signal') add('Взять пеленг · +15 с',play('scan'));
          if(g.kind==='cargo') add('Забрать очки после первой доставки',play('cash'));
          add('Выйти · '+streetTitles[g.kind],play('quit'));
        }
      } else {
        for(const offer of excursion.offers||[]) add('Войти · '+roundNames[offer.kind]+' · '+offer.host+' · '+offer.distance+' м',play('join-'+offer.serial));
        for(const [kind,title] of Object.entries(streetTitles)){
        const best=Number(readPreference('street-best-'+kind))||0;
        add(title+(best?' · рекорд '+best:''),play('play-'+kind));
        }
      }
    }
    if (festival && !battleUI.state && location.protocol!=='file:') {
      const lights = holidayLights();
      if (!lights?.joined && (!lights || lights.total<lights.points.length))
        add(festival.label+' · '+(lights?'Присоединиться':'Зажечь город'),()=>{sendExcursion('lights');setMap(false);});
      if (lights) {
        for (const point of lights.points) if (!point.lit) target('✧ '+point.name,point);
        if (lights.joined) add('Завершить участие',()=>sendExcursion('leave-lights'));
        if (lights.total===lights.points.length) target('★ Район сияет',lights.points[0]);
      }
    }
    if (!exploring && !battleUI.state) add('Гонка с друзьями', () => {
      setMap(false);
      byId('raceButton').click();
    });
    const current=tourOf(excursion.run?.tour);
    if(current) {
      const p=current.points[excursion.run.next];
      if(p) target(current.name+' · точка '+(excursion.run.next+1)+'/'+current.points.length,p);
      else if (Number.isFinite(excursion.run.elapsed)) {
        const best = Number(readPreference('hm-trial-' + current.id)) || excursion.run.elapsed;
        nearbyList.append(document.createTextNode(`Финиш ${trialTime(excursion.run.elapsed)} · лучший результат ${trialTime(best)}`));
        add('Повторить заезд', () => {
          sendExcursion('start', current.id);
          showServicePoint({ ...current.points[0], name: current.name });
        });
      } else nearbyList.append(document.createTextNode('Маршрут пройден · '+current.name));
      add('Завершить прогулку',()=>sendExcursion('cancel'));
      for(const peer of peers) add('Позвать · '+races.playerName(peer.id),()=>sendExcursion('invite',current.id,peer.id));
    }
    if(excursion.invitation) add('Принять приглашение · '+excursion.invitation.from,()=>sendExcursion('start',excursion.invitation.tour));
    for(const tour of localTours) if(tour!==current) {
      const title=tour.types.includes('motorboat')?'На воде':'На велосипеде';
      add('Заезд на время · '+title+' · '+tour.name+' · '+Math.round(distance(actor.x,actor.y,tour.points[0].x,tour.points[0].y)*metersPerUnit)+' м',()=>{sendExcursion('start',tour.id);showServicePoint({...tour.points[0],name:tour.name});});
    }
    const crate=ammoSupplyMap?.points?.filter(p=>distance(actor.x,actor.y,p.x,p.y)<4000).sort((a,b)=>distance(actor.x,actor.y,a.x,a.y)-distance(actor.x,actor.y,b.x,b.y))[0];
    if(crate && !exploring) target('Снабжение',crate);
    for (const order of transportServices?.orders || []) target(order.name,order.pickup);
    for (const line of transportServices?.lines || []) for(const stop of line.stops) if(distance(actor.x,actor.y,stop.x,stop.y)<8000) target('Шаттл · '+stop.name,stop);
    if (!nearbyList.children.length) nearbyList.textContent='Рядом нет доступных маршрутов.';
  }
  byId('nearbyActivities').addEventListener('click',()=>{nearbyList.hidden=!nearbyList.hidden; byId('nearbyActivities').setAttribute('aria-expanded',String(!nearbyList.hidden)); nearbySignature=null; paintNearby();});

  let serviceCommand = null;
  let serviceSignature = '';
  const servicesButton = byId('servicesButton');
  const servicesMenu = byId('servicesMenu');
  const seatRules = window.VehicleSeats;
  const seatButton = byId('seatButton');
  const seatMenu = byId('seatMenu');
  let seatMenuSignature = '';
  const worldActors = window.WorldActors.create({
    district, action, blocked: pedestrianBlocked, isWater: (x, y) => !dry(x, y) && frozenWaterAt(x, y) < 2,
    onNotice: showActivityNotice, surfaceAt, gradeAt: groundGrade,
    weather: activeWeather, snowDepthAt: groundWeather.snowHeightAt,
    driveAssist: () => exploring ? byId('explorationAssist').value : 'balanced',
    manualGear: () => manualGearboxInput.checked ? requestedGear : null,
    canInteract: () => !mapOpen && !settingsOpen && !races.isDialogOpen(),
    onClaim: (site) => {
      if (site.broken || site.emptyTank) showActivityNotice('Нужна помощь · откройте Дела для ремонта или заправки');
      else if (site.service?.kind === 'shuttle') toggleSeatMenu();
      else requestVehicle(site.npcDriver ? 'takeover' : 'claim', site.id, mountSharedVehicle);
    },
    vanLights,
    drawGuide:(site,color)=>paintPedestrian({...site,angle:site.angle||0},color),
    drawSharedCar: (site) => {
      paintVehicle(site, { model: site.model, color: site.color });
      if(site.broken || site.emptyTank) streetMarker(view,{label:'!',enemy:true},site.x,site.y-3,1.5);
      if (site.service?.kind !== 'police' && !site.anomalous) return;
      view.save();
      view.translate(site.x, site.y);
      view.rotate(site.angle);
      view.fillStyle = site.anomalous ? '#963bc1' : '#2b60bc';
      view.fillRect(-0.35, -0.91, 0.65, 0.25);
      view.fillRect(-0.35, 0.65, 0.65, 0.25);
      const blink = Math.floor(performance.now() / 180) % 2;
      view.fillStyle = '#8bd0ff';
      view.fillRect(-0.13, blink ? -0.48 : 0.04, 0.24, 0.44);
      view.restore();
    },
  });

  function requestVehicle(action, vehicleId, complete = () => {}, options = {}) {
    if (vehicleCommand) return;
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    vehicleCommand = { request: { action, id, vehicleId, ...options }, complete, started: performance.now() };
    showActivityNotice('Проверяем действие с транспортом…');
  }

  function mountSharedVehicle(vehicle) {
    if (!vehicle) return;
    passenger = null;
    if (vehicle.owner === multiplayerId) {
      selectedCar = normalizeId(vehicle.model);
      carColor = vehicle.color || carColor;
      showCarSelection();
      Object.assign(car, stoppedCar, { x: vehicle.x, y: vehicle.y, angle: vehicle.angle, engineOff: vehicle.engineOff, headlightsOff: vehicle.headlightsOff });
      playerMode = 'car';
      return;
    }
    sharedVehicleId = vehicle.id;
    if (vehicle.type !== 'car') {
      if (worldActors.mountShared(vehicle.id)) playerMode = 'transport';
      return;
    }
    personalCar = { pose: { x: car.x, y: car.y, angle: car.angle, engineOff: car.engineOff, headlightsOff: car.headlightsOff }, model: selectedCar, color: carColor };
    selectedCar = normalizeId(vehicle.model);
    carColor = vehicle.color;
    Object.assign(car, stoppedCar, { x: vehicle.x, y: vehicle.y, angle: vehicle.angle, engineOff: vehicle.engineOff, headlightsOff: vehicle.headlightsOff });
    showCarSelection();
    carModelInput.disabled = colorInput.disabled = true;
    playerMode = 'car';
    showActivityNotice(vehicle.anomalous ? 'Патрульная аномалия · разворот на месте и мгновенный реверс' : 'Вы сели в общий автомобиль.');
  }

  function clearSharedVehicle() {
    sharedVehicleId = null;
    if (!personalCar) return;
    Object.assign(car, personalCar.pose, stoppedCar);
    selectedCar = personalCar.model;
    carColor = personalCar.color;
    personalCar = null;
    showCarSelection();
    carModelInput.disabled = colorInput.disabled = false;
  }

  function returnSharedVehicle(complete) {
    if (!sharedVehicleId) return false;
    requestVehicle('return', sharedVehicleId, () => {
      clearSharedVehicle();
      complete();
    });
    return true;
  }

  function receiveFleet(data) {
    if (!Array.isArray(data.vehicles)) return;
    if (!sharedFleetOnline && playerMode === 'transport' && !sharedVehicleId) {
      const actor = worldActors.active;
      Object.assign(pedestrian, { x: actor.x, y: actor.y, angle: actor.angle });
      worldActors.travel();
      playerMode = 'foot';
    }
    sharedFleetOnline = true;
    fleetById = new Map(data.vehicles.map((vehicle) => [vehicle.id, vehicle]));
    policeCalls = data.policeCalls || [];
    if (data.services) {
      if(Array.isArray(data.services.lines)){
        knownLines=data.services.lineVersion;
        shuttleLines=data.services.lines;
      }
      data.services.lines=shuttleLines || [];
      transportServices = data.services;
      if (serviceCommand && data.services.serviceAck?.id === serviceCommand.id) {
        const messages = { loaded: 'Груз принят. Следуйте к точке разгрузки.', delivered: 'Груз доставлен.',
          cancelled: 'Доставка отменена.', unavailable: 'Нужен остановившийся фургон у указанного пункта.' };
        const msg=data.services.serviceAck.message || messages[data.services.serviceAck.status];
        if(msg) showActivityNotice(msg);
        if(data.services.serviceAck.challenge){
          closeServices();
          races.challenge(data.services.serviceAck.challenge);
        }
        serviceCommand = null;
      }
    }
    if (Array.isArray(data.npcReactions)) {
      if (!networkTraffic) traffic.reset();
      networkTraffic = data.vehicles.filter(vehicle => vehicle.npcDriver);
      npcReactions = data.npcReactions;
      densityInput.disabled = true;
      const serverDensity = data.gameSettings?.trafficDensity;
      if (Number.isInteger(serverDensity)) densityInput.value = serverDensity;
      const label = Number.isInteger(serverDensity) ? `${serverDensity} % · сервер` : 'Сервер';
      if (densityValue.textContent !== label) densityValue.textContent = label;
    }
    ownedVehicle = data.vehicles.find((vehicle) => vehicle.owner === multiplayerId) || null;
    worldActors.setFleet(data.vehicles);
    if (vehicleCommand && data.vehicleAck?.id === vehicleCommand.request.id && data.vehicleAck.status === 'pending' && !vehicleCommand.waiting) {
      vehicleCommand.waiting = true;
      showActivityNotice('Водитель тормозит и выходит. Оставайтесь рядом.');
    }
    if (vehicleCommand && data.vehicleAck?.id === vehicleCommand.request.id && data.vehicleAck.status !== 'pending') {
      const { request, complete } = vehicleCommand;
      vehicleCommand = null;
      const status = data.vehicleAck.status;
      if (status === 'claimed') {
        complete(fleetById.get(request.vehicleId));
        closeSeatMenu();
        if (request.action === 'takeover') showActivityNotice('Вы перехватили управление.');
      }
      else if (['released', 'boarded', 'updated', 'transferred'].includes(status)) {
        complete(fleetById.get(request.vehicleId));
        closeSeatMenu();
      } else if (status === 'resisted') showActivityNotice('Водитель не уступает. Можно повторить попытку, оставаясь рядом.');
      else showActivityNotice('Действие недоступно. Проверьте расстояние, скорость и свободные места.');
    }
    const current = data.vehicles.find((vehicle) => vehicle.seats?.includes(multiplayerId));
    if (current && current.driver !== multiplayerId) {
      if (!passenger || passenger.id !== current.id) {
        clearSharedVehicle();
        worldActors.travel();
        passenger = { id: current.id, x: current.x, y: current.y, angle: current.angle, type: current.type, playback: window.MotionTrack.presentationClock(), track: window.MotionTrack.create() };
        playerMode = 'passenger';
        showActivityNotice('Вы едете пассажиром.');
      }
      const received = worldClock.now(performance.now());
      const stamp = data.worldTime ?? received;
      passenger.playback.observe(stamp, received);
      passenger.track.add(stamp, current, current.driver);
      Object.assign(passenger, { target: current, model: current.model, altitude: current.altitude, speed: current.speed, engineOff: current.engineOff,
        seat: current.seats.indexOf(multiplayerId), name: vehicleName(current) });
    } else if (passenger && current?.driver === multiplayerId) {
      mountSharedVehicle(current);
      closeSeatMenu();
      showActivityNotice('Теперь вы за рулём.');
    } else if (passenger && !current) {
      const exit = passenger.target && safeVehicleExit(passenger.target);
      Object.assign(pedestrian, exit || passenger);
      passenger = null;
      playerMode = 'foot';
    }
    if (sharedVehicleId && !data.vehicles.some((vehicle) => vehicle.id === sharedVehicleId && vehicle.driver === multiplayerId)) {
      clearSharedVehicle();
      worldActors.travel();
      playerMode = 'car';
      showActivityNotice('Управление общим транспортом завершилось. Вы вернулись к своей машине.');
    }
    if (ownedVehicle && (playerMode !== 'car' || sharedVehicleId)) {
      const parked = personalCar?.pose || car;
      Object.assign(parked, { x: ownedVehicle.x, y: ownedVehicle.y, angle: ownedVehicle.angle });
    }
    carModelInput.disabled = colorInput.disabled = Boolean(
      personalCar || ownedVehicle?.seats.some((id, seat) => seat > 0 && id) ||
      ownedVehicle?.driver && ownedVehicle.driver !== multiplayerId,
    );
  }

  function activeActor() {
    if (survivalWorld?.self.airborne === 'plane' && survivalWorld.battle?.flight) return battlePlane(survivalWorld.battle.flight);
    if (survivalWorld?.self.airborne) return { ...pedestrian, altitude: Math.min(115, survivalWorld.self.dropHeight) };
    if (survivalWorld?.battle?.spectator) return survivalWorld.battle.spectator;
    if (survivalWorld?.self.vehicle) {
      const vehicle = survivalWorld.vehicles.find(({ id }) => id === survivalWorld.self.vehicle);
      if (vehicle) return { ...vehicle, ...survivalPoses.get(vehicle.id) };
    }
    if (playerMode === 'passenger') return passenger;
    if (playerMode === 'transport') return worldActors.active;
    return playerMode === 'foot' ? pedestrian : car;
  }

  function vehicleName(vehicle) {
    if (vehicle.service?.kind === 'shuttle') return 'Игровой шаттл';
    return vehicle.type === 'car' ? carModels[normalizeId(vehicle.model)].name : window.WorldActors.types[vehicle.type]?.name;
  }

  function driverControls() {
    if (survivalWorld) {
      const { self, vehicles } = survivalWorld;
      return self.seat === 0 && vehicles.find(vehicle => vehicle.id === self.vehicle && (vehicle.type === 'car' || vehicle.type === 'van'));
    }
    if (playerMode === 'transport' && worldActors.active?.type === 'van') return worldActors.active;
    return playerMode === 'car' && !crossing ? car : null;
  }

  function toggleDriveControl(control) {
    const vehicle = driverControls();
    if (vehicle) {
      if (survivalWorld) requestSurvival(control);
      else if (control === 'headlights') vehicle.headlightsOff = !vehicle.headlightsOff;
      else vehicle.engineOff = !vehicle.engineOff;
    } else if (control === 'headlights' && playerMode === 'foot' && !survivalWorld?.self.airborne && !survivalWorld?.self.vehicle) {
      if (survivalWorld) requestSurvival('flashlight');
      else if (playerHealth > 0) {
        flashlightOn = !flashlightOn;
        audio?.play('flashlight');
      }
    }
  }

  function controlledVehicle() {
    return fleetById.get(sharedVehicleId) || (ownedVehicle?.driver === multiplayerId ? ownedVehicle : null);
  }

  function clearOfTraffic(x, y, vehicle) {
    for (const other of fleetById.values()) {
      if (other===vehicle || (vehicle.id && other.id===vehicle.id) || (other.altitude||0)>1.5 ||
          Math.abs(other.x-x)>15 || Math.abs(other.y-y)>15) continue;
      const model=window.VehicleContacts.dimensions(other);
      if (!model) continue;
      const c=Math.cos(other.angle), t=Math.sin(other.angle);
      const dx=(x-other.x)*metersPerUnit, dy=(y-other.y)*metersPerUnit;
      if (Math.abs(dx*c+dy*t)<model.lengthM/2+0.52 &&
          Math.abs(dy*c-dx*t)<model.widthM/2+0.52) return false;
    }
    return true;
  }

  function safeVehicleExit(vehicle) {
    return seatRules.exitPositions(vehicle).find(({ x, y }) => x >= 2 && y >= 2 && x <= width - 2 && y <= height - 2 &&
      !pedestrianBlocked(x, y) && clearOfTraffic(x,y,vehicle));
  }

  let personalDoor = null;
  function leavePersonalCar(exit) {
    Object.assign(pedestrian, exit, {angle:car.angle});
    personalDoor = exit;
    playerMode = 'foot';
    showActivityNotice('Вы вышли из машины.');
  }

  // Resolve the target in one place for keyboard, mobile and the world prompt.
  function streetInteraction() {
    if (playerMode !== 'foot' || survivalWorld || battleUI.state || passenger || playerHealth<=0) return null;
    const supplies = !exploring && streetCombat?.canRefill && ammoSupplyMap &&
      nearestAmmo(pedestrian,ammoSupplyMap.radius);
    if (supplies) return {kind:'ammo',supplies};
    const gap = distance(pedestrian.x,pedestrian.y,car.x,car.y);
    const personal = gap<=7 && (!ownedVehicle?.driver || ownedVehicle.driver===multiplayerId);
    // A passing driver cannot steal the interaction while we are still
    // standing at the door we used. Walking away releases the preference.
    if (personalDoor) {
      if (personal && distance(personalDoor.x,personalDoor.y,pedestrian.x,pedestrian.y)*metersPerUnit<0.7)
        return {kind:'personal'};
      personalDoor = null;
    }
    const site = worldActors.findNearby(pedestrian);
    // Prefer the personal vehicle in a near tie. Walking toward another
    // vehicle or a person still changes the action once they are clearly closer.
    if (site && (!personal || distance(site.x,site.y,pedestrian.x,pedestrian.y)+0.4<gap)) {
      return {kind:'site',site};
    }
    return personal ? { kind:'personal' } : null;
  }

  function menuVehicle() {
    if (survivalWorld) {
      const { self, vehicles } = survivalWorld;
      if (self.inside) return null;
      if (self.vehicle) return vehicles.find(({ id }) => id === self.vehicle);
      return vehicles.filter((v) => distance(v.x, v.y, self.x, self.y) <= seatRules.boardingRange(v))
        .sort((a, b) => distance(a.x, a.y, self.x, self.y) - distance(b.x, b.y, self.x, self.y))[0];
    }
    if (survivalWorld || mapOpen || settingsOpen || crossing || races.isDialogOpen()) return null;
    if (passenger) return passenger.target;
    if (playerMode !== 'foot') return controlledVehicle();
    return [...fleetById.values()].filter((vehicle) =>
      (vehicle.seats?.length > 1 || vehicle.npcDriver) &&
      distance(vehicle.x, vehicle.y, pedestrian.x, pedestrian.y) <= seatRules.boardingRange(vehicle))
      .sort((a, b) => Number(Boolean(b.driver)) - Number(Boolean(a.driver)) ||
        distance(a.x, a.y, pedestrian.x, pedestrian.y) - distance(b.x, b.y, pedestrian.x, pedestrian.y))[0];
  }

  function closeSeatMenu() {
    seatMenu.hidden = true;
    seatButton.setAttribute('aria-expanded', 'false');
  }

  function updateSeatMenu() {
    const vehicle = menuVehicle();
    seatButton.hidden = !vehicle;
    if (!vehicle) {
      closeSeatMenu();
      return;
    }
    if (seatMenu.hidden) return;
    if (survivalWorld) return updateSurvivalSeatMenu(vehicle);
    const driving = vehicle.driver === multiplayerId;
    const ownSeat = vehicle.seats.indexOf(multiplayerId);
    const stationary = vehicle.speed <= 1 && vehicle.altitude <= 0.15;
    const shuttle = vehicle.service?.kind === 'shuttle';
    const signature = JSON.stringify([vehicle.id, vehicle.seats, vehicle.locked, stationary, ownSeat, vehicle.speed > 5, vehicle.service]);
    if (signature === seatMenuSignature) return;
    seatMenuSignature = signature;
    const header = document.createElement('strong');
    header.textContent = vehicleName(vehicle);
    const status = document.createElement('p');
    status.textContent = shuttle ? vehicle.service.atStop || `Следующая остановка — ${vehicle.service.next || 'разворот'}` :
      vehicle.npcDriver ? (vehicle.speed > 5 ? 'Транспорт движется слишком быстро' : 'За рулём NPC') :
      vehicle.locked ? 'Посадка закрыта' :
      vehicle.speed > 1.75 && ownSeat < 0 ? 'Дождитесь остановки' : 'Выберите место';
    seatMenu.replaceChildren(header, status);
    function button(label, action, seat, disabled = false) {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = label;
      item.disabled = disabled;
      item.addEventListener('click', () => requestVehicle(action, vehicle.id, undefined, { seat }));
      seatMenu.append(item);
    }
    if (driving) button(vehicle.locked ? 'Открыть посадку' : 'Закрыть посадку', 'access');
    if (ownSeat < 0 && vehicle.npcDriver && (!vehicle.service || vehicle.service.kind === 'police')) {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = 'Перехватить управление';
      item.disabled = vehicle.speed > 5;
      item.addEventListener('click', () => requestVehicle('takeover', vehicle.id, mountSharedVehicle));
      seatMenu.append(item);
    }
    if (ownSeat > 0 && !vehicle.driver && (!vehicle.owner || vehicle.owner === multiplayerId)) {
      button('Пересесть за руль', 'take-wheel', 0);
    }
    for (let seat = 1; seat < vehicle.seats.length; seat++) {
      const id = vehicle.seats[seat];
      if (driving && id && (!vehicle.owner || vehicle.owner === multiplayerId || vehicle.owner === id)) {
        button(`Передать руль · место ${seat}`, 'handoff', seat, !stationary);
      }
      else if (!driving && (!vehicle.npcDriver || shuttle)) button(id === multiplayerId ? `Ваше место ${seat}` : id ? `Место ${seat} занято` : `Место ${seat}`,
        'board', seat, Boolean(id) || ownSeat < 0 && vehicle.locked);
    }
  }

  function updateSurvivalSeatMenu(vehicle) {
    const { self } = survivalWorld;
    const ownSeat = vehicle.seats.indexOf(self.id);
    const stopped = vehicle.speed <= 1.05;
    const inventory = self.inventory;
    const signature = JSON.stringify([vehicle.id, vehicle.seats, vehicle.locked, stopped, vehicle.condition, vehicle.fuel,
      ownSeat, self.health, vehicle.alarm, inventory.scrap, inventory.fuel, self.equipment.hammer?.condition]);
    if (signature === seatMenuSignature) return;
    seatMenuSignature = signature;
    const header = document.createElement('strong');
    header.textContent = vehicle.type === 'van' ? 'Грузовой фургон' : carModels[vehicle.model].name;
    const status = document.createElement('p');
    const details = [`Состояние ${vehicle.condition}%`, `топливо ${vehicle.fuel}%`];
    if(vehicle.alarm) details.push(vehicle.alarm==='armed'?'Сирена на таймере':'Сирена включена');
    if (vehicle.ramp) details.push('усиленный отбойник');
    if (vehicle.cage) details.push('защитные решётки');
    status.textContent = details.join(' · ');
    seatMenu.replaceChildren(header, status);
    const button = (label, action, seat, disabled = false) => {
      const control = document.createElement('button');
      control.type = 'button';
      control.textContent = label;
      control.disabled = disabled || !self.health;
      control.addEventListener('click', () => requestSurvival('ride', null, action, { vehicleId: vehicle.id, seat }));
      seatMenu.append(control);
    };
    if (ownSeat < 0 && !vehicle.driver) button('За руль', 'claim', 0, !stopped || vehicle.locked);
    if (ownSeat > 0 && !vehicle.driver) button('Пересесть за руль', 'take-wheel', 0, !stopped);
    if (ownSeat === 0) button(vehicle.locked ? 'Открыть посадку' : 'Закрыть посадку', 'access');
    for (let seat = 1; seat < vehicle.seats.length; seat++) {
      if (ownSeat === 0 && vehicle.seats[seat]) button(`Передать руль · место ${seat}`, 'handoff', seat, !stopped);
      if (ownSeat !== 0 && !vehicle.seats[seat]) button(`Место ${seat}`, 'board', seat, !stopped || ownSeat < 0 && vehicle.locked);
    }
    if (ownSeat >= 0) button('Выйти', 'release', ownSeat, !stopped);
    if (!vehicle.driver || ownSeat === 0) {
      if(!survivalWorld.battle && ownSeat<0 && !vehicle.driver && !vehicle.alarm)
        button('Отвлечь заражённых · сирена через 12 с · 1 металл','alarm',undefined,!stopped || !inventory.scrap || vehicle.locked);
      button('Заправить', 'refuel', undefined, !stopped || !inventory.fuel || vehicle.fuel >= 92);
      button('Ремонт', 'repair', undefined, !stopped || !inventory.scrap || !self.equipment.hammer?.condition || vehicle.condition >= 99);
    }
  }

  function toggleSeatMenu() {
    if (!seatMenu.hidden) {
      closeSeatMenu();
      return;
    }
    if (!menuVehicle()) return;
    closeServices();
    seatMenuSignature = '';
    seatMenu.hidden = false;
    seatButton.setAttribute('aria-expanded', 'true');
    updateSeatMenu();
  }

  function closeServices() {
    servicesMenu.hidden = true;
    servicesButton.setAttribute('aria-expanded', 'false');
  }

  function showServicePoint(point) {
    closeServices();
    setMap(true);
    showRegion(locations.locate(point.x,point.y));
    overviewView.zoom = Math.max(32, overviewView.zoom);
    panMap(point.x, point.y);
    selectedSpawn = teleportLocked() ? null : travelPosition(point, [60, 150, 350]);
    spawnButton.disabled = !selectedSpawn;
    spawnStatus.textContent = point.name || 'Пункт маршрута';
    redrawOverview();
  }

  function updateServices() {
    servicesButton.hidden = !transportServices || Boolean(survivalWorld);
    if (survivalWorld) return closeServices();
    if (servicesMenu.hidden || !transportServices) return;
    if (mapOpen || settingsOpen || races.isDialogOpen()) {
      closeServices();
      return;
    }
    const { lines, orders, job, delivered, life } = transportServices;
    const van = controlledVehicle();
    const at = (point) => van?.type === 'van' && van.speed <= 1.1 && distance(van.x, van.y, point.x, point.y) <= 14;
    const homeNear=life?.home && distance(pedestrian.x,pedestrian.y,life.home.x,life.home.y)<14;
    const stationNear=life?.station && distance(pedestrian.x,pedestrian.y,life.station.x,life.station.y)<55;
    const signature = JSON.stringify([life,transportServices.serviceAck,playerMode,homeNear,stationNear,localPoliceCall?.id,orders.map(({ id, pickup }) => [id, at(pickup)]), job, delivered, job && at(job.order.drop)]);
    if (signature === serviceSignature) return;
    serviceSignature = signature;
    const expanded=new Set([...servicesMenu.querySelectorAll('details[open]')].map(el=>el.dataset.name));
    const scroll=servicesMenu.scrollTop;
    servicesMenu.replaceChildren();
    let panel=servicesMenu;
    function group(label){
      panel=document.createElement('details');
      panel.dataset.name=label;
      panel.open=expanded.has(label);
      servicesMenu.append(panel);
      text('summary',label);
    }
    function text(tag, value) {
      const item = document.createElement(tag);
      item.textContent = value;
      panel.append(item);
    }
    function button(label, action) {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = label;
      item.addEventListener('click', action);
      panel.append(item);
    }
    const send = (action, order) => {
      serviceCommand = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, action, order };
    };
    button('Закрыть',closeServices);
    if(life){
      const act=(label,key)=>button(label,()=>send('life',key));
      text('strong','Свободная поездка · '+life.cash+' ₽');
      if(transportServices.serviceAck?.message) text('p',transportServices.serviceAck.message);
      if(!life.goal && !life.towing){
        if(playerMode==='foot') act('Обратиться к прохожему','help');
        else if(passenger) act('Передать водителю 100 ₽','fare');
        else if(playerMode==='car' || van?.type==='van') act('Подвезти прохожего · +250 ₽','taxi');
      }
      if(life.towing) act('Отцепить трос','stop');
      else if(life.goal){
        button(life.goal.name,()=>showServicePoint(life.goal));
        act('Отменить дело','stop');
      }
      group('Попутчики и стоянка');
      if(playerMode==='foot'){
        act('Разбить лагерь · 100 ₽','camp');
        act('Отдохнуть у дома или лагеря','rest');
      }
      act(life.beacon?'Отключить сбор':'Позвать попутчиков · 10 мин','beacon');
      for(const peer of life.group||[]) button('Сбор · '+peer.name,()=>showServicePoint(peer));
      if(playerMode==='foot' || life.duty) group('Полиция и ограбления');
      if(life.duty){
        act('Завершить дежурство','duty');
        if(playerMode==='foot') act('Задержать разыскиваемого','detain');
        if(localPoliceCall) button('К месту вызова',()=>showServicePoint({...localPoliceCall,name:'Вызов'}));
      }else if(life.station && playerMode==='foot'){
        button('Участок · '+life.station.name,()=>showServicePoint(life.station));
        if(stationNear) act('Заступить на дежурство','duty');
      }
      if(playerMode==='foot'){
        if(life.market) button('Карта · '+life.market.name,()=>showServicePoint(life.market));
        act('Ограбить кассу у продавца','rob');
      }
      if(playerMode==='foot' || life.home || life.wreck || playerMode==='car') group('Дом и транспорт');
      if(life.home) button('Дом · '+life.home.ammo+' патр.',()=>showServicePoint(life.home));
      if(life.wreck) button('Карта · '+life.wreck.name,()=>showServicePoint(life.wreck));
      if(playerMode==='foot'){
        if(life.wreck){
          act('Починить · авария +150 ₽ / Camry −200 ₽','fix');
          act('Заправить Camry · 80 ₽','fuel');
        }
        if(!life.home) act('Арендовать дом рядом · 500 ₽','rent');
        else if(homeNear){
          act('В шкаф · 8 патронов','store');act('Забрать из шкафа','take');
          if(life.garage) act('Снять бронь машины','unlock');
        }
      }else if(!passenger){
        if(life.wreck && !life.towing) act('Взять на буксир','tow');
        if(life.home && !life.garage) act('Закрепить авто у дома','park');
        if(playerMode==='car'){
          act('Вызвать ближайшего игрока на гонку','signal');
          act('Заезд с водителем из потока','duel');
        }
      }
    }
    group('Шаттлы и доставка');
    for (const line of lines) {
      text('p', `${line.city} · ${line.stops.map((stop) => stop.name).join(' → ')}`);
      for (const stop of line.stops) button(stop.name, () => showServicePoint(stop));
    }
    text('p', `Доставлено за сессию — ${delivered}`);
    if (job) {
      text('p', `В пути · ${job.order.name}`);
      button('Пункт разгрузки', () => showServicePoint(job.order.drop));
      if (at(job.order.drop)) button('Разгрузить', () => send('deliver', job.order.id));
      button('Отменить доставку', () => send('cancel', job.order.id));
    } else {
      for (const order of orders) {
        button(`Погрузка · ${order.pickup.name}`, () => showServicePoint(order.pickup));
        if (at(order.pickup)) button('Принять груз', () => send('pickup', order.id));
      }
    }
    servicesMenu.scrollTop=scroll;
  }

  function reset(position = selectedStart) {
    motionEpoch++;
    personalDoor = null;
    finishDrift();
    nitroActive = false;
    worldActors.travel();
    Object.assign(car, position, stoppedCar);
    playerMode = 'car';
    Object.assign(pedestrian, position);
    camera.x = car.x;
    camera.y = car.y;
    particles.length = 0;
    skidMarks.length = 0;
    lastMap = 0;
    crossing = null;
    traffic.reset();
  }

  function teleportLocked() {
    if(streetGame()?.kind && !streetGame().end){
      showActivityNotice('Сначала завершите игру через Карта → Игры и маршруты');
      return true;
    }
    if (battleUI.state) {
      showActivityNotice('Переезд доступен после выхода из королевской битвы.');
      return true;
    }
    if (survivalWorld) {
      showActivityNotice('Переезд отключён в сессии выживания.');
      return true;
    }
    if (vehicleCommand) {
      showActivityNotice('Дождитесь ответа сервера о транспорте.');
      return true;
    }
    if (transportServices?.life?.goal || transportServices?.life?.towing) {showActivityNotice('Сначала завершите дело или отмените его в разделе «Дела».');return true;}
    if (transportServices?.job) {
      showActivityNotice('Завершите или отмените доставку перед переездом.');
      return true;
    }
    if (Number.isFinite(excursion.run?.started) && !Number.isFinite(excursion.run?.elapsed)) {
      showActivityNotice('Завершите или отмените заезд на время перед переездом.');
      return true;
    }
    if (passenger || controlledVehicle()?.seats.some((id, seat) => seat > 0 && id)) {
      showActivityNotice('Переезд доступен после высадки пассажиров.');
      return true;
    }
    if (!races.teleportLocked()) return false;
    showActivityNotice('Переезд доступен после финиша или выхода из гонки.');
    return true;
  }

  function resetToStart() {
    if (!teleportLocked() && !returnSharedVehicle(() => reset())) reset();
  }

  function showActivityNotice(message) {
    activityNotice = message;
    activityNoticeUntil = performance.now() + 1800;
  }

  function buildingAt(x, y) {
    for (const building of tileAt(x, y).buildings) {
      if (building.rings) {
        const { left, top, right, bottom } = building.bounds;
        if (x < left || y < top || x > right || y > bottom) continue;
        if (window.DriveGeography.containsBuilding(building.rings, x, y)) return building;
        continue;
      }
      const dx = x - building.x;
      const dy = y - building.y;
      if (dx * dx + dy * dy > (building.radius + 0.2) ** 2) continue;
      const cosine = Math.cos(building.angle || 0);
      const sine = Math.sin(building.angle || 0);
      if (Math.abs(dx * cosine + dy * sine) < building.width / 2 && Math.abs(dy * cosine - dx * sine) < building.height / 2) return building;
    }
    return null;
  }

  function hitsBuilding(x, y) { return Boolean(buildingAt(x, y)); }

  function propAt(x, y) {
    for (const prop of tileAt(x, y).props) {
      const dx = x - prop.x;
      const dy = y - prop.y;
      if (Math.abs(dx) > 2.3 || Math.abs(dy) > 2.3) continue;
      const cosine = Math.cos(prop.angle);
      const sine = Math.sin(prop.angle);
      if (Math.abs(dx * cosine + dy * sine) < 2.08 && Math.abs(dy * cosine - dx * sine) < 0.86) return prop;
    }
    return treesForTile(columnAt(x), rowAt(y)).find((tree) => tree.size > 3.5 && (x - tree.x) ** 2 + (y - tree.y) ** 2 < 0.46 ** 2);
  }

  function hitsProps(x, y) { return Boolean(propAt(x, y)); }

  function pedestrianBlocked(x, y, type) {
    if (!locations.locate(x, y)) return true;
    if (exploring && !explorationCollision.checked) return false;
    return !dry(x, y) && frozenWaterAt(x, y) < iceTravelLevel(type) || hitsBuilding(x, y) || hitsProps(x, y);
  }

  function iceTravelLevel(type) {
    return !type || type === 'skis' || type === 'bicycle' || type === 'mountainbike' ? 2 : 3;
  }

  const iceEntry = new WeakMap();
  function recoverThaw(actor) {
    if (survivalWorld || crossing || passenger || actor.altitude > 0.15 ||
        actor.type && window.WorldActors.types[actor.type]?.water || exploring && !explorationCollision.checked) return;
    const body = waterAt(actor.x, actor.y);
    let entry = iceEntry.get(actor);
    if (!body || roadUnder(actor.x, actor.y)?.bridge) {
      if (!entry || entry.onIce || distance(actor.x, actor.y, entry.x, entry.y) > 0.8) {
        iceEntry.set(actor, { x: actor.x, y: actor.y, angle: actor.angle, onIce: false });
      }
      return;
    }
    const required = playerMode === 'car' ? 3 : iceTravelLevel(actor.type);
    if (window.WaterIce.stage(body, activeWeather()) >= required) {
      if (!entry) {
        entry = { onIce: true };
        iceEntry.set(actor, entry);
      }
      entry.onIce = true;
    } else if (entry?.onIce) {
      const safe = Number.isFinite(entry.x) && dry(entry.x, entry.y) ? entry : nearestRoadPosition(actor) || district.spawn;
      Object.assign(actor, { x: safe.x, y: safe.y, angle: safe.angle });
      if (actor === car) Object.assign(actor, stoppedCar);
      else if (Number.isFinite(actor.speed)) actor.speed = 0;
      iceEntry.delete(actor);
      showActivityNotice('Лёд ослаб. Вы вернулись на берег.');
    }
  }

  function toggleVehicleMode() {
    if (battleUI.open || battleUI.state?.phase === 'lobby') return;
    if (survivalWorld) return requestSurvival('inspect');
    if (playerHealth <= 0 || vehicleCommand) return;
    closeSeatMenu();
    if (passenger) {
      const vehicle = passenger.target;
      const exit = safeVehicleExit(vehicle);
      if (vehicle.speed > 1.1 || vehicle.altitude > 0.15 || !exit || vehicle.service?.kind === 'shuttle' && !vehicle.service.atStop) {
        showActivityNotice('Для выхода нужна остановка и свободное место рядом.');
        return;
      }
      requestVehicle('release', vehicle.id, () => {
        Object.assign(pedestrian, exit);
        passenger = null;
        playerMode = 'foot';
      }, { exit });
      return;
    }
    if (playerMode === 'transport') {
      if (sharedVehicleId) {
        worldActors.exit(pedestrian, (dismount) => requestVehicle('release', sharedVehicleId, () => {
          dismount();
          clearSharedVehicle();
          playerMode = 'foot';
        }));
      } else if (worldActors.exit(pedestrian)) playerMode = 'foot';
      return;
    }
    if (playerMode === 'car') {
      if (crossing) return;
      if (Math.hypot(car.speed, car.drift) > 0.25) {
        showActivityNotice('Остановите машину, чтобы выйти.');
        return;
      }
      finishDrift();
      const vehicle = controlledVehicle();
      const exit = safeVehicleExit({ x:car.x, y:car.y, angle:car.angle, type:'car', id:vehicle?.id });
      if (!exit) {
        showActivityNotice('Нет свободного места для выхода из машины.');
        return;
      }
      if (!sharedVehicleId && ownedVehicle?.seats.some((id, seat) => seat > 0 && id)) {
        requestVehicle('release', ownedVehicle.id, () => leavePersonalCar(exit));
        return;
      }
      if (sharedVehicleId) {
        const angle = car.angle;
        requestVehicle('release', sharedVehicleId, () => {
          Object.assign(pedestrian, exit, { angle });
          clearSharedVehicle();
          playerMode = 'foot';
          showActivityNotice('Общий автомобиль снова свободен.');
        });
        return;
      }
      leavePersonalCar(exit);
      return;
    }
    const intent = streetInteraction();
    if (intent?.kind==='ammo') {
      requestCombat('resupply', intent.supplies.id);
      return;
    }
    if (intent?.kind==='site') {
      worldActors.interact(pedestrian, intent.site);
      if (worldActors.active) playerMode = 'transport';
      return;
    }
    if (distance(pedestrian.x, pedestrian.y, car.x, car.y) > 7) {
      showActivityNotice('Подойдите ближе к своей машине, чтобы сесть.');
      return;
    }
    if (ownedVehicle?.driver && ownedVehicle.driver !== multiplayerId) {
      toggleSeatMenu();
      return;
    }
    playerMode = 'car';
    pedestrian.x = car.x;
    pedestrian.y = car.y;
    showActivityNotice('Вы сели в машину.');
  }

  function fireWeapon(angle = pedestrian.angle) {
    if (exploring || battleUI.open || battleUI.state?.phase === 'lobby') return;
    if (gameMenu.open || !inventoryPanel.hidden || !survivalMenu.hidden) return;
    if (survivalWorld) {
      if (performance.now() < survivalFireAt || !survivalWorld.self.health || survivalWorld.self.vehicle) return;
      if (survivalWorld.self.reloading) return;
      survivalFireAt = performance.now() + (survivalItems[survivalWorld.self.weapon]?.weapon.delay || 400);
      pedestrian.angle = angle;
      requestSurvival('fire');
      return;
    }
    if (playerMode !== 'foot' || playerHealth <= 0 || !detailAround(pedestrian)) return;
    pedestrian.angle = angle;
    const spec = survivalItems[streetCombat?.weapon]?.weapon;
    if (streetCombat?.reloading || performance.now() < survivalFireAt) return;
    if (requestCombat('fire')) survivalFireAt = performance.now() + (spec?.delay || 500);
  }

  function requestCombat(action, item) {
    if (!streetCombat || exploring || survivalWorld || battleUI.state || playerMode !== 'foot' || playerHealth <= 0 || combatCommand) return false;
    combatCommand = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, action, item };
    return true;
  }

  function nearestAmmo(actor, reach = Infinity) {
    let nearest = null;
    for (const point of ammoSupplyMap?.points || []) {
      const gap = distance(actor.x, actor.y, point.x, point.y);
      if (gap <= reach) {
        nearest = point;
        reach = gap;
      }
    }
    return nearest;
  }

  function drawAmmoCrates(bounds, inSight) {
    for (const { x, y } of ammoSupplyMap?.points || []) {
      if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom || !inSight({ x, y })) continue;
      view.save();
      view.translate(x,y);view.rotate(-camera.yaw);view.translate(-x,-y);
      const lift=projection.lift*0.52;
      view.fillStyle='#0c1521a3';
      view.fillRect(x-0.60,y-0.23,1.4,0.82);
      view.fillStyle='#414831';
      view.fillRect(x-0.64,y-0.4-lift,1.28,0.8+lift);
      view.fillStyle='#85915a';
      view.fillRect(x-0.64,y-0.4-lift,1.28,0.8);
      if(camera.zoom>10) {
        view.fillStyle='#273225';
        view.fillRect(x-0.57,y-0.32-lift,1.14,0.64);
        for(const side of [-1,1]) {
          view.fillStyle='#b8aa78';
          view.fillRect(x+side*0.45-0.055,y-0.4-lift,0.11,0.8+lift);
        }
        view.fillStyle='#efc177';
        for(const offset of [-0.16,0,0.16]){
          view.fillRect(x+offset-0.045,y-0.16-lift,0.09,0.3);
          view.fillRect(x+offset-0.055,y+0.17-lift,0.11,0.05);
        }
      }
      if (camera.zoom<6.5 || playerMode!=='foot') {view.restore();continue;}
      flightMath.upright(view,x,y-lift);
      const fontSize=clamp(1.6*camera.zoom,12,16)/camera.zoom;
      view.font = '700 '+fontSize+'px system-ui, sans-serif';
      view.textAlign = 'center';
      view.lineWidth = 3/camera.zoom;
      view.strokeStyle = '#17201a';
      view.strokeText('Патроны', x, y - 0.62 - lift);
      view.fillStyle = '#f3d39b';
      view.fillText('Патроны', x, y - 0.62 - lift);
      view.restore();
    }
    view.textAlign = 'start';
  }

  function shotBlockDistance(x, y, angle, range) {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const endX = x + cosine * range, endY = y + sine * range;
    const candidates = new Set();
    useTiles(Math.min(x, endX), Math.min(y, endY), Math.max(x, endX), Math.max(y, endY), (tile) => {
      for (const building of tile.buildings) candidates.add(building);
    }, false);
    let wall = null;
    for (const building of candidates) {
      const hit = window.DriveGeography.rayBuilding(building.rings, x, y, cosine, sine, wall ?? range);
      if (hit !== null) wall = hit;
    }
    for (let along = 0.12; along <= (wall ?? range); along += 0.12) {
      const px = x + cosine * along, py = y + sine * along;
      if (!dry(px, py) || hitsProps(px, py)) return along;
    }
    return wall;
  }

  function screenHeading(angle) {
    angle+=camera.yaw;
    return Math.atan2(Math.sin(angle)*projection.scaleY, Math.cos(angle));
  }

  let aimView,aimX,aimY,aimPoint;
  function worldPointAtScreen(clientX, clientY) {
    // Physics can step several times between two GPU frames.
    if(gpuVisible && aimView===driveView && aimX===clientX && aimY===clientY)return aimPoint;
    const bounds = canvas.getBoundingClientRect();
    if (!driveView) return activeActor();
    const u=(clientX-bounds.left)/bounds.width, v=(clientY-bounds.top)/bounds.height;
    // At street level a pointer on a person's chest can meet the ground
    // many metres behind them. Aim on the same height field as the torso.
    if(gpuVisible){
      aimView=driveView;aimX=clientX;aimY=clientY;
      aimPoint=driveView.world(u*viewportWidth,v*viewportHeight,1.18);
      return aimPoint;
    }
    return driveView.world(u*viewportWidth, terrainMesh.unproject(u,v)*viewportHeight);
  }

  function aimPedestrianAt(clientX, clientY) {
    const target = worldPointAtScreen(clientX, clientY);
    const dx = target.x - pedestrian.x;
    const dy = target.y - pedestrian.y;
    if (Math.hypot(dx, dy) > 0.05) pedestrian.angle = Math.atan2(dy, dx);
  }

  function walkInput() {
    return flightMath.movement(axis('right','left',stick.x),axis('down','up',stick.y),
      camera.yaw,projection.scaleY);
  }

  function updatePedestrian(dt) {
    nitroActive = false;
    if (playerHealth <= 0) {
      deathTimer -= dt;
      if (deathTimer <= 0) {
        playerMode = 'car';
        playerHealth = 3;
        Object.assign(pedestrian, { x: car.x, y: car.y, angle: car.angle });
      }
      return;
    }
    if (aimPointer) aimPedestrianAt(aimPointer.x, aimPointer.y);
    const {x:moveX,y:moveY}=walkInput();
    if (moveX || moveY) {
      const speed = (action('nitro') ? 7.2 : 4.25) *
        window.WorldElevation.walkingFactor(groundGrade(pedestrian.x, pedestrian.y), moveX, moveY);
      const stepX = moveX * speed * dt;
      const stepY = moveY * speed * dt;
      if (!pedestrianBlocked(pedestrian.x + stepX, pedestrian.y)) pedestrian.x += stepX;
      if (!pedestrianBlocked(pedestrian.x, pedestrian.y + stepY)) pedestrian.y += stepY;
    }
    if (action('fire')) fireWeapon();
  }

  function carContact({ x, y, angle }, model) {
    const { boxContact, polygonNormal } = window.DrivePhysics;
    const halfLength = model.lengthM * 0.47 / metersPerUnit;
    const halfWidth = model.widthM * 0.47 / metersPerUnit;
    const edges = locations.locate(x, y) || locations.locate(car.x, car.y) || locations.primary;
    if (x < edges.left + halfLength) return { nx: 1, ny: 0, depth: edges.left + halfLength - x };
    if (x > edges.right - halfLength) return { nx: -1, ny: 0, depth: x - (edges.right - halfLength) };
    if (y < edges.top + halfLength) return { nx: 0, ny: 1, depth: edges.top + halfLength - y };
    if (y > edges.bottom - halfLength) return { nx: 0, ny: -1, depth: y - (edges.bottom - halfLength) };
    if (exploring && !explorationCollision.checked) return null;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    let deepest = sharedFleetOnline ? window.VehicleContacts.trafficContact({ x, y, angle }, model, fleetById.values(),
      sharedVehicleId || ownedVehicle?.id, 0, metersPerUnit) : traffic.contact({ x, y, angle }, model, metersPerUnit);
    for (const length of [-halfLength, 0, halfLength]) {
      for (const side of [-halfWidth, 0, halfWidth]) {
        const sampleX = x + cosine * length - sine * side;
        const sampleY = y + sine * length + cosine * side;
        const building = buildingAt(sampleX, sampleY);
        const prop = building ? null : propAt(sampleX, sampleY);
        let contact;
        if (building) {
          contact = building.rings ? polygonNormal(building.rings, sampleX, sampleY)
            : boxContact(sampleX, sampleY, building, building.width / 2, building.height / 2);
        } else if (prop) {
          if (prop.size) {
            const dx = sampleX - prop.x, dy = sampleY - prop.y;
            const distanceToTrunk = Math.hypot(dx, dy);
            contact = { nx: distanceToTrunk ? dx / distanceToTrunk : -cosine,
              ny: distanceToTrunk ? dy / distanceToTrunk : -sine, depth: 0.46 - distanceToTrunk };
          } else contact = boxContact(sampleX, sampleY, prop, 2.08, 0.86);
        } else {
          const water = waterAt(sampleX, sampleY);
          if (water && roadClearance(sampleX, sampleY) > -0.18 && window.WaterIce.stage(water, activeWeather()) < 3) {
            contact = polygonNormal(water.rings, sampleX, sampleY);
          }
        }
        if (contact && (!deepest || contact.depth > deepest.depth)) deepest = contact;
      }
    }
    return deepest;
  }

  function blocked(x, y, angle) { return Boolean(carContact({ x, y, angle }, carModels[selectedCar])); }

  function dust(x, y, amount) {
    particles.push({ x, y, radius: 0.25 + random() * 0.45, dx: (random() - 0.5) * 4.5, dy: (random() - 0.5) * 4, life: amount });
    if (particles.length > 60) particles.shift();
  }

  function finishDrift(keepScore = true) {
    const points = Math.floor(driftChain);
    if (keepScore && points > driftBest) {
      driftBest = points;
      storePreference('hm-drive-drift-best', driftBest);
    }
    driftChain = 0;
    driftGrace = 0;
  }

  function setDrift(enabled) {
    if (!enabled) finishDrift();
    driftToggle.checked = enabled;
    storePreference('hm-drive-drift', enabled ? 'on' : 'off');
    showActivityNotice(enabled ? 'Режим дрифта включён.' : 'Режим дрифта выключен.');
  }

  function brakeLights() {
    return action('brake') || drivePedal()*car.speed*metersPerUnit < -.55;
  }

  function updateCar(dt) {
    const pedal = drivePedal();
    const brake = action('brake') || Boolean(car.engineOff && pedal < 0);
    const turn = axis('right', 'left', stick.x);
    const model = carModels[selectedCar];
    const anomalous = fleetById.get(sharedVehicleId)?.anomalous;
    const assist = exploring ? byId('explorationAssist').value :
      races.teleportLocked() || inStreetEvent() ? 'balanced' : freeAssist.value;
    const manualGear = manualGearboxInput.checked ? requestedGear : undefined;
    nitroActive = !car.engineOff && !anomalous && action('nitro') && nitroCharge > 0 && pedal > 0 && car.speed >= 0
      && (manualGear == null || manualGear > 0) && !(brake && car.speed * metersPerUnit < 2);
    nitroCharge = clamp(nitroCharge + (nitroActive ? -34 : 11) * dt, 0, 100);
    const stepCount = Math.ceil(dt / 0.012);
    const stepTime = dt / stepCount;
    const contactAt = (pose) => carContact(pose, model);
    for (let step = 0; step < stepCount; step++) {
      const next = anomalous && !car.engineOff ? anomalyMotion(car, pedal, turn, brake, stepTime) : window.DrivePhysics.step(car, model, stepTime, surfaceAt, activeWeather(), {
        surfaceConditions: groundWeather.at,
        grade: groundGrade,
        throttle: car.engineOff ? 0 : pedal, brake, turn, nitro: nitroActive, metersPerUnit, drift: driftToggle.checked,
        assist,
        manualGear,
      });
      const result = window.DrivePhysics.resolveMotion(car, next, model, stepTime, metersPerUnit, contactAt);
      Object.assign(car, result.pose);
      if (result.impact > 5) {
        if (performance.now()>nextImpactCue) {
          nextImpactCue=performance.now()+400;
          if (!muted) audio?.play('bump', Math.min(1,result.impact/18));
          if(compactTouch && byId('hapticFeedback').checked) window.navigator?.vibrate?.(Math.min(60,Math.round(result.impact*3)));
        }
        dust(car.x, car.y, 0.55);
        finishDrift(false);
      }
    }

    if (driftToggle.checked) {
      const angle = Math.abs(Math.atan2(car.drift, Math.max(0.1, car.speed))) * 180 / Math.PI;
      if (car.speed > 6 && angle > 12 && angle < 65) {
        driftChain += dt * (angle - 10) * car.speed * 0.32;
        driftGrace = 0.8;
      } else if (driftGrace > 0 && (driftGrace -= dt) <= 0) finishDrift();
    }

    dustTime -= dt;
    const paved = car.contact.every((surface) => surface === 'asphalt' || surface === 'stone');
    const sliding = Math.abs(car.drift) > 1.1 || brake;
    if (dustTime <= 0 && Math.abs(car.speed) > 3.4 && (!paved || sliding)) {
      dustTime = 0.035;
      const rearX = car.x - Math.cos(car.angle) * 1.42;
      const rearY = car.y - Math.sin(car.angle) * 1.42;
      dust(rearX, rearY, paved ? 0.4 : 0.64);
      if (paved && sliding) {
        for (const side of [-1, 1]) skidMarks.push({ x: rearX + Math.sin(car.angle) * side * 0.68, y: rearY - Math.cos(car.angle) * side * 0.68, angle: car.angle });
        if (skidMarks.length > 160) skidMarks.splice(0, 2);
      }
    }
  }

  function anomalyMotion(pose, throttle, turn, brake, dt) {
    const angle = pose.angle + turn * 4.2 * dt;
    const speed = brake ? 0 : throttle * 38 / metersPerUnit;
    return { ...pose, angle, speed, drift: 0, contact: [],
      x: pose.x + Math.cos(angle) * speed * dt, y: pose.y + Math.sin(angle) * speed * dt };
  }

  function manualGearCount() {
    if (!manualGearboxInput.checked || crossing || passenger) return 0;
    if (survivalWorld) {
      if (!survivalWorld.self.vehicle || survivalWorld.self.seat > 0) return 0;
      const vehicle = activeActor();
      return vehicle.type === 'van' ? 5 : carModels[vehicle.model]?.gearCount || 0;
    }
    if (playerMode === 'car') return carModels[selectedCar].gearCount;
    if (playerMode === 'transport') return window.WorldActors.types[worldActors.active?.type]?.gearCount || 0;
    return 0;
  }

  function shiftManual(direction) {
    const count = manualGearCount();
    if (!count) return false;
    const next = clamp(requestedGear + direction, -1, count);
    const speed = Math.hypot(activeActor().speed || 0, activeActor().drift || 0) * metersPerUnit;
    if (speed < 1.2 || next !== -1) requestedGear = next;
    return true;
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    viewportWidth = rect.width || window.innerWidth;
    viewportHeight = rect.height || window.innerHeight;
    ratio = Math.min(graphics.pixelLimit, deviceRatio());
    const pixelWidth = Math.round(viewportWidth * ratio), pixelHeight = Math.round(viewportHeight * ratio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    view.imageSmoothingQuality = graphics.roofDetail ? 'high' : 'low';
    lastMap = 0;
  }

  function paintSceneTiles({ left, top, right, bottom }, overlay) {
    const minColumn = clamp(Math.floor(left / tileSize), 0, tileColumns - 1);
    const maxColumn = clamp(Math.floor(right / tileSize), 0, tileColumns - 1);
    const minRow = clamp(Math.floor(top / tileSize), 0, tileRows - 1);
    const maxRow = clamp(Math.floor(bottom / tileSize), 0, tileRows - 1);
    for (let row = minRow; row <= maxRow; row++) {
      for (let column = minColumn; column <= maxColumn; column++) {
        const gutter = overlay ? 0 : 1/graphics.tileScale;
        view.drawImage(sceneTile(column,row,overlay), column*tileSize-gutter, row*tileSize-gutter,
          tileSize+2*gutter,tileSize+2*gutter);
      }
    }
  }

  function roomOpenings(room) {
    const axes = { tx: room.door.ny, ty: -room.door.nx };
    const openings = (room.windows || []).filter(({ id }) => survivalWorld.openWindows.includes(id))
      .map(({ worldX, worldY, width }) => ({ x: worldX, y: worldY, half: width * room.scale / 2, ...axes }));
    if (!survivalWorld.closed.includes(room.id)) {
      openings.push({ x: room.door.wallX, y: room.door.wallY, half: 0.74, ...axes });
    }
    return openings;
  }

  const allVisible = () => true;
  const buildingLightEdges = new WeakMap();

  function solidBuildingEdges(building, rings = lightRings(building)) {
    let edges = buildingLightEdges.get(building);
    if (!edges) {
      edges = window.WorldSight.walls(rings);
      buildingLightEdges.set(building, edges);
    }
    return edges;
  }

  function updateVisibility(focus) {
    if (exploring || survivalWorld?.battle?.spectator || focus.altitude > 3) return false;
    const self = survivalWorld?.self;
    const range = self?.sight ?? 155;
    const beamRange = self?.beamSight ?? range;
    const extent = Math.max(range, beamRange);
    const angle = self?.vehicle ? focus.angle : self ? pedestrian.angle : 0;
    const cone = self ? Math.acos(self.optics ? 0.78 : -0.28) : Math.PI;
    const revision = `${geometryRevision}|${playerMode}|${self?.inside || ''}|${survivalWorld?.revealed?.join(',') || ''}|${survivalWorld?.closed?.join(',') || ''}|${survivalWorld?.openWindows?.join(',') || ''}`;
    worldSight.update({ x: focus.x, y: focus.y, angle, range, beamRange, beamCos: self?.beamCos, cone, close: 3 }, lastFrame || performance.now(), revision, () => {
      const { rectangle, walls } = window.WorldSight;
      const ownRoom = self?.inside && survivalWorld.buildings.find(({ id }) => id === self.inside);
      const ringsWithOpenings = ownRoom ? [ownRoom] : (survivalWorld?.buildings || [])
        .filter((room) => survivalWorld.revealed.includes(room.id));
      const candidates = new Set();
      const stationary = new Set();
      useTiles(focus.x - extent, focus.y - extent, focus.x + extent, focus.y + extent, (tile) => {
        for (const shape of tile.buildings) {
          const { left, right, top, bottom } = shape.bounds;
          if (left <= focus.x + extent && right >= focus.x - extent && top <= focus.y + extent && bottom >= focus.y - extent) candidates.add(shape);
        }
        if (playerMode === 'foot') {
          for (const prop of tile.props) {
            if (distance(prop.x, prop.y, focus.x, focus.y) < extent) stationary.add(prop);
          }
        }
      }, false);
      const edges = [];
      const toWorld = window.RoomGeometry.toWorld;
      for (const shape of candidates) {
        const rings = shape.rings || [rectangle(shape.x, shape.y, shape.width / 2, shape.height / 2, shape.angle)];
        const openingRoom = ringsWithOpenings.find((room) =>
          window.DriveGeography.containsBuilding(rings, room.door.wallX - room.door.nx * 0.35, room.door.wallY - room.door.ny * 0.35));
        if (openingRoom === ownRoom && ownRoom) continue;
        edges.push(...(openingRoom ? walls(rings, roomOpenings(openingRoom)) : solidBuildingEdges(shape, rings)));
      }
      for (const prop of stationary) {
        edges.push(...walls([rectangle(prop.x, prop.y, 2.08, 0.86, prop.angle)], [], {
          paint: (ctx) => paintParkedCar(ctx, prop, false),
        }));
      }
      for (const room of ringsWithOpenings) {
        const transform = (ring) => ring.map(([x, y]) => {
          const point = toWorld(room, x, y);
          return [point.x, point.y];
        });
        if (room === ownRoom) {
          const { width, height } = room;
          edges.push(...walls([transform([[0, 0], [width, 0], [width, height], [0, height]])], roomOpenings(room)));
        }
        for (const [index, item] of room.stores.entries()) {
          edges.push(...walls([transform(rectangle(item.x, item.y, 0.85, 0.57))], [], {
            paint: (ctx) => window.SurvivalView.paintStoreSurface(ctx, survivalWorld, room, item, index),
            label: (ctx) => window.SurvivalView.paintStoreSurface(ctx, survivalWorld, room, item, index, true),
          }));
        }
      }
      return edges;
    });
    return true;
  }

  function cameraTargetZoom(center, altitude, mode) {
    return clamp(center / 130, 5, 8.15) * cameraSteps[mode] / (1 + altitude / 80);
  }

  function groundGrade(x, y) {
    return waterAt(x, y) ? null : gradeAt(x, y);
  }

  const headlamps = [];
  let headlightStrength = 0;
  let lampTiles;

  // Roofs project towards screen up. Keep the ground footprint for
  // collisions, door interactions, indoor lighting and the overhead map.
  function buildingMetres(building) {
    const floors = Number(building.levels)>0 ? Number(building.levels) :
      building.kind==='apartments' ? 4 : building.kind==='industrial' ? 2 : 1;
    const height = Number(building.heightMeters);
    return clamp(height>0 ? height : floors*3.1+0.65, 1, 65);
  }

  const sceneLight = window.SceneLight;
  let daylightShadow = null;
  const wallCache = new WeakMap();
  function buildingSides(b) {
    let sides = wallCache.get(b);
    if (!sides) {
      sides = sceneLight.edges(lightRings(b));
      wallCache.set(b, sides);
    }
    return sides;
  }

  // At city scale a typical house rises only a few pixels. Keep the actual
  // footprints, grouped by roof colour and height. Only taller structures
  // need individual faces and depth sorting at this distance.
  function districtHouses(box, pose, halfWidth, halfHeight, light) {
    let patch = survey.blocks;
    const margin = 240 / metersPerUnit;
    if (!patch || patch.revision !== geometryRevision || patch.radius > Math.hypot(halfWidth,halfHeight)*2+margin || box.left < patch.left || box.right > patch.right ||
        box.top < patch.top || box.bottom > patch.bottom) {
      const radius = Math.hypot(halfWidth,halfHeight)*1.09 + margin;
      patch = survey.blocks = { revision:geometryRevision, radius, left:pose.x-radius, right:pose.x+radius,
        top:pose.y-radius, bottom:pose.y+radius, groups:new Map(), tall:[], buildings:[] };
      for (const b of localBuildings(patch)) {
        patch.buildings.push(b);
        const h = buildingMetres(b);
        if (h > 7 || b.kind === 'pyramid' || !b.points || Math.min(b.width,b.height)<h*0.6) {
          patch.tall.push(b);
          continue;
        }
        const height = Math.round(h*4)/4;
        let group = patch.groups.get(height);
        if (!group) {
          group = new Map();
          patch.groups.set(height,group);
        }
        const color = roofs[Math.abs(b.variant || 0)%roofs.length];
        if (!group.has(color)) group.set(color,new Path2D());
        const layer = group.get(color);
        for (const ring of b.rings) if (ring.length) path(layer,ring,true);
      }
    }
    // Share the swept geometry across pan/orbit and changes in cloud cover.
    // Rebuild when even the tallest caster could drift by half a CSS pixel.
    if (light && (!patch.shadow || Math.hypot(patch.shadow.x-light.x,patch.shadow.y-light.y)*65*pose.zoom > 0.5)) {
      const paths = [];
      let shape, count=0;
      for (const b of patch.buildings) {
        if (count++ % 48 === 0) {
          shape = new Path2D();
          paths.push(shape);
        }
        const height = buildingMetres(b);
        sceneLight.cast(shape,buildingSides(b),light.x*height,light.y*height);
      }
      patch.shadow = { x:light.x, y:light.y, paths };
    }
    return patch;
  }

  function paintBlocks(groups, c, s) {
    for (const [height, colors] of groups) {
      const rise = height*projection.lift/metersPerUnit;
      if (rise*camera.zoom > 0.55) {
        view.fillStyle = '#81776b';
        for (const layer of colors.values()) view.fill(layer,'evenodd');
      }
      view.save();
      view.translate(-s*rise,-c*rise);
      for (const [color,layer] of colors) {
        view.fillStyle = color;
        view.fill(layer,'evenodd');
      }
      view.restore();
    }
  }

  // Rotate the viewing volume, not the city. The broad phase also includes
  // the buildings below the viewport whose raised roofs are visible.
  function cityInView(box, pose, shadows, drawRoofs, halfWidth, halfHeight) {
    const c = Math.cos(pose.yaw), s = Math.sin(pose.yaw);
    const lift = projection.lift / metersPerUnit;
    const scan = sceneLight.extend(box, -65*lift*s, -65*lift*c);
    const light = shadows && daylightShadow;
    const region = light ? sceneLight.extend(scan, light.x*65, light.y*65) : scan;
    const visible = halfWidth && sceneLight.viewport(pose, halfWidth, halfHeight);
    const houses = [], casters = [];
    const blocks = survey && visible && pose.zoom <= 1.24 && drawRoofs
      ? districtHouses(region,pose,halfWidth,halfHeight,light) : null;
    for (const b of blocks ? blocks.tall : localBuildings(region)) {
      const height = buildingMetres(b);
      const rise = height * lift;
      if (light && !blocks && (!visible || visible(b.bounds, 0, light.x*height, light.y*height))) casters.push(b);
      if (!drawRoofs || visible && !visible(b.bounds, rise)) continue;
      const depth = b.x*s + b.y*c;
      houses.push({ b, height, rise, depth });
    }
    houses.sort((a,b) => a.depth - b.depth);
    return { houses, casters, c, s, blocks, shadowPaths:light && blocks?.shadow?.paths };
  }

  function paintSunShadows({ casters, shadowPaths }, fade = 1) {
    if (!daylightShadow || fade <= 0 || !casters.length && !shadowPaths) return;
    const { x, y, strength } = daylightShadow;
    view.save();
    view.fillStyle = '#142235';
    view.globalAlpha *= strength * fade * 0.34;
    if (shadowPaths) {
      for (const path of shadowPaths) view.fill(path);
    } else {
      view.beginPath();
      for (const b of casters) {
        const height = buildingMetres(b);
        sceneLight.cast(view, buildingSides(b), x*height, y*height);
      }
      view.fill();
    }
    view.restore();
  }

  function paintRaisedBuildings(city, sun, direct, focus, altitude = 0) {
    if (!city) return;
    const { c, s, houses } = city;
    if (city.blocks) paintBlocks(city.blocks.groups,c,s);
    const zoom = camera.zoom;
    const outline = !satelliteScene || satelliteOverlays.outlines;
    const light = sun || { east: 0, north: 0, night: 0 };
    for (const { b, height, rise } of houses) {
      if (height <= altitude || Math.max(b.width, b.height)*zoom < 1.6) continue;
      if (b.kind === 'pyramid') {
        if (!focus) paintBuilding(view,b);
        continue;
      }
      const pixels = rise*zoom;
      if (focus && pixels < 1.2) continue;
      const dx = -rise*s, dy = -rise*c;
      const bounds = b.bounds;
      const radius = playerMode==='foot' ? 0.8 : 2.6;
      const obscures = focus && focus.x > bounds.left+Math.min(0,dx)-radius && focus.x < bounds.right+Math.max(0,dx)+radius &&
        focus.y > bounds.top+Math.min(0,dy)-radius && focus.y < bounds.bottom+Math.max(0,dy)+radius &&
        flightMath.obscures(lightRings(b),focus,radius,c,s,rise,window.DriveGeography.rayBuilding);
      const alpha = view.globalAlpha;
      if (obscures) view.globalAlpha *= 0.22;
      if (pixels >= 0.85) {
        const seed = Math.floor(b.x*7 + b.y*13);
        for (const e of buildingSides(b)) {
          const width = (e.dy*s - e.dx*c)*zoom;
          if (width < 0.6) continue;
          sceneLight.facade(view, e, dx, dy, pixels, height, light, direct,
            graphics.roofDetail && width >= 12, !survivalWorld?.outage, seed);
        }
      }
      // Translate the cached path instead of rebuilding every vertex every frame.
      view.save();
      view.translate(dx,dy);
      if (b.points && graphics.roofDetail && Math.min(b.width,b.height)*zoom > 19) {
        paintRoof(view,b,outline,light,direct);
      } else {
        const roof = drawPath(b);
        view.fillStyle = roofs[Math.abs(b.variant || 0)%roofs.length];
        view.fill(roof,'evenodd');
        if (outline && zoom > 0.65) {
          view.strokeStyle = '#202e3566';
          view.lineWidth = Math.max(0.16,0.72/zoom);
          view.stroke(roof);
        }
      }
      view.restore();
      if (obscures) view.globalAlpha = alpha;
    }
  }

  function paintTreeShadows(trees, opacity = 1) {
    if (!trees.length || opacity <= 0) return;
    view.save();
    view.globalAlpha *= opacity;
    for (const tree of trees) {
      art.drawTreeShadow(view, tree.x, tree.y, tree.size, daylightShadow, crownHeight(tree), tree.variant);
    }
    view.restore();
  }

  function localBuildings(box) {
    const buildings = new Set();
    useTiles(box.left, box.top, box.right, box.bottom, (tile) => {
      for (const building of tile.buildings) {
        const b = building.bounds;
        if (b.left <= box.right && b.right >= box.left && b.top <= box.bottom && b.bottom >= box.top) buildings.add(building);
      }
    }, false);
    return buildings;
  }

  function lightRings(building) {
    return building.rings || [window.WorldSight.rectangle(building.x, building.y,
      building.width / 2, building.height / 2, building.angle)];
  }

  function lightWalls(x, y, range) {
    const box = { left: x - range, right: x + range, top: y - range, bottom: y + range };
    const edges = [];
    for (const building of localBuildings(box)) edges.push(...solidBuildingEdges(building));
    return edges;
  }

  function mappedLamps(box) {
    const size = 100;
    const key = (x, y) => Math.floor(x / size) + ':' + Math.floor(y / size);
    if (!lampTiles) {
      lampTiles = new Map();
      for (const [lon, lat] of window.StreetLamps) {
        const lamp = { ...geoGrid.toWorld(lon, lat), range: 40 / metersPerUnit, dispersion: 0.47 };
        const cell = key(lamp.x, lamp.y);
        if (!lampTiles.has(cell)) lampTiles.set(cell, []);
        lampTiles.get(cell).push(lamp);
      }
    }
    const lamps = [];
    for (let y = Math.floor(box.top / size); y <= Math.floor(box.bottom / size); y++) {
      for (let x = Math.floor(box.left / size); x <= Math.floor(box.right / size); x++) {
        for (const lamp of lampTiles.get(`${x}:${y}`) || []) {
          if (lamp.x >= box.left && lamp.x <= box.right && lamp.y >= box.top && lamp.y <= box.bottom) lamps.push(lamp);
        }
      }
    }
    return lamps;
  }

  let festival = null;
  function localFestival(focus, now) {
    return window.Festivals.at(worldClock.now(now),locations.locate(focus.x,focus.y),
      matchClimate ? matchClimate.season==='live' && matchClimate.time==='live' : !exploring || explorationSeason.value === 'live' && explorationTime.value === 'live');
  }

  function streetFixtures(box) {
    const { hash, streetLampOffsets } = window.NightScene;
    const nearbyMapped = mappedLamps({ left: box.left - 60, top: box.top - 60, right: box.right + 60, bottom: box.bottom + 60 });
    const lamps = nearbyMapped.filter(({ x, y }) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom &&
      dry(x, y) && !hitsBuilding(x, y)).map((lamp) => ({ ...lamp }));
    const houses = [...localBuildings(box)];
    for (const segment of lineworkIn(box)) {
      const { road, length, dx, dy, startAt } = segment;
      const main = /^(primary|secondary|tertiary)$/.test(road.kind);
      if (road.bridge || road.lit === 'no' || (!main && !/^(residential|living_street|unclassified)$/.test(road.kind)) ||
        !['asphalt', 'stone'].includes(road.paving)) continue;
      for (const { index, offset } of streetLampOffsets(startAt, length, (main ? 28 : 36) / metersPerUnit)) {
        const t = offset / length;
        const x = segment.x + dx * t, y = segment.y + dy * t;
        if (x < box.left || x > box.right || y < box.top || y > box.bottom) continue;
        const radiance = radianceAt(x, y) || 0;
        if (road.lit !== 'yes') {
          if (radiance < 0.27 || (radiance < 14 && hash(Math.round(x), Math.round(y)) >
              (main ? 0.42 : 0.20) + window.EnvironmentView.radianceGlow(radiance) * 0.70)) continue;
          if (!houses.some((building) => Math.abs(building.x - x) < 58 && Math.abs(building.y - y) < 58)) continue;
        }
        const side = index % 2 ? 1 : -1;
        const reach = (road.width / 2 + 1.45 / metersPerUnit) * side / length;
        for (const direction of [1, -1]) {
          const px = x - dy * reach * direction, py = y + dx * reach * direction;
          if (nearbyMapped.some((lamp) => distance(lamp.x, lamp.y, px, py) < 24 / metersPerUnit) ||
              lamps.some((lamp) => distance(lamp.x, lamp.y, px, py) < 18 / metersPerUnit) ||
              !dry(px, py) || hitsBuilding(px, py) || roadClearance(px, py) < 0.3) continue;
          const urban = window.EnvironmentView.radianceGlow(radiance);
          lamps.push({ x: px, y: py, range: (main ? 25 + urban * 17 : 22 + urban * 12) / metersPerUnit,
            power: 0.85 * (0.29 + 0.71 * urban ** 1.8), dispersion: 0.47 });
          break;
        }
      }
    }
    return {lamps,houses};
  }

  function nightFixtures(box) {
    const {hash,facadeWindows}=window.NightScene;
    const {lamps,houses}=streetFixtures(box);
    const revealed = new Set(survivalWorld?.revealed || []);
    const rooms = (survivalWorld?.buildings || []).filter(({ id }) => revealed.has(id));
    const windows = houses.flatMap((building) => {
      const rings = lightRings(building);
      if (rooms.some(({ door }) => window.DriveGeography.containsBuilding(rings,
        door.wallX - door.nx * 0.35, door.wallY - door.ny * 0.35))) return [];
      const glow = window.EnvironmentView.radianceGlow(radianceAt(building.x, building.y));
      const occupation = /apartments|house|residential|detached/.test(building.kind) ? 0.16 : 0.07;
      return facadeWindows(building, rings, window.DriveGeography.containsBuilding)
        .map((entry) => ({ ...entry, facadeHeight:buildingMetres(building), occupancy: occupation + glow * 0.46 }));
    });
    if (festival) {
      // Fixed colors per emitter. Never strobe or cover the player with a screen tint.
      const palette = festival.colors.map(color=>color.slice(1).match(/../g).map(c=>parseInt(c,16)).join(','));
      const lights=holidayLights();
      const bright=lights && lights.total===lights.points.length;
      for (const light of [...lamps,...windows]) {
        const seed = hash(Math.round(light.x), Math.round(light.y));
        light.color = palette[Math.floor(seed * palette.length)];
        if (light.occupancy !== undefined) light.occupancy = Math.min(1,bright?1:light.occupancy+0.35);
      }
    }
    return { lamps, windows };
  }

  function battlePlane(flight) {
    const now = worldClock.now(lastFrame || performance.now());
    const t = clamp((now - flight.started) / (flight.ends - flight.started), 0, 1);
    return { x: flight.from.x + (flight.to.x - flight.from.x) * t,
      y: flight.from.y + (flight.to.y - flight.from.y) * t, angle: flight.angle,
      altitude: Math.min(115, flight.height), transport: 'plane' };
  }

  const visibleNames = [];
  function parkedPeerCar(player) {
    if(player.mode==='car' && (!player.personalVehicleId || player.personalVehicleId===player.vehicleId))return null;
    const shared=fleetById.get(player.personalVehicleId);
    if(shared?.driver || shared?.ownerOnline===false || shared?.collision===false ||
       !Number.isFinite(player.carX+player.carY))return null;
    return {x:player.carX,y:player.carY,angle:player.carAngle||0,type:'car',
      color:player.personalColor||player.color,model:player.personalModel||player.model};
  }
  function paintPlayerNames(focus) {
    if (!visibleNames.length) return;
    // Resolve labels in CSS pixels after the night mask. A name can move up
    // several lanes but never covers the controlled actor or another driver.
    const block = (actor,foot) => {
      const base=driveView.screen(actor,gpuVisible ? actor.altitude||0 : 0);
      if(gpuVisible && (!base.visible || base.scale<2))return null;
      const margin = clamp(gpuVisible ? base.scale*(foot ? .48 : 2.6) : camera.zoom*2.6/metersPerUnit, 10, 110);
      let rise=margin;
      if(gpuVisible) {
        const top=driveView.screen(actor,(actor.altitude||0)+(foot?1.82:2));
        if(!top.visible)return null;
        rise=Math.max(margin,base.y-top.y);
      }
      return { x:base.x,y:base.y-(rise-margin)/2,w:margin,h:(rise+margin)/2+4 };
    };
    const occupied=[];
    const own=block(focus,playerMode==='foot');
    if(own)occupied.push(own);
    for(const entry of visibleNames) {
      entry.bounds=block(entry.pose,entry.foot);
      if(entry.bounds)occupied.push(entry.bounds);
    }
    view.save();
    view.setTransform(ratio,0,0,ratio,0,0);
    view.font='bold 12px system-ui';
    view.textAlign='center';
    view.textBaseline='middle';
    for(const {bounds,name} of visibleNames) {
      if(!bounds)continue;
      const {x,y:base}=bounds;
      if(x<0 || x>viewportWidth || base<0 || base>viewportHeight) continue;
      const w=Math.min(84,Math.ceil(view.measureText(name).width/2)+6);
      const start=bounds.h+12;
      for(let lane=0;lane<4;lane++){
        const y=base-start-lane*22;
        if(y<12) break;
        if(occupied.some(other=>Math.abs(other.x-x)<w+other.w && Math.abs(other.y-y)<other.h+10))continue;
        view.fillStyle='#0b1822d9';
        view.beginPath();
        if (view.roundRect) view.roundRect(x-w,y-10,w*2,20,5);
        else view.rect(x-w,y-10,w*2,20);
        view.fill();
        view.fillStyle='#fff8e9';
        view.fillText(name,x,y,w*2-8);
        occupied.push({x,y,w,h:11});
        break;
      }
    }
    view.restore();
  }

  let projectTerrain = false;
  let terrainSlope = 0;
  let satelliteScene = false;
  function paintScene(dt, sun, direct = 0, cameraElapsed = dt) {
    visibleNames.length = 0;
    for(let i=visibleShots.length-1;i>=0;i--){
      if((visibleShots[i].life-=dt)<=0)visibleShots.splice(i,1);
    }
    headlamps.length = 0;
    headlightStrength = sun ? clamp(sun.night * 1.05 + (1 - direct) * 0.20, 0, 1) : 0;
    const center = Math.min(viewportWidth, viewportHeight);
    const focus = activeActor();
    festival = localFestival(focus,lastFrame || performance.now());
    const altitude = focus.altitude || 0;
    const zoom = cameraTargetZoom(center, altitude, focus===pedestrian ? camera.walkingMode : camera.mode);
    const calm = calmCamera.checked;
    const jump = Math.hypot(focus.x-camera.x, focus.y-camera.y) * zoom > center * 0.65;
    const motion = jump ? 1 : 1 - Math.exp(-cameraElapsed * (calm ? 12 : 5));
    const leadLimit = center * 0.24 / zoom;
    const forward = calm ? 0 : clamp((focus.speed || 0) * 0.68, -Math.min(8, leadLimit), Math.min(leadLimit, 26 + altitude * 0.29));
    // Avoid a flight across unloaded land on respawn or changing spectator.
    camera.zoom += (zoom - camera.zoom) * (jump || !camera.initialized ? 1 : 1 - Math.exp(-cameraElapsed * 5));
    camera.initialized = true;
    camera.x += (focus.x + Math.cos(focus.angle) * forward - camera.x) * motion;
    camera.y += (focus.y + Math.sin(focus.angle) * forward - camera.y) * motion;
    const zoomRatio = camera.zoom * ratio;
    const inVehicle=playerMode!=='foot' || survivalWorld?.self.vehicle;
    const spatial=gpuAllowed() && sun;
    const pose=spatial ? streetMotion.sample(focus,physicsRemainder) : focus;
    const tracking=canOrbit() && followCamera.checked && inVehicle && Number.isFinite(pose.angle);
    if(tracking && !tiltDrag && performance.now()>=manualUntil) {
      camera.yaw=flightMath.followYaw(camera.yaw,pose.angle,cameraElapsed,calm);
    }
    updateNorthButton();
    if(spatial) {
      const p={...homePose(),x:pose.x,y:pose.y};
      const conditions=activeWeather();
      const cam=gpuScene(p,cameraElapsed,lastFrame||performance.now(),sun,conditions,window.WeatherView.lighting(conditions,sun),pose);
      if(cam){
        driveView=cam;
        projection={scaleY:1,lift:0,rise:0};
        projectTerrain=false;
        gpuEffects(cam,dt);
        return cam.box;
      }
    }
    if(gpuVisible){gpu.hide();gpuVisible=false;eyeDistance=eyeTarget=streetDistance=0;}
    // Apply height once. Only fall back to an average grade when the
    // browser cannot project a composited scene.
    const degrees = depthSelect.value === 'flat' ? 0 : Number(tiltInput.value);
    const reliefMode = !altitude && (depthSelect.value === 'terrain' ||
      depthSelect.value === 'auto' && degrees>0);
    const netMap = drivingSatellite.active || googleDriving.active;
    const gradeY = reliefMode && netMap && !terrainMesh.satellite && degrees ? groundGrade(camera.x,camera.y)?.y || 0 : 0;
    terrainSlope += (gradeY-terrainSlope) * (jump ? 1 : 1-Math.exp(-cameraElapsed*5));
    projection = window.WorldVolume.cameraProjection(degrees, reliefMode && netMap ? terrainSlope * Number(heightFactor.value) : 0);
    driveView=flightMath.driveFrame(camera,viewportWidth,viewportHeight,projection.scaleY,viewportWidth<580?0.49:0.53);
    const {box:bounds,c,s}=driveView;
    const {left,top,right:endX,bottom:endY}=bounds;
    if (!mapOpen && (wantsYandex() || googleType())) {
      const imageryCamera = {
        x: camera.x, y: (top + endY) / 2, scale: camera.zoom, verticalScale: projection.scaleY, night: sun?.night || 0, width: viewportWidth, height: viewportHeight, pixelRatio: deviceRatio(),
        raster: graphics === graphicsProfiles.performance, compact: compactTouch,
      };
      if (wantsYandex()) drivingSatellite.update(imageryCamera);
      else googleDriving.update(googleType(), imageryCamera);
    }
    const online = drivingSatellite.active || googleDriving.active;
    projectTerrain = reliefMode && degrees>0 && (online || !googleOnly);
    if (!online && !googleOnly && imageryMode !== 'vector' && fallbackDue(performance.now(), worldFallbackAt)) {
      const margin = 384;
      localImagery.update([{ box: { left: left - margin, top: top - margin, right: endX + margin, bottom: endY + margin },
        network: !mapOpen }]);
    }
    const photo = !googleOnly && imageryMode !== 'vector' && !online ? localImagery.ready({ box: bounds }) : [];
    const localSource = photo.findLast(({ left, top, width, height }) =>
      camera.x >= left && camera.x < left + width && camera.y >= top && camera.y < top + height)?.source;
    const localStatus = localSource ? `Сейчас показан Sentinel‑2 · ${localSource.resolutionM} м/пиксель`
      : !googleOnly && !online && imageryMode !== 'vector' ? 'Показана игровая карта. Для этой точки снимок пока недоступен.' : '';
    if (localSatelliteStatus.textContent !== localStatus) localSatelliteStatus.textContent = localStatus;
    view.setTransform(1, 0, 0, 1, 0, 0);
    view.clearRect(0, 0, canvas.width, canvas.height);
    if (!online) {
      view.fillStyle = '#35483d';
      view.fillRect(0, 0, canvas.width, canvas.height);
    }
    driveView.transform(view,ratio);
    satelliteScene = online || googleOnly || photo.length > 0;
    const fullPhoto = photo.some(layer => layer.left <= left && layer.top <= top &&
      layer.left + layer.width >= endX && layer.top + layer.height >= endY);
    if (!fullPhoto) paintSceneTiles(bounds, online || googleOnly);
    if (photo.length) {
      const coverage = fullPhoto ? null : new Path2D();
      for (const layer of photo) {
        view.drawImage(layer.image, layer.left, layer.top, layer.width, layer.height);
        coverage?.rect(layer.left, layer.top, layer.width, layer.height);
      }
      if (coverage) {
        view.save();
        view.clip(coverage);
      }
      paintSceneTiles(bounds, true);
      if (coverage) view.restore();
    }
    if (sun) terrainWeather.relief(view, bounds, sun, direct);
    daylightShadow = sceneLight.sunlight(sun, direct, metersPerUnit);
    const raised = projection.lift && camera.zoom >= 1.65;
    const shade = daylightShadow && camera.zoom > 2;
    const city = (raised || shade) && !survivalWorld?.self.inside && (!satelliteScene || satelliteOverlays.buildings)
      ? cityInView(bounds, driveView.center, shade, raised, driveView.halfWidth,driveView.halfHeight) : null;
    paintFrozenWater(bounds);
    groundWeather.paint(view, bounds, Number(weatherCover.value) / 100);
    terrainWeather.form(view, bounds);
    if (city) paintSunShadows(city);
    paintCloudShade(bounds,activeWeather(),direct);
    if (reliefMode && satelliteScene) terrainWeather.surfaceNormals(view, bounds, sun);
    if (terrainContours.checked) terrainWeather.contours(view, bounds);
    if (festival && zoomRatio > 1.4 && altitude < 25 && !survivalWorld?.self.inside) {
      window.Festivals.decorate(view, localBuildings(bounds), festival, bounds, camera.zoom, sun?.night > 0.2);
    }
    for(const site of transportServices?.life?.camps||[]){
      if(site.x<bounds.left-4 || site.x>bounds.right+4 || site.y<bounds.top-4 || site.y>bounds.bottom+4) continue;
      view.save();view.translate(site.x,site.y);
      view.fillStyle='#a45129';view.strokeStyle='#432c22';view.lineWidth=.14;
      view.beginPath();view.moveTo(-1.6,1);view.lineTo(0,-1.3);view.lineTo(1.6,1);view.closePath();view.fill();view.stroke();
      view.fillStyle='#f6c979';view.beginPath();view.arc(2,0,.36,0,tau);view.fill();view.restore();
    }
    const rival=fleetById.get(transportServices?.life?.rival);
    if(rival) streetMarker(view,{label:'⚑',enemy:true},rival.x,rival.y-4,1.7);
    paintGuide(view,0,0,1,1/camera.zoom);
    for (const p of streetGame()?.marks || []) {
      if(p.x<bounds.left-16 || p.x>bounds.right+16 || p.y<bounds.top-16 || p.y>bounds.bottom+16) continue;
      const radius=streetGame().kind==='blocks'?16:streetGame().kind==='signal'?6:streetGame().kind==='crown'?9:12;
      view.save();view.strokeStyle='#ffe397';view.lineWidth=0.28;
      view.beginPath();view.arc(p.x,p.y,radius,0,tau);view.stroke();view.restore();
      streetMarker(view,p,p.x,p.y-4,1.7);
    }
    for (const p of holidayLights()?.points || []) {
      if (p.x<bounds.left-12 || p.x>bounds.right+12 || p.y<bounds.top-12 || p.y>bounds.bottom+12) continue;
      view.save();
      view.strokeStyle=p.lit?'#84ffc6':'#ffce53'; view.lineWidth=0.36;
      view.beginPath(); view.arc(p.x,p.y,12,0,tau); view.stroke();
      window.Festivals.emblem(view,festival.shape,p.x,p.y-3,2,view.strokeStyle);
      view.restore();
    }
    const treeReach=15*projection.lift/metersPerUnit;
    const treeBox = treeReach ? sceneLight.extend(bounds,-s*treeReach,-c*treeReach) : bounds;
    const trees = visibleTrees(treeBox, satelliteScene);
    if(camera.yaw && trees.length) {
      // A diagonal viewport can collect a large forest in its unused corners.
      // Leave a margin for off-screen trees whose shadows enter the picture.
      const margin=daylightShadow ? daylightShadow.length*15 : 0;
      const {center,halfWidth,halfHeight}=driveView;
      let count=0;
      for(const tree of trees) {
        const x=tree.x-center.x,y=tree.y-center.y,pad=tree.size*1.35+margin;
        const v=x*s+y*c;
        if(Math.abs(x*c-y*s)<=halfWidth+pad && v>=-halfHeight-pad &&
          v<=halfHeight+pad+crownHeight(tree)*projection.lift/metersPerUnit)trees[count++]=tree;
      }
      trees.length=count;
    }
    paintTreeShadows(trees);
    const elevated = [];
    const atHeight = (height, paint) => elevated.push({ height, paint });
    const limitedSight = updateVisibility(focus);
    const inSight = limitedSight ? worldSight.contains : allVisible;
    if (survivalWorld) {
      const flight = survivalWorld.battle?.flight || survivalWorld.battle?.aircraft;
      if (flight && worldClock.now(lastFrame || performance.now()) <= flight.ends) {
        window.WorldActors.drawRemote(view, battlePlane(flight), atHeight);
      }
      const personHeight = (person) => person.altitude ?? (person.airborne ? Infinity : 0);
      window.SurvivalView.exterior(view, survivalWorld, (person, color) => {
        if (person.airborne === 'plane') return;
        if (person.airborne) atHeight(personHeight(person), () => paintPedestrian(person, color));
        else paintPedestrian(person, color);
      }, (vehicle) => {
        const pose = { ...vehicle, ...survivalPoses.get(vehicle.id) };
        if (vehicle.type === 'van') {
          if (pose.driver || pose.speed > 0.35) vanLights(pose);
          window.WorldActors.drawRemote(view, { ...pose, transport: 'van' }, atHeight, groundGrade);
        }
        else paintVehicle(pose, { model: vehicle.model, color: vehicle.color });
        window.SurvivalView.paintModifications(view, pose);
      }, bounds, drawSurvivor, inSight);
      const eyeHeight = Math.max(personHeight(survivalWorld.self), altitude);
      if (limitedSight) worldSight.shade(view, bounds);
      if (!survivalWorld.self.inside) paintRaisedBuildings(city, sun, direct, focus, eyeHeight);
      paintOverhead(trees, elevated, focus, eyeHeight);
      window.BattleUI.paintZones(view, survivalWorld.battle, bounds, camera.zoom);
      return bounds;
    }
    races.drawWorld(view, { left, top, right: endX, bottom: endY });
    worldActors.draw(view, bounds, dt, inSight, atHeight);
    for (const npc of npcReactions) {
      if (npc.x < left - 7 || npc.x > endX + 7 || npc.y < top - 7 || npc.y > endY + 7 || !inSight(npc)) continue;
      paintPedestrian(npc, '#bd9c7f');
      view.save();flightMath.upright(view,npc.x,npc.y);view.translate(npc.x,npc.y);
      view.font = '650 1.45px system-ui, sans-serif';
      view.textAlign = 'center';
      view.fillStyle = '#f4d5a7';
      view.fillText(npc.phase === 'reported' ? 'Сообщает об угоне' : npc.phase === 'protest' ? 'Эй! Это мой транспорт!' : 'Уходит',
        0, -2.2);
      view.restore();
    }
    view.strokeStyle = '#292f28a3';
    view.lineWidth = 0.19;
    view.beginPath();
    for (const mark of skidMarks) {
      view.moveTo(mark.x, mark.y);
      view.lineTo(mark.x - Math.cos(mark.angle) * 0.65, mark.y - Math.sin(mark.angle) * 0.65);
    }
    view.stroke();
    for (let index = particles.length - 1; index >= 0; index--) {
      const particle = particles[index];
      particle.life -= dt;
      if (particle.life <= 0) {
        particles.splice(index, 1);
        continue;
      }
      particle.x += particle.dx * dt;
      particle.y += particle.dy * dt;
      particle.radius += dt * 1.7;
      view.fillStyle = `rgba(209,191,150,${particle.life * 0.4})`;
      view.beginPath();
      view.arc(particle.x, particle.y, particle.radius, 0, tau);
      view.fill();
    }
    for (let index = visibleShots.length - 1; index >= 0; index--) {
      const shot = visibleShots[index];
      if (!inSight(shot)) continue;
      if (!shot.melee) {
        window.SurvivalView.paintTracer(view, shot, shot.length, 1 - shot.life / 0.16);
        continue;
      }
      view.beginPath();
      view.arc(shot.x, shot.y, Math.max(0.2, shot.length), shot.angle - 0.44, shot.angle + 0.44);
      view.lineWidth = 0.12;
      view.strokeStyle = `rgba(249,225,189,${Math.min(0.86, shot.life * 7)})`;
      view.stroke();
    }
    for (const vehicle of traffic.vehicles) {
      if (vehicle.x < left - 5 || vehicle.x > endX + 5 || vehicle.y < top - 5 || vehicle.y > endY + 5 || !inSight(vehicle)) continue;
      paintVehicle(vehicle, { color: vehicle.color, model: vehicle.model });
    }
    if (!exploring && !battleUI.state) {
      drawAmmoCrates(bounds, inSight);
      paintStreetPedestrians(bounds, dt, inSight);
    }
    const renderTime = worldClock.now(lastFrame || performance.now());
    for (const player of multiplayerPlayers.values()) {
      if (player.marker) continue;
      const pose = player.drawPose || player;
      if (player.track) player.track.sample(player.playback.sample(renderTime), pose);
      if (player.health === 0) continue;
      const parked=parkedPeerCar(player);
      if (parked && parked.x>=left-5 && parked.x<=endX+5 && parked.y>=top-5 && parked.y<=endY+5)
        paintVehicle(parked,parked);
      if (player.mode === 'passenger' || pose.x < left - 18 || pose.x > endX + 18 ||
          pose.y < top - 18 || pose.y > endY + 18 || !inSight(pose)) continue;
      if (player.name) visibleNames.push({name:player.name,pose});
      if (player.mode === 'transport') {
        const transport = { ...player, ...pose };
        if (player.transport === 'van') vanLights(transport);
        worldActors.drawRemote(view, transport, atHeight, groundGrade);
      } else if (player.mode === 'foot') {
        paintPedestrian({ ...player, ...pose }, player.color);
      }
      else paintVehicle({ ...player, ...pose }, {
        color: player.color, model: player.model, headlights: player.mode === 'car' && !player.headlightsOff,
        nitro: player.mode === 'car' && player.nitroActive === true,
      });
    }
    if (crossing) paintFerry();
    if (!ownedVehicle?.driver || ownedVehicle.driver === multiplayerId) {
      if (personalCar) paintVehicle(personalCar.pose, { color: personalCar.color, model: personalCar.model });
      else if (playerMode !== 'car') paintVehicle(car, { color: carColor, model: selectedCar });
    }
    if (playerHealth > 0) {
      if (playerMode === 'foot') {
        pedestrian.flashlightOn = flashlightOn;
        pedestrian.held = streetCombat?.weapon || (flashlightOn ? 'flashlight' : null);
        paintPedestrian(pedestrian, carColor);
      }
      else if (playerMode === 'car') paintVehicle(car, { color: carColor, model: selectedCar, nitro: nitroActive, braking: brakeLights(), headlights: !crossing && !car.headlightsOff });
    }
    // Sight restores wall edges at ground level. Keep them below raised roofs.
    if (limitedSight) worldSight.shade(view, bounds);
    paintRaisedBuildings(city, sun, direct, focus, altitude);
    paintOverhead(trees, elevated, focus, altitude);
    return bounds;
  }

  const vanBody = { lengthM: 5.4, widthM: 2, bodyStyle: 'suv' };
  function vanLights(vehicle) {
    vehicleLights(vehicle, vanBody, false);
  }

  function vehicleLights(vehicle, model, braking) {
    if (!vehicle.headlightsOff && headlightStrength > 0.08) {
      const length = model.lengthM * 0.47 / metersPerUnit;
      headlamps.push({ x: vehicle.x + Math.cos(vehicle.angle) * length, y: vehicle.y + Math.sin(vehicle.angle) * length,
        angle: vehicle.angle, power: headlightStrength, range: 85 / metersPerUnit, half: 0.35,
        lenses: camera.zoom >= 5 ? {length, spacing: model.widthM*0.33/metersPerUnit,
          lift:projection.lift*(/suv/i.test(model.bodyStyle)?0.98:0.83)/metersPerUnit,
          braking, reverse:vehicle.speed < -0.4 || vehicle.reverse} : null });
    }
  }

  function paintVehicle(vehicle, options) {
    const model = carModels[options.model] || carModels.vaz;
    view.save();
    view.translate(vehicle.x, vehicle.y);
    const lightsOn = !vehicle.headlightsOff && (options.headlights ?? (vehicle.driver || Math.abs(vehicle.speed || 0) > 0.35));
    if (lightsOn) vehicleLights(vehicle, model, options.braking);
    // Keep headlamps outside the frame, but skip their off-screen body geometry.
    if (!survey) {
      const {x,y}=driveView.screen(vehicle), pad=camera.zoom*9;
      if (x < -pad || x > viewportWidth+pad || y < -pad || y > viewportHeight+pad) {
        view.restore();
        return;
      }
    }
    const slope = groundGrade(vehicle.x, vehicle.y);
    if (daylightShadow && camera.zoom > 1.6) {
      sceneLight.vehicle(view,vehicle.angle,model.lengthM/metersPerUnit,model.widthM/metersPerUnit,
        /suv/i.test(model.bodyStyle) ? 1.72 : 1.45,daylightShadow);
    }
    const tilt = window.EnvironmentView.vehicleTilt(slope, vehicle.angle);
    const nearby = camera.zoom*model.lengthM/metersPerUnit;
    const detail = (vehicle===car && nearby*ratio>24) ||
      (graphics===graphicsProfiles.performance ? nearby>70 && vehicle.driver : nearby*ratio>44);
    const appearance = { ...options, tilt, lift: projection.lift, detail, steering:vehicle.steering||0,
      wet:detail && activeWeather().wet>0.15, headlights: lightsOn ? headlightStrength : 0,
      reversing: vehicle.speed < -0.4 || vehicle.reverse };
    if ((volumeEnabled() || projection.lift || (depthSelect.value==='auto' && nearby>54)) && nearby >= 14) {
      view.scale(1/metersPerUnit, 1/metersPerUnit);
      if (slope && (detail || vehicle===car || vehicle.driver)) {
        appearance.tilt=window.WorldVolume.wheelTilt(groundHeight, vehicle.x, vehicle.y, vehicle.angle,
          model, metersPerUnit, tilt);
      }
      const yaw = survey?.pose.yaw ?? camera.yaw;
      if (yaw) view.rotate(-yaw);
      window.WorldVolume.car(view, model, vehicle.angle + yaw, appearance);
    } else {
      view.rotate(vehicle.angle);
      view.scale(model.lengthM / (30.9 * metersPerUnit), model.widthM / (14.4 * metersPerUnit));
      art.drawCar(view, 0, 0, 0, appearance);
    }
    view.restore();
  }

  // Each rectangle is painted in the character's facing direction, from the hand forward.
  const heldItemSprites = {
    binoculars: [['#23272c', 0.35, -0.19, 0.32, 0.13], ['#23272c', 0.35, 0.06, 0.32, 0.13]],
    nightVision: [['#344634', 0.36, -0.17, 0.32, 0.34], ['#97deb7', 0.62, -0.11, 0.08, 0.22]],
    thermalVision: [['#30333c', 0.35, -0.12, 0.34, 0.24], ['#d77b4f', 0.60, -0.07, 0.11, 0.14]],
    flashlight: [['#23272c', 0.34, -0.085, 0.32, 0.17], ['#f8de98', 0.60, -0.11, 0.08, 0.22]],
    pistol: [['#414c50', 0.42, -0.095, 0.25, 0.13]],
    revolver: [['#624938', 0.40, -0.07, 0.17, 0.16], ['#8a9697', 0.53, -0.10, 0.13, 0.19],
      ['#687779', 0.65, -0.06, 0.25, 0.10]],
    shotgun: [['#78583e', 0.30, -0.12, 0.33, 0.24], ['#687679', 0.59, -0.095, 0.71, 0.16]],
    pumpShotgun: [['#343e3f', 0.30, -0.13, 0.40, 0.24], ['#939c96', 0.63, -0.09, 0.87, 0.14],
      ['#76875a', 0.88, -0.14, 0.32, 0.24], ['#444d46', 1.00, -0.14, 0.05, 0.24]],
    carbine: [['#5f6d5e', 0.30, -0.11, 0.26, 0.19], ['#445557', 0.54, -0.12, 0.49, 0.21],
      ['#859397', 1.00, -0.055, 0.38, 0.085], ['#90995f', 0.69, -0.08, 0.23, 0.07]],
    sniper: [['#565b4e', 0.26, -0.13, 0.78, 0.22], ['#7e8a91', 1.01, -0.06, 0.59, 0.11],
      ['#25363b', 0.66, -0.16, 0.38, 0.29]],
    crossbow: [['#6f523e', 0.37, -0.10, 0.61, 0.19], ['#789593', 0.72, -0.44, 0.12, 0.88],
      ['#c4dfbd', 0.83, -0.035, 0.29, 0.065]],
    hammer: [['#272b2a', 0.42, -0.095, 0.44, 0.13], ['#272b2a', 0.76, -0.23, 0.13, 0.37]],
    knife: [['#dde3e4', 0.42, -0.095, 0.38, 0.13]],
    boards: [['#b78048', 0.42, -0.095, 0.68, 0.13]],
    crowbar: [['#963e34', 0.42, -0.095, 0.62, 0.13], ['#963e34', 0.94, -0.20, 0.10, 0.23]],
    bat: [['#b18b59', 0.43, -0.07, 0.63, 0.14], ['#623f2d', 0.42, -0.08, 0.20, 0.16],
      ['#ba9366', 0.92, -0.13, 0.30, 0.26]],
    hatchet: [['#af7f62', 0.45, -0.07, 0.54, 0.14], ['#91a2a5', 0.89, -0.30, 0.18, 0.42],
      ['#cad5d4', 0.92, -0.32, 0.18, 0.11]],
    spear: [['#a99163', -0.10, -0.07, 1.42, 0.12], ['#82908e', 1.30, -0.10, 0.20, 0.18],
      ['#c1d0c7', 1.49, -0.053, 0.16, 0.10]],
    water: [['#669cbe', 0.36, -0.14, 0.27, 0.28]],
    food: [['#c3956d', 0.36, -0.14, 0.27, 0.28]],
    kits: [['#f1ecd8', 0.36, -0.14, 0.27, 0.28]],
    fuel: [['#af4e3e', 0.36, -0.14, 0.27, 0.28]],
    snacks: [['#d8b283', 0.36, -0.14, 0.27, 0.28]],
    thermos: [['#627e72', 0.36, -0.14, 0.27, 0.28]],
    bandage: [['#ddd9c8', 0.36, -0.14, 0.27, 0.28]],
  };

  function paintStreetPedestrians(bounds, dt, inSight, drawActor=paintPedestrian) {
    const blend = 1 - Math.exp(-dt * 18);
    for (const person of streetPedestrians.values()) {
      const { draw } = person;
      const dx = (person.x - draw.x) * blend, dy = (person.y - draw.y) * blend;
      draw.x += dx;
      draw.y += dy;
      const turn = person.angle - draw.angle;
      draw.angle += Math.atan2(Math.sin(turn), Math.cos(turn)) * blend;
      draw.step = (draw.step + Math.hypot(dx, dy) * 8) % tau;
      if (draw.x < bounds.left - 2 || draw.x > bounds.right + 2 || draw.y < bounds.top - 2 || draw.y > bounds.bottom + 2 || !inSight(draw)) continue;
      drawActor({ ...person, ...draw, moving: person.speed > 0.08,
        gait: person.speed > 2.45 ? 'run' : 'walk' }, person.color);
    }
  }

  function addFlashlight(person) {
    const angle = person.angle;
    const room = person.inside && survivalWorld?.buildings.find(({ id }) => id === person.inside);
    const lamp = { x: person.x + Math.cos(angle) * 0.48, y: person.y + Math.sin(angle) * 0.48,
      angle, range: (room ? 24 : 49) / metersPerUnit, half: 0.60, power: Math.max(0.55, headlightStrength) };
    if (room) {
      const corners = [[0, 0], [room.width, 0], [room.width, room.height], [0, room.height]].map(([x, y]) => {
        const point = window.RoomGeometry.toWorld(room, x, y);
        return [point.x, point.y];
      });
      lamp.edges = window.WorldSight.walls([corners], roomOpenings(room));
    }
    headlamps.push(lamp);
  }

  // Integrate distance actually drawn, independent of packet and display rates.
  const strides=new Map();
  function walkCycle(person){
    const id=person===pedestrian?'local':person.id;
    if(id==null || person.airborne) return 0;
    let s=strides.get(id);
    if(!s){
      if(strides.size>=384) strides.delete(strides.keys().next().value);
      strides.set(id,s={x:person.x,y:person.y,phase:0,last:lastFrame,power:0});
    }
    const dt=(lastFrame-s.last)/1000,dx=person.x-s.x,dy=person.y-s.y;
    if(dt>0){
      const step=Math.hypot(dx,dy)*metersPerUnit;
      if(dt>0.35 || step>3) s.power=0;
      else {
        const speed=step/dt;
        s.phase=(s.phase+step*tau/(1.45+Math.min(1.7,speed*0.24)))%tau;
        s.power+=(Math.min(1,speed/3.2)-s.power)*(1-Math.exp(-dt*20));
      }
      s.last=lastFrame;s.x=person.x;s.y=person.y;
    }
    return Math.sin(s.phase)*s.power*0.29;
  }
  function appearance(id,color) {
    const key=String(id||color);
    let value=0;
    for(let i=0;i<key.length;i++)value=(value*31+key.charCodeAt(i))>>>0;
    return value;
  }
  function paintPedestrian(person, color) {
    if (person.flashlightOn && !person.airborne && headlightStrength > 0.06) addFlashlight(person);
    if (person.airborne) {
      view.save();
      view.translate(person.x, person.y - Math.min((person.altitude || 0) / 23, 6));
      view.rotate(person.angle);
      const size = clamp(10 / camera.zoom, 1.15, 3.2);
      view.scale(size, size);
      paintPedestrian({ ...person, x: 0, y: 0, angle: person.airborne === 'fall' ? 0 : Math.PI / 2,
        airborne: null, held: null, flashlightOn: false, moving: true, gait: 'run', step: 0.7 }, color);
      if (person.airborne === 'chute') {
        view.strokeStyle = '#e8eee8';
        view.lineWidth = 0.045;
        view.beginPath();
        for (const edge of [-1, -0.5, 0.5, 1]) {
          view.moveTo(-0.15, 0);
          view.lineTo(-1.25, edge * 1.55);
        }
        view.stroke();
        view.fillStyle = '#d7e9ef';
        view.strokeStyle = '#213d50';
        view.lineWidth = 0.09;
        view.beginPath();
        view.ellipse(-1.28, 0, 0.95, 1.55, 0, Math.PI / 2, Math.PI * 1.5);
        view.quadraticCurveTo(-0.72, 0, -1.28, 1.55);
        view.closePath();
        view.fill();
        view.stroke();
        view.strokeStyle = '#d08456';
        view.beginPath();
        view.ellipse(-1.3, 0, 0.83, 0.56, 0, Math.PI / 2, Math.PI * 1.5);
        view.stroke();
      }
      view.restore();
      return;
    }
    if (person.downed) color = '#d68f72';
    const warmTarget = survivalWorld?.self.visionMode === 'thermal' && person.health > 0 && person.id !== survivalWorld.self.id;
    const streetRole = Object.hasOwn(streetColors, person.role) ? person.role : null;
    const down = streetRole && (person.phase === 'down' || person.health === 0);
    view.save();
    view.translate(person.x, person.y);
    const variant = streetRole ? (person.look || 0) : appearance(person.id,color);
    const detailed=camera.zoom*ratio>11 && graphics!==graphicsProfiles.performance;
    const gait=down?0:person.step!=null?Math.sin(person.step)*0.22:walkCycle(person);
    const solid = (volumeEnabled() || projection.lift) && !down && !person.downed && !warmTarget && camera.zoom >= 5;
    if (solid) {
      const yaw = survey?.pose.yaw ?? camera.yaw;
      if (yaw) view.rotate(-yaw);
      window.WorldVolume.human(view, yaw ? {...person,angle:person.angle+yaw} : person,
        color, gait, variant, heldItemSprites[person.held], projection.lift);
    } else {
      view.rotate(person.angle);
      if (down) {
        view.globalAlpha = 0.77;
        view.scale(1.65, 0.82);
      }
      if (person.gait === 'crouch') view.scale(0.72, 0.85);
      view.fillStyle = '#071116aa';
      view.beginPath();
      view.ellipse(-0.08, 0.18, 0.46, 0.34, 0, 0, tau);
      view.fill();
      view.strokeStyle = warmTarget ? '#fa6436' : person.zombie ? '#3d3935' : ['#263039', '#444e48', '#3e3744'][variant % 3];
      view.lineWidth = 0.16;
      view.lineCap = 'round';
      view.beginPath();
      view.moveTo(-0.10, -0.14);
      view.lineTo(-0.39 + gait, -0.19);
      view.moveTo(-0.10, 0.14);
      view.lineTo(-0.39 - gait, 0.19);
      view.stroke();
      if(detailed){
        view.fillStyle='#191e24';
        view.fillRect(-0.41+gait,-0.27,0.24,0.15);
        view.fillRect(-0.41-gait,0.12,0.24,0.15);
      }
      view.translate(Math.abs(gait)*0.12,gait*0.1);
      view.rotate(gait*(person.held?0.12:0.36));
      const raincoat = person.outerwear === 'raincoat';
      if (person.pack) {
        view.fillStyle = '#343f31';
        view.fillRect(-0.44, -0.19, 0.31, 0.38);
        view.fillStyle = '#798460';
        view.fillRect(-0.43, -0.13, 0.12, 0.26);
      }
      view.fillStyle = warmTarget ? '#ffae49' :
        person.zombie ? ['#605a45', '#774a42', '#50584d'][variant % 3] : raincoat ? '#8d9d6c' : color;
      view.beginPath();
      view.ellipse(-0.07, 0, raincoat || person.coat || person.baseLayer ? 0.33 : 0.27, 0.29, 0, 0, tau);
      view.fill();
      if(detailed && !warmTarget){
        const shirt=view.fillStyle;
        view.strokeStyle='#0c1525aa';view.lineWidth=0.045;view.stroke();
        view.strokeStyle=shirt;view.lineWidth=0.19;
        view.beginPath();
        view.moveTo(-0.12,-0.16);view.lineTo(person.held?0.19:gait*0.52,-0.28);
        view.moveTo(-0.12,0.16);view.lineTo(person.held?0.19:-gait*0.52,0.28);view.stroke();
        view.fillStyle='#ffffff44';view.fillRect(-0.18,-0.22,0.08,0.39);
        view.fillStyle='#14202b66';view.fillRect(-0.23,0.15,0.26,0.08);
        view.lineWidth=0.115;
      }
      if (streetRole) {
        view.strokeStyle = '#112028bc';
        view.lineWidth = 0.07;
        view.stroke();
        view.lineWidth = 0.16;
        if (streetRole === 'worker' || streetRole === 'police') {
          view.fillStyle = streetRole === 'worker' ? '#e8c76a' : '#97c4e1';
          view.fillRect(-0.19, -0.24, 0.08, 0.48);
        }
      }
      const hands = person.held ? 0.48 : person.zombie ? 0.31 : 0.02;
      view.strokeStyle = warmTarget ? '#ffd982' : person.zombie ? '#9d9a72' : '#caa482';
      view.beginPath();
      view.moveTo(-0.04, -0.19);
      view.lineTo(hands + gait * 0.45, -0.32);
      view.moveTo(-0.04, 0.19);
      view.lineTo(hands - gait * 0.45, 0.32);
      view.stroke();
      view.fillStyle = warmTarget ? '#fff5cb' : person.zombie ? '#a3ab7b' : ['#e7c29b', '#c3956d', '#bc8761'][variant % 3];
      view.beginPath();
      view.arc(0.17, person.zombie ? 0.06 : 0, 0.16, 0, tau);
      view.fill();
      if(detailed && !warmTarget && !person.zombie){
        view.fillStyle=raincoat?'#af9844':['#35292a','#74543b','#25212a','#998472','#c49b58'][variant%5];
        view.beginPath();view.ellipse(0.113,0,raincoat?0.18:0.124,0.165,0,0,tau);view.fill();
        view.fillStyle='#ffffff39';view.fillRect(0.08,-0.108,0.072,0.13);
        if(person.pack){
          view.fillStyle='#9ca678';view.fillRect(-0.42,-0.145,0.044,0.29);
        }
      }
      if (streetRole === 'police' || streetRole === 'security' || streetRole === 'worker' && variant % 3 === 0) {
        view.fillStyle = streetRole === 'worker' ? '#ddaa51' : streetRole === 'police' ? '#273c60' : '#363c39';
        view.beginPath();
        view.ellipse(0.12, 0, 0.12, 0.17, 0, 0, tau);
        view.fill();
      }
      if (!person.zombie && Object.hasOwn(heldItemSprites, person.held)) {
        for (const [partColor, x, y, width, height] of heldItemSprites[person.held]) {
          view.fillStyle = partColor;
          view.fillRect(x, y, width, height);
        }
      }
    }
    view.restore();
    const health = person === pedestrian ? playerHealth : person.health;
    if (Number.isFinite(health) && (!streetRole || !down && health < person.maxHealth)) {
      view.fillStyle = '#17201dcc';
      view.fillRect(person.x - 0.62, person.y - (solid ? 1.65 : 0.9), 1.24, 0.16);
      view.fillStyle = health > 1 ? '#8ee0a2' : '#f2bb6d';
      const length = streetRole ? clamp(health / person.maxHealth, 0, 1) * 1.11 : Math.max(0, health) * 0.37;
      view.fillRect(person.x - 0.58, person.y - (solid ? 1.61 : 0.86), length, 0.08);
    }
  }

  const mapSizes = new WeakMap();
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver((entries) => {
      for (const { target, contentRect } of entries) mapSizes.set(target, contentRect);
    });
    observer.observe(miniMap);
    observer.observe(overview);
  }

  function sizeMap(target, mapRatio) {
    const measured = mapSizes.get(target);
    const box = measured?.width > 0 && measured.height > 0 ? measured : target.getBoundingClientRect();
    const mapWidth = Math.max(1, Math.round(box.width));
    const mapHeight = Math.max(1, Math.round(box.height));
    const pixelWidth = Math.round(mapWidth * mapRatio);
    const pixelHeight = Math.round(mapHeight * mapRatio);
    if (target.width !== pixelWidth || target.height !== pixelHeight) {
      target.width = pixelWidth;
      target.height = pixelHeight;
    }
    return { mapWidth, mapHeight };
  }

  const destinationSelect = byId('destinationSelect');
  const ferryDestinations = byId('ferryDestinations');
  const travelButton = byId('travelButton');
  const travelStatus = byId('travelStatus');
  const transportSearch = byId('transportSearch');
  const mapZoomIn = byId('mapZoomIn');
  const mapZoomOut = byId('mapZoomOut');
  const mapFit = byId('mapFit');
  const mapRegion = byId('mapRegion');
  const spawnButton = byId('spawnButton');
  const spawnStatus = byId('spawnStatus');
  let overviewArea = locations.primary;
  const overviewView = { x: overviewArea.right / 2, y: overviewArea.bottom / 2, zoom: 1 };
  const names = new Intl.Collator('ru');
  const destinations = settlements.filter((place) => place.name && Number.isFinite(place.x) && Number.isFinite(place.y))
    .sort((a, b) => names.compare(a.name, b.name));
  const placesOnMap = [...destinations].sort((a, b) => placePriority(a) - placePriority(b));
  const drawnPlaces = [];
  const overviewRoadColors = ['#556762', '#8c907b', '#c4ae88'];
  const districtRoads = overviewRoadColors.map(() => new Path2D());
  const earthToggle = byId('earthToggle');
  const atlasPlaces = [
    { ...locations.primary, bounds: district.geoBounds, ...geoGrid.toGeo(district.spawn.x, district.spawn.y) },
    ...locations.regions.map(region => ({ ...region, ...geoGrid.toGeo(region.x, region.y) })),
  ];
  for (const name of ['Козьмодемьянск', 'Йошкар-Ола', 'Чебоксары', 'Казань', 'Воротынец', 'Яранск']) {
    const place = settlements.find(entry => entry.name === name);
    if (place) atlasPlaces.push({ ...place, id: `city-${atlasPlaces.length}`, ...geoGrid.toGeo(place.x, place.y) });
  }
  const earthAtlas = window.EarthView.create(byId, atlasPlaces, (id) => {
    const place = atlasPlaces.find(entry => entry.id === id);
    if (!place) return;
    const region = locations.regions.find(item => item.id === id) || locations.primary;
    setEarth(false);
    showRegion(region);
    const target = id === locations.primary.id ? destinations.find(entry => entry.name === 'Козьмодемьянск') :
      destinations.find(entry => entry.landmarkRegion === id || entry.x === place.x && entry.y === place.y);
    fitDistrict();
    choosePlace(target);
    if (!place.bounds) Object.assign(overviewView, { x: place.x, y: place.y, zoom: 36 });
    redrawOverview();
    (travelButton.disabled ? byId('mapRegion') : travelButton).focus();
  });
  let earthOpen = false;
  let queuedMapDraw = false;
  let lastNetworkMapDraw = 0;
  let mapDrag = null;
  let selectedSpawn = null;
  let pendingMapPoint = null;
  let checkingTransport = false;

  function placePriority(place) {
    if (place.kind === 'city' || place.kind === 'town') return 0;
    if (place.kind === 'village') return 1;
    return 2;
  }

  function roadPriority(road) {
    if (/motorway|trunk|primary|secondary/.test(road.kind || '') || road.width >= 8.5) return 2;
    if (/tertiary|residential|unclassified|living_street/.test(road.kind || '') || road.width >= 6) return 1;
    return 0;
  }

  for (const road of roads) {
    if (road.points.length >= 2) path(districtRoads[roadPriority(road)], road.points);
  }
  for (const road of [...volga?.overviewRoads || [], ...window.NeighborGeography?.overviewRoads || []]) path(districtRoads[roadPriority(road)], road.points);

  function addDestinationOption(parent, place, index) {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = place.name;
    parent.append(option);
  }

  // Keep the native mobile picker small even with many thousands of settlements.
  const destinationFilter = byId('destinationFilter');
  const results = byId('destinationResults');
  const searchable = text => text.trim().toLowerCase().replaceAll('ё', 'е');
  const placeIndex = new Map(destinations.map((place, index) => [place, index]));
  const searchNames = destinations.map(place => searchable(place.name));
  const popular = placesOnMap.slice(0, 60).map(place => placeIndex.get(place));
  let listed = new Set();
  function filterPlaces(selected) {
    const query = searchable(destinationFilter.value);
    const matches = [];
    if (query) {
      for (let i = 0; i < searchNames.length; i++) {
        const pos = searchNames[i].indexOf(query);
        if (pos >= 0) matches.push({ index: i, rank: searchNames[i] === query ? -1 : pos });
      }
      matches.sort((a,b) => a.rank-b.rank);
    }
    const ids = query ? matches.slice(0,60).map(m => m.index) : popular;
    listed = new Set(selected === undefined ? ids : [selected, ...ids.slice(0,59)]);
    results.replaceChildren();
    for (const id of listed) addDestinationOption(results, destinations[id], id);
    results.label = query ? 'Найдено ' + matches.length + (matches.length > 60 ? ' · уточните запрос' : '') : 'Крупные населённые пункты';
  }
  filterPlaces();
  destinationFilter.addEventListener('input', () => {
    filterPlaces();
    choosePlace(null);
    travelStatus.textContent = destinationFilter.value ? results.label : '';
    redrawOverview();
  });
  const mapGroups = new Map();
  for (const region of locations.regions) {
    let group = mapGroups.get(region.group);
    if (!group) {
      group = document.createElement('optgroup');
      group.label = region.group;
      mapGroups.set(region.group, group);
      mapRegion.append(group);
    }
    addDestinationOption(group, region, region.id);
  }

  function pickedPlace() {
    return destinationSelect.value === '' ? null : destinations[Number(destinationSelect.value)];
  }

  function choosePlace(place) {
    if (placeIndex.has(place) && !listed.has(placeIndex.get(place))) {
      destinationFilter.value = '';
      filterPlaces(placeIndex.get(place));
    }
    destinationSelect.value = place ? String(destinations.indexOf(place)) : '';
    travelButton.disabled = !place;
    travelStatus.textContent = '';
  }

  function paintScale(ctx, scale, mapWidth, mapHeight, full) {
    const available = Math.min(mapWidth * 0.46, 110);
    const distances = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000];
    const meters = distances.findLast((length) => length * scale / metersPerUnit <= available) || 1;
    const lineWidth = meters * scale / metersPerUnit;
    const kilometers = String(meters / 1000).replace('.', ',');
    const label = meters >= 1000 ? `${kilometers} км` : `${meters} м`;
    const x = full ? 15 : 7;
    const y = mapHeight - (full ? (googleOverview.active ? 43 : 14) : 8);
    ctx.font = '500 11px system-ui, sans-serif';
    ctx.textBaseline = 'bottom';
    ctx.strokeStyle = '#132324';
    ctx.lineWidth = 3.5;
    ctx.strokeText(label, x, y - 4);
    ctx.fillStyle = '#f0e8d7';
    ctx.fillText(label, x, y - 4);
    ctx.beginPath();
    ctx.moveTo(x, y - 3);
    ctx.lineTo(x, y);
    ctx.lineTo(x + lineWidth, y);
    ctx.lineTo(x + lineWidth, y - 3);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#f0e8d7';
    ctx.stroke();
    const description = byId(full ? 'overviewMapScale' : 'miniMapScale');
    const descriptionText = `Масштабная линейка: ${label}`;
    if (description.textContent !== descriptionText) description.textContent = descriptionText;
  }

  function mapTransform(mapWidth, mapHeight, full) {
    const fitScale = Math.min((mapWidth - 24) / (overviewArea.right - overviewArea.left),
      (mapHeight - 24) / (overviewArea.bottom - overviewArea.top));
    const actor = activeActor();
    const scale = full ? fitScale * overviewView.zoom : Math.min(mapWidth, mapHeight) / ((wideMiniMap ? 590 : 285) + (actor.altitude || 0) * 3);
    const x = full ? overviewView.x : actor.x;
    const y = full ? overviewView.y : actor.y;
    return { scale, left: mapWidth / 2 - x * scale, top: mapHeight / 2 - y * scale };
  }

  function mapExtents(transform, mapWidth, mapHeight) {
    const { scale, left, top } = transform;
    return {
      left: -left / scale,
      top: -top / scale,
      right: (mapWidth - left) / scale,
      bottom: (mapHeight - top) / scale,
    };
  }

  function toggleMiniMap() {
    if(!radarVisible) {
      if(hudMode.value==='focus') hudMode.value='compact';
      byId('showRadar').checked=true;
      storePreference(hudKey,hudMode.value);
      storePreference(hudKey+'showRadar','yes');
      applyHud();
      wideMiniMap=false;
    }
    wideMiniMap = !wideMiniMap;
    miniMapToggle.parentElement.classList.toggle('is-wide', wideMiniMap);
    miniMapToggle.textContent = wideMiniMap ? 'Обзор −' : 'Обзор +';
    miniMapToggle.setAttribute('aria-pressed', String(wideMiniMap));
    lastMap = 0;
  }

  function lineworkIn(box) {
    const chosen = new Set();
    useTiles(box.left, box.top, box.right, box.bottom, (tile) => {
      for (const segment of tile.segments) chosen.add(segment);
    }, false);
    return chosen;
  }

  // One transparent, progressively drawn overview for the primary region.
  // Local maps and collisions keep the original rings at full precision.
  let districtBase;
  function paintDistrictBase(ctx) {
    const { left, top, right, bottom } = locations.primary;
    if (!districtBase) {
      const canvas = document.createElement('canvas');
      const scale = (compactTouch ? 1536 : 2304) / Math.max(right-left, bottom-top);
      canvas.width = Math.ceil((right-left)*scale);
      canvas.height = Math.ceil((bottom-top)*scale);
      const pen = canvas.getContext('2d');
      pen.setTransform(scale, 0, 0, scale, -left*scale, -top*scale);
      function* draw() {
        for (const layer of ['forests', 'water']) {
          pen.fillStyle = layer === 'water' ? '#285361' : '#304839';
          for (const feature of land[layer]) {
            const b = feature.bounds;
            if (Math.max(b.right-b.left,b.bottom-b.top)*scale < 0.6) continue;
            const outline = new Path2D();
            for (const ring of feature.rings) {
              let [x,y] = ring[0];
              outline.moveTo(x,y);
              for (let i=1; i<ring.length; i++) {
                if (i % 256 === 0) yield;
                const point = ring[i];
                if ((Math.abs(point[0]-x)+Math.abs(point[1]-y))*scale < 0.37) continue;
                x = point[0]; y = point[1];
                outline.lineTo(x,y);
              }
              outline.closePath();
            }
            pen.fill(outline, 'evenodd');
            yield;
          }
        }
      }
      districtBase = { canvas, tasks: draw() };
    }
    const { canvas, tasks } = districtBase;
    if (tasks) {
      const deadline = performance.now() + 3;
      do {
        if (tasks.next().done) { districtBase.tasks = null; break; }
      } while (performance.now() < deadline);
      if (districtBase.tasks) redrawOverview();
    }
    ctx.drawImage(canvas, left, top, right-left, bottom-top);
  }

  function paintMapGround(ctx, box, scale, districtView) {
    const region = districtView ? locations.primary : locations.locate((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    ctx.fillStyle = region?.ground === 'sand' ? '#a58a61' : '#273733';
    ctx.fillRect(0, 0, width, height);
    paintRaster(ctx, landCover, box.left, box.top, box.right, box.bottom);
    if (districtView) return paintDistrictBase(ctx);
    const features = [...landIn(box.left, box.top, box.right, box.bottom)];
    const styles = { fields: '#4c4f35', forests: '#304839', parks: '#36523d', water: '#285361' };
    for (const layer of ['fields', 'forests', 'parks', 'water']) {
      ctx.fillStyle = styles[layer];
      for (const feature of features) if (feature.layer === layer) ctx.fill(drawPath(feature), 'evenodd');
    }
    ctx.strokeStyle = '#3c6570';
    for (const feature of features) {
      if (feature.layer !== 'streams') continue;
      ctx.lineWidth = Math.max(feature.width, 0.6 / scale);
      ctx.stroke(drawPath(feature));
    }
  }

  // Bounded, world-space paths for orbital views. The planning map keeps
  // its own cartographic style and never consumes the survey's cached area.
  function surveyRoads(box, pose, radius) {
    let cache = survey.roads;
    if (!cache || cache.revision !== geometryRevision || box.left < cache.left || box.right > cache.right ||
        box.top < cache.top || box.bottom > cache.bottom || cache.radius > radius*2) {
      const r = radius*1.12 + 32;
      cache = survey.roads = { revision:geometryRevision, radius, left:pose.x-r, right:pose.x+r,
        top:pose.y-r, bottom:pose.y+r, lines:new Map() };
      for (const segment of lineworkIn(cache)) {
        const {width,paving} = segment.road;
        const key = width+':'+paving;
        if (!cache.lines.has(key)) cache.lines.set(key,{width,paving,path:new Path2D()});
        const line = cache.lines.get(key).path;
        line.moveTo(segment.x,segment.y);
        line.lineTo(segment.endX,segment.endY);
      }
      cache.ordered = [...cache.lines.values()].sort((a,b)=>a.width-b.width);
    }
    view.lineCap = 'round';
    view.lineJoin = 'round';
    view.strokeStyle = '#988f7b';
    for (const {path,width} of cache.ordered) {
      view.lineWidth = width+1.1;
      view.stroke(path);
    }
    for (const {path,width,paving} of cache.ordered) {
      view.strokeStyle = paving==='asphalt' ? '#66696a' : paving==='gravel' ? '#897d69' : '#948466';
      view.lineWidth = width;
      view.stroke(path);
    }
  }

  function paintMapRoads(ctx, box, scale, districtView, coarseOverview) {
    const routes = districtView ? districtRoads : overviewRoadColors.map(() => new Path2D());
    if (!districtView) {
      for (const segment of lineworkIn(box)) {
        const lines = routes[roadPriority(segment.road)];
        lines.moveTo(segment.x, segment.y);
        lines.lineTo(segment.endX, segment.endY);
      }
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (!districtView && coarseOverview) {
      ctx.strokeStyle = overviewRoadColors[2];
      ctx.lineWidth = 1 / scale;
      ctx.stroke(districtRoads[2]);
    }
    routes.forEach((lines, index) => {
      if (districtView && index === 0 && scale < 0.022) return;
      ctx.strokeStyle = overviewRoadColors[index];
      const minimum = [0.65, 0.8, 1.05][index];
      const typical = [2.1, 3.5, 5.2][index];
      ctx.lineWidth = Math.max(minimum / scale, typical);
      ctx.stroke(lines);
    });
  }

  function paintBoundary(ctx, scale) {
    ctx.lineWidth = 1 / scale;
    ctx.setLineDash([6 / scale, 4 / scale]);
    ctx.strokeStyle = '#d0cba091';
    for (const region of land.boundary) ctx.stroke(drawPath(region));
    ctx.lineWidth = 0.65 / scale;
    ctx.setLineDash([3 / scale, 4 / scale]);
    ctx.strokeStyle = '#aab2a982';
    for (const region of land.districtBoundary) ctx.stroke(drawPath(region));
    ctx.setLineDash([]);
  }

  function paintFerryRoutes(ctx, scale) {
    ctx.strokeStyle = '#9dd2daaa';
    ctx.fillStyle = '#b5dfe4';
    ctx.lineWidth = 1.15 / scale;
    ctx.setLineDash([4 / scale, 4 / scale]);
    for (const route of ferryRoutes) ctx.stroke(route.line);
    ctx.setLineDash([]);
    if (scale < 0.024) return;
    for (const route of ferryRoutes) {
      for (const landing of route.landings) {
        ctx.beginPath();
        ctx.arc(landing.x, landing.y, 3.2 / scale, 0, tau);
        ctx.fill();
      }
    }
  }

  function paintPlaceLabels(ctx, transform, mapWidth, mapHeight) {
    const { left, top, scale } = transform;
    const selected = pickedPlace();
    const used = [];
    drawnPlaces.length = 0;
    ctx.font = '500 12px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const ordered = selected ? [selected, ...placesOnMap.filter((place) => place !== selected)] : placesOnMap;
    const showLandmarks = scale > 0.15;
    const places = showLandmarks ? [...ordered, ...landmarks] : ordered;
    const focus = activeActor();
    const regionalOverview = scale < 0.005;
    for (const place of places) {
      const x = left + place.x * scale;
      const y = top + place.y * scale;
      if (x < 8 || x > mapWidth - 8 || y < 9 || y > mapHeight - 11) continue;
      const rank = placePriority(place);
      const important = place === selected || rank === 0;
      if (regionalOverview && place !== selected && place.kind !== 'city' &&
          (mapWidth < 640 || (place.population || 0) < 22000) && distance(place.x, place.y, focus.x, focus.y) > 1600) continue;
      if (!important && scale < 0.014 && rank === 2 && !place.population) continue;
      const labelWidth = ctx.measureText(place.name).width;
      const labelX = x + 7 + labelWidth < mapWidth - 9 ? x + 7 : x - labelWidth - 7;
      const labelY = y - (scale > 0.04 ? 7 : 3);
      const collides = used.some((item) => labelX < item.end + 4 && labelX + labelWidth > item.start - 4 && Math.abs(labelY - item.y) < 14);
      const label = !collides && (important || scale > 0.016 || rank < 2);
      if (!label && used.length > 12 && scale < 0.014 && rank > 0) continue;
      ctx.fillStyle = place === selected ? '#ffc08e' : important ? '#eaceaa' : '#a9b3a0';
      ctx.beginPath();
      ctx.arc(x, y, important ? 3.2 : 2.1, 0, tau);
      ctx.fill();
      if (placeIndex.has(place)) drawnPlaces.push({ place, x, y, labelX, labelY, labelWidth: label ? labelWidth : 0 });
      if (!label) continue;
      used.push({ start: labelX, end: labelX + labelWidth, y: labelY });
      ctx.lineWidth = 3.3;
      ctx.strokeStyle = '#152522';
      ctx.strokeText(place.name, labelX, labelY);
      ctx.fillStyle = '#f0e6ce';
      ctx.fillText(place.name, labelX, labelY);
    }
  }

  function paintMiniLabels(ctx, box, transform, mapWidth, mapHeight, full = false) {
    const { left, top, scale } = transform;
    const occupied = [{ x: mapWidth / 2 - 10, y: mapHeight / 2 - 9, width: 20, height: 18 }];
    const label = (text, x, y, size, color) => {
      ctx.font = `600 ${size}px system-ui, sans-serif`;
      const width = ctx.measureText(text).width + 6;
      x -= width / 2;
      y -= size / 2;
      if (x < 5 || x + width > mapWidth - 5 || y < 3 || y + size > mapHeight - 29 ||
          occupied.some((other) => x < other.x + other.width && x + width > other.x &&
            y < other.y + other.height && y + size > other.y)) return false;
      occupied.push({ x, y, width, height: size });
      ctx.textBaseline = 'top';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#13201e';
      ctx.strokeText(text, x + 3, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x + 3, y);
      return true;
    };
    const nearby = new Map();
    for (const segment of lineworkIn(box)) {
      if (!isNamed(segment.road)) continue;
      const x = left + (segment.x + segment.endX) * 0.5 * scale;
      const y = top + (segment.y + segment.endY) * 0.5 * scale - 10;
      if (x < 6 || x > mapWidth - 6 || y < 4 || y > mapHeight - 29) continue;
      const name = segment.road.name.trim();
      if (segment.length > (nearby.get(name)?.length || 0)) nearby.set(name, { name, x, y, length: segment.length });
    }
    for (const { name, x, y } of [...nearby.values()].sort((a, b) => b.length - a.length).slice(0, 12)) {
      label(name, x, y, 10, '#f1e5cc');
    }
    for (const { name, x, y } of landmarks) {
      const px = left + x * scale, py = top + y * scale;
      if (px >= 0 && px <= mapWidth && py >= 0 && py <= mapHeight) label(name, px, py, 9, '#a7def3');
    }
    if (full || (!wideMiniMap && scale >= 0.31)) {
      let shown = 0;
      useTiles(box.left, box.top, box.right, box.bottom, (tile) => {
        for (const { label: name, point: [x, y], landmark } of tile.addresses) {
          if (shown >= (full ? 45 : 18)) break;
          if (!landmark && scale < 0.31) continue;
          if (label(name, left + x * scale, top + y * scale, landmark ? 10 : 9, landmark ? '#a7def3' : '#d5ddd1')) shown++;
        }
      }, false);
    }
  }

  // At street scale the local actor is larger than its map arrow.
  // Reuse the actual models, without exposing any extra remote state.
  function localMapModel(ctx,actor,scale) {
    if(survivalWorld?.battle?.spectator || actor.altitude || survivalWorld?.self.airborne)return false;
    const walking=actor===pedestrian || (survivalWorld && !survivalWorld.self.vehicle);
    if(scale<(walking?22:7))return false;
    const type=walking?'foot':actor.type || (actor===car?'car':null);
    if(!type || (type!=='car' && type!=='foot' && !window.WorldActors.types[type]))return false;
    ctx.save();
    ctx.scale(scale,scale);
    if(walking) {
      const person=survivalWorld?.self || actor;
      window.WorldVolume.human(ctx,{...person,angle:actor.angle},carColor,0,0,heldItemSprites[person.held]);
    } else if(type==='car') {
      const model=carModels[actor===car?selectedCar:actor.model] || carModels.vaz;
      ctx.scale(1/metersPerUnit,1/metersPerUnit);
      window.WorldVolume.car(ctx,model,actor.angle,{color:actor===car?carColor:actor.color||carColor,
        lift:0,detail:true,steering:actor.steering||0,headlights:0});
    } else window.WorldActors.drawRemote(ctx,{...actor,transport:type,x:0,y:0});
    ctx.restore();
    return true;
  }

  function paintMap(target, full) {
    const mapRatio = compactTouch && !full ? Math.min(1.25, deviceRatio()) : deviceRatio();
    const { mapWidth, mapHeight } = sizeMap(target, mapRatio);
    const ctx = target.getContext('2d');
    const transform = mapTransform(mapWidth, mapHeight, full);
    const { scale, left, top } = transform;
    if (scale <= 0) return;
    const box = mapExtents(transform, mapWidth, mapHeight);
    const districtView = full && overviewArea === locations.primary && (overviewView.zoom <= 4.1 || scale < 0.009);
    if (full && mapOpen) {
      const imageryCamera = { x: overviewView.x, y: overviewView.y, scale, width: mapWidth, height: mapHeight, pixelRatio: mapRatio, compact: compactTouch,
        raster: graphics === graphicsProfiles.performance };
      if (wantsYandex() && yandexReady) {
        ensureYandexOverview();
        mapSatellite.update(imageryCamera);
      } else if (googleType()) googleOverview.update(googleType(), imageryCamera);
    }
    const google = full && googleOverview.active;
    if (full && checkingTransport) updateTransportStatus();
    const online = google || (full && mapSatellite.active);
    const metersPerPixel = metersPerUnit / (scale * mapRatio);
    const imageryView = { box, overview: full, detail: !full || metersPerPixel <= 50, metersPerPixel, network: full && !online };
    if (full) overviewImageryView = imageryView;
    const photo = !googleOnly && imageryMode !== 'vector' && !online ? localImagery.ready(imageryView) : [];
    if (full) {
      const status = google ? 'Снимки Google Maps' : googleOnly ? 'Снимки Google Maps пока недоступны'
        : online ? 'Снимки Яндекс Карт' : photo.length ? 'Снимки Copernicus Sentinel‑2' : 'Игровая карта';
      if (overviewImageryStatus.textContent !== status) overviewImageryStatus.textContent = status;
    }
    ctx.setTransform(mapRatio, 0, 0, mapRatio, 0, 0);
    ctx.clearRect(0, 0, mapWidth, mapHeight);
    if (!online) {
      ctx.fillStyle = '#15242a';
      ctx.fillRect(0, 0, mapWidth, mapHeight);
    }
    ctx.translate(left, top);
    ctx.scale(scale, scale);
    if (!online && (!full || !googleOnly)) paintMapGround(ctx, box, scale, districtView);
    for (const layer of photo) paintRaster(ctx, layer, box.left, box.top, box.right, box.bottom);
    if (full && terrainContours.checked) {
      mapTerrain.relief(ctx, box, mapReliefSun, 0.9);
      if (scale > 0.15) mapTerrain.contours(ctx, box, scale);
    }
    if (!full || !google && !googleOnly) {
      if (!online || satelliteOverlays.roads) paintMapRoads(ctx, box, scale, districtView, full && metersPerPixel > 8);
      paintFerryRoutes(ctx, scale);
      if (full && scale<1) paintBoundary(ctx, scale);
      if (full && scale>=0.65 && (!online && !photo.length || satelliteOverlays.buildings || satelliteOverlays.outlines)) {
        const textured=online || photo.length>0;
        ctx.save();
        for(const b of localBuildings(box)) {
          if(textured)paintBuildingFootprint(ctx,b,satelliteOverlays.buildings);
          else paintBuilding(ctx,b);
        }
        ctx.restore();
      }
    }
    window.BattleUI.paintZones(ctx, survivalWorld?.battle, box, scale);
    const flight = survivalWorld?.battle?.flight;
    if (full && flight) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(flight.from.x, flight.from.y);
      ctx.lineTo(flight.to.x, flight.to.y);
      ctx.setLineDash([8 / scale, 5 / scale]);
      ctx.strokeStyle = '#82e2ff';
      ctx.lineWidth = 2 / scale;
      ctx.stroke();
      const time = clamp((survivalWorld.simulationTime - flight.started) / (flight.ends - flight.started), 0, 1);
      if (time < 1) {
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(flight.from.x + (flight.to.x - flight.from.x) * time,
          flight.from.y + (flight.to.y - flight.from.y) * time, 5 / scale, 0, Math.PI * 2);
        ctx.fillStyle = '#82e2ff';
        ctx.fill();
      }
      ctx.restore();
    }
    if (full && battleUI.state?.phase === 'lobby') {
      for (const point of battleUI.state.marks || []) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, 6 / scale, 0, Math.PI * 2);
        ctx.fillStyle = '#ffb286';
        ctx.fill();
      }
    }
    if (survivalWorld && !survivalWorld.openWorld && !survivalWorld.battle) {
      const zone = survivalWorld.bounds;
      ctx.fillStyle = '#d69c4420';
      ctx.strokeStyle = '#f1bd76';
      ctx.lineWidth = 1.6 / scale;
      ctx.fillRect(zone.left, zone.top, zone.right - zone.left, zone.bottom - zone.top);
      ctx.strokeRect(zone.left, zone.top, zone.right - zone.left, zone.bottom - zone.top);
    }

    ctx.setTransform(mapRatio, 0, 0, mapRatio, 0, 0);
    if (full && !google && !googleOnly) paintPlaceLabels(ctx, transform, mapWidth, mapHeight);
    if (!full || scale >= 0.12 && !google) paintMiniLabels(ctx, box, transform, mapWidth, mapHeight, full);
    if (!survivalWorld) worldActors.drawMap(ctx, transform, { width: mapWidth, height: mapHeight }, full);
    const showAmmoMarkers = !full || scale >= 0.014;
    if (full) mapPanel.classList.toggle('has-ammo-markers', showAmmoMarkers);
    if (showAmmoMarkers && !exploring && !survivalWorld && !battleUI.state) for (const point of ammoSupplyMap?.points || []) {
      const x = left + point.x * scale, y = top + point.y * scale;
      if (x < 7 || x > mapWidth - 7 || y < 7 || y > mapHeight - 27) continue;
      ctx.fillStyle = '#3a3020';
      ctx.strokeStyle = '#e4bd72';
      ctx.lineWidth = 1.5;
      ctx.fillRect(x - 5, y - 4, 10, 8);
      ctx.strokeRect(x - 5, y - 4, 10, 8);
    }
    for (const p of holidayLights()?.points || []) {
      ctx.beginPath(); ctx.arc(left+p.x*scale,top+p.y*scale,p.lit?4:6,0,tau);
      ctx.fillStyle=p.lit?'#8affc5':'#ffd05e'; ctx.fill();
      ctx.strokeStyle='#452348'; ctx.lineWidth=2; ctx.stroke();
    }
    const goal=transportServices?.life?.goal;
    if(goal) streetMarker(ctx,{label:'⚑'},left+goal.x*scale,top+goal.y*scale,10);
    const local=transportServices?.life;
    for(const peer of local?.group||[]) streetMarker(ctx,{label:'+',own:true},left+peer.x*scale,top+peer.y*scale,10);
    if(local?.home) streetMarker(ctx,{label:'⌂',own:true},left+local.home.x*scale,top+local.home.y*scale,9);
    for(const site of local?.camps||[]) streetMarker(ctx,{label:'△',own:true},left+site.x*scale,top+site.y*scale,8);
    const arena=streetGame()?.center;
    if(arena && !streetGame().end){
      ctx.save();ctx.strokeStyle='#ff996a';ctx.lineWidth=2;
      ctx.beginPath();ctx.arc(left+arena.x*scale,top+arena.y*scale,850*scale,0,tau);ctx.stroke();ctx.restore();
    }
    paintGuide(ctx,left,top,scale,1);
    for(const p of streetGame()?.marks || []) streetMarker(ctx,p,left+p.x*scale,top+p.y*scale,full?11:8);
    const nextTourPoint = !survivalWorld && tourOf(excursion.run?.tour)?.points[excursion.run.next];
    if(nextTourPoint) {
      ctx.beginPath(); ctx.arc(left+nextTourPoint.x*scale,top+nextTourPoint.y*scale,7,0,tau);
      ctx.strokeStyle='#ffda65'; ctx.lineWidth=3; ctx.stroke();
    }
    if (full) for (const call of policeCalls) {
      const personal = wanted?.call === call.id;
      if (!personal && (call.status === 'unreachable' || call.status === 'busy')) continue;
      const x = left + call.x * scale, y = top + call.y * scale;
      if (x < -8 || y < -8 || x > mapWidth + 8 || y > mapHeight + 8) continue;
      ctx.strokeStyle = personal ? '#ffc584' : '#86aeff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, tau);
      ctx.stroke();
      if (personal && call.origin) {
        const originX = left + call.origin.x * scale, originY = top + call.origin.y * scale;
        ctx.strokeStyle = '#86aeff';
        ctx.strokeRect(originX - 3, originY - 3, 6, 6);
      }
      if (call.unitPosition) {
        const unitX = left + call.unitPosition.x * scale, unitY = top + call.unitPosition.y * scale;
        ctx.fillStyle = '#86aeff';
        ctx.beginPath();
        ctx.arc(unitX, unitY, 3.5, 0, tau);
        ctx.fill();
      }
    }
    if (full && !survivalWorld && transportServices) {
      const points = transportServices.lines.flatMap((line) => line.stops);
      const order = transportServices.job?.order;
      if (order) points.push(order.drop);
      for (const point of points) {
        const x = left + point.x * scale, y = top + point.y * scale;
        if (x < 0 || y < 0 || x > mapWidth || y > mapHeight) continue;
        ctx.fillStyle = point === order?.drop ? '#f4b769' : '#57c4a5';
        ctx.fillRect(x - 3, y - 3, 6, 6);
      }
    }
    if (!survivalWorld) races.drawMap(ctx, transform, full);
    paintScale(ctx, scale, mapWidth, mapHeight, full);
    const markedSpawn = choosingSurvivalSpawn ? survivalSpawnCandidate : selectedSpawn;
    if (full && !survivalWorld && markedSpawn) {
      const x = left + markedSpawn.x * scale;
      const y = top + markedSpawn.y * scale;
      ctx.fillStyle = '#f2bd7860';
      ctx.strokeStyle = '#ffcb8e';
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.arc(x, y, 7.5, 0, tau);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - 11, y);
      ctx.lineTo(x + 11, y);
      ctx.moveTo(x, y - 11);
      ctx.lineTo(x, y + 11);
      ctx.stroke();
    }
    const markerActor = activeActor();
    const markerX = left + markerActor.x * scale;
    const markerY = top + markerActor.y * scale;
    ctx.translate(markerX, markerY);
    const onMap=markerX>=-8*scale && markerX<=mapWidth+8*scale &&
      markerY>=-8*scale && markerY<=mapHeight+8*scale;
    if(full && onMap && localMapModel(ctx,markerActor,scale)) {
      ctx.rotate(markerActor.angle);
      const reach=markerActor===pedestrian?0.66:markerActor===car?
        carModels[selectedCar].lengthM/2/metersPerUnit:3.2;
      ctx.translate(reach*scale+9,0);
    } else {
      ctx.rotate(markerActor.angle);
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, tau);
      ctx.fillStyle = '#e9a66a37';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-5, -4.8);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-5, 4.8);
    ctx.closePath();
    ctx.fillStyle = '#ffb479';
    ctx.strokeStyle = '#292522';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fill();
    ctx.setTransform(mapRatio, 0, 0, mapRatio, 0, 0);
    if (survivalWorld) {
      if(survivalWorld.radio){
        const {x,y,message}=survivalWorld.radio;
        ctx.fillStyle='#ff9974';ctx.font='bold 12px system-ui';
        ctx.fillText('⚑ '+message,left+x*scale,top+y*scale-14);
      }
      if(full) for(const pin of survivalWorld.notes||[]){
        if(left+pin.x*scale < -140 || left+pin.x*scale>mapWidth || top+pin.y*scale<0 || top+pin.y*scale>mapHeight) continue;
        ctx.fillStyle='#9cf5db';
        ctx.font='600 12px system-ui';
        ctx.fillText('◇ '+pin.place,left+pin.x*scale,top+pin.y*scale+14);
      }
      if (survivalWorld.shelter) {
        const {x,y}=survivalWorld.shelter;
        ctx.fillStyle='#ffe2a1'; ctx.font='bold 12px system-ui'; ctx.fillText('⌂ Убежище',left+x*scale,top+y*scale);
      }
      for (const ally of survivalWorld.team) {
        if (ally.id === survivalWorld.self.id || ally.vehicle && ally.vehicle === survivalWorld.self.vehicle) continue;
        if (survivalWorld.battle && !survivalWorld.battle.participants.some(({ id, team }) =>
          id === ally.id && team !== null && team === survivalWorld.battle.yourTeam)) continue;
        const building = ally.inside && survivalWorld.buildings.find(({ id }) => id === ally.inside);
        const point = building ? window.RoomGeometry.toWorld(building, ally.x, ally.y) : ally;
        paintPlayerMapMarker(ctx, left + point.x * scale, top + point.y * scale, ally.angle, '#b4cf78', 4.2);
        if (full && ally.name) { ctx.font = '600 12px system-ui'; ctx.fillStyle = '#fff'; ctx.fillText(ally.name, left + point.x * scale + 7, top + point.y * scale); }
      }
    }
    for (const player of multiplayerPlayers.values()) {
      const x = left + player.x * scale;
      const y = top + player.y * scale;
      if (x < -12 || x > mapWidth + 12 || y < -12 || y > mapHeight + 12) continue;
      paintPlayerMapMarker(ctx, x, y, player.angle, player.color, full ? 5.2 : 4.2);
      if (full) {
        const label = races.playerName(player.id);
        ctx.font = '600 11px system-ui, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#152522';
        ctx.strokeText(label, x + 8, y - 7);
        ctx.fillStyle = '#fff0dc';
        ctx.fillText(label, x + 8, y - 7);
      }
    }
  }

  function paintPlayerMapMarker(ctx, x, y, angle, color, radius) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.arc(0, 0, radius + 2.2, 0, tau);
    ctx.fillStyle = `${color}55`;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(radius + 1.5, 0);
    ctx.lineTo(-radius * 0.8, -radius * 0.76);
    ctx.lineTo(-radius * 0.4, 0);
    ctx.lineTo(-radius * 0.8, radius * 0.76);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.strokeStyle = '#152522';
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function redrawOverview() {
    if (survey || queuedMapDraw || !mapOpen || earthOpen) return;
    queuedMapDraw = true;
    requestAnimationFrame(() => {
      queuedMapDraw = false;
      if (mapOpen && !survey && !earthOpen) paintMap(overview, true);
    });
  }

  function panMap(x, y) {
    overviewView.x = clamp(x, overviewArea.left, overviewArea.right);
    overviewView.y = clamp(y, overviewArea.top, overviewArea.bottom);
    redrawOverview();
  }

  function fitDistrict() {
    overviewView.zoom = 1;
    mapZoomOut.disabled = true;
    mapZoomIn.disabled = false;
    panMap((overviewArea.left + overviewArea.right) / 2, (overviewArea.top + overviewArea.bottom) / 2);
  }

  function showRegion(region) {
    if (!region || region === overviewArea) return;
    overviewArea = region;
    mapRegion.value = region.id;
    byId('mapHeading').textContent = region === locations.primary ? 'Карта Поволжья' : region.name;
    if (region !== locations.primary) choosePlace(destinations.find(({ x, y }) => x === region.x && y === region.y));
    fitDistrict();
  }

  // A fixed multiple of a fitted region made small cities zoom much
  // closer than the Volga. Match the survey's street scale everywhere.
  function mapZoomLimit(box=overview.getBoundingClientRect()) {
    const fit=mapTransform(box.width,box.height,true).scale/overviewView.zoom;
    return fit>0 ? Math.max(1,48/fit) : 1;
  }
  function zoomDistrict(factor, point) {
    const box = overview.getBoundingClientRect();
    const oldScale = mapTransform(box.width, box.height, true).scale;
    if (oldScale <= 0) return;
    const maxZoom = mapZoomLimit(box);
    const zoom = clamp(overviewView.zoom * factor, 1, maxZoom);
    if (zoom === overviewView.zoom) return;
    if (zoom === 1) {
      fitDistrict();
      return;
    }
    const offsetX = point ? point.x - box.width / 2 : 0;
    const offsetY = point ? point.y - box.height / 2 : 0;
    const fromFit = !survivalWorld && !googleOnly && overviewView.zoom === 1 && !point && overviewArea===locations.primary;
    const focus = fromFit ? pickedPlace() || car : overviewView;
    const nextScale = oldScale * zoom / overviewView.zoom;
    overviewView.zoom = zoom;
    mapZoomOut.disabled = zoom<=1;
    mapZoomIn.disabled = zoom >= maxZoom;
    panMap(focus.x + offsetX * (1 / oldScale - 1 / nextScale),
      focus.y + offsetY * (1 / oldScale - 1 / nextScale));
  }

  function travelPosition(place, radii = [135, 320, 780, 1500], vehicleRoad = false, fits = () => true) {
    if (place.landing && fits(place.landing)) return place.landing;
    if (placePriority(place) === 0 && distance(place.x, place.y, district.spawn.x, district.spawn.y) < 3500 &&
        fits(district.spawn)) return district.spawn;
    for (const radius of radii) {
      const candidates = [...lineworkIn({
        left: place.x - radius, top: place.y - radius, right: place.x + radius, bottom: place.y + radius,
      })].filter(({ road }) => !vehicleRoad || road.width >= 3.5 && !/^(footway|pedestrian|path|steps|cycleway|bridleway|corridor)$/.test(road.kind)).map((segment) => ({
        segment,
        score: segmentDistance(place.x, place.y, segment) + (roadPriority(segment.road) === 0 ? 18 : 0),
      })).filter((candidate) => candidate.score < radius);
      candidates.sort((a, b) => a.score - b.score);
      for (const { segment } of candidates) {
        const middle = segmentPosition(place.x, place.y, segment);
        for (const t of [middle, 0.5, 0.2, 0.8]) {
          const x = segment.x + segment.dx * t;
          const y = segment.y + segment.dy * t;
          const angle = Math.atan2(segment.dy, segment.dx);
          const point = { x, y, angle };
          if (dry(x, y) && !blocked(x, y, angle) && fits(point)) return point;
        }
      }
    }
    return null;
  }

  function prepareFerries() {
    for (const ferry of district.ferries || []) {
      const points = ferry.points;
      if (points.length < 2) continue;
      const a = points[0];
      const b = points.at(-1);
      const landings = [a, b].map(([x, y]) => travelPosition({ x, y }, [25, 60, 120]));
      if (landings.some((landing) => !landing)) continue;
      const line = new Path2D();
      path(line, points);
      ferryRoutes.push({ ...ferry, line, landings });
      const routeNames = ferry.name.split(' — ');
      for (const landing of landings) {
        const places = settlements.filter((place) => routeNames.includes(place.name));
        places.sort((a, b) => distance(a.x, a.y, landing.x, landing.y) - distance(b.x, b.y, landing.x, landing.y));
        const name = places[0]?.name || ferry.name;
        const destination = { ...landing, name: `Причал · ${name}`, landing };
        const index = destinations.push(destination) - 1;
        addDestinationOption(ferryDestinations, destination, index);
      }
      ferryDestinations.hidden = false;
    }
  }

  function updateFerryPrompt() {
    ferryNearby = null;
    if (crossing) {
      ferryPrompt.hidden = false;
      ferryButton.hidden = true;
      const progress = Math.min(100, Math.floor(crossing.elapsed / crossing.duration * 100));
      const message = `На пароме · ${progress} %`;
      if (ferryStatus.textContent !== message) ferryStatus.textContent = message;
      return;
    }
    if (playerMode !== 'car') {
      ferryPrompt.hidden = true;
      return;
    }
    let closest = 58;
    for (const route of ferryRoutes) {
      for (let i = 0; i < route.landings.length; i++) {
        const landing = route.landings[i];
        const away = distance(car.x, car.y, landing.x, landing.y);
        if (away >= closest) continue;
        closest = away;
        ferryNearby = { route, index: i };
      }
    }
    ferryPrompt.hidden = !ferryNearby;
    ferryButton.hidden = false;
    ferryButton.disabled = Math.abs(car.speed) > 2.3;
    if (ferryNearby) {
      const label = ferryButton.disabled ? 'Остановитесь у причала' : ferryNearby.route.name;
      if (ferryStatus.textContent !== label) ferryStatus.textContent = label;
    }
  }

  function boardFerry() {
    if (playerMode !== 'car' || crossing || mapOpen || settingsOpen) return;
    updateFerryPrompt();
    if (!ferryNearby || ferryButton.disabled) return;
    const { route, index } = ferryNearby;
    const direction = index === 0 ? route.points : [...route.points].reverse();
    const from = route.landings[index];
    const to = route.landings[1 - index];
    const course = [[from.x, from.y], ...direction, [to.x, to.y]];
    const lengths = [0];
    for (let i = 1; i < course.length; i++) lengths.push(lengths.at(-1) + distance(course[i][0], course[i][1], course[i - 1][0], course[i - 1][1]));
    const length = lengths.at(-1);
    crossing = { course, lengths, length, elapsed: 0, duration: clamp(length / 105, 12, 32), to };
    Object.assign(car, stoppedCar);
    particles.length = 0;
    keys.clear();
    clearTouch();
    traffic.reset();
    canvas.focus();
    updateFerryPrompt();
  }

  function updateCrossing(dt) {
    crossing.elapsed += dt;
    const t = crossing.elapsed / crossing.duration;
    if (t >= 1) {
      if (sharedVehicleId) {
        Object.assign(car, crossing.to, stoppedCar);
        crossing = null;
        traffic.reset();
      } else reset(crossing.to);
      return;
    }
    const travelled = t * crossing.length;
    const index = crossing.lengths.findIndex((length) => length > travelled);
    const a = crossing.course[index - 1];
    const b = crossing.course[index];
    const fraction = (travelled - crossing.lengths[index - 1]) / (crossing.lengths[index] - crossing.lengths[index - 1]);
    car.x = a[0] + (b[0] - a[0]) * fraction;
    car.y = a[1] + (b[1] - a[1]) * fraction;
    car.angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
  }

  function paintFerry() {
    view.save();
    view.translate(car.x, car.y);
    view.rotate(car.angle);
    view.lineWidth = 0.55;
    view.strokeStyle = '#c4dedd6b';
    for (const side of [-1, 1]) {
      view.beginPath();
      view.moveTo(-11, side * 2.4);
      view.quadraticCurveTo(-19, side * 3.6, -29, side * 8.3);
      view.stroke();
    }
    shape(view, [[-14, -4.6], [10.8, -4.6], [15.5, -2.7], [15.5, 2.7], [10.8, 4.6], [-14, 4.6]], '#2d4444');
    view.fillStyle = '#887d62';
    view.fillRect(-13.3, -3.3, 25.8, 6.6);
    view.fillStyle = '#d7c9a4';
    view.fillRect(-12.7, -4.45, 24.7, 0.8);
    view.fillRect(-12.7, 3.65, 24.7, 0.8);
    view.fillStyle = '#ece5cf';
    view.fillRect(-9.7, -5.0, 5.3, 2.9);
    view.fillStyle = '#52737a';
    view.fillRect(-5.2, -4.58, 0.42, 2.0);
    view.strokeStyle = '#f8e4b57a';
    view.lineWidth = 0.2;
    view.setLineDash([1.3, 0.7]);
    view.strokeRect(-8.5, -1.32, 17.1, 2.64);
    view.restore();
  }

  function pickMapPoint(point) {
    if (survivalWorld) return;
    const box = overview.getBoundingClientRect();
    const transform = mapTransform(box.width, box.height, true);
    if (transform.scale <= 0) return;
    const { scale, left, top } = transform;
    const x = (point.x - left) / scale;
    const y = (point.y - top) / scale;
    const place = drawnPlaces.find((mark) => distance(mark.x, mark.y, point.x, point.y) < 7 ||
      (Math.abs(mark.labelY - point.y) < 7 && point.x > mark.labelX && point.x < mark.labelX + mark.labelWidth));
    const radius = clamp(15 / scale, 27, 1250);
    const clicked = choosingBattleSpawn !== 'zone' && place && scale < 0.022 ? place.place : { x, y };
    const valid = locations.locate(clicked.x, clicked.y) === overviewArea;
    if (choosingBattleSpawn) {
      if (valid) {
        if (choosingBattleSpawn === 'zone') battleUI.chooseZone({ x: clicked.x, y: clicked.y });
        else battleUI.chooseSpawn({ x: clicked.x, y: clicked.y });
        setMap(false);
      }
      return;
    }
    if (choosingSurvivalSpawn) {
      survivalSpawnCandidate = valid ? { x: clicked.x, y: clicked.y } : null;
      survivalMapConfirm.disabled = !survivalSpawnCandidate;
      survivalMapPickStatus.textContent = valid ? 'Точка отмечена. Сервер проверит, где можно встать рядом.' :
        'Поставьте отметку внутри карты.';
      redrawOverview();
      return;
    }
    if (races.isPicking()) {
      if (valid && !detailAround(clicked, radius)) {
        pendingMapPoint = { clicked, radius, kind: 'race' };
        return;
      }
      pendingMapPoint = null;
      races.pickPoint(valid ? travelPosition(clicked, [radius]) : null);
      redrawOverview();
      return;
    }
    if (teleportLocked()) return;
    checkingTransport = false;
    if (place) choosePlace(place.place);
    pendingMapPoint = null;
    if (valid && !detailAround(clicked, radius)) {
      pendingMapPoint = { clicked, radius, kind: 'spawn' };
      selectedSpawn = null;
      spawnButton.disabled = true;
      spawnStatus.textContent = 'Загружаем геометрию выбранного места…';
      redrawOverview();
      return;
    }
    selectMapStart(clicked, radius, valid);
  }

  function selectMapStart(clicked, radius, valid) {
    selectedSpawn = valid ? travelPosition(clicked, [radius]) || (dry(clicked.x, clicked.y) ? { ...clicked, angle: car.angle, ground: true } : null) : null;
    spawnButton.disabled = !selectedSpawn;
    if (selectedSpawn) {
      const label = buildingAt(clicked.x, clicked.y)?.name || closestStreet(selectedSpawn.x, selectedSpawn.y)?.name ||
        closestPlace(selectedSpawn.x, selectedSpawn.y)?.name;
      spawnStatus.textContent = label ? `Точка старта: ${label}` : selectedSpawn.ground ? 'Точка старта на суше.' : 'Точка старта на дороге.';
    } else spawnStatus.textContent = 'Выберите точку на суше или у дороги.';
    redrawOverview();
  }

  function clearMapStart(position) {
    const { x, y, angle } = position;
    const model = carModels[selectedCar];
    const cos = Math.cos(angle), sin = Math.sin(angle);
    return [-model.lengthM * 0.54, 0, model.lengthM * 0.54].every((length) =>
      [-model.widthM * 0.53, 0, model.widthM * 0.53].every((side) => {
        const sx = x + (cos * length - sin * side) / metersPerUnit;
        const sy = y + (sin * length + cos * side) / metersPerUnit;
        return locations.locate(sx, sy) && (dry(sx, sy) || roadClearance(sx, sy) < 0) &&
          !hitsBuilding(sx, sy) && !hitsProps(sx, sy);
      }));
  }

  function depart(position) {
    if (teleportLocked()) return;
    if (!locations.locate(position.x, position.y)) return;
    if (returnSharedVehicle(() => depart(position))) return;
    if (!detailAround(position)) {
      pendingDeparture = position;
      travelStatus.textContent = 'Загружаем геометрию места назначения…';
      return;
    }
    pendingDeparture = null;
    if (!clearMapStart(position)) {
      const safe = travelPosition(position, [35, 100, 250], false, clearMapStart);
      if (!safe) {
        travelStatus.textContent = 'Поблизости нет свободной точки старта.';
        return;
      }
      position = safe;
    }
    const origin=homePose();
    const fly=mapOpen && !calmCamera.checked && !reducedMotion && distance(origin.x,origin.y,position.x,position.y)>160;
    selectedStart = position;
    travelStatus.textContent = '';
    reset(position);
    setMap(false);
    updateHud();
    paintMap(miniMap, false);
    canvas.focus();
    if(fly) startSurvey(origin,origin.zoom,{start:performance.now(),from:origin,home:homePose(),
      same:locations.locate(origin.x,origin.y)===locations.locate(position.x,position.y)});
  }

  function nearestRoadPosition(origin = car) {
    const candidates = [];
    const range = 1800;
    const nearby = lineworkIn({ left: origin.x - range, top: origin.y - range, right: origin.x + range, bottom: origin.y + range });
    for (const segment of nearby.size ? nearby : segments) {
      if (segment.road.width < 4.1) continue;
      const along = segmentPosition(origin.x, origin.y, segment);
      const x = segment.x + segment.dx * along;
      const y = segment.y + segment.dy * along;
      const away = distance(origin.x, origin.y, x, y);
      if (candidates.length >= 36 && away >= candidates[candidates.length - 1].away) continue;
      candidates.push({ segment, along, x, y, away });
      candidates.sort((a, b) => a.away - b.away);
      if (candidates.length > 36) candidates.pop();
    }
    for (const candidate of candidates) {
      const { segment } = candidate;
      const angle = Math.atan2(segment.dy, segment.dx);
      const offsets = [-12, -7, 0, 7, 12];
      for (const step of offsets) {
        const along = clamp(candidate.along + step / segment.length, 0.015, 0.985);
        const centerX = segment.x + segment.dx * along;
        const centerY = segment.y + segment.dy * along;
        for (const lateral of [0, -0.45, 0.45]) {
          const x = centerX - Math.sin(angle) * lateral;
          const y = centerY + Math.cos(angle) * lateral;
          if (blocked(x, y, angle)) continue;
          return { x, y, angle };
        }
      }
    }
    return null;
  }

  function rescueToRoad() {
    if (teleportLocked()) return;
    if (worldActors.recoverSkis()) {
      canvas.focus();
      return;
    }
    const position = nearestRoadPosition(activeActor());
    if (!position) {
      byId('rescueButton').title = 'Поблизости не нашлось свободного участка дороги';
      return;
    }
    byId('rescueButton').title = 'Воскреситься на ближайшей дороге (T)';
    depart(position);
  }

  function travelToPlace() {
    if (teleportLocked()) return;
    const place = pickedPlace();
    if (!place) return;
    pendingMapPoint = null;
    if (!detailAround(place, 1500)) {
      pendingDeparture = { place };
      travelStatus.textContent = 'Загружаем геометрию места назначения…';
      return;
    }
    departToPlace(place);
  }

  function departToPlace(place) {
    pendingDeparture = null;
    const position = (place.landmarkRegion && travelPosition(place, undefined, true, clearMapStart)) ||
      travelPosition(place, undefined, false, clearMapStart) ||
      (dry(place.x, place.y) ? { ...place, angle: car.angle, ground: true } : null);
    if (!position) {
      travelStatus.textContent = 'Рядом с этим местом не нашлось дороги для старта.';
      return;
    }
    depart(position);
  }

  function showTransportOnMap() {
    if (races.isPicking()) return;
    const actor = activeActor();
    const match = worldActors.markTransport(transportSearch.value, actor);
    checkingTransport = Boolean(match);
    pendingMapPoint = null;
    selectedSpawn = null;
    spawnButton.disabled = true;
    if (!match) {
      spawnStatus.textContent = 'Точек для этого транспорта пока нет.';
      redrawOverview();
      return;
    }
    const { site } = match;
    showRegion(locations.locate(site.x, site.y));
    overviewView.zoom = Math.max(32, overviewView.zoom);
    mapZoomOut.disabled = false;
    mapZoomIn.disabled = overviewView.zoom >= mapZoomLimit();
    panMap(site.x, site.y);
    const approach = Number.isFinite(site.shoreX) && Number.isFinite(site.shoreY) ? { x: site.shoreX, y: site.shoreY } : site;
    if (!teleportLocked()) {
      if (detailAround(approach, 350)) {
        selectTransportStart(approach);
        return;
      }
      pendingMapPoint = { clicked: approach, radius: 350, kind: 'transport' };
    }
    spawnButton.disabled = !selectedSpawn;
    updateTransportStatus();
  }

  function selectTransportStart(approach) {
    if (teleportLocked()) return;
    selectedSpawn = travelPosition(approach, [60, 150, 350]);
    spawnButton.disabled = !selectedSpawn;
    updateTransportStatus();
    redrawOverview();
  }

  function updateTransportStatus() {
    const marked = worldActors.markedTransport;
    if (!marked) return;
    const { site, available } = marked;
    const actor = activeActor();
    const span = distance(actor.x, actor.y, site.x, site.y);
    const distanceLabel = span < 1000 ? `${Math.round(span)} м` : `${(span / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} км`;
    let status = `${available ? 'Свободный транспорт' : 'Точка появления'} · ${site.siteName} · ${distanceLabel}`;
    if (selectedSpawn) {
      const walk = Math.round(distance(selectedSpawn.x, selectedSpawn.y, site.x, site.y));
      status += `. От старта ${walk} м.`;
    }
    if (spawnStatus.textContent !== status) spawnStatus.textContent = status;
  }

  // Survey uses the driving canvas and projection. Actor state, simulation interest
  // and permission to travel are always anchored at activeActor().
  const surveyPanel=byId('surveyPanel'), surveySurface=byId('surveySurface');
  const touches=new Map();
  let survey=null;
  function homePose() {
    const actor=activeActor();
    const foot=actor===pedestrian,mode=foot?camera.walkingMode:camera.mode;
    const base=cameraTargetZoom(Math.min(viewportWidth,viewportHeight),actor.altitude||0,mode);
    const tilt=Number(tiltInput.value);
    if(gpuAllowed())return {x:actor.x,y:actor.y,yaw:camera.yaw,tilt,lift:foot?1.18:1.04,
      zoom:perspective.streetZoom(base,tilt,mode,viewportWidth,viewportHeight,foot)};
    return {x:actor.x,y:actor.y,yaw:camera.yaw,tilt:depthSelect.value==='flat'?0:Math.min(60,tilt),zoom:base};
  }
  function fitSurvey(area) {
    return Math.min(viewportWidth/(area.right-area.left),viewportHeight/(area.bottom-area.top))*0.96;
  }
  function canOrbit() { return !googleType() && !wantsYandex(); }
  function placeSurvey(target,animate=true) {
    const s=survey;
    target.zoom=clamp(target.zoom,fitSurvey(s.area),gpuAllowed()?220:48);
    target.yaw=canOrbit()?flightMath.wrap(target.yaw):0;
    if (!gpuAllowed() && depthSelect.value==='flat') target.tilt=0;
    flightMath.limit(target,s.area);
    s.target=target;
    if(!animate || calmCamera.checked) Object.assign(s.pose,target);
    s.lastDraw=-Infinity;
    s.lastMove=performance.now();
  }
  function startSurvey(point,zoom,trip) {
    if(survey || settingsOpen || !inventoryPanel.hidden || earthOpen || choosingBattleSpawn ||
      choosingSurvivalSpawn || races.isPicking() || pendingDeparture || crossing) return;
    if(mapOpen) setMap(false);
    finishTilt({});
    const home=homePose();
    const area=locations.locate(point.x,point.y);
    if(!area)return;
    const pose={...home,x:point.x,y:point.y};
    if(!trip && point!==activeActor()) pose.zoom=zoom;
    mapOpen=true;
    survey={area,pose,actors:new Map(),scope:'land',nextSend:0,started:performance.now(),
      trip,lastDraw:-Infinity,lastStatus:0};
    placeSurvey({...pose,zoom,tilt:gpuAllowed()?home.tilt:volumeEnabled()?(home.tilt||25):0});
    surveyPanel.hidden=false;
    gameRoot.classList.add('surveying');
    surveyPanel.classList.toggle('in-flight',!!trip);
    byId('surveyTravel').hidden=!!(survivalWorld||battleUI.state||races.teleportLocked()||passenger||
      controlledVehicle()?.seats.some((id,i)=>i && id)||transportServices?.job||transportServices?.life?.goal||
      transportServices?.life?.towing||(streetGame()?.kind && !streetGame().end));
    byId('surveyTilt').hidden=!gpuAllowed() && depthSelect.value==='flat';
    byId('surveyBack').textContent=trip?'Пропустить':'К игроку';
    keys.clear();clearTouch(); touches.clear();
    surveySurface.focus();
  }
  function finishSurvey() {
    if(!survey)return;
    if(gpuWanted)canvas.style.opacity='';
    survey=null;mapOpen=false;
    touches.clear();
    gameRoot.classList.remove('surveying');
    surveyPanel.hidden=true;
    Object.assign(camera,homePose());
    if(gpuWanted)camera.initialized=false;
    terrainMesh.render(false);
    lastMap=0;
    canvas.focus();
  }
  function returnSurvey() {
    if(!survey)return;
    if(survey.trip || survey.returning || calmCamera.checked) return finishSurvey();
    const home=homePose();
    survey.returning={from:{...survey.pose},start:performance.now(),home,
      same:locations.locate(home.x,home.y)===survey.area};
    byId('surveyBack').textContent='Пропустить';
    surveyPanel.classList.add('in-flight');
  }
  function openSurvey() {
    if(survey) return returnSurvey();
    const a=activeActor();
    startSurvey(a,Math.max(viewportWidth,viewportHeight)/1350);
  }
  function surveyOffset(p,x,y){
    return gpuAllowed()?perspective.offset(p,viewportWidth,viewportHeight,x,y):flightMath.offset(p,x,y);
  }
  function surveyZoom(factor,x=viewportWidth/2,y=viewportHeight/2) {
    if(!survey || survey.trip || survey.returning)return;
    const target={...survey.target};
    const dx=x-viewportWidth/2,dy=y-viewportHeight/2;
    const before=surveyOffset(target,dx,dy);
    target.zoom=clamp(target.zoom*factor,fitSurvey(survey.area),gpuAllowed()?220:48);
    const after=surveyOffset(target,dx,dy);
    target.x+=before.x-after.x;target.y+=before.y-after.y;
    placeSurvey(target);
  }
  function surveyQuery(now) {
    if(!survey || survey.trip || survey.returning || survivalWorld || battleUI.state ||
       survey.pose.zoom<0.42 || now<survey.nextSend)return;
    survey.nextSend=now+205;
    return {x:survey.pose.x,y:survey.pose.y};
  }
  function acceptSurvey(packet,now) {
    if(!survey || !packet)return;
    survey.scope=packet.scope;
    const next=new Map();
    for(const a of packet.actors) {
      const old=survey.actors.get(a.id);
      if(old && distance(a.x,a.y,old.x,old.y)<45) a.draw=old.draw;
      a.draw ||= {x:a.x,y:a.y,angle:a.angle};
      next.set(a.id,a);
    }
    survey.actors=next;
    survey.received=now;
  }
  function surveyInput(e) {
    if(!survey)return false;
    if(e.code==='Escape'||e.code==='KeyM') {if(!e.repeat)returnSurvey();}
    else if(e.code==='Equal'||e.code==='NumpadAdd')surveyZoom(1.6);
    else if(e.code==='Minus'||e.code==='NumpadSubtract')surveyZoom(0.625);
    else if(e.code.startsWith('Arrow')) {
      const d=surveyOffset(survey.target,(Number(e.code==='ArrowRight')-Number(e.code==='ArrowLeft'))*80,
        (Number(e.code==='ArrowDown')-Number(e.code==='ArrowUp'))*80);
      placeSurvey({...survey.target,x:survey.target.x+d.x,y:survey.target.y+d.y});
    } else return true;
    e.preventDefault();return true;
  }
  surveySurface.addEventListener('contextmenu',e=>e.preventDefault());
  surveySurface.addEventListener('wheel',e=>{
    e.preventDefault();surveyZoom(Math.exp(clamp(-e.deltaY*0.0026,-1,1)),e.clientX,e.clientY);
  },{passive:false});
  surveySurface.addEventListener('dblclick',e=>surveyZoom(2.6,e.clientX,e.clientY));
  surveySurface.addEventListener('pointerdown',e=>{
    if(!survey||survey.trip||survey.returning||touches.size>=2)return;
    surveySurface.setPointerCapture(e.pointerId);
    touches.set(e.pointerId,e);
  });
  for(const name of ['pointerup','lostpointercapture','pointercancel']) surveySurface.addEventListener(name,e=>touches.delete(e.pointerId));
  surveySurface.addEventListener('pointermove',e=>{
    const old=touches.get(e.pointerId);
    if(!old||!survey||survey.trip||survey.returning)return;
    touches.set(e.pointerId,e);
    const target={...survey.pose};
    const dx=e.clientX-old.clientX, dy=e.clientY-old.clientY;
    if(touches.size===2) {
      const other=[...touches.values()].find(a=>a!==e);
      const vector=a=>[a.clientX-other.clientX,a.clientY-other.clientY];
      const u=vector(old),v=vector(e);
      const anchor=a=>surveyOffset(target,(a.clientX+other.clientX-viewportWidth)/2,(a.clientY+other.clientY-viewportHeight)/2);
      const before=anchor(old);
      target.zoom=clamp(target.zoom*Math.max(10,Math.hypot(...v))/Math.max(10,Math.hypot(...u)),fitSurvey(survey.area),gpuAllowed()?220:48);
      if(canOrbit()) target.yaw+=flightMath.wrap(Math.atan2(v[1],v[0])-Math.atan2(u[1],u[0]));
      const after=anchor(e);
      target.x+=before.x-after.x; target.y+=before.y-after.y;
    } else if(e.buttons===2) {
      target.yaw+=dx*0.006;target.tilt=clamp(target.tilt-dy*0.24,0,Number(tiltInput.max));
    } else {
      const from=surveyOffset(target,old.clientX-viewportWidth/2,old.clientY-viewportHeight/2);
      const to=surveyOffset(target,e.clientX-viewportWidth/2,e.clientY-viewportHeight/2);
      target.x+=from.x-to.x;target.y+=from.y-to.y;
    }
    placeSurvey(target,false);
  });
  byId('surveyIn').addEventListener('click',()=>surveyZoom(2));
  byId('surveyOut').addEventListener('click',()=>surveyZoom(0.5));
  byId('surveyNorth').addEventListener('click',()=>placeSurvey({...survey.target,yaw:0}));
  byId('surveyTilt').addEventListener('click',()=>{
    const tilt=survey.target.tilt;
    placeSurvey({...survey.target,tilt:tilt<15?15:tilt<25?25:tilt<35?35:tilt<45 && canOrbit()?45:tilt<60 && canOrbit()?60:tilt<75 && gpuAllowed()?75:tilt<85 && gpuAllowed()?85:0});
  });
  byId('surveyBack').addEventListener('click',returnSurvey);
  byId('surveyHere').addEventListener('click',()=>{
    const box=overview.getBoundingClientRect();
    startSurvey(overviewView,mapTransform(box.width,box.height,true).scale);
  });
  function planningMap() {
    const {area,pose}=survey;
    finishSurvey();setMap(true);showRegion(area);
    const box=overview.getBoundingClientRect();
    const base=mapTransform(box.width,box.height,true).scale/overviewView.zoom;
    overviewView.zoom=clamp(pose.zoom/base,1,mapZoomLimit(box));
    mapZoomOut.disabled=overviewView.zoom<=1;
    mapZoomIn.disabled=overviewView.zoom>=mapZoomLimit(box);
    panMap(pose.x,pose.y);
  }
  byId('surveyMap').addEventListener('click',planningMap);
  byId('surveyTravel').addEventListener('click',()=>{
    const position={x:survey.pose.x,y:survey.pose.y,angle:activeActor().angle};
    planningMap();
    depart(position);
  });
  // A single periodic opacity field for the flight and wind-borne cloud shade.
  // Bake both tints lazily, never evaluate noise in the driving loop.
  let cloudBanks;
  function cloudTexture() {
    if(cloudBanks)return cloudBanks;
    const size=128;
    const bank=document.createElement('canvas'),shade=document.createElement('canvas');
    bank.width=bank.height=shade.width=shade.height=size;
    const ctx=bank.getContext('2d'), pixels=ctx.createImageData(size,size);
    for(let i=0;i<size*size;i++) {
      const x=2*(i%size),y=2*Math.floor(i/size);
      const n=valueNoise(x,y,5,39)*0.51+valueNoise(x,y,11,45)*0.27+
        valueNoise(x,y,23,872)*0.15+valueNoise(x,y,49,32)*0.07;
      const b=flightMath.ease((n-0.31)/0.42);
      pixels.data[i*4]=180+75*b; pixels.data[i*4+1]=201+54*b;
      pixels.data[i*4+2]=216+39*b; pixels.data[i*4+3]=255*b;
    }
    ctx.putImageData(pixels,0,0);
    const mask=shade.getContext('2d');
    mask.drawImage(bank,0,0); mask.globalCompositeOperation='source-in';
    mask.fillStyle='#13243c';mask.fillRect(0,0,size,size);
    return cloudBanks={bank,shade};
  }
  function paintCloudShade(box,conditions,direct) {
    const cover=conditions.cloudVisual||0;
    if(!graphics.roofDetail || compactTouch || calmCamera.checked || direct<0.18 || cover<0.08 ||
        cover>0.95 || survivalWorld?.self.inside || !Number(weatherEffects.value))return;
    const size=1350/metersPerUnit, t=lastFrame*0.001/metersPerUnit;
    const dx=t*(conditions.windX||0),dy=t*(conditions.windY||0);
    const tile=cloudTexture().shade;
    view.save();view.globalAlpha*=0.18*direct*4*cover*(1-cover)*Number(weatherEffects.value)/100;
    for(let x=Math.floor((box.left-dx)/size)*size+dx;x<box.right;x+=size)
      for(let y=Math.floor((box.top-dy)/size)*size+dy;y<box.bottom;y+=size)view.drawImage(tile,x,y,size,size);
    view.restore();
  }

  function paintSurveyActors(now,p,box,dt,collect) {
    const s=survey;
    headlamps.length=0;
    if(survivalWorld || battleUI.state || p.zoom<0.38 || s.trip)return;
    if(s.scope==='land' || now-s.received>1100) {
      const me=activeActor();
      if(playerHealth>0 && me.x>=box.left && me.x<=box.right && me.y>=box.top && me.y<=box.bottom) {
        if(collect){
          if(playerMode==='car'||playerMode==='foot')collect({...me,color:carColor,model:selectedCar,driver:true,flashlightOn,held:streetCombat?.weapon},playerMode);
          return;
        }
        if(playerMode==='car')paintVehicle(car,{color:carColor,model:selectedCar,headlights:!car.headlightsOff});
        if(playerMode==='foot' && p.zoom>=1.8)paintPedestrian({...pedestrian,flashlightOn},carColor);
      }
      return;
    }
    const k=1-Math.exp(-dt*12);
    for(const actor of s.actors.values()) {
      const d=actor.draw;
      d.x+=(actor.x-d.x)*k;d.y+=(actor.y-d.y)*k;
      d.angle+=Math.atan2(Math.sin(actor.angle-d.angle),Math.cos(actor.angle-d.angle))*k;
      if(d.x<box.left-6||d.y<box.top-6||d.x>box.right+6||d.y>box.bottom+6)continue;
      const a={...actor,...d};
      if(collect){collect(a,a.type);continue;}
      if(a.type==='foot') {
        if(p.zoom>=1.8)paintPedestrian(a,a.color || '#c39770');
      } else if(a.type==='car') {
        paintVehicle(a,{model:a.model,color:a.color||'#598998',headlights:a.driver && !a.headlightsOff});
      } else if(p.zoom>=0.95) window.WorldActors.drawRemote(view,{...a,transport:a.type},(_,paint)=>paint(),groundGrade);
    }
  }

  function drawSurvey(now,dt) {
    const s=survey,p=s.pose;
    const W=viewportWidth,H=viewportHeight;
    const change=s.trip || s.returning;
    const elapsed=change ? (now-change.start)*(s.trip?1:3.6) : 0;
    if(change) {
      if(elapsed>=3200) {finishSurvey();return;}
      Object.assign(p,flightMath.flight(change.from,change.home,elapsed,W,H,change.same));
    } else {
      const k=1-Math.exp(-dt*10);
      // Logarithmic interpolation keeps the pointer's world anchor fixed.
      const z=flightMath.scale(p.zoom,s.target.zoom,k);
      const f=Math.abs(s.target.zoom-p.zoom)<1e-8?k:(1/z-1/p.zoom)/(1/s.target.zoom-1/p.zoom);
      p.x+=(s.target.x-p.x)*f;p.y+=(s.target.y-p.y)*f;p.zoom=z;
      p.tilt+=(s.target.tilt-p.tilt)*k;p.yaw=flightMath.wrap(p.yaw+flightMath.wrap(s.target.yaw-p.yaw)*k);
    }
    const a=activeActor();
    const still=!change && Math.abs(s.target.zoom/p.zoom-1)<0.001 && Math.abs(p.tilt-s.target.tilt)<0.05 &&
      Math.hypot(p.x-s.target.x,p.y-s.target.y)*p.zoom<0.3 && Math.abs(flightMath.wrap(p.yaw-s.target.yaw))<0.001;
    if(still) Object.assign(p,s.target);
    const local=locations.locate(p.x,p.y)||s.area;
    const span=Math.max(W,H)/p.zoom;
    const far=span>18500 && local===locations.primary;
    if(still && !(gpuVisible && gpu.stats?.waiting) && now-s.lastDraw < (p.zoom<0.4?170:s.scope==='land'?110:compactTouch?50:30))return;
    if(span>5000 && now-s.lastDraw<32)return;
    const frameTime=Math.min(0.25,(now-s.lastDraw)/1000);
    s.lastDraw=now;
    const {lat,lon}=geoGrid.toGeo(p.x,p.y);
    const sun=window.WeatherView.daylight(viewTime(now,p),lat,lon);
    const conditions=activeWeather();
    const lighting=window.WeatherView.lighting(conditions,sun);
    const spatial=gpuAllowed();
    // Place the survey reticle on the ground, transitioning to shoulder
    // height only during the first and last part of the flight.
    const followLift=change?perspective.ramp(2780,3200,elapsed):1-perspective.ramp(0,320,now-s.started);
    const gpuPose=spatial?{...p,shoulder:followLift*shoulder,lift:followLift*(1-perspective.ramp(45,180,span))*(s.pose.lift??1.04)}:null;
    const gpuCam=spatial && span<2600 ? gpuScene(gpuPose,dt,now,sun,conditions,lighting) : null;
    const blend=gpuCam?perspective.ramp(1900,2600,span):1;
    if(!gpuCam && gpuVisible){gpu.hide();gpuVisible=false;}
    if(blend>0)paintSurveyMap({s,p,a,now,frameTime,span,still,lat,sun,conditions,lighting,local,far,spatial});
    // Keep the map and WebGL canvas aligned during the short cross-fade.
    const markerScale=spatial?1:projection.scaleY;
    if(spatial)canvas.style.opacity=blend>0&&blend<1?String(blend):'';
    view.setTransform(ratio,0,0,ratio,0,0);
    const scale=p.zoom;
    const pin=gpuCam?gpuCam.screen(a):null;
    const ax=pin?pin.x:W/2+((a.x-p.x)*Math.cos(p.yaw)-(a.y-p.y)*Math.sin(p.yaw))*scale;
    const ay=pin?pin.y:H/2+((a.y-p.y)*Math.cos(p.yaw)+(a.x-p.x)*Math.sin(p.yaw))*scale*markerScale;
    if(!change && pin?.visible!==false && !survivalWorld?.battle?.spectator && (p.zoom<5 || survivalWorld || playerMode==='transport' || passenger))paintPlayerMapMarker(view,ax,ay,a.angle+p.yaw,'#ffb665',7);
    if(p.cloud>0) {
      const glow=view.createRadialGradient(W*0.44,H*0.46,0,W*0.44,H*0.46,W*0.74);
      glow.addColorStop(0,'#d7e3e7');glow.addColorStop(1,'#92aebd');
      view.globalAlpha=p.cloud;view.fillStyle=glow;view.fillRect(0,0,W,H);
      const bank=cloudTexture().bank;
      const drift=elapsed/3200;
      view.globalAlpha=p.cloud*0.86;
      view.drawImage(bank,-W*0.42*drift,-0.23*H,1.48*W,1.58*H);
      if(!compactTouch)view.drawImage(bank,-W*0.7*(1-drift),-H*0.45*drift,1.9*W,2*H);
      view.globalAlpha=1;
    }
    recordFrame(now, still && now-s.lastMove>300 ? 'idle' : 'survey');
    if(now-s.lastStatus>100||!s.lastStatus) {
      s.lastStatus=now;
      const elevation=groundHeight(p.x,p.y);
      const width=W/scale*metersPerUnit;
      const size=width>=1000?(width/1000).toFixed(width>10000?0:1)+' км':Math.round(width)+' м';
      const scope=s.scope==='race'?'Заезд':s.scope==='live' && now-s.received<1100?'Наблюдение':'Местность';
      byId('surveyName').textContent=change?'Перелёт':span<14000 && closestPlace(p.x,p.y,2400)?.name || local.name;
      byId('surveyInfo').textContent=scope+' · '+size+(elevation!=null?' · '+Math.round(elevation)+' м н.у.м.':'');
      byId('surveyCompass').style.transform='rotate('+p.yaw+'rad)';
      byId('surveyTilt').textContent=Math.round(spatial?(gpuCam?.tilt||0):p.tilt)+'°';
    }
  }

  function paintSurveyMap({s,p,a,now,frameTime,span,still,lat,sun,conditions,lighting,local,far,spatial}) {
    const W=viewportWidth,H=viewportHeight,direct=lighting.direct;
    const factor=Number(heightFactor.value);
    const slope=(!canOrbit() && !terrainMesh.satellite && factor && p.tilt && span<1800)?groundGrade(p.x,p.y)?.y||0:0;
    projection=window.WorldVolume.cameraProjection(spatial?0:p.tilt,slope*factor);
    camera.x=p.x;camera.y=p.y;camera.zoom=p.zoom;
    const z=p.zoom*ratio,sy=projection.scaleY;
    const box=flightMath.bounds(spatial?{...p,tilt:0}:p,W,spatial?H:H*Math.cos(p.tilt*Math.PI/180)/sy);
    const spanY=H/(p.zoom*sy);
    const plane={left:p.x-W/2/p.zoom,right:p.x+W/2/p.zoom,top:p.y-spanY/2,bottom:p.y+spanY/2};
    const c=Math.cos(p.yaw),sin=Math.sin(p.yaw);
    if(!canOrbit()) {
      const params={x:p.x,y:p.y,scale:p.zoom,verticalScale:sy,night:sun.night,width:W,height:H,
        pixelRatio:deviceRatio(),raster:graphics===graphicsProfiles.performance,compact:compactTouch};
      if(wantsYandex())drivingSatellite.update({...params,transitioning:!still});
      else googleDriving.update(googleType(),params);
    }
    const online=drivingSatellite.active||googleDriving.active;
    const images={box,overview:span>8000,detail:span<18000,network:still,metersPerPixel:metersPerUnit/z};
    const localPhoto=!online && !googleOnly && imageryMode!=='vector';
    if(localPhoto)localImagery.update([images]);
    const photo=localPhoto?localImagery.ready(images):[];
    satelliteScene=online||googleOnly||photo.length>0;
    // Detail must not switch when only azimuth changes.
    const detailed=span<(compactTouch ? 320 : 380);
    if (span>=3100 || p.zoom>1.5) s.blocks=null;
    if (span>=3100 || detailed) s.roads=null;
    view.setTransform(1,0,0,1,0,0);view.clearRect(0,0,canvas.width,canvas.height);
    if(!online){view.fillStyle='#25383d';view.fillRect(0,0,canvas.width,canvas.height);}
    view.save();
    view.translate(canvas.width/2,canvas.height/2);
    view.scale(z,z*sy);view.rotate(p.yaw);view.translate(-p.x,-p.y);
    if(!online && !googleOnly && !detailed)paintMapGround(view,box,p.zoom,far);
    if(!online && detailed)paintSceneTiles(box,false);
    for(const layer of photo)paintRaster(view,layer,box.left,box.top,box.right,box.bottom);
    if(detailed && satelliteScene)paintSceneTiles(box,true);
    if(!detailed && !googleOnly && (!satelliteScene || satelliteOverlays.roads)) {
      if (span<3100 && !satelliteScene) surveyRoads(box,p,Math.hypot(W/p.zoom,spanY)/2);
      else paintMapRoads(view,box,p.zoom,far,span>9500);
    }
    if(span<60000)mapTerrain.relief(view,box,sun.altitude<4?mapReliefSun:sun,0.85);
    if(span<4800)mapTerrain.form(view,box);
    if(span<1050)paintCloudShade(box,conditions,direct);
    if(detailed && !survivalWorld && distance(a.x,a.y,p.x,p.y)<300)
      groundWeather.paint(view,box,Number(weatherCover.value)/100);
    daylightShadow = sceneLight.sunlight(sun, direct, metersPerUnit);
    const shadowFade = flightMath.ease((1700-span)/460);
    const city = span < 3100 && (!satelliteScene || satelliteOverlays.buildings)
      ? cityInView(box,p,shadowFade>0,p.tilt>0.5 || !detailed,W/(2*p.zoom),spanY/2) : null;
    const opacity = flightMath.ease((780-span)/300);
    const trees = [];
    if (opacity) {
      const treeBox = sceneLight.extend(box,-sin*15*projection.lift/metersPerUnit,-c*15*projection.lift/metersPerUnit);
      const halfWidth = W/(2*p.zoom), halfHeight = spanY/2;
      for (const tree of visibleTrees(treeBox,satelliteScene)) {
        const x=tree.x-p.x,y=tree.y-p.y,pad=tree.size*1.35;
        const v=x*sin+y*c;
        if (Math.abs(x*c-y*sin) <= halfWidth+pad && v >= -halfHeight-pad &&
          v <= halfHeight+pad+crownHeight(tree)*projection.lift/metersPerUnit) trees.push(tree);
      }
    }
    view.save();
    view.globalAlpha=flightMath.ease((3100-span)/1400);
    if (city) paintSunShadows(city,shadowFade);
    paintTreeShadows(trees,opacity);
    headlightStrength=clamp(sun.night*1.05+(1-direct)*0.20,0,1);
    paintSurveyActors(now,p,box,frameTime);
    paintRaisedBuildings(city,sun,direct);
    view.restore();
    firLights.length=0;
    if(trees.length) {
      const season=window.WeatherView.seasonAt(viewTime(now,p),lat);
      const localTheme=localFestival(p,now);
      view.save();
      view.globalAlpha*=opacity;
      for(const tree of trees) {
        const h=crownHeight(tree)*projection.lift/metersPerUnit;
        const x=tree.x-sin*h, y=tree.y-c*h;
        if(h*p.zoom>1.5) {
          view.strokeStyle='#49372c';view.lineWidth=tree.size*0.16;
          view.beginPath();view.moveTo(tree.x,tree.y);view.lineTo(x,y);view.stroke();
        }
        let mask;
        if(h) {
          view.save();
          view.translate(x,y);view.rotate(-p.yaw);view.scale(1,1/sy);
          mask=art.drawTree(view,0,0,tree.size,tree.variant,season,conditions.snow||0,graphics.treeDetail,1,z,localTheme);
          view.restore();
        } else mask=art.drawTree(view,x,y,tree.size,tree.variant,season,conditions.snow||0,graphics.treeDetail,1,z,localTheme);
        if(mask)firLights.push({mask,x,y,r:tree.size*art.crownMargin,opacity,sy:h?sy:0});
      }
      view.restore();
    }
    const scale=p.zoom;
    const lightDetail=flightMath.ease((680-span)/320);
    if(lightDetail && lighting.darkness>0.04) {
      // Clip headlights against the same walls as in driving view. Keep the
      // lighting buffer bounded even on a diagonal phone viewport.
      const power=survivalWorld?.outage ? 0 : lightDetail;
      headlamps.sort((a,b)=>distance(a.x,a.y,p.x,p.y)-distance(b.x,b.y,p.x,p.y));
      view.save();
      view.globalAlpha=lightDetail;
      nightScene.paint(view,{worldSpace:true,firLights,yaw:p.yaw,box,width:(box.right-box.left)*z,height:(box.bottom-box.top)*z,
        revision:'survey|'+geometryRevision,lightLimit:Math.min(700,graphics.lightLimit),facadeLift:0},
        lighting.darkness*0.73,lighting.fixtures*power,conditions,headlamps,
        Number(window.WeatherView.formatTime(viewTime(now,p),local.timeZone).slice(0,2))<5,lighting.urbanGlow*power);
      view.restore();
    }
    if(!survivalWorld) {
      view.save();view.scale(1/scale,1/scale);
      races.drawMap(view,{scale,left:0,top:0},true);view.restore();
    } else if(survivalWorld.battle) window.BattleUI.paintZones(view,survivalWorld.battle,box,scale);
    view.restore();
    view.setTransform(ratio,0,0,ratio,0,0);
    if(sun.night>0.04 && lightDetail<1) {
      view.fillStyle='rgba(8,19,42,'+(sun.night*0.33*(1-lightDetail))+')';view.fillRect(0,0,W,H);
    }
    if(span>380) {
      const mist=view.createLinearGradient(0,0,0,H);
      mist.addColorStop(0,'rgba(183,210,217,'+(0.22*flightMath.ease((span-380)/2100))+')');
      mist.addColorStop(1,'#7896aa00');view.fillStyle=mist;view.fillRect(0,0,W,H);
    }
    if(span>2500 && !googleOnly && !online) {
      view.save();
      const labels=[];
      view.font='600 12px system-ui';view.textAlign='center';view.lineWidth=3;
      for(const place of placesOnMap) {
        if(place.x<box.left || place.y<box.top || place.x>box.right || place.y>box.bottom ||
          span>70000 && place.kind!=='city')continue;
        const dx=place.x-p.x,dy=place.y-p.y;
        const x=W/2+(dx*c-dy*sin)*scale, y=H/2+(dy*c+dx*sin)*scale*sy;
        if(x<40||x>W-50||y<45||y>H-42||labels.some(l=>Math.abs(l.x-x)<112&&Math.abs(l.y-y)<25))continue;
        labels.push({x,y});view.strokeStyle='#172832';view.fillStyle='#f9f4e3';
        view.strokeText(place.name,x,y);view.fillText(place.name,x,y);
        if(labels.length>=36)break;
      }
      view.restore();
    }
    projectGround(!spatial && (depthSelect.value==='auto' || depthSelect.value==='terrain') && (online || !googleOnly) &&
      p.tilt>0.1 && span<28000,plane,p,p.yaw,online,now);
  }

  function setMap(nextOpen) {
    if(survey)finishSurvey();
    if (mapOpen === nextOpen || (nextOpen && settingsOpen)) return;
    mapOpen = nextOpen;
    if (mapOpen) overviewFallbackAt = performance.now() + 1800;
    if (!nextOpen && earthOpen) setEarth(false);
    earthToggle.hidden = Boolean(choosingBattleSpawn || choosingSurvivalSpawn || races.isPicking());
    keys.clear();
    clearTouch();
    for (const button of document.querySelectorAll('[data-action]')) button.classList.remove('is-pressed');
    mapButton.setAttribute('aria-expanded', String(nextOpen));
    byId('surveyHere').hidden=!!(choosingBattleSpawn||choosingSurvivalSpawn||races.isPicking());
    if (nextOpen) {
      const focus = activeActor();
      showRegion(locations.locate(focus.x, focus.y));
    }
    if (typeof mapPanel.showModal === 'function') {
      if (nextOpen) {
        mapPanel.hidden = false;
        mapPanel.showModal();
      } else {
        mapPanel.close();
        mapPanel.hidden = true;
      }
    } else {
      mapPanel.hidden = !nextOpen;
      if (nextOpen) closeMapButton.focus();
    }
    if (nextOpen && survivalWorld) {
      const focus = survivalWorld.mapFocus;
      const screen = overview.getBoundingClientRect();
      const base = mapTransform(screen.width, screen.height, true).scale / overviewView.zoom;
      const fitted = Math.min(screen.width, screen.height) / 1100;
      overviewView.zoom = base > 0 ? clamp(fitted * 0.80 / base, 1, mapZoomLimit(screen)) : 1;
      mapZoomOut.disabled = overviewView.zoom === 1;
      mapZoomIn.disabled = overviewView.zoom >= mapZoomLimit(screen);
      panMap(focus.x, focus.y);
    } else if (nextOpen) redrawOverview();
    else {
      if (choosingBattleSpawn) {
        choosingBattleSpawn = false;
        spawnStatus.textContent = previousBattleMapHint;
        if (battleUI.state?.phase === 'lobby') battleUI.setOpen(true);
      }
      if (choosingSurvivalSpawn) {
        choosingSurvivalSpawn = false;
        survivalSpawnCandidate = null;
        mapPanel.classList.remove('is-survival-picker');
        survivalMapPick.hidden = true;
      }
      overviewImageryView = null;
      pendingMapPoint = null;
      mapSatellite.reset();
      overviewOnline = false;
      mapDrag = null;
      mapButton.focus();
    }
  }

  function setEarth(open) {
    earthOpen = open;
    mapPanel.classList.toggle('is-earth-view', open);
    earthToggle.setAttribute('aria-pressed', String(open));
    earthToggle.textContent = open ? 'Карта Поволжья' : 'Вся Земля';
    byId('mapHeading').textContent = open ? 'Атлас Земли' : overviewArea === locations.primary ? 'Карта Поволжья' : overviewArea.name;
    byId('mapSubtitle').textContent = open ? 'Выберите игровое место на глобусе или в списке' : '';
    if (open) {
      overviewImageryView = null;
      pendingMapPoint = null;
      audio?.silence();
      soundPosition = null;
      soundWalking = 0;
      const actor = activeActor();
      earthAtlas.show(geoGrid.toGeo(actor.x, actor.y));
    } else {
      earthAtlas.hide();
      earthToggle.focus();
      redrawOverview();
    }
  }

  function setSettings(nextOpen) {
    if (settingsOpen === nextOpen || (nextOpen && mapOpen)) return;
    settingsOpen = nextOpen;
    keys.clear();
    clearTouch();
    for (const button of document.querySelectorAll('[data-action]')) button.classList.remove('is-pressed');
    settingsButton.setAttribute('aria-expanded', String(nextOpen));
    if (nextOpen) {
      settingsPanel.hidden = false;
      settingsPanel.showModal();
      closeSettingsButton.focus();
    } else {
      settingsPanel.close();
      settingsPanel.hidden = true;
      if (settingsFromMenu) {
        settingsFromMenu = false;
        setGameMenu(true);
        settingsButton.focus();
      } else gameMenuButton.focus();
    }
  }

  function storePreference(key, value) {
    try { window.localStorage.setItem(key, value); } catch { /* Storage can be unavailable for local files. */ }
  }

  function readPreference(key) {
    try { return window.localStorage.getItem(key); } catch { return null; }
  }

  function configureTraffic() {
    const percent = Number(densityInput.value);
    traffic.setDensity(percent);
    densityValue.textContent = `${percent} %`;
  }

  const localSatelliteStatus = byId('localSatelliteStatus');
  const imageryModeInput = byId('imageryMode');
  const worldSatellite = byId('satelliteWorld');
  const worldSatelliteStatus = byId('worldSatelliteStatus');
  const overviewSatellite = byId('satelliteOverview');
  const overviewImageryStatus = byId('overviewImageryStatus');
  const drivingSatellite = window.YandexImagery.create(worldSatellite, geoGrid, satelliteStatus);
  const googleDriving = window.GoogleImagery.create(byId('googleWorld'), geoGrid, satelliteStatus);
  const googleOverview = window.GoogleImagery.create(byId('googleOverview'), geoGrid, redrawOverview);
  let overviewOnline = false;
  const mapSatellite = window.YandexImagery.create(overviewSatellite, geoGrid, () => {
    if (overviewOnline === mapSatellite.active) return;
    overviewOnline = mapSatellite.active;
    redrawOverview();
  });

  function setupSatelliteOverlays() {
    const controls = [
      ['overlayRoads', 'roads'],
      ['overlayOutlines', 'outlines'],
      ['overlayBuildings', 'buildings'],
      ['overlayTrees', 'trees'],
    ];
    for (const [id, key] of controls) {
      const input = byId(id);
      if (!input) continue;
      input.checked = satelliteOverlays[key];
      input.addEventListener('change', () => {
        satelliteOverlays[key] = input.checked;
        storePreference(`hm-drive-overlay-${key}`, input.checked ? 'on' : 'off');
        satelliteSceneCache.clear();
      });
    }
  }

  function satelliteStatus(stage, message) {
    if (worldSatelliteStatus.dataset.stage === stage && worldSatelliteStatus.textContent === message) return;
    worldSatelliteStatus.dataset.stage = stage;
    worldSatelliteStatus.textContent = message;
  }

  function wantsYandex() {
    return imageryMode === 'auto';
  }

  function googleType() {
    if (imageryMode === 'google') return 'satellite';
    if (imageryMode === 'google-hybrid') return 'hybrid';
    return null;
  }

  function createYandexMap(host, x, y, zoom) {
    const { lat, lon } = geoGrid.toGeo(x, y);
    return new window.ymaps.Map(host, {
      center: [lat, lon], zoom, type: 'yandex#satellite', controls: [], behaviors: [],
    }, { yandexMapDisablePoiInteractivity: true });
  }

  function ensureYandexOverview() {
    if (yandexOverviewCreated) return;
    yandexOverviewCreated = true;
    try {
      mapSatellite.setMap(createYandexMap(overviewSatellite, overviewView.x, overviewView.y, 9));
    } catch {
      mapSatellite.setMap(null);
    }
  }

  function activateYandexWorld() {
    if (!wantsYandex() || yandexReady || yandexApiLoading) return;
    if (!/^https?:$/.test(location.protocol)) {
      satelliteStatus('origin', 'Онлайн-слою нужен адрес HTTP или HTTPS. Показан резервный фон.');
      return;
    }
    yandexApiLoading = true;
    let finished = false;
    let script;
    let timer, slowConnection;
    function finish(stage, message) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(slowConnection);
      yandexApiLoading = false;
      if (message) {
        script?.remove();
        if (wantsYandex()) satelliteStatus(stage, message);
      }
    }
    function init() {
      if (finished) return;
      if (!window.ymaps?.ready) {
        finish('api-missing', 'Скрипт загружен, но API Яндекса отсутствует. Показан резервный фон.');
        return;
      }
      if (wantsYandex()) satelliteStatus('initializing', 'Инициализация API Яндекса…');
      window.ymaps.ready(() => {
        if (finished) return;
        try {
          if (wantsYandex()) {
            drivingSatellite.setMap(createYandexMap(worldSatellite, camera.x, camera.y, 18));
            yandexReady = true;
            satelliteStatus('tiles-loading', 'Загружаем снимки Яндекса…');
            redrawOverview();
          }
          finish();
        } catch {
          finish('map-error', 'API Яндекса готов, но спутниковая карта не создалась. Показан резервный фон.');
        }
      }, () => finish('init-error', 'Ошибка инициализации API Яндекса. Показан резервный фон.'));
    }
    // Local imagery is already eligible after 1.8 s. Do not throw away
    // a valid SDK response just because the first connection was slow.
    slowConnection = setTimeout(() => {
      if (wantsYandex()) satelliteStatus('slow-network',
        'Пока показан резервный фон. Яндекс продолжает загружаться…');
    }, 9000);
    timer = setTimeout(() => finish('timeout',
      'Истекло время подключения к Яндексу. Показан резервный фон.'), 45000);
    if (window.ymaps) init();
    else {
      satelliteStatus('script-loading', 'Загрузка JavaScript API Яндекса…');
      script = document.createElement('script');
      script.src = `https://api-maps.yandex.ru/2.1/?apikey=${encodeURIComponent(bundledYandexApiKey)}&lang=ru_RU`;
      script.async = true;
      script.referrerPolicy = 'strict-origin-when-cross-origin';
      script.onload = init;
      script.onerror = () => finish('script-error', 'Браузер не загрузил JavaScript API Яндекса. Показан резервный фон.');
      document.head.append(script);
    }
  }

  function syncImagerySettings() {
    finishTilt({});
    const local=canOrbit();
    followCamera.disabled=!local;
    tiltInput.max=local?'60':'35';
    setTilt(readPreference('hm-camera-tilt'));
    if(!local)camera.yaw=0;
    if(gpuWanted)gpuControls();
    updateNorthButton();
    worldFallbackAt = performance.now() + 1800;
    drivingSatellite.reset();
    mapSatellite.reset();
    googleDriving.reset();
    googleOverview.reset();
    overviewOnline = false;
    if (wantsYandex()) {
      if (yandexReady) satelliteStatus('tiles-loading', 'Загружаем снимки Яндекса…');
      else activateYandexWorld();
    } else {
      satelliteStatus('off', '');
    }
  }

  function setupWorld() {
    races.init({
      redraw: redrawOverview,
      focusGame: () => canvas.focus(),
      openMap: () => setMap(true),
      closeMap: () => setMap(false),
      clearInput: () => {
        keys.clear();
        clearTouch();
        for (const button of document.querySelectorAll('.is-pressed')) button.classList.remove('is-pressed');
      },
    });
    setupMultiplayer();
    setupSatelliteOverlays();
    const savedMode = readPreference('hm-drive-imagery');
    if (googleOnly) {
      imageryMode = readPreference('hm-drive-google-imagery') === 'google-hybrid' ? 'google-hybrid' : 'google';
      for (const option of imageryModeInput.querySelectorAll('[data-other-map]')) option.hidden = option.disabled = true;
      document.querySelector('.game')?.classList.add('google-only');
    } else if (['auto', 'google', 'google-hybrid', 'archive', 'vector'].includes(savedMode)) imageryMode = savedMode;
    else if (readPreference('hm-drive-yandex-world') === 'off') {
      imageryMode = readPreference('hm-drive-satellite') === 'off' ? 'vector' : 'archive';
    }
    imageryModeInput.value = imageryMode;
    try {
      window.localStorage.removeItem('hm-drive-yandex-key');
      window.localStorage.removeItem('hm-drive-satellite-season');
    } catch {}
    syncImagerySettings();
  }

  function setupMultiplayer() {
    const panel = byId('multiplayerStatus');
    const label = byId('multiplayerText');
    if (!panel || location.protocol === 'file:') {
      if (panel) label.textContent = 'Мультиплеер доступен через LAN-сервер';
      return;
    }
    const newPlayerId = () => window.crypto?.randomUUID?.() || Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    const newSessionToken = () => Array.from(window.crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    let sessionToken;
    try {
      multiplayerId = window.sessionStorage.getItem('hm-drive-player-id') || newPlayerId();
      window.sessionStorage.setItem('hm-drive-player-id', multiplayerId);
      sessionToken = window.sessionStorage.getItem('hm-drive-player-token') || newSessionToken();
      window.sessionStorage.setItem('hm-drive-player-token', sessionToken);
    } catch {
      multiplayerId = newPlayerId();
      sessionToken = newSessionToken();
    }
    const endpoint = new URL('/multiplayer', location.href);
    if (readTab(resumeTab) === '1' && validProfile(survivalProfile)) {
      requestSurvival('resume', null, null, { profileKey: survivalProfile });
    }
    let farPlayers = [], farVehicles = [], lastRosterAt = -Infinity, rosterMode;
    let stopped = false;
    let lastPacketAt = performance.now();
    const sync = async () => {
      const actor = activeActor();
      const sentPose = { x: actor.x, y: actor.y, mode: playerMode, epoch: motionEpoch };
      const sentCombat = combatCommand;
      const pendingSurvival = survivalCommand;
      const sentExploration = exploring;
      const moveInSurvival = !mapOpen && !settingsOpen && !gameMenu.open && survivalMenu.hidden && inventoryPanel.hidden && !battleUI.open;
      const survivalInput = !survivalWorld || !moveInSurvival ? {x:0,y:0} : survivalWorld.self.vehicle
        ? {x:axis('right','left',stick.x),y:-drivePedal()} : walkInput();
      const pace = survivalPace(moveInSurvival);
      try {
        const parked = personalCar?.pose || car;
        const controls = !survivalWorld && driverControls();
        const sent = performance.now();
        const sendResponse = await fetch(endpoint, { method: 'POST', signal: AbortSignal.timeout(4000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          survey: surveyQuery(sent),
          engineOff: controls?.engineOff === true, headlightsOff: controls?.headlightsOff === true,
          flashlightOn: playerMode === 'foot' && flashlightOn,
          id: multiplayerId, name: nickname.value, playerScope: sent - lastRosterAt >= 1000 || rosterMode !== exploring ? "map" : "near", sessionToken, x: actor.x, y: actor.y, angle: actor.angle, mode: playerMode,
          carX: parked.x, carY: parked.y, carAngle: parked.angle, color: carColor, model: selectedCar, combatCommand: sentCombat,
          bodyAck, exploreCollisions: explorationCollision.checked, supplyMap: ammoSupplyMap ? 1 : undefined,
          vehicleId: passenger?.id || sharedVehicleId, vehicleCommand: vehicleCommand?.request,
          serviceCommand, knownLines, servicesOpen:!servicesMenu.hidden || undefined, excursion:excursionCommand || (lapGuide ? {guide:lapGuide.id} : undefined),
          exploring: sentExploration,
          liveCalendar: !sentExploration || explorationTime.value==='live' && explorationSeason.value==='live',
          exploreSpawn: sentExploration ? exploreSpawn : null,
          survivalCommand: pendingSurvival,
          survivalLayout: survivalWorld?.layout,
          ...(survivalWorld ? { survivalMove: {
            x:survivalInput.x, y:survivalInput.y, soundYaw:camera.yaw,
            pace, run: pace === 'sprint', brake: action('brake'), angle: pedestrian.angle,
            manualGear: manualGearCount() ? requestedGear : undefined,
          } } : {}),
          nitroActive: canDrive() && nitroActive,
          raceCommand: battleUI.state ? null : races.pendingCommand(),
          ...(playerMode === 'transport' ? { transport: actor.type, transportId: actor.id, altitude: actor.altitude } : {}),
        }) });
        if (!sendResponse.ok) throw new Error('offline');
        const data = await sendResponse.json();
        lastPacketAt = performance.now();
        if (sentExploration !== exploring) return;
        if (exploring && !data.exploration) setExploration(false);
        worldClock.observe(data.worldTime, sent, performance.now());
        weather.accept(data.weather);
        if (survey && data.survey) acceptSurvey(data.survey,lastPacketAt);
        const previousExcursion=excursion;
        excursion=data.excursion || {};
        const match=streetGame();
        acceptGuide(match);
        if(!match?.end) lapResult='';
        if(match?.end && !previousExcursion.game?.end){
          if(match.kind==='lap' && Number.isFinite(match.time)){
            const key='hm-lap-'+match.course;
            const best=Number(readPreference(key)) || Infinity;
            if(match.time<best) storePreference(key,String(match.time));
            lapResult=match.end+(best===Infinity?' · первый круг':match.time<best?' · личный рекорд!':' · лучшее '+trialTime(best));
          }
          if(match.result){
            const key='street-best-'+match.kind;
            if(match.result>Number(readPreference(key)||0)) storePreference(key,String(match.result));
          }
          showActivityNotice(match.end+(match.result?' · '+match.result+' очков':''));
        }
        if(excursionCommand?.action==='lights' && excursion.ack===excursionCommand.id && !excursion.lights?.joined)
          showActivityNotice('Нужны связанные улицы поблизости. Попробуйте ближе к центру.');
        const lights=holidayLights();
        if(lights?.joined && lights.total===lights.points.length && previousExcursion.lights?.total!==lights.total)
          showActivityNotice('★ Район сияет! Все огни зажжены.');
        if(excursion.ack===excursionCommand?.id || !data.excursion) excursionCommand=null;
        if(excursion.invitation && excursion.invitation.until!==previousExcursion.invitation?.until)
          showActivityNotice(excursion.invitation.from+' приглашает на прогулку · карта → Местные маршруты');
        if(excursion.run && excursion.run.next!==previousExcursion.run?.next){
          const tour=tourOf(excursion.run.tour);
          if (tour && Number.isFinite(excursion.run.elapsed)) {
            const key = 'hm-trial-' + tour.id;
            const best = Number(readPreference(key)) || Infinity;
            if (excursion.run.elapsed < best) storePreference(key, String(excursion.run.elapsed));
            showActivityNotice(`Финиш · ${trialTime(excursion.run.elapsed)}${excursion.run.elapsed < best ? ' · личный рекорд' : ''}`);
          } else if (tour) showActivityNotice('Следующая контрольная точка отмечена на карте');
        }
        paintNearby();
        const battle = data.survival?.battle || data.battle;
        const climate=battle && battle.phase!=='lobby' ? battle.climate : null;
        if(climate?.weather!==matchClimate?.weather || climate?.time!==matchClimate?.time || climate?.season!==matchClimate?.season){
          matchClimate=climate;
          refreshExplorationClimate();
        }
        const wasBattle = Boolean(battleUI.state);
        const battlePacket = Boolean(battle || wasBattle || pendingSurvival?.action?.startsWith('battle-'));
        receiveSurvival(data.survival, pendingSurvival, data.survivalError, battlePacket);
        if (battlePacket || data.battleError) {
          battleUI.receive(battle, data.battleError, pendingSurvival?.action, data.survival?.mapFocus, battle?.spectator);
          if (!data.survival && (battle || wasBattle)) {
            byId('gameModeLabel').textContent = battle ? 'Королевская битва · лобби' : 'Свободная поездка';
          }
          if (wasBattle !== Boolean(battle)) {
            byId('raceButton').hidden = Boolean(battle) || exploring;
            survivalButton.hidden = Boolean(battle) || exploring;
            explorationButton.hidden = Boolean(battle);
            if (battle && !data.survival) {
              multiplayerPlayers.clear();
              networkTraffic = [];
              clearStreetLife();
              worldActors.setFleet([]);
            }
          }
        }
        if (data.survival || battle) {
          farPlayers=[]; farVehicles=[]; lastRosterAt=-Infinity;
          panel.classList.toggle('is-online', true);
          panel.classList.remove('is-offline');
          const status = battle ? `${battle.practice ? 'Тренировка' : 'Королевская битва'} · ${battle.arena || 'лобби'}` :
            `Группа выживания · ${data.survival.crew}`;
          if (label.textContent !== status) label.textContent = status;
          return;
        }
        streetCombat = exploring ? null : data.combat;
        if (data.combatSupplies?.points && Number.isFinite(data.combatSupplies.radius)) ammoSupplyMap = data.combatSupplies;
        if (sentCombat && streetCombat?.ack?.id === sentCombat.id && combatCommand === sentCombat) {
          combatCommand = null;
          if (streetCombat.ack.message) showActivityNotice(streetCombat.ack.message);
        }
        if (data.farPlayers) {
          farPlayers = data.farPlayers;
          farVehicles = (data.vehicles || []).filter(v => distance(v.x,v.y,actor.x,actor.y)>1600);
          lastRosterAt = sent;
          rosterMode = exploring;
        }
        if (!data.farPlayers && data.vehicles && rosterMode===exploring) {
          const near = new Set(data.vehicles.map(v=>v.id));
          data.vehicles.push(...farVehicles.filter(v=>!near.has(v.id) && distance(v.x,v.y,actor.x,actor.y)>1600));
        }
        const nearbyIds = new Set(data.players.map(p => p.id));
        data.players.push(...farPlayers.filter(p => !nearbyIds.has(p.id)));
        const receivedPlayers = new Set();
        for (const player of data.players || []) {
          if (!Number.isFinite(player.x) || !Number.isFinite(player.y) || !Number.isFinite(player.angle)) continue;
          if (player.id === multiplayerId) {
            if (player.bodyCorrection && player.bodyCorrection !== bodyAck) {
              if (playerMode === 'foot' && sentPose.mode === 'foot' && sentPose.epoch === motionEpoch) {
                Object.assign(pedestrian, { x: player.x, y: player.y });
              }
              bodyAck = player.bodyCorrection;
            }
            if (player.health === 0 && playerHealth > 0) deathTimer = 3.05;
            else if (player.health > 0) {
              if (playerHealth === 0 && playerMode === 'foot') {
                playerMode = 'car';
                Object.assign(pedestrian, { x: car.x, y: car.y, angle: car.angle });
              }
              deathTimer = 0;
            }
            playerHealth = clamp(Number(player.health) || 0, 0, 3);
            playerScore = Math.max(0, Number(player.score) || 0);
            continue;
          }
          if (player.marker) { multiplayerPlayers.set(player.id, player); receivedPlayers.add(player.id); continue; }
          const previous = multiplayerPlayers.get(player.id);
          player.track = previous?.track || window.MotionTrack.create();
          player.playback = previous?.playback || window.MotionTrack.presentationClock(380);
          player.drawPose = previous?.drawPose || { x: player.x, y: player.y, angle: player.angle, altitude: player.altitude };
          const poseTime = player.poseTime ?? data.worldTime;
          player.playback.observe(poseTime);
          player.track.add(poseTime, player, `${player.mode}:${player.vehicleId || ''}`);
          multiplayerPlayers.set(player.id, player);
          receivedPlayers.add(player.id);
        }
        for (const id of multiplayerPlayers.keys()) if (!receivedPlayers.has(id)) multiplayerPlayers.delete(id);
        for (const shot of data.shots || []) {
          if (typeof shot.id !== 'string' || seenShots.has(shot.id) || !Number.isFinite(shot.x) || !Number.isFinite(shot.y) || !Number.isFinite(shot.angle)) continue;
          if (seenShots.size > 500) seenShots.delete(seenShots.values().next().value);
          seenShots.add(shot.id);
          const gap = distance(actor.x, actor.y, shot.x, shot.y);
          if (gap > 130) continue;
          if (shot.weapon && shot.length > 0) {
            const localBlock = shotBlockDistance(shot.x, shot.y, shot.angle, shot.length);
            visibleShots.push({ ...shot, length: localBlock ?? shot.length, life: 0.16 });
          }
          const hearing = shot.melee ? 18 : 62;
          if (shot.sound && !muted && !document.hidden && gap < hearing) audio?.play(shot.sound, 0.85 * (1 - gap / hearing) ** 2, 0.87*window.GameAudio.screenPan(shot.x-actor.x,shot.y-actor.y,camera.yaw,gap));
        }
        receiveFleet(data);
        const correction = data.vehicleCorrection;
        if (correction?.vehicleId && sentPose.epoch === motionEpoch && sentPose.mode === playerMode &&
            correction.vehicleId === (sharedVehicleId || ownedVehicle?.id)) {
          const moving = playerMode === 'car' ? car : playerMode === 'transport' ? worldActors.active : null;
          if (moving && Number.isFinite(correction.speed)) {
            const { x, y, angle, speed, drift } = window.DrivePhysics.rebaseCorrection(sentPose, moving, correction);
            Object.assign(moving, { x, y, angle, speed, drift });
          }
        }
        if (!exploring) receiveStreetLife(data);
        if (exploreSpawn && data.exploreAck?.id === exploreSpawn.id) {
          exploreSpawn = null;
          const vehicle = fleetById.get(data.exploreAck.vehicleId);
          if (vehicle) {
            clearSharedVehicle();
            worldActors.travel();
            mountSharedVehicle(vehicle);
            explorationPanel.hidden = true;
            explorationButton.setAttribute('aria-expanded', 'false');
            showActivityNotice('Транспорт готов.');
          } else showActivityNotice('Не удалось выдать транспорт. Освободите пассажирские места или выберите точку на суше.');
        }
        races.sync(data.race, data.players, multiplayerId);
        panel.classList.toggle('is-online', true);
        panel.classList.remove('is-offline');
        const status = exploring ? `Исследование · игроков: ${multiplayerPlayers.size + 1}` :
          multiplayerPlayers.size ? `В сети: ${multiplayerPlayers.size + 1} игрока` : 'В сети · вы один';
        if (label.textContent !== status) label.textContent = status;
        if (mapOpen && lastPacketAt - lastNetworkMapDraw > (compactTouch ? 220 : 100)) {
          lastNetworkMapDraw = lastPacketAt;
          redrawOverview();
        }
      } catch {
        if (performance.now() - lastPacketAt < 700) return;
        multiplayerPlayers.clear();
        if (/^(play|open|join)-/.test(excursionCommand?.action)) {
          excursionCommand=null;
          showActivityNotice('Нет связи с сервером. Повторите запуск из меню.');
        }
        if (vehicleCommand && performance.now() - vehicleCommand.started > 5500) {
          vehicleCommand = null;
          showActivityNotice('Сервер не ответил. Повторите действие после подключения.');
        }
        panel.classList.remove('is-online');
        panel.classList.add('is-offline');
        label.textContent = 'Сервер мультиплеера недоступен';
      }
    };
    async function poll() {
      const started = performance.now();
      await sync();
      if (!stopped) multiplayerTimer = window.setTimeout(poll, Math.max(4, 33 - (performance.now() - started)));
    }
    poll();
    window.addEventListener('pagehide', () => { stopped = true; window.clearTimeout(multiplayerTimer); }, { once: true });
  }

  let audioUnavailable = false;
  function prepareAudio() {
    if (audio || muted || audioUnavailable) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (Audio) {
      try {
        audio = window.GameAudio.create(new Audio());
        return;
      } catch {
        // The browser may have no usable audio device.
      }
    }
    audioUnavailable = true;
  }

  function unlockAudio() {
    if (muted) return;
    prepareAudio();
    if (audio?.context.state === 'suspended') audio.context.resume().catch(() => {});
  }

  function toggleSound() {
    muted = !muted;
    storePreference('hm-drive-muted', muted ? 'on' : 'off');
    if (!muted) audioUnavailable = false;
    unlockAudio();
    if (muted) audio?.silence();
    showSoundState();
  }

  function showSoundState() {
    soundButton.setAttribute('aria-pressed', String(!muted));
    soundButton.setAttribute('aria-label', muted ? 'Включить звук' : 'Выключить звук');
    soundButton.textContent = muted ? 'Звук выключен' : 'Звук включён';
  }

  let soundscape=null,listenAgain=0;
  function ambientScene(actor,now) {
    if(!soundscape || now>=listenAgain || distance(actor.x,actor.y,soundscape.x,soundscape.y)*metersPerUnit>10){
      listenAgain=now+550;
      soundscape=window.GameAudio.surroundings(actor.x,actor.y,metersPerUnit,
        (x,y)=>waterAt(x,y) && !frozenWaterAt(x,y),(x,y)=>worldCoverClassAt(x,y)===10);
    }
    soundscape.pan=.62*window.GameAudio.screenPan(soundscape.dx,soundscape.dy,camera.yaw);
    return soundscape;
  }

  function footSurface(x,y){
    return window.GameAudio.surface(surfaceAt(x,y),groundWeather.at(x,y),false);
  }
  function streetFootsteps(listener,self,type){
    const room=self?.inside && survivalWorld.buildings.find(b=>b.id===self.inside);
    // Inside a building the server uses local, rotated coordinates.
    const origin=room?survivorMotion.get(self.id):listener;
    if(!origin)return;
    footsteps.begin(origin,metersPerUnit,camera.yaw+(room?window.RoomGeometry.rotation(room):0),lastFrame);
    if(self){
      for(const group of [survivalWorld.team,survivalWorld.zombies]){
        for(const actor of group){
          if(actor.id===self.id || actor.health===0 || actor.vehicle || actor.airborne ||
              actor.downed || (actor.inside||null)!==(self.inside||null))continue;
          const pose=survivorMotion.get(actor.id);
          if(pose)footsteps.observe(pose,actor.gait);
        }
      }
    }else{
      for(const p of multiplayerPlayers.values()){
        if(p.mode==='foot' && p.health>0 && !p.marker && p.drawPose)footsteps.observe(p.drawPose);
      }
      if(!exploring)for(const p of streetPedestrians.values()){
        if(p.health>0 && p.phase!=='down')footsteps.observe(p.draw,p.speed>2.45?'run':'walk');
      }
    }
    const cabin=type==='car'||type==='van'||type==='tractor';
    for(const beat of footsteps.beats){
      const behindWall=!room && !exploring && !self && !worldSight.contains(beat);
      const gain=beat.level*(cabin ? .27 : 1)*(behindWall ? .28 : 1);
      if(gain>.012)audio.footstep(room?'floor':footSurface(beat.x,beat.y),beat.fast,gain,beat.pan);
    }
  }
  function updateSound(elapsed, actor) {
    soundElapsed += elapsed;
    // Audio parameters already glide between updates. Keep their automation off the display refresh rate.
    if (soundElapsed < 1 / 30) return;
    const dt = soundElapsed;
    soundElapsed = 0;
    const self = survivalWorld?.self;
    const indoor = Boolean(self?.inside);
    const type = self ? self.vehicle && (actor.type || 'car') :
      playerMode === 'foot' || crossing ? null : playerMode === 'car' ? 'car' : actor.type || 'car';
    const speed = Math.hypot(actor.speed || 0, actor.drift || 0) * metersPerUnit;
    const model = type === 'car' ? (actor === car ? selectedCar : actor.model) : null;
    if (carModels[model] && !actor.engineOff) {
      const driving = !passenger && !self?.seat;
      const grade = actor.roadSlope == null ? groundGrade(actor.x, actor.y) : null;
      window.DrivePhysics.engineState(engineSound, carModels[model], {
        id: actor.id, speed: (actor.speed || 0) * metersPerUnit,
        manual: driving && manualGearCount() ? (self ? actor.gear ?? requestedGear : requestedGear) : null,
        rpm: actor.rpm, pedal: driving ? drivePedal() : 0, brake: driving && action('brake'),
        boost: driving && (self ? actor.nitro : nitroActive),
        slope: actor.roadSlope ?? (grade ? grade.x * Math.cos(actor.angle) + grade.y * Math.sin(actor.angle) : 0)
      }, dt);
    } else if (engineSound.model) engineSound = {};
    if (audio?.context.state !== 'running') return;
    const audible = !muted && !mapOpen && !settingsOpen && !gameMenu.open && !document.hidden && Number(audioVolume.value)>0;
    const walking=audible && !type && !crossing && !self?.airborne && !self?.downed && (self?.health??playerHealth)>0;
    const travel=walking && soundPosition?distance(actor.x,actor.y,soundPosition.x,soundPosition.y)*metersPerUnit:0;
    if(walking && travel<2 && dt<.24){
      soundWalking+=(travel/dt-soundWalking)*(1-Math.exp(-dt*12));
      soundPosition??={};soundPosition.x=actor.x;soundPosition.y=actor.y;
    }else{soundPosition=null;soundWalking=0;}
    const remote = audible && !indoor && window.GameAudio.nearbyMotor(actor, metersPerUnit,
      self ? null : multiplayerPlayers.values(), self ? survivalWorld.vehicles : networkTraffic || traffic.vehicles,
      lastMotor, self?.vehicle || passenger?.id || sharedVehicleId, self ? survivalPoses : null, self ? null : fleetById,camera.yaw);
    lastMotor = remote?.id;
    audio.update({ dt, type, speed, model, lateralSpeed:actor.tyreSlip??Math.abs(actor.drift || 0)*metersPerUnit, engineState: engineSound.model ? engineSound : null, engineOff: actor.engineOff, throttle: action('up'), footSpeed: (self?.health ?? playerHealth) === 0 ? 0 : soundWalking,
      gait: self?.gait === 'run' || !self && action('nitro') ? 'sprint' : self?.gait || 'walk', indoor,
      surface: indoor?'floor':footSurface(actor.x,actor.y),
      scene:audible && !indoor && !(actor.altitude>4) && Number(natureVolume.value)>0 ? ambientScene(actor,lastFrame) : null,
      vehicleLevel:Number(vehicleVolume.value)/100,natureLevel:Number(natureVolume.value)/100,softPeaks:softPeaks.checked,
      shotLevel:Number(byId('shotVolume').value)/100,
      rain: activeWeather().rainVisual || 0, rainLevel: Number(byId('rainVolume').value)/100,
      windSpeed: activeWeather().windSpeed || 0, windLevel: Number(windVolume.value) / 100, remote,
      volume: audible ? Number(audioVolume.value) / 100 : 0 });
    if(audible && !crossing && !(actor.altitude>3) && !self?.airborne && (self?.health??playerHealth)>0)
      streetFootsteps(actor,self,type);
  }

  const welcomeKey = compactTouch ? 'hm-touch-welcome' : 'hm-desktop-welcome';
  let welcomeUntil = readPreference(welcomeKey) ? -1 : 0;
  function welcomeHint(speed) {
    if (welcomeUntil < 0 || !byId('showHints').checked || gameMenu.open || settingsOpen || mapOpen ||
        playerMode !== 'car' || exploring || passenger || crossing || races.teleportLocked()) return '';
    const now = performance.now();
    if (speed > 2 || (welcomeUntil && now > welcomeUntil)) {
      welcomeUntil = -1;
      storePreference(welcomeKey, 'seen');
      return '';
    }
    if (!welcomeUntil) welcomeUntil = now + 14000;
    return compactTouch ? 'Слева руль, справа газ. Дополнительные действия — «Ещё».' :
      'WASD или стрелки — ехать · E — выйти · Esc — меню';
  }

  function updateHud() {
    const { topSpeedKph } = carModels[selectedCar];
    const actor = activeActor();
    const lightButton = byId('lightToggle'), engineButton = byId('engineToggle');
    const vehicleControls = driverControls();
    const footLight = playerMode === 'foot' && (survivalWorld?.self.health ?? playerHealth) > 0 &&
      !survivalWorld?.self.airborne && !survivalWorld?.self.vehicle;
    lightButton.hidden = !vehicleControls && !footLight;
    engineButton.hidden = !vehicleControls;
    const lightLabel = vehicleControls ? 'Фары' : 'Фонарик';
    lightButton.dataset.label = lightLabel;
    lightButton.title = lightLabel + ' (L)';
    lightButton.setAttribute('aria-label', lightLabel);
    lightButton.setAttribute('aria-pressed', String(vehicleControls ? !vehicleControls.headlightsOff :
      survivalWorld ? survivalWorld.self.flashlightOn : flashlightOn));
    engineButton.title = 'Двигатель (K)';
    engineButton.setAttribute('aria-label', 'Двигатель');
    engineButton.setAttribute('aria-pressed', String(Boolean(vehicleControls && !vehicleControls.engineOff)));
    const regionName = locations.locate(actor.x, actor.y)?.name || locations.primary.name;
    if (hudRegion.textContent !== regionName) hudRegion.textContent = regionName;
    gameRoot.classList.toggle('is-on-foot', survivalWorld ? !survivalWorld.self.vehicle : playerMode === 'foot');
    const ordinary = !exploring && !survivalWorld && !battleUI.state;
    const suppliesAvailable = ordinary && ammoSupplyMap?.points.length > 0;
    findAmmoButton.hidden = ammoMapLegend.hidden = !suppliesAvailable;
    const intent = streetInteraction();
    const nearAmmo = intent?.kind==='ammo';
    const wantedLevel = ordinary ? wanted?.level || 0 : 0;
    const wantedLabel = ordinary && wanted ? `${wantedLevel ? `Розыск ${wantedLevel}/5 · ` : ''}${wantedLabels[wanted.stage]}` : '';
    const personalCall = ordinary && wanted?.call ? policeCalls.find((call) => call.id === wanted.call) : null;
    localPoliceCall = !ordinary ? null : personalCall || policeCalls.reduce((best, call) => {
      const away = distance(call.x, call.y, actor.x, actor.y);
      return away <= 3000 && (!best || away < distance(best.x, best.y, actor.x, actor.y)) ? call : best;
    }, null);
    policeStatus.hidden = !localPoliceCall;
    policeStatus.classList.toggle('is-wanted', wantedLevel > 0);
    if (localPoliceCall) {
      const glyph = wantedLevel ? '★' : '●';
      if (policeStatus.textContent !== glyph) policeStatus.textContent = glyph;
      const start = localPoliceCall.origin;
      const originStreet = start && closestStreet(start.x, start.y)?.name;
      const origin = localPoliceCall.station ? ` · Выезд: ${localPoliceCall.station}${originStreet ? `, ${originStreet}` : ''}` : '';
      const label = `${personalCall ? wantedLabel : policeLabels[localPoliceCall.status]} · ${localPoliceCall.area}${origin}`;
      policeStatus.title = label;
      policeStatus.setAttribute('aria-label', label + ' · показать на карте');
      const signature = localPoliceCall.id + ':' + localPoliceCall.status;
      if (signature !== lastPoliceStatus) {
        lastPoliceStatus = signature;
        if (!wantedLabel) showActivityNotice(label);
      }
    } else lastPoliceStatus = '';
    const drivingSurvival = Boolean(survivalWorld?.self.vehicle);
    const mounted = playerMode === 'transport';
    const flying = mounted && (actor.type === 'plane' || actor.type === 'helicopter');
    const speed = Math.round(Math.hypot(actor.speed || 0, actor.drift || 0) * metersPerUnit * 3.6);
    const currentGear = engineSound.model === carModels[selectedCar] ? engineSound.gear : 0;
    const gear = currentGear < 0 ? 'R' : currentGear || 'N';
    const manualCount = manualGearCount();
    const actualGear = survivalWorld ? actor.gear ?? requestedGear : Math.min(requestedGear, manualCount);
    const gearText = actualGear === -1 ? 'R' : actualGear === 0 ? 'N' : String(actualGear);
    gearControls.hidden = !manualCount;
    speedValue.textContent = String(speed);
    const utility = mounted && window.WorldActors.types[actor.type]?.axle;
    gearValue.textContent = manualCount ? gearText : drivingSurvival ? (survivalWorld.self.seat > 0 ? '—' : actor.reverse ? 'R' : speed > 1 ? 'D' : 'N') :
      passenger ? '—' : flying ? `${Math.round(actor.altitude || 0)} м` :
      utility ? (actor.speed < -0.25 ? 'R' : actor.speed > 0.25 ? 'D' : 'N') : mounted ? '—' : gear;
    gearValue.setAttribute('aria-label', flying ? 'Высота' : 'Передача');
    byId('gearLabel').textContent = flying ? 'Высота' : passenger || mounted && !utility ? '' : 'Передача';
    speedDial.style.setProperty('--speed-progress', `${clamp(speed / topSpeedKph, 0, 1) * 100}%`);
    const surfaceNames = { asphalt: 'асфальт', stone: 'брусчатка', gravel: 'гравий', dirt: 'грунт', grass: 'трава', sand: 'песок',
      mud: 'грязь', lakeIce: 'лёд водоёма' };
    const surfaces = [...new Set(car.contact)].map((surface) => surfaceNames[surface]);
    const elevation = groundHeight(actor.x, actor.y);
    const currentSurface = playerMode === 'car' ? surfaces.join(' / ') : utility ? surfaceNames[surfaceAt(actor.x, actor.y)] : '';
    const snow = actor.altitude > 2 ? 0 : groundWeather.snowHeightAt(actor.x, actor.y);
    const slope = elevation !== null && (playerMode === 'car' || drivingSurvival || utility) && groundGrade(actor.x, actor.y);
    const tilt = slope && window.EnvironmentView.vehicleTilt(slope, actor.angle);
    const grade = tilt && Math.round(Math.tan(tilt.pitch) * 100);
    const bank = tilt && Math.round(tilt.roll * 180 / Math.PI);
    const form = actor.altitude > 2 ? null : window.EnvironmentView.landform(groundHeight, actor.x, actor.y, metersPerUnit);
    const profiles = form ? [form.eastProfile, form.northProfile] : [0, 0];
    const terrainLabel = Math.min(...profiles) < -5 && Math.max(...profiles) < 2 ? 'низина' :
      Math.max(...profiles) > 5 && Math.min(...profiles) > -2 ? 'гребень' :
      Math.abs(form?.shade || 0) > 0.045 || Math.abs(grade) >= 5 || Math.abs(bank) >= 3 ? 'склон' : '';
    byId('surfaceStatus').textContent = [currentSurface, elevation === null ? '' : `${Math.round(elevation + (actor.altitude || 0))} м над ур. моря`,
      terrainLabel,
      Math.abs(grade) >= 2 ? `${grade > 0 ? 'подъём' : 'спуск'} ${Math.abs(grade)}%` : '',
      Math.abs(bank) >= 2 ? `крен ${Math.abs(bank)}° ${bank > 0 ? 'влево' : 'вправо'}` : '',
      snow >= 0.04 ? `${snow >= 0.35 ? 'сугроб' : 'снег'} ≈${Math.round(snow * 100)} см` : '']
      .filter(Boolean).join(' · ');
    driftStatus.hidden = !driftToggle.checked || playerMode !== 'car';
    if (!driftStatus.hidden) driftStatus.textContent = `Дрифт · ${Math.floor(driftChain)} · рекорд ${driftBest}`;
    nitroFill.style.width = `${nitroCharge}%`;
    nitroPercent.textContent = `${Math.round(nitroCharge)}%`;
    nitroReadout.classList.toggle('is-active', nitroActive);
    nitroReadout.classList.toggle('is-empty', nitroCharge < 1);
    document.querySelector('.car-name').textContent = drivingSurvival ?
      `${actor.type === 'van' ? 'Фургон' : carModels[actor.model]?.name || 'Автомобиль'}${survivalWorld.self.seat ? ' · пассажир' : ''}` :
      passenger ? `${passenger.name} · пассажир` :
      mounted ? actor.name : playerMode === 'foot' ? 'Пешком' : carModels[selectedCar].name;
    nitroReadout.hidden = playerMode !== 'car' || Boolean(crossing);
    canvas.classList.toggle('is-foot-mode', playerMode === 'foot' && !drivingSurvival);
    const touchNitro = byId('touchNitro');
    byId('touchDrivePedals').hidden = !(playerMode === 'car' || mounted || drivingSurvival) || Boolean(passenger || crossing ||
      drivingSurvival && survivalWorld.self.seat !== 0);
    byId('touchFire').hidden = playerMode !== 'foot' || exploring || drivingSurvival || Boolean(survivalWorld?.self.airborne);
    if(byId('touchFire').hidden) releaseAim();
    const actorType = mounted ? window.WorldActors.types[actor.type] : null;
    touchNitro.disabled = Boolean(actorType?.paving || actorType?.water && !actorType.water.boost);
    const touchBoost = { helicopter: 'Взлёт', plane: 'Тяга' };
    const boostLabel = mounted ? touchBoost[actor.type] || 'Быстрее' : playerMode === 'foot' ? 'Бег' : 'N₂O';
    touchNitro.textContent = boostLabel;
    touchNitro.setAttribute('aria-label', boostLabel === 'N₂O' ? 'Закись азота' : boostLabel);
    const shuttle = passenger?.target?.service;
    const gun = streetCombat?.weapon;
    const armed = ordinary && gun ? ` · ${survivalItems[gun]?.label || 'Кулаки'}${streetCombat.reloading ? ' · перезарядка' :
      Number.isFinite(streetCombat.rounds) ? ` ${streetCombat.rounds}/${streetCombat.ammo}` : ''}` : '';
    const ammoHint = nearAmmo ? (compactTouch ? ' · нажмите «Патроны»' : ' · E — пополнить патроны') : suppliesAvailable && streetCombat?.rounds === 0 && streetCombat.ammo === 0
      ? ' · Меню → Найти патроны' : '';
    const hint = passenger ? shuttle ? `Шаттл · ${shuttle.atStop ? shuttle.atStop + (compactTouch ? ' · Выйти' : ' · E выйти') : 'следующая — ' + shuttle.next}` :
      `Пассажир · место ${passenger.seat} · ${compactTouch ? 'Ещё → Места' : 'Q места · E выйти'}` : mounted
      ? `${actor.controls} · E — выйти`
      : playerMode === 'foot' ? `Пешком · ♥ ${Math.ceil(playerHealth)}${armed}${ammoHint}` : '';
    const leaders = [...multiplayerPlayers.values()].filter((player) => player.score > 0);
    const score = exploring || !playerScore && !leaders.length ? '' : `Счёт: вы ${playerScore}${leaders
      .sort((a, b) => b.score - a.score).slice(0, 3).map((player, index) => ` · ${player.name || races.playerName(player.id)} ${player.score}`).join('')}`;
    const survivalHint = drivingSurvival ? (compactTouch ? 'Ещё → Места' : 'Q — места в машине') :
      survivalWorld ? equippedWeapon(survivalWorld.self) : '';
    const routes = byId('nearbyActivities');
    const label = festival && !survivalWorld && !battleUI.state ? '✧ '+festival.label+' · Игры и маршруты' : 'Игры и маршруты';
    if (routes.textContent!==label) routes.textContent=label;
    const life=transportServices?.life;
    const activity=life?.notice || (life?.goal && life.goal.name+' · '+Math.round(distance(actor.x,actor.y,life.goal.x,life.goal.y))+' м');
    const round=streetGame();
    const roundHint=round?.guide && round.hint ? round.hint.replace(/\d+ м$/,lapGuide?.ahead ?
      lapGuide.meters+' м по дороге' : '$& по прямой') : round?.hint;
    const nextHint = survivalWorld ? `${performance.now() < activityNoticeUntil ? activityNotice + ' · ' : ''}${survivalGoal()} · ♥ ${Number(survivalWorld.self.health.toFixed(1))} · ${survivalHint}` :
      battleUI.state ? battleUI.summary() :
      [wantedLabel, lapResult || round?.end || roundHint || (performance.now() < activityNoticeUntil ? activityNotice : activity || lightHint(actor) || (!wantedLabel && welcomeHint(speed))), hint, score].filter(Boolean).join(' · ');
    if (activityHint.textContent !== nextHint) activityHint.textContent = nextHint;
    const vehicleToggle = byId('vehicleToggle');
    const drop = survivalWorld?.self.airborne;
    const walking = playerMode === 'foot' && !drivingSurvival && !passenger;
    const shortLabel = drop === 'plane' ? 'Прыжок' : drop === 'fall' ? 'Купол' : nearAmmo ? 'Патроны' :
      !walking ? 'Выйти' : intent?.kind==='personal' ? 'Сесть' :
      intent?.site?.npcDriver ? 'Перехватить' : 'Действие';
    const interactionLabel = drop === 'plane' ? 'Выпрыгнуть' : drop === 'fall' ? 'Раскрыть парашют' :
      nearAmmo ? 'Пополнить запас патронов' : intent?.kind==='personal' ? 'Сесть в свою машину' :
      walking ? 'Взаимодействовать' : 'Выйти из транспорта';
    const interact = byId('touchInteract');
    if (interact.textContent !== shortLabel) interact.textContent = shortLabel;
    vehicleToggle.setAttribute('aria-label', interactionLabel);
    vehicleToggle.title = `${interactionLabel} (E)`;
    worldActors.updateProximity(intent?.kind==='site' ? pedestrian : null, intent?.site);
    if (survivalWorld && playerMode === 'foot' && !drivingSurvival && survivalMenu.hidden && inventoryPanel.hidden && !mapOpen && !settingsOpen) {
      if (aimPointer) aimPedestrianAt(aimPointer.x, aimPointer.y);
      if (action('fire')) fireWeapon();
    }
    byId('survivalLobby').hidden = Boolean(survivalWorld);
    byId('survivalLeave').hidden = !survivalWorld;
    updateSurvivalPace();
    const base=survivalWorld;
    byId('survivalCare').hidden=!base || !!base.battle || !base.self.health;
    byId('shelterTools').hidden=!base || !base.self.health || !!base.battle || !(base.nearGenerator || base.power);
    if(base && !base.battle && !inventoryPanel.hidden){
      const self=base.self;

      const title=byId('fieldLocation');
      const detail=byId('fieldSupplies');
      const place=base.atShelter?'Убежище · '+(base.secured?'дверь закрыта':'вход открыт')+' · защита '+base.strength+'/6':
        base.houseType || (base.nearGenerator?'Вход в убежище':'В пути');
      if(title.textContent!==place) title.textContent=place;
      if(!self.work && !self.workNote && base.shelter && !base.generator){
        const bag=self.inventory;
        const line='При себе · '+(bag.genset?'генератор':'нет генератора')+' · металл '+Math.min(2,bag.scrap||0)+
          '/2 · '+(self.equipment.hammer?.condition?'молоток есть':'нет молотка')+' · '+(bag.fuel?'канистра есть':'нет топлива');
        if(detail.textContent!==line) detail.textContent=line;
        detail.hidden=false;
      }else detail.hidden=true;
      const note=byId('fieldAdvice');
      const workshop=base.houseType==='Хозяйственное здание';
      const advice=self.work ? self.work.label+' · '+(self.work.left/1000).toFixed(1)+' с. Движение или удар прервут действие.' :
        self.workNote || self.carrying && 'Положите раненого в укрытии. На помощь с аптечкой уйдёт 4,3 с.' ||
        self.casualty && !self.inventory.kits && 'Нет аптечки. Вынесите напарника из опасной зоны. Аптечки бывают в шкафах домов и медпунктах.' ||
        self.patient && 'Бинт снимает рану. Чтобы поднять упавшего, нужна аптечка. Встаньте рядом и попросите прикрыть вас.' ||
        base.atShelter && !base.secured && 'Дверь открыта. Закройте её изнутри у порога.' ||
        base.atShelter && !base.strength && 'Одна доска укрепит закрытую дверь. С молотком защита прочнее. Удары услышат заражённые.' ||
        base.power && 'Есть свет и связь. Шум у двери привлекает заражённых.' ||
        !base.generator && workshop && 'Осмотрите верстак, стеллаж и ящик. Если рюкзак полон, запишите находку на карте прямо из контейнера.' ||
        !base.shelter && 'Осмотрите дом. Выберите убежище, закройте дверь и укрепите её изнутри.' ||
        !base.generator && 'В хозяйственном здании ищите генератор на стеллаже, молоток и два куска металлолома на верстаке. Установка снаружи у двери. Генератор весит 6,8 кг, канистру лучше нести отдельно.' ||
        base.reserve && 'Бак заправлен. Запуск снаружи у входа в убежище.' ||
        'Найдите канистру в хозяйственном здании. Заправка снаружи у входа.';
      if(note.textContent!==advice) note.textContent=advice;
      byId('stopWork').hidden=!self.work;
      byId('braceDoor').disabled=!self.inventory.boards || !base.secured && !!base.atShelter;
      const healing=byId('careFriend');
      const companion=base.team.find(p=>p.id===self.patient);
      const treatment=companion && (companion.health<=0?'Поднять · аптечка':self.inventory.bandage?'Перевязать · бинт':'Лечить · аптечка');
      if(treatment && healing.textContent!==treatment) healing.textContent=treatment;
      byId('careFriend').hidden=!self.patient || !!self.work || !!self.carrying;
      const rescue=byId('carryFriend');
      rescue.hidden=!(self.casualty || self.carrying) || !!self.work;
      const caption=self.carrying?'Положить напарника на землю':'Вынести раненого';
      if(rescue.textContent!==caption) rescue.textContent=caption;
      byId('braceDoor').hidden=!self.byDoor || !!self.work;
      byId('packGenerator').hidden=!base.nearGenerator || !base.generator || !!base.power || !!base.reserve;
    }
    if(base && !base.battle && !inventoryPanel.hidden){
      const gen=byId('generatorButton');
      gen.hidden=!base.nearGenerator;
      gen.disabled=!!base.self.work;
      gen.dataset.action=!base.generator?'install':base.power?'stop':base.reserve?'start':'fill';
      const label=base.power?'Заглушить · '+base.power+' с':base.reserve?'Запуск · запас '+base.reserve+' с':base.generator?'Залить 1 канистру':'Установить генератор · 8,5 с';
      if(gen.textContent!==label) gen.textContent=label;
      byId('radioHelp').hidden=byId('radioDanger').hidden=!base.power;
    }
    byId('markShelter').hidden = !base?.self.inside || !base.self.health || !!base.battle || base.atShelter;
    const nearbyWindow = survivalWorld?.self.health && survivalWorld.nearbyWindow;
    windowButton.hidden = !nearbyWindow;
    if (nearbyWindow) {
      const label = survivalWorld.openWindows.includes(nearbyWindow) ? 'Закрыть ставни' : 'Открыть ставни';
      if (windowButton.textContent !== label) windowButton.textContent = label;
      windowButton.title = 'Закрытые ставни блокируют обзор через окно и приглушают звуки из дома.';
    }
    updateInventory();
    if (survivalWorld && !survivalMenu.hidden) {
      const { code, level } = survivalWorld;
      const visibility = code === 'public' ? 'Общая сессия' : `Код группы ${code}`;
      survivalStatus.textContent = `${scenarios.difficulty[level].label} · ${visibility} · ${survivalGoal()}`;
    }
    updateSeatMenu();
    updateServices();
    const road = roadUnder(actor.x, actor.y);
    const street = crossing ? 'Паром · Волга' : closestStreet(actor.x, actor.y)?.name || road?.ref || closestPlace(actor.x, actor.y)?.name || 'Поволжье';
    if (street !== lastStreet) {
      lastStreet = street;
      locationValue.textContent = street;
    }
    updateFerryPrompt();
    byId('resetButton').disabled = Boolean(battleUI.state) || races.teleportLocked();
    const rescueButton = byId('rescueButton');
    rescueButton.disabled = Boolean(battleUI.state) || races.teleportLocked();
    const skiRecovery = mounted && actor.type === 'skis';
    const recovery = skiRecovery ? 'skis' : 'road';
    if (rescueButton.dataset.recovery !== recovery) {
      const label = skiRecovery ? 'Восстановить управление лыжами' : 'Воскреситься на ближайшей дороге';
      rescueButton.dataset.recovery = recovery;
      rescueButton.dataset.label = skiRecovery ? 'Лыжи' : 'На дорогу';
      rescueButton.setAttribute('aria-label', label);
      rescueButton.title = `${label} (T)`;
    }
  }

  function closestPlace(x, y, best=1350) {
    let nearest = null;
    for (const place of settlements) {
      const away = distance(x, y, place.x, place.y);
      if (away >= best) continue;
      best = away;
      nearest = place;
    }
    return nearest;
  }

  // GPU mode reads the same indexed geography as physics. It never requests a
  // second simulation or expands the server's field of interest.
  const perspective=window.Perspective;
  const streetMotion=perspective.poseTrack();
  let renderScale=perspective.resolutionControl();
  const gpuToggle=byId('gpuCamera'), viewButton=byId('viewButton'), viewNotice=byId('viewNotice');
  const viewKey='hm-view-3d';
  let resumeView=false,noticeUntil=0;
  function viewMessage(message) {
    viewNotice.textContent=message;
    viewNotice.hidden=false;
    noticeUntil=performance.now()+4300;
    showActivityNotice(message);
  }
  let gpuWanted=false,gpuVisible=false,eyeDistance=0,previousBackground=null;
  let previousYaw=0,eyeTarget=0,streetDistance=0,shoulder=0;
  let previousFollow=false,photoKey='',gpuHeightFactor=1;
  const photoIds=new WeakMap();
  let photoSerial=0;
  const gpuTerrain=(x,y)=>(groundHeight(x,y)??0)*gpuHeightFactor/metersPerUnit;
  const gpu=window.GpuWorld.create(canvas,{
    mobile:compactTouch,height:gpuTerrain,tile:gpuTile,
    get detail(){return graphics===graphicsProfiles.detail;},
    failure(){
      if(!gpuWanted)return;
      setGpu(false);
      viewMessage('WebGL 2 недоступен. Восстановлен вид сверху.');
    }
  });
  function gpuSupported(){
    return !survivalWorld && !battleUI.state && !crossing &&
      !races.teleportLocked() && !inStreetEvent() &&
      (playerMode==='car'||playerMode==='foot');
  }
  function gpuAllowed(){return gpuWanted && canOrbit() && gpuSupported();}
  function gpuControls(){
    tiltInput.max=canOrbit()?(gpuWanted?'85':'60'):'35';
    tiltInput.disabled=!gpuWanted && depthSelect.value==='flat';
    depthSelect.disabled=gpuWanted;
    gpuToggle.checked=gpuWanted;
    viewButton.textContent=gpuWanted?'2D':'3D';
    viewButton.dataset.view=gpuWanted?'3d':'2d';
    viewButton.title=gpuWanted?'Вид сверху (P)':'Вид от третьего лица (P)';
    viewButton.setAttribute('aria-label',gpuWanted?'Включить 2D':'Включить 3D');
    imageryModeInput.disabled=googleProfile && gpuWanted;
    setTilt(gpuWanted?(readPreference('hm-gpu-tilt')??78):readPreference('hm-camera-tilt'));
    updateNorthButton();
  }
  function setGpu(enable,remember=true) {
    if(enable===gpuWanted)return;
    if(enable && !gpuSupported()){
      gpuToggle.checked=false;
      viewMessage('3D доступно в свободной поездке и исследовании, пешком или за рулём машины.');
      return;
    }
    if(enable && !gpu.available()){
      gpuToggle.checked=false;
      storePreference(viewKey,'off');
      viewMessage('Для 3D нужен WebGL 2. Проверьте аппаратное ускорение браузера.');
      return;
    }
    viewNotice.hidden=true;
    if(remember){
      resumeView=false;
      storePreference(viewKey,enable?'on':'off');
    }
    finishTilt({});
    gpuWanted=enable;
    streetMotion.reset();
    if(enable){
      previousYaw=camera.yaw;
      previousFollow=followCamera.checked;
      followCamera.checked=true;
      if(!canOrbit()){
        previousBackground=imageryMode;
        googleOnly=false;
        imageryMode=imageryModeInput.value='vector';
        syncImagerySettings();
      }
      if(playerMode==='car')camera.yaw=flightMath.wrap(-Math.PI/2-activeActor().angle);
    }else{
      gpu.release();
      googleOnly=googleProfile;
      canvas.style.opacity='';
      gpuVisible=false;
      followCamera.checked=previousFollow;
      camera.yaw=previousYaw;
      if(previousBackground){
        imageryMode=imageryModeInput.value=previousBackground;
        previousBackground=null;
        syncImagerySettings();
      }
    }
    renderScale=perspective.resolutionControl();
    manualUntil=eyeDistance=eyeTarget=streetDistance=0;
    shoulder=0;
    camera.initialized=false;
    gpuControls();
    resetFrameStats();
  }
  viewButton.addEventListener('click',()=>{
    setGpu(!gpuWanted);
    canvas.focus();
  });
  gpuToggle.addEventListener('change',()=>setGpu(gpuToggle.checked));
  function* gpuTile(mesh,{x,y,size},frame,preview,coarse) {
    const box={left:x,top:y,right:x+size,bottom:y+size};
    const near=size===256;
    const pixels=preview?96:near&&!coarse?(frame.fast?512:1024):frame.fast?256:512;
    const image=document.createElement('canvas');
    image.width=image.height=pixels;
    const pen=image.getContext('2d',{alpha:near && !preview}),scale=pixels/size;
    pen.setTransform(scale,0,0,scale,-x*scale,-y*scale);
    pen.fillStyle=locations.locate(x+size/2,y+size/2)?.ground==='sand'?'#b5a078':terrainPatterns.ground;
    pen.fillRect(x,y,size,size);
    paintRaster(pen,landCover,x,y,x+size,y+size);
    if(preview) {
      for(const layer of frame.photos)paintRaster(pen,layer,x,y,x+size,y+size);
      return image;
    }
    const oldSeed=seed;
    seed=170581+Math.abs(tileKey(columnAt(x),rowAt(y)))*12227;
    try { paintLand(pen,x,y,size); } finally { seed=oldSeed; }
    // Only yield with the shared random sequence restored. All partially
    // drawn pixels belong to this tile until the upload is complete.
    yield;
    for(const layer of frame.photos)paintRaster(pen,layer,x,y,x+size,y+size);
    let mask=null;
    if(near){
      const cover=mesh.surfaceMask=document.createElement('canvas');
      cover.width=cover.height=frame.fast||coarse?128:256;
      mask=cover.getContext('2d',{alpha:false});
      const k=cover.width/size;
      mask.setTransform(k,0,0,k,-x*k,-y*k);
      mask.lineJoin=mask.lineCap='round';
      mask.fillStyle=mask.strokeStyle='#00f';
      for(const f of landIn(x,y,x+size,y+size)){
        if(f.layer==='water')mask.fill(drawPath(f),'evenodd');
        if(f.layer==='streams'){mask.lineWidth=f.width;mask.stroke(drawPath(f));}
      }
    }
    if(!frame.photos.length || satelliteOverlays.roads){
      const segments=lineworkIn(box);
      paintRoadTile(pen,{segments},mask);
      if(near && !mesh.surfaceOnly)mesh.roadMarkings(segments);
    }
    yield;
    let batch=0;
    const owns=b=>b.x>=x && b.x<x+size && b.y>=y && b.y<y+size;
    if(!mesh.surfaceOnly && (!frame.photos.length || satelliteOverlays.buildings))for(const b of localBuildings(box)){
      if(!owns(b))continue;
      const variant=Math.abs(Math.round(b.x*13+b.y*29)+(b.variant||0));
      const shade=b.color||roofs[variant%roofs.length];
      mesh.building(lightRings(b),buildingSides(b),buildingMetres(b)/metersPerUnit,gpuTerrain,shade,variant,near,b.kind);
      if(++batch%32===0)yield;
    }
    if(near){
      yield;
      // Store a smooth lamp footprint in the terrain texture's otherwise
      // unused alpha channel. Extend the query across tile boundaries.
      const pad=40/metersPerUnit;
      const {lamps}=streetFixtures({left:x-pad,top:y-pad,right:x+size+pad,bottom:y+size+pad});
      pen.save();
      pen.globalCompositeOperation='destination-out';
      for(const lamp of lamps){
        const {x:lx,y:ly}=lamp;
        if(!mesh.surfaceOnly && owns(lamp))mesh.lamp(lx,ly,gpuTerrain(lx,ly),frame.fast);
        const r=Math.min(22/metersPerUnit,lamp.range*.61);
        const light=pen.createRadialGradient(lx,ly,0,lx,ly,r);
        const power=.46+.32*(lamp.power??.86);
        light.addColorStop(0,'rgba(0,0,0,'+power+')');
        light.addColorStop(.34,'rgba(0,0,0,'+power*.6+')');
        light.addColorStop(.72,'rgba(0,0,0,'+power*.12+')');
        light.addColorStop(1,'rgba(0,0,0,0)');
        pen.fillStyle=light;pen.fillRect(lx-r,ly-r,2*r,2*r);
      }
      pen.restore();
      if(mesh.surfaceOnly)return image;
      yield;
      const props=new Set();
      useTiles(x,y,x+size,y+size,t=>{for(const p of t.props)if(owns(p))props.add(p);},false);
      for(const p of props)mesh.actor(p,gpuTerrain,true);
      if(!frame.photos.length || satelliteOverlays.trees){
        for(let i=columnAt(x);i<=columnAt(x+size-.001);i++)for(let j=rowAt(y);j<=rowAt(y+size-.001);j++){
          for(const tree of treesForTile(i,j)){
            if(!owns(tree))continue;
            mesh.tree(tree.x,tree.y,gpuTerrain(tree.x,tree.y),tree.size,tree.variant);
            if(++batch%40===0)yield;
          }
        }
      }
    }
    return image;
  }
  function cameraClearance(target,dir,length) {
    const x=target.x+dir[0]*length,y=target.y+dir[1]*length;
    const nearby=localBuildings({left:Math.min(x,target.x)-1,right:Math.max(x,target.x)+1,
      top:Math.min(y,target.y)-1,bottom:Math.max(y,target.y)+1});
    const houses=[];
    for(const b of nearby) {
      let high=-Infinity;
      for(const e of buildingSides(b))high=Math.max(high,gpuTerrain(e.x,e.y));
      houses.push({rings:lightRings(b),top:high+buildingMetres(b)/metersPerUnit});
    }
    const trees=visibleTrees({left:Math.min(x,target.x)-6,right:Math.max(x,target.x)+6,
      top:Math.min(y,target.y)-6,bottom:Math.max(y,target.y)+6},photoKey!=='');
    return perspective.limitEye(target,dir,length,gpuTerrain,houses,window.DriveGeography.rayBuilding,trees);
  }
  const seasons={green:0,spring:1,autumn:2,winter:3};
  const canopyWind=new Float32Array(4);
  function updateCanopy(conditions,dt,now,still){
    const x=conditions.windX||0,y=conditions.windY||0;
    const gain=still?0:Math.min(.027,.218/Math.max(1,Math.hypot(x,y)));
    const t=still?1:1-Math.exp(-clamp(dt,0,.1)*3);
    canopyWind[0]+=(x*gain-canopyWind[0])*t;
    canopyWind[1]+=(y*gain-canopyWind[1])*t;
    const phase=now*.0026+.45*Math.sin(now*.0018);
    canopyWind[2]=Math.cos(phase);
    canopyWind[3]=Math.sin(phase);
    return canopyWind;
  }
  const suspension={pitch:0,roll:0};
  const streetAttacks=new Map();
  function gpuActors(cam,dt,now,pose) {
    streetAttacks.clear();
    headlamps.length=0;
    function sharedBeam(p,type) {
      if(headlightStrength<=.08 || cam.span>325 || Math.abs(cam.x-p.x)>105 || Math.abs(cam.y-p.y)>105)return;
      const before=headlamps.length;
      if(type==='foot' && p.flashlightOn)addFlashlight(p);
      else if(type==='van')vanLights(p);
      else if(type==='car')vehicleLights(p,carModels[p.model]||carModels.vaz,false);
      if(headlamps.length>before)headlamps[before].owner=p.id;
    }
    if(!survey && playerMode==='car'){
      window.GpuGeometry.suspension(suspension,car,dt,metersPerUnit,calmCamera.checked);
    }else suspension.pitch=suspension.roll=0;
    const list=[];
    function add(p,color,model,foot=false,lights=false,brake=false,position=p) {
      if(!p||!Number.isFinite(p.x+p.y)||!cam.sees(p.x-cam.x,p.y-cam.y,7))return;
      const spec=carModels[model]||carModels.vaz;
      const type=foot?'foot':p.transport||p.type||'car';
      const track=p.drawPose||p.draw||p;
      const rolling=type==='car' && (p===car || p.driver || p.mode==='car' || p.speed || p.npcDriver)
        && cam.span<=360 && (p.x-cam.x)**2+(p.y-cam.y)**2<=58**2;
      const down=foot && (p.phase==='down'||p.health===0);
      const item=foot && !down && (p===pedestrian?streetCombat?.weapon:p.held);
      const held=item==='pistol'||item==='bat'?item:null;
      const attack=foot && !down && streetAttacks.get(p===pedestrian?multiplayerId:p.id);
      list.push({x:position.x,y:position.y,angle:position.angle||0,type,altitude:p.altitude,
        color:color||p.color||window.WorldActors.types[type]?.color,
        bodyStyle:spec.bodyStyle,wheelbase:spec.wheelbaseM/metersPerUnit,
        length:spec.lengthM/metersPerUnit,width:spec.widthM/metersPerUnit,tall:/suv/i.test(spec.bodyStyle),
        steering:p.steering||0,rollAngle:rolling?window.GpuGeometry.wheelPhase(track,position,now):0,
        dive:p===car?suspension.pitch:0,lean:p===car?suspension.roll:0,
        stride:foot&&!down?walkCycle(p):0,role:p.role,down,held,attack,
        look:foot ? p.look??appearance(p===pedestrian?multiplayerId:p.id,color) : 0,
        flashlightOn:foot && !down && (p===pedestrian?flashlightOn:!!p.flashlightOn),lights,brake});
    }
    const person=(p,color)=>add(p,color,null,true);
    if(survey){
      paintSurveyActors(now,survey.pose,cam.box,dt,(p,type)=>{
        if(type==='foot'||p.driver)sharedBeam(p,type);
        add(p,p.color,p.model,type==='foot',p.driver&&!p.headlightsOff);
      });
      return list;
    }
    const focus=activeActor(),inSight=updateVisibility(focus)?worldSight.contains:allVisible;
    // Both views consume the same authoritative reach and animation clock.
    // Geometry is depth-tested with actors and walls, unlike an overlay line.
    for(const shot of visibleShots){
      if(!inSight(shot))continue;
      const progress=1-shot.life/.16;
      if(shot.sourceId)streetAttacks.set(shot.sourceId,{weapon:shot.weapon,progress});
      if(shot.melee)continue;
      const part=window.SurvivalView.tracerSegment(shot.length,progress);
      if(!part || part.head<=part.tail)continue;
      const {x,y,angle}=shot;
      list.push({type:'trace',x:x+Math.cos(angle)*part.tail,y:y+Math.sin(angle)*part.tail,
        angle,length:part.head-part.tail});
    }
    for(const v of traffic.vehicles)if(inSight(v))add(v,v.color,v.model,false,true);
    worldActors.draw(view,cam.box,dt,inSight,null,(v,npc)=>{
      if(npc)person(v,window.WorldActors.types[v.type].color);
      else add(v,v.color,v.model,false,v.npcDriver&&!v.headlightsOff);
    });
    if(!exploring){
      paintStreetPedestrians(cam.box,dt,inSight,person);
      for(const p of ammoSupplyMap?.points||[]){
        if(Math.abs(p.x-cam.x)<=cam.radius && Math.abs(p.y-cam.y)<=cam.radius && inSight(p))
          list.push({type:'crate',x:p.x,y:p.y});
      }
    }
    for(const npc of npcReactions)if(inSight(npc))person(npc,'#bd9c7f');
    const time=worldClock.now(now);
    for(const player of multiplayerPlayers.values()){
      if(player.marker||player.health===0)continue;
      const parked=parkedPeerCar(player);
      if(parked && inSight(parked))add(parked,parked.color,parked.model);
      if(player.mode==='passenger')continue;
      const pose=player.drawPose||player;
      if(player.track)player.track.sample(player.playback.sample(time),pose);
      if(!inSight(pose))continue;
      if(player.name && cam.sees(pose.x-cam.x,pose.y-cam.y,4))
        visibleNames.push({name:player.name,pose,foot:player.mode==='foot'});
      const peer={...player,...pose};
      sharedBeam(peer,player.mode==='transport'?player.transport:player.mode);
      add(peer,player.color,player.model,player.mode==='foot',!player.headlightsOff);
    }
    if(!ownedVehicle?.driver || ownedVehicle.driver===multiplayerId) {
      if(personalCar)add(personalCar.pose,personalCar.color,personalCar.model);
      else if(playerMode==='foot')add(car,carColor,selectedCar);
    }
    // When pinned against a wall, keep the near plane out of the player's
    // model. The exterior returns as soon as the camera has backed away.
    const clearance=playerMode==='foot' ? .63 : 2.55;
    if(playerHealth>0 && cam.length>clearance)add(focus,carColor,selectedCar,playerMode==='foot',!focus.headlightsOff,playerMode==='car' && brakeLights(),pose);
    return list;
  }
  function gpuScene(p,dt,now,sun,conditions,lighting,pose) {
    gpuHeightFactor=Number(heightFactor.value);
    const calm=calmCamera.checked;
    if(!survey){
      // Smooth wheel steps and entering/exiting a vehicle in world units,
      // independent of the screen resolution and the map's own animation.
      const focal=Math.max(viewportHeight*.91,viewportWidth*.38);
      const target=focal/p.zoom;
      const t=1-Math.exp(-(calm?6:9)*clamp(dt,0,.1));
      const walking=playerMode==='foot' && shoulderCamera.checked ? (calm ? .8 : 1) : 0;
      shoulder=streetDistance?shoulder+(walking-shoulder)*t:walking;
      streetDistance=!streetDistance || Math.abs(target-streetDistance)<.001 ?
        target : flightMath.scale(streetDistance,target,t);
      p={...p,zoom:focal/streetDistance};
    }
    const cam=perspective.frame(p,viewportWidth,viewportHeight,gpuTerrain,
      {limit:survey?null:cameraClearance,shoulder:survey?p.shoulder:shoulder,previous:eyeDistance,previousTarget:eyeTarget,dt,calm,fog:conditions.fogVisual});
    if(!survey){eyeDistance=cam.length;eyeTarget=cam.targetLength;}
    const fast=compactTouch||graphics===graphicsProfiles.performance;
    const images={box:cam.box,network:!survey||!survey.trip,metersPerPixel:metersPerUnit/p.zoom};
    if(imageryMode==='archive')localImagery.update([images]);
    const photos=imageryMode==='archive'?localImagery.ready(images):[];
    const key=photos.map(layer=>{
      if(!photoIds.has(layer.image))photoIds.set(layer.image,++photoSerial);
      return photoIds.get(layer.image);
    }).join(',');
    if(key!==photoKey){photoKey=key;gpu.invalidate();}
    const style=[fast,gpuHeightFactor,imageryMode,satelliteOverlays.buildings,satelliteOverlays.roads,satelliteOverlays.trees].join('/');
    const focus=activeActor();
    const scale=graphics===graphicsProfiles.detail?1:Math.min(fast ? .8 : 1,renderScale(dt,!survey && !document.hidden));
    const lamp=!survey && playerHealth>0 && (playerMode==='foot'?flashlightOn:!focus.headlightsOff)?pose:null;
    let grade=0;
    if(lamp && sun.night>0 && playerMode==='car'){
      const u=2*Math.cos(lamp.angle),v=2*Math.sin(lamp.angle);
      grade=clamp((gpuTerrain(p.x+u,p.y+v)-gpuTerrain(p.x-u,p.y-v))*.25,-.35,.35);
    }
    const frame={camera:cam,height:Math.max(1,Math.round(canvas.height*scale)),width:Math.max(1,Math.round(canvas.width*scale)),
      daylight:sun,lighting,scale,clouds:conditions.cloudVisual||0,
      weather:conditions,cover:clamp(Number(weatherCover.value)/100,0,1),
      firColors:(survey ? localFestival(p,now) : festival)?.firColors,
      contact:!survey && playerHealth>0 && !(focus.altitude>1) ? {angle:pose.angle,foot:playerMode==='foot'} : null,
      wind:updateCanopy(conditions,dt,now,calm||cam.span>=520),
      season:seasons[treeSeason(p,now)],lamp,grade,
      braking:!survey && playerMode==='car' && playerHealth>0 && brakeLights(),
      fast,style,photos,span:cam.span};
    headlightStrength=clamp(sun.night*1.05+(1-lighting.direct)*.20,0,1);
    const actors=gpuActors(cam,dt,now,pose);
    frame.roadLights=nightScene.roadBeams(cam,headlamps,now,fast,geometryRevision,conditions.fogVisual||0);
    if(!gpu.render(frame,actors))return null;
    gpuVisible=true;
    terrainMesh.render(false);
    view.setTransform(1,0,0,1,0,0);
    view.clearRect(0,0,canvas.width,canvas.height);
    return cam;
  }
  function gpuEffects(cam,dt) {
    view.save();view.setTransform(ratio,0,0,ratio,0,0);
    for(let i=particles.length-1;i>=0;i--){
      const p=particles[i];p.life-=dt;
      if(p.life<=0){particles.splice(i,1);continue;}
      p.x+=p.dx*dt;p.y+=p.dy*dt;p.radius+=dt*1.7;
      const pos=cam.screen(p,p.radius*.6);
      if(!pos.visible)continue;
      view.fillStyle='rgba(209,191,150,'+p.life*.4+')';
      view.beginPath();view.arc(pos.x,pos.y,p.radius*cam.zoom,0,tau);view.fill();
    }
    view.restore();
  }

  const showFrameStats = byId('showFrameStats'), frameStats = byId('frameStats');
  const meter = window.FrameMeter.create();
  showFrameStats.checked = readPreference('hm-frame-stats') === 'on';
  function resetFrameStats() {
    meter.reset();
    frameStats.hidden = true;
  }
  function toggleFrameStats() {
    storePreference('hm-frame-stats',showFrameStats.checked ? 'on' : 'off');
    resetFrameStats();
  }
  showFrameStats.addEventListener('change',toggleFrameStats);
  document.addEventListener('visibilitychange', resetFrameStats);
  function recordFrame(now, mode) {
    if (!showFrameStats.checked || document.hidden) return;
    const sample = meter.record(now,mode);
    if (sample === null) {
      frameStats.textContent = 'Замер кадров…';
    } else if (sample) {
      frameStats.textContent = sample.fps+' FPS · P95 '+sample.p95+' мс'+(mode==='idle'?' · покой':'');
    }
    if(sample!==undefined && gpuVisible && gpu.stats)frameStats.textContent+=' · 3D '+Math.round(gpu.stats.triangles/1000)+' тыс. △ · '+gpu.stats.mb+' МБ · '+Math.round(gpu.stats.scale*100)+'%';
    frameStats.hidden = false;
  }

  let physicsRemainder = 0;
  let lastCoveredFrame = -Infinity;
  function frame(now) {
    const elapsed = lastFrame ? clamp((now - lastFrame) / 1000, 0, 0.25) : 1 / 60;
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.035) : 1 / 60;
    lastFrame = now;
    if(!viewNotice.hidden && now>=noticeUntil)viewNotice.hidden=true;
    // Suspend the perspective in activities with their own rendering rules.
    // Restore the original background and controls, without losing the choice.
    if(gpuWanted && !gpuSupported()){
      setGpu(false,false);
      resumeView=true;
    }else if(resumeView && gpuSupported() && !mapOpen && !survey){
      resumeView=false;
      setGpu(true,false);
    }
    if (survivalWorld) {
      animateSurvivors(now, elapsed);
    }
    const destination = pendingDeparture;
    if (destination?.place) {
      if (detailAround(destination.place, 1500)) departToPlace(destination.place);
    } else if (destination && detailAround(destination)) depart(destination);
    if (passenger) {
      passenger.track.sample(passenger.playback.sample(worldClock.now(now)), passenger);
    }
    const focus = activeActor();
    if (location.protocol === 'file:') weather.update(now, focus.x, focus.y);
    recoverThaw(focus);
    const conditions = activeWeather();
    groundWeather.update(dt, focus.x, focus.y, conditions);
    const speed = Math.hypot(focus.speed || 0, focus.drift || 0);
    const reach = clamp(19 + speed * 0.38, 19, 52);
    const localBox = { left: focus.x - reach, top: focus.y - reach, right: focus.x + reach, bottom: focus.y + reach };
    const scan=survey?.pose;
    const scanSpan=scan?Math.max(viewportWidth,viewportHeight)/scan.zoom:0;
    const radius=clamp(scanSpan*.8,420,1600);
    const remoteBox=scan && !survey.trip && !survey.returning && scan.zoom>0.15 ?
      gpuAllowed()?{left:scan.x-radius,right:scan.x+radius,top:scan.y-radius,bottom:scan.y+radius}:
      flightMath.bounds(scan,Math.min(viewportWidth,3200*scan.zoom),Math.min(viewportHeight,3200*scan.zoom)) : null;
    const mapDetails = remoteBox || (mapOpen && !survey && overviewImageryView && (overviewArea !== locations.primary || overviewImageryView.metersPerPixel <= 8) ? overviewImageryView.box : null);
    if (pendingMapPoint && !pendingDeparture && detailAround(pendingMapPoint.clicked, pendingMapPoint.radius)) {
      const { clicked, radius, kind } = pendingMapPoint;
      pendingMapPoint = null;
      if (kind === 'race' && races.isPicking()) {
        races.pickPoint(travelPosition(clicked, [radius]));
        redrawOverview();
      } else if (kind === 'spawn') selectMapStart(clicked, radius, true);
      else if (kind === 'transport') selectTransportStart(clicked);
    }
    const aheadX = Math.cos(focus.angle || 0) * (focus.speed || 0) * 5;
    const aheadY = Math.sin(focus.angle || 0) * (focus.speed || 0) * 5;
    const aheadBox = {
      left: localBox.left - 650 + Math.min(0,aheadX), right: localBox.right + 650 + Math.max(0,aheadX),
      top: localBox.top - 650 + Math.min(0,aheadY), bottom: localBox.bottom + 650 + Math.max(0,aheadY),
    };
    const loading = !pendingDeparture && !pendingMapPoint &&
      !(mapDetails ? ensureGeography(localBox, mapDetails) : ensureGeography(localBox, aheadBox));
    if (!loading) geographyWaitSince = null;
    else {
      geographyWaitSince ??= now;
      if (now - geographyWaitSince > 480 && now - geographyWaitSince < 1000) {
        showActivityNotice('Загружаем геометрию местности…');
        geographyWaitSince = now - 1000;
      }
    }
    detailsLoading = loading;
    const paused = mapOpen || settingsOpen || gameMenu.open || races.isDialogOpen() || battleUI.open || battleUI.state?.phase === 'lobby' ||
      (vehicleCommand && vehicleCommand.request.action !== 'takeover') || pendingDeparture || detailsLoading;
    if (!canDrive()) nitroActive = false;
    const ticks = window.DrivePhysics.simulationSteps(paused ? 0 : elapsed, paused ? 0 : physicsRemainder);
    physicsRemainder = ticks.remainder;
    const track=!paused && !survey && gpuAllowed() && (focus===car || focus===pedestrian);
    if(!track)streetMotion.reset();
    for (let i=0; i<ticks.steps; i++) {
      const dt = 1 / 120;
      if(track && i===ticks.steps-1)streetMotion.begin(focus);
      if (crossing) updateCrossing(dt);
      else {
        if (!networkTraffic) traffic.update(dt, focus.altitude ? car : focus, conditions, playerMode === 'car' ? carModels[selectedCar] : null);
        if (playerMode === 'transport') worldActors.update(dt);
        else if (playerMode === 'foot' && !survivalWorld) updatePedestrian(dt);
        else if (playerMode === 'car') {
          if (races.waitingForStart()) Object.assign(car, stoppedCar);
          else updateCar(dt);
        }
      }
    }
    if(track && ticks.steps)streetMotion.finish(activeActor());
    // Retain the last composited scene under modal windows. The world clock,
    // input, network tracks and streaming continue even with the map open.
    if(survey) {
      drawSurvey(now,elapsed);
      if (audio?.context.state==='running' && now-lastCoveredFrame>65) {
        const height=survey?clamp(Math.log2(6/survey.pose.zoom)/7,0,1):0;
        audio.update({dt:0.07,softPeaks:softPeaks.checked,volume:muted || document.hidden?0:Number(audioVolume.value)/100,
          type:null,speed:0,footSpeed:0,windSpeed:height*12,windLevel:Number(windVolume.value)/100,
          indoor:false,surface:'pavement'});
        lastCoveredFrame=now;
      }
      requestAnimationFrame(frame);
      return;
    }
    const covered = mapOpen || settingsOpen || gameMenu.open;
    if (mapOpen && !earthOpen && overviewImageryView?.network && !googleOnly && imageryMode !== 'vector' &&
        fallbackDue(now, overviewFallbackAt)) {
      localImagery.update([overviewImageryView]);
    }
    if (covered) {
      if (!frameStats.hidden) resetFrameStats();
      if (mapOpen && wantsYandex() && yandexReady) mapSatellite.check(now);
      if (now - lastCoveredFrame >= 150) {
        updateSound(Math.min(0.15, (now-lastCoveredFrame)/1000), activeActor());
        lastCoveredFrame = now;
        updateHud();
      }
      requestAnimationFrame(frame);
      return;
    }
    if (lastCoveredFrame !== -Infinity) {
      lastCoveredFrame = -Infinity;
      lastMap = 0;
    }
    const sceneFocus = activeActor();
    const worldTime = viewTime(now, sceneFocus);
    const { lon, lat } = geoGrid.toGeo(sceneFocus.x, sceneFocus.y);
    const sun = window.WeatherView.daylight(worldTime, lat, lon);
    const lighting = window.WeatherView.lighting(conditions, sun);
    const scene = paintScene(dt, sun, lighting.direct, elapsed);
    updateSound(elapsed, sceneFocus);
    const timeZone = (locations.locate(sceneFocus.x, sceneFocus.y) || locations.primary).timeZone;
    const minute = `${timeZone}:${Math.floor(worldTime / 60000)}`;
    if (displayedMinute !== minute) {
      displayedMinute = minute;
      timeLabel.textContent = window.WeatherView.formatTime(worldTime, timeZone);
      timeLabel.dateTime = new Date(worldTime).toISOString();
    }
    if (!mapOpen) {
      const visionMode = survivalWorld?.self.visionMode;
      const moon = sun.night > 0 ? window.WeatherView.moonlight(worldTime, lat, lon).intensity : 0;
      atmosphere.paint(view, { width: viewportWidth, height: viewportHeight, ratio, dt }, conditions, sun,
        Number(weatherEffects.value) / 100, graphics.particles * (calmCamera.checked ? 0.35 : 1), moon, (ctx, darkness, fixtures, urbanGlow) => {
          if(gpuVisible)return;
          headlamps.sort((a, b) => distance(a.x, a.y, sceneFocus.x, sceneFocus.y) - distance(b.x, b.y, sceneFocus.x, sceneFocus.y));
          const localHour = Number(timeLabel.textContent.slice(0, 2));
          const outage=survivalWorld?.outage;
          const raisedLights = projection.lift && camera.zoom>=1.65 &&
            !survivalWorld?.self.inside && !(satelliteScene && !satelliteOverlays.buildings);
          nightScene.paint(ctx, { cameraView:driveView, firLights, yaw:camera.yaw, zoom:camera.zoom, cssWidth:viewportWidth, cssHeight:viewportHeight,
            facadeLift:raisedLights ? projection.lift/metersPerUnit : 0, generator:survivalWorld?.power ? survivalWorld.shelter : null, box: scene, width: canvas.width, height: canvas.height,
            revision: `${geometryRevision}|${festival?.kind || ""}|${holidayLights()?.total || 0}|${survivalWorld?.revealed?.join(',') || ''}`, lightLimit: graphics.lightLimit },
          darkness * (visionMode === 'night' ? 0.33 : visionMode === 'thermal' ? 0.52 : 1),
          outage?0:fixtures, conditions, headlamps, localHour < 5, outage?0:urbanGlow);
        });
      paintPlayerNames(sceneFocus);
      // A small screen-space marker stays readable without illuminating the world.
      const self = survivalWorld?.self;
      const walking = playerMode === 'foot' && !passenger && !self?.vehicle && !self?.airborne &&
        (self?.health ?? playerHealth) > 0;
      if (walking && byId('showOutline').checked && (gpuVisible?driveView.zoom:camera.zoom) < 16) {
        const {x,y}=driveView.screen(sceneFocus);
        view.save();
        view.setTransform(ratio,0,0,ratio,x*ratio,y*ratio);
        view.rotate(screenHeading(sceneFocus.angle || 0));
        view.beginPath();
        view.arc(0,0,10,0.42,tau-0.42);
        view.lineWidth=3.5; view.strokeStyle='#091719cc'; view.stroke();
        view.lineWidth=1.6; view.strokeStyle='#effff9'; view.stroke();
        view.beginPath(); view.moveTo(15,0); view.lineTo(8,-4); view.lineTo(8,4); view.closePath();
        view.fillStyle='#ffbd73'; view.fill(); view.strokeStyle='#0c1920'; view.stroke();
        view.restore();
      } else if (!gpuVisible && !walking && byId('showOutline').checked && !visionMode &&
          (sun.night>.1 || (playerMode==='car' && playerHealth>0 && camera.zoom<12))) {
        const scale=camera.zoom;
        const {x,y}=driveView.screen(sceneFocus);
        const span=playerMode==='car'?2.65:1;
        const radius=Math.max(15,span*scale);
        view.save();
        view.setTransform(ratio,0,0,ratio,x*ratio,y*ratio);
        view.rotate(screenHeading(sceneFocus.angle || 0));
        view.globalAlpha=.84*Math.max(sun.night,clamp((12-scale)/5,0,1));
        view.lineCap='round';view.lineJoin='round';
        for(const side of [-1,1]){
          view.beginPath();view.moveTo(side*(radius-2),-4);
          view.lineTo(side*(radius+1),0);view.lineTo(side*(radius-2),4);
          view.lineWidth=4;view.strokeStyle='#0b181eab';view.stroke();
          view.lineWidth=2;view.strokeStyle=side>0?'#ffe4a9':'#ff8466';view.stroke();
        }
        view.restore();
      }
      paintObjective(sceneFocus);
      let aimed=false;
      if(gpuVisible && walking && !aimPointer && !exploring && streetCombat?.weapon==='pistol' &&
          driveView.tilt>40 && byId('showOutline').checked){
        // A direction cue, never a target detector. Project it at chest
        // height instead of rotating a flat arrow with the map.
        const {x,y,angle}=pedestrian;
        const point=driveView.screen({x:x+Math.cos(angle)*12,y:y+Math.sin(angle)*12},1.18);
        if(point.visible && point.x>12 && point.x<viewportWidth-12 && point.y>12 && point.y<viewportHeight-12){
          aimed=true;
          view.save();
          view.setTransform(ratio,0,0,ratio,ratio*point.x,ratio*point.y);
          view.beginPath();
          for(let side=0;side<4;side++){
            view.moveTo(3.5,0);view.lineTo(8,0);view.rotate(Math.PI/2);
          }
          view.lineCap='round';view.lineWidth=3.5;view.strokeStyle='#091719bb';view.stroke();
          view.lineWidth=1.6;view.strokeStyle=streetCombat.reloading||!streetCombat.rounds?'#ffa36e':'#f1fffa';view.stroke();
          view.restore();
        }
      }
      if(aimTouch && playerMode==='foot'){
        const {x:sx,y:sy}=driveView.screen(sceneFocus);
        const hot=touch.has(aimTouch.id);
        view.save();
        view.setTransform(ratio,0,0,ratio,0,0);
        view.lineWidth=2;
        view.strokeStyle=hot?'#ffab69':'#b8f5ed';
        view.beginPath();view.arc(aimTouch.x,aimTouch.y,32,0,tau);view.stroke();
        if(!aimed){
          view.translate(sx,sy);view.rotate(screenHeading(pedestrian.angle));
          view.beginPath();view.arc(Math.min(96,viewportWidth*0.2),0,6,0,tau);view.stroke();
        }
        view.restore();
      }
      if (visionMode) {
        view.save();
        view.setTransform(ratio, 0, 0, ratio, 0, 0);
        view.fillStyle = visionMode === 'night' ? 'rgba(77,170,102,0.18)' : 'rgba(38,59,103,0.25)';
        view.fillRect(0, 0, viewportWidth, viewportHeight);
        view.restore();
      }
    }

    if(!gpuVisible)projectGround(projectTerrain && !mapOpen,driveView.plane,camera,camera.yaw,drivingSatellite.active || googleDriving.active,now);
    if (now - lastHud > 78 || !lastMap) {
      lastHud = now;
      updateHud();
    }
    if (now - lastMap > (compactTouch && graphics === graphicsProfiles.performance ? 145 : 78) || !lastMap) {
      lastMap = now;
      if (radarVisible) paintMap(miniMap, false);
    }
    recordFrame(now,'drive');
    requestAnimationFrame(frame);
  }

  function canDrive() {
    return playerMode === 'car' && !detailsLoading && !pendingDeparture && !vehicleCommand && !crossing && !mapOpen && !settingsOpen &&
      !gameMenu.open && !battleUI.open && !battleUI.state && !races.isDialogOpen() && !races.waitingForStart();
  }

  function changeCamera(direction) {
    const walking = activeActor()===pedestrian;
    const field = walking ? 'walkingMode' : 'mode';
    camera[field] = clamp(camera[field] + direction, 0, cameraSteps.length - 1);
    storePreference(walking ? footZoomKey : carZoomKey, String(camera[field]));
  }

  canvas.addEventListener('wheel', (event) => {
    if (mapOpen || settingsOpen || !inventoryPanel.hidden || !event.deltaY) return;
    event.preventDefault();
    // Wheel inertia must never switch screens or interrupt driving.
    changeCamera(event.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  document.addEventListener('keydown', (event) => {
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        (event.code === 'Enter' || event.code === 'NumpadEnter')) {
      event.preventDefault();
      if (!event.repeat) toggleFullscreen();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'F3') {
      event.preventDefault();
      if (!event.repeat) {
        showFrameStats.checked = !showFrameStats.checked;
        toggleFrameStats();
      }
      return;
    }
    if (surveyInput(event))return;
    if ((event.target === nickname || event.target === destinationFilter) && event.code !== 'Escape') return;
    if (gameMenu.open) {
      if (event.code === 'Escape') {
        event.preventDefault();
        if (!event.repeat) setGameMenu(false);
      }
      return;
    }
    if (battleUI.open) {
      if (event.code === 'Escape') { battleUI.setOpen(false); event.preventDefault(); }
      return;
    }
    if (battleUI.state?.phase === 'lobby' && event.code !== 'Escape') return;
    if ([byId('survivalCode'), survivalImport, survivalExport].includes(event.target)) return;
    if (event.code === 'KeyC' || event.code === 'KeyX') {
      if (!survivalWorld || survivalWorld.self.vehicle || mapOpen || settingsOpen || !survivalMenu.hidden ||
          !inventoryPanel.hidden || ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target?.tagName)) return;
      event.preventDefault();
      if (event.code === 'KeyX') keys.add('KeyX');
      else if (!event.repeat) {
        walkingStance = walkingStance === 'crouch' ? 'walk' : 'crouch';
        updateSurvivalPace();
      }
      return;
    }
    if (survivalWorld && event.code === 'Escape' && inventoryUI.closeContext()) {
      event.preventDefault();
      return;
    }
    if (event.target?.tagName === 'INPUT' && inventoryPanel.contains(event.target) ||
        event.target?.tagName === 'INPUT' && byId('inventoryContext').contains(event.target)) return;
    if (survivalWorld && !event.repeat && (event.code === 'KeyI' || event.code === 'Escape' && !inventoryPanel.hidden)) {
      setInventory(inventoryPanel.hidden);
      return;
    }
    const quick = /^(?:Digit|Numpad)([1-5])$/.exec(event.code);
    if (survivalWorld && quick && !event.repeat && !settingsOpen && !mapOpen && !gameMenu.open && survivalMenu.hidden) {
      inventoryUI.shortcut(Number(quick[1]) - 1);
      event.preventDefault();
      return;
    }
    if (survivalWorld && !event.repeat && event.code === 'KeyF' && !mapOpen && !settingsOpen) {
      requestSurvival('door');
      return;
    }
    if (survivalWorld && !event.repeat && event.code === 'KeyG' && !mapOpen && !settingsOpen) {
      requestSurvival('window');
      return;
    }
    if (survivalWorld && !survivalWorld.self.vehicle && !event.repeat && !mapOpen && !settingsOpen && !gameMenu.open && inventoryPanel.hidden &&
        ['Space', 'KeyZ'].includes(event.code)) {
      event.preventDefault();
      requestSurvival(event.code === 'Space' ? 'dodge' : 'throw');
      return;
    }
    if (survivalWorld && !event.repeat && ['KeyH', 'KeyB'].includes(event.code)) {
      requestSurvival(event.code === 'KeyH' ? 'heal' : 'fortify');
      return;
    }
    if (survivalWorld && event.code === 'KeyR') {
      if (!event.repeat && !mapOpen && !settingsOpen && survivalMenu.hidden) requestSurvival('reload');
      return;
    }
    if (settingsOpen || races.isDialogOpen()) return;
    if ((event.code === 'KeyM' && event.target !== destinationSelect) || (mapOpen && event.code === 'Escape')) {
      event.preventDefault();
      if (!event.repeat) {
        if(!mapOpen && !event.shiftKey && !crossing && inventoryPanel.hidden) openSurvey();
        else setMap(!mapOpen);
      }
      return;
    }
    if (mapOpen) return;
    if (event.code === 'KeyQ' && !event.repeat) {
      event.preventDefault();
      toggleSeatMenu();
      return;
    }
    if (event.code === 'Escape' && !seatMenu.hidden) closeSeatMenu();
    else if (event.code === 'Escape' && !event.repeat) {
      if (!survivalMenu.hidden) {
        survivalMenu.hidden = true;
        survivalButton.setAttribute('aria-expanded', 'false');
      } else {
        event.preventDefault();
        setGameMenu(true);
      }
      return;
    }
    if (gameMenu.open) return;
    if (!event.repeat && ['BracketLeft', 'BracketRight', 'PageDown', 'PageUp'].includes(event.code) &&
        shiftManual(['BracketRight', 'PageUp'].includes(event.code) ? 1 : -1)) {
      event.preventDefault();
      return;
    }
    if (!survivalWorld && !exploring && playerMode === 'foot' && !event.repeat) {
      const weapon = quick && ['pistol', 'bat', 'fists'][Number(quick[1]) - 1];
      if (weapon || event.code === 'KeyR') {
        event.preventDefault();
        requestCombat(weapon ? 'equip' : 'reload', weapon || undefined);
        return;
      }
    }
    if (event.code === 'KeyE' && !event.repeat) {
      event.preventDefault();
      toggleVehicleMode();
      return;
    }
    if (event.code === 'KeyR' && !event.repeat) resetToStart();
    if (event.code === 'KeyT' && !event.repeat) rescueToRoad();
    if (event.code === 'KeyF' && !event.repeat) boardFerry();
    if (event.code === 'KeyG' && !event.repeat) setDrift(!driftToggle.checked);
    if (!event.repeat && !mapOpen && !settingsOpen && inventoryPanel.hidden) {
      if (event.code === 'KeyL') toggleDriveControl('headlights');
      if (event.code === 'KeyK') toggleDriveControl('engine');
    }
    if(!mapOpen && !settingsOpen && inventoryPanel.hidden && !event.repeat && event.code==='KeyP') {
      event.preventDefault();setGpu(!gpuWanted);return;
    }
    if(!mapOpen && !settingsOpen && inventoryPanel.hidden && canOrbit() && !event.repeat) {
      if(event.code==='Home') { event.preventDefault();faceNorth();return; }
      if(event.code==='KeyY') {
        setFollow(!followCamera.checked);
        return;
      }
    }
    if(event.code==='KeyH' && !event.repeat) cycleHud();
    if (event.code === 'KeyV' && !event.repeat) toggleSound();
    if (event.code === 'KeyN' && !event.repeat) toggleMiniMap();
    if (event.code === 'Equal' || event.code === 'NumpadAdd') changeCamera(1);
    if (event.code === 'Minus' || event.code === 'NumpadSubtract') changeCamera(-1);
    if (!codeActions[event.code]) return;
    if (event.code === 'Space' && document.activeElement?.matches('button')) return;
    event.preventDefault();
    if (document.activeElement?.matches('button')) canvas.focus();
    keys.add(event.code);
  });
  document.addEventListener('keyup', (event) => keys.delete(event.code));
  window.addEventListener('blur', () => {
    keys.clear();
    clearTouch();
    document.querySelectorAll('.is-pressed').forEach((button) => button.classList.remove('is-pressed'));
  });
  document.addEventListener('visibilitychange', () => {
    lastFrame = 0;
    physicsRemainder = 0;
    if (document.hidden) { clearInput(); audio?.silence(); }
  });
  document.addEventListener('pointerdown', unlockAudio);
  document.addEventListener('keydown', unlockAudio);

  function moveStick(event) {
    if (stick.id !== event.pointerId) return;
    const box = stick.box;
    const radius = Math.max(1, Math.min(box.width, box.height) * 0.35);
    const x = (event.clientX - box.left - box.width / 2) / radius;
    const y = (event.clientY - box.top - box.height / 2) / radius;
    const length = Math.hypot(x, y);
    const power = clamp((length - 0.14) / 0.86, 0, 1);
    if (playerMode === 'car' || survivalWorld?.self.vehicle) {
      stick.x = Math.sign(x) * clamp((Math.abs(x) - 0.14) / 0.86, 0, 1);
      stick.y = Math.sign(y) * clamp((Math.abs(y) - 0.14) / 0.86, 0, 1);
    } else {
      stick.x = length ? x / length * power : 0;
      stick.y = length ? y / length * power : 0;
    }
    touchKnob.style.transform = `translate(calc(-50% + ${stick.x * radius}px), calc(-50% + ${stick.y * radius}px))`;
    stick.sprint=playerMode==='foot' && !survivalWorld?.self.vehicle && length>(stick.sprint?1.32:1.55)
      && (!survivalWorld || walkingStance==='walk');
    touchStick.classList.toggle('is-sprinting',stick.sprint);
    if (playerMode === 'foot' && !survivalWorld?.self.vehicle && power > 0 && !aimTouch) {
      aimPointer = null;
      pedestrian.angle = Math.atan2(stick.y/projection.scaleY, stick.x)-camera.yaw;
    }
  }
  touchStick.addEventListener('pointerdown', (event) => {
    if (stick.id !== null) return;
    event.preventDefault();
    stick.id = event.pointerId;
    stick.box = touchStick.getBoundingClientRect();
    touchStick.setPointerCapture(event.pointerId);
    moveStick(event);
  });
  touchStick.addEventListener('pointermove', moveStick);
  for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    touchStick.addEventListener(eventName, (event) => { if (event.pointerId === stick.id) resetStick(); });
  }

  touchPace.addEventListener('click', () => {
    walkingStance = touchPaces[(touchPaces.indexOf(walkingStance) + 1) % touchPaces.length];
    updateSurvivalPace();
  });

  for (const button of document.querySelectorAll('[data-action]')) {
    if(button.id==='touchFire'){
      button.addEventListener('pointermove',event=>{
        if(event.pointerId!==aimTouch?.id) return;
        const dx=event.clientX-aimTouch.x,dy=event.clientY-aimTouch.y;
        const radius=Math.hypot(dx,dy);
        if(radius>7){
          aimTouch.drag=true;
          pedestrian.angle=Math.atan2(dy/projection.scaleY,dx)-camera.yaw;
        }
        aimTouch.radius=radius;
        if(radius>=32) touch.set(event.pointerId,'fire');
        else touch.delete(event.pointerId);
      });
    }
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if(button.id==='touchFire' && aimTouch) return;
      button.setPointerCapture(event.pointerId);
      if(button.id==='touchFire'){
        aimPointer=null;
        const start=aimTouch={id:event.pointerId,x:event.clientX,y:event.clientY,radius:0};
        window.setTimeout(()=>{
          if(aimTouch===start && !start.drag){
            start.held=true;
            touch.set(start.id,'fire');
          }
        },155);
      } else touch.set(event.pointerId, button.dataset.action);
      button.classList.add('is-pressed');
    });
    for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(eventName, (event) => {
        if(event.pointerId===aimTouch?.id){
          if(eventName==='pointerup' && !aimTouch.drag && !aimTouch.held) fireWeapon();
          releaseAim();
        }
        touch.delete(event.pointerId);
        if (![...touch.values()].includes(button.dataset.action)) button.classList.remove('is-pressed');
      });
    }
  }

  function updateNorthButton() {
    const following=canOrbit() && followCamera.checked;
    const visible=canOrbit() && (Math.abs(camera.yaw)>0.001 || following);
    if(cameraNorth.hidden===visible) cameraNorth.hidden=!visible;
    if(!visible)return;
    const bearing=(Math.round(-camera.yaw*180/Math.PI)+360)%360;
    const mode=following?'on':'off';
    if(cameraNorth.dataset.follow!==mode)cameraNorth.dataset.follow=mode;
    const label=byId('cameraBearing');
    const text=bearing+'°';
    if(label.textContent!==text) {
      label.textContent=text;
      byId('northNeedle').style.transform='rotate('+(-bearing)+'deg)';
    }
  }
  function faceNorth() {
    finishTilt({});
    camera.yaw=0;
    setFollow(false);
  }
  cameraNorth.addEventListener('click',()=>{faceNorth();canvas.focus();});
  function finishTilt(event) {
    if(!tiltDrag || (event.pointerId!=null && event.pointerId!==tiltDrag.id))return;
    const drag=tiltDrag;
    tiltDrag=null;
    if(canvas.hasPointerCapture?.(drag.id))canvas.releasePointerCapture(drag.id);
    canvas.classList.remove('tilting');
    if(drag.moved) {
      manualUntil=performance.now()+2000;
      if(!tiltInput.disabled)storePreference(gpuWanted?'hm-gpu-tilt':'hm-camera-tilt',tiltInput.value);
    } else if(drag.touch && event.type==='pointerup' && playerMode==='foot' &&
        !mapOpen && !settingsOpen && !gameMenu.open && inventoryPanel.hidden) {
      // Defer a touchscreen tap until we know it wasn't a camera drag.
      aimPointer=null;
      aimPedestrianAt(event.clientX,event.clientY);
      fireWeapon();
    }
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,finishTilt);
  window.addEventListener('blur',finishTilt);
  canvas.addEventListener('contextmenu',event=>event.preventDefault());
  document.addEventListener('pointermove', (event) => {
    if(tiltDrag && tiltDrag.id===event.pointerId) {
      const drag=tiltDrag;
      if((!drag.touch && !(event.buttons&2)) || mapOpen || settingsOpen || gameMenu.open)return finishTilt(event);
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      if(!drag.moved && Math.hypot(dx,dy)<(drag.touch?8:2))return;
      drag.moved=true;
      if(canOrbit()) camera.yaw=flightMath.wrap(drag.yaw+dx*(drag.touch?0.011:0.006));
      if(!tiltInput.disabled)setTilt(drag.angle-dy*0.22);
      return;
    }
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
    aimPointer = { x: event.clientX, y: event.clientY };
    if (playerMode === 'foot') aimPedestrianAt(event.clientX, event.clientY);
  });
  canvas.addEventListener('pointerdown', (event) => {
    canvas.focus();
    if(tiltDrag || mapOpen || settingsOpen || gameMenu.open || !inventoryPanel.hidden)return;
    const finger=event.pointerType==='touch';
    if((event.button===2 || finger) && (canOrbit() || !tiltInput.disabled)) {
      event.preventDefault();
      aimPointer=null;
      tiltDrag={id:event.pointerId,x:event.clientX,y:event.clientY,angle:Number(tiltInput.value),
        yaw:camera.yaw,touch:finger,moved:false};
      canvas.setPointerCapture(event.pointerId);
      canvas.classList.add('tilting');
      return;
    }
    if (playerMode !== 'foot' || event.button !== 0) return;
    aimPointer = { x: event.clientX, y: event.clientY };
    aimPedestrianAt(event.clientX, event.clientY);
    fireWeapon();
  });
  mapButton.addEventListener('click', () => setMap(!mapOpen));
  miniMapToggle.addEventListener('click', toggleMiniMap);
  touchDodge.addEventListener('click', () => requestSurvival('dodge'));
  touchWeapon.addEventListener('click', () => {
    const weapon = survivalWorld ? survivalWorld.self.weapon : streetCombat?.weapon;
    if (survivalWorld) requestSurvival(survivalItems[weapon]?.weapon?.ammo ? 'reload' : 'throw');
    else requestCombat('reload');
  });
  touchSwap.addEventListener('click', () => {
    const next = { pistol: 'bat', bat: 'fists', fists: 'pistol' }[streetCombat?.weapon];
    if (next) requestCombat('equip', next);
  });
  closeMapButton.addEventListener('click', () => setMap(false));
  earthToggle.addEventListener('click', () => setEarth(!earthOpen));
  destinationSelect.addEventListener('change', () => {
    const place=pickedPlace();
    choosePlace(place);
    if(place && mapOpen) {
      showRegion(locations.locate(place.x,place.y));
      choosePlace(place);
      const screen=overview.getBoundingClientRect();
      const base=mapTransform(screen.width,screen.height,true).scale/overviewView.zoom;
      overviewView.zoom=clamp(Math.min(screen.width,screen.height)/2200/base,1,mapZoomLimit(screen));
      mapZoomOut.disabled=overviewView.zoom<=1;
      mapZoomIn.disabled=overviewView.zoom>=mapZoomLimit(screen);
      panMap(place.x,place.y);
    }
    redrawOverview();
  });
  travelButton.addEventListener('click', travelToPlace);
  byId('transportFind').addEventListener('click', showTransportOnMap);
  spawnButton.addEventListener('click', () => {
    if (selectedSpawn) depart(selectedSpawn);
  });
  mapFit.addEventListener('click', fitDistrict);
  mapRegion.addEventListener('change', () => showRegion(locations.regions.find(({ id }) => id === mapRegion.value) || locations.primary));
  mapZoomIn.addEventListener('click', () => zoomDistrict(2));
  mapZoomOut.addEventListener('click', () => zoomDistrict(0.5));

  function overviewPoint(event) {
    const box = overview.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  overview.addEventListener('wheel', (event) => {
    event.preventDefault();
    zoomDistrict(Math.exp(clamp(event.deltaY * -0.0022, -0.7, 0.7)), overviewPoint(event));
  }, { passive: false });
  const fingers=new Map();
  let pinchSpan=0;
  function adjustPinch(start){
    const [a,b]=fingers.values();
    const span=Math.max(8,Math.hypot(a.x-b.x,a.y-b.y));
    if(!start) zoomDistrict(span/pinchSpan,{x:(a.x+b.x)/2,y:(a.y+b.y)/2});
    pinchSpan=span;
  }
  overview.addEventListener('pointerdown', (event) => {
    if(event.pointerType==='touch'){
      if(fingers.size>=2)return;
      fingers.set(event.pointerId,overviewPoint(event));
      if(fingers.size===2){
        overview.setPointerCapture(event.pointerId);
        mapDrag=null;
        adjustPinch(true);
        return;
      }
    }
    if (event.button !== 0 || mapDrag) return;
    overview.setPointerCapture(event.pointerId);
    mapDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: overviewView.x, startY: overviewView.y, moved: false };
  });
  overview.addEventListener('pointermove', (event) => {
    if(fingers.has(event.pointerId)){
      fingers.set(event.pointerId,overviewPoint(event));
      if(fingers.size===2){adjustPinch(false);return;}
    }
    if (mapDrag?.id !== event.pointerId) return;
    const dx = event.clientX - mapDrag.x;
    const dy = event.clientY - mapDrag.y;
    if (Math.hypot(dx, dy) > 4) mapDrag.moved = true;
    if (!mapDrag.moved || overviewView.zoom <= 1) return;
    const box = overview.getBoundingClientRect();
    const { scale } = mapTransform(box.width, box.height, true);
    panMap(mapDrag.startX - dx / scale, mapDrag.startY - dy / scale);
  });
  overview.addEventListener('pointerup', (event) => {
    fingers.delete(event.pointerId);
    if (mapDrag?.id !== event.pointerId) return;
    if (!mapDrag.moved) pickMapPoint(overviewPoint(event));
    mapDrag = null;
  });
  for(const name of ['pointercancel','lostpointercapture']) overview.addEventListener(name,event=>{
    fingers.delete(event.pointerId);
    if(mapDrag?.id===event.pointerId) mapDrag=null;
  });
  overview.addEventListener('keydown', (event) => {
    const box = overview.getBoundingClientRect();
    const { scale } = mapTransform(box.width, box.height, true);
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (event.code === 'Enter' || event.code === 'Space') {
      event.preventDefault();
      pickMapPoint({ x: box.width / 2, y: box.height / 2 });
    } else if (directions[event.code] && scale > 0 && overviewView.zoom > 1) {
      event.preventDefault();
      const [x, y] = directions[event.code];
      panMap(overviewView.x + x * 52 / scale, overviewView.y + y * 52 / scale);
    }
  });
  mapPanel.addEventListener('cancel', (event) => {
    event.preventDefault();
    setMap(false);
  });
  mapPanel.addEventListener('click', (event) => {
    if (event.target === mapPanel) setMap(false);
  });
  byId('resetButton').addEventListener('click', () => { resetToStart(); canvas.focus(); });
  byId('vehicleToggle').addEventListener('click', () => { toggleVehicleMode(); canvas.focus(); });
  seatButton.addEventListener('click', toggleSeatMenu);
  function setSurvivalSpawn(point) {
    survivalSpawn = point;
    survivalClearSpawn.hidden = !point;
    if (!point) {
      survivalSpawnStatus.textContent = 'Старт по умолчанию — Козьмодемьянск.';
      return;
    }
    const nearby = closestPlace(point.x, point.y)?.name;
    survivalSpawnStatus.textContent = nearby ? `Точка на карте возле «${nearby}»` : 'Своя точка на карте';
  }
  byId('survivalChooseSpawn').addEventListener('click', () => {
    if (survivalWorld || settingsOpen) return;
    choosingSurvivalSpawn = true;
    survivalSpawnCandidate = survivalSpawn;
    survivalMapPick.hidden = false;
    survivalMapConfirm.disabled = !survivalSpawnCandidate;
    survivalMapPickStatus.textContent = survivalSpawnCandidate ? 'Можно передвинуть отметку.' : 'Отметьте точку на карте.';
    mapPanel.classList.add('is-survival-picker');
    setMap(true);
    if (survivalSpawnCandidate) panMap(survivalSpawnCandidate.x, survivalSpawnCandidate.y);
  });
  survivalMapConfirm.addEventListener('click', () => {
    if (!survivalSpawnCandidate) return;
    setSurvivalSpawn(survivalSpawnCandidate);
    setMap(false);
    byId('survivalChooseSpawn').focus();
  });
  survivalClearSpawn.addEventListener('click', () => setSurvivalSpawn(null));
  survivalButton.addEventListener('click', () => {
    if (exploring) {
      showActivityNotice('Сначала выйдите из свободного исследования.');
      setGameMenu(false);
      return;
    }
    setGameMenu(false);
    setInventory(false);
    survivalMenu.hidden = !survivalMenu.hidden;
    survivalButton.setAttribute('aria-expanded', String(!survivalMenu.hidden));
    if (!survivalWorld) {
      survivalResumeButton.hidden = !validProfile(survivalProfile || readPreference(profilePreference));
      survivalStatus.textContent = 'Выжившие — только игроки. Ищите припасы, укрепляйте укрытия и держитесь вместе.';
    }
    byId('survivalIdentity').hidden = !survivalWorld || !validProfile(survivalProfile);
    if (survivalWorld && validProfile(survivalProfile)) survivalExport.value = survivalProfile;
  });

  function refreshExplorationClimate() {
    groundWeather.resetClimate();
    const conditions = activeWeather();
    weatherStatus.textContent = conditions.label;
    weatherStatus.title = explorationPresets[matchClimate?.weather] ? 'Погода матча' : exploring && explorationPresets[explorationWeather.value] ? 'Личная погода в исследовании' : 'Погода от Open-Meteo';
  }

  function setExploration(value) {
    if (value === exploring) return;
    const actor = activeActor();
    const position = dry(actor.x, actor.y) && !hitsBuilding(actor.x, actor.y) && !actor.altitude ?
      { x: actor.x, y: actor.y, angle: actor.angle } : nearestRoadPosition(actor) || district.spawn;
    clearSharedVehicle();
    passenger = null;
    vehicleCommand = null;
    exploreSpawn = null;
    clearStreetLife();
    combatCommand = streetCombat = null;
    visibleShots.length = 0;
    multiplayerPlayers.clear();
    if (sharedFleetOnline) worldActors.setFleet([]);
    closeSeatMenu();
    reset(position);
    exploring = value;
    playerHealth = 3;
    byId('raceButton').hidden = survivalButton.hidden = exploring;
    byId('battleButton').hidden = exploring;
    byId('explorationOptions').hidden = !exploring;
    byId('explorationToggle').textContent = exploring ? 'Вернуться к свободной поездке' : 'Войти в исследование';
    byId('gameModeLabel').textContent = exploring ? 'Свободное исследование' : 'Свободная поездка';
    document.title = exploring ? 'Поволжье · Свободное исследование' : 'Поволжье · Свободная поездка';
    refreshExplorationClimate();
  }

  explorationButton.addEventListener('click', () => {
    setGameMenu(false);
    explorationPanel.hidden = !explorationPanel.hidden;
    explorationButton.setAttribute('aria-expanded', String(!explorationPanel.hidden));
    clearTouch();
  });
  byId('explorationToggle').addEventListener('click', () => {
    if (!exploring && (survivalWorld || survivalCommand || battleUI.state || races.teleportLocked())) {
      showActivityNotice('Сначала выйдите из выживания или завершите гонку.');
      return;
    }
    setExploration(!exploring);
    explorationPanel.hidden = !exploring;
    explorationButton.setAttribute('aria-expanded', String(exploring));
    canvas.focus();
  });
  explorationWeather.addEventListener('change', refreshExplorationClimate);
  byId('explorationSpawn').addEventListener('click', () => {
    if (!exploring || exploreSpawn || vehicleCommand) return;
    const [type, model] = explorationVehicle.value.split(':');
    if (!type) return;
    if (type === 'car' && carModels[model]) {
      selectedCar = model;
      carModelInput.value = model;
    }
    if (!sharedFleetOnline) {
      if (type === 'car') reset(car);
      else showActivityNotice('Для выдачи транспорта подключитесь к игровому серверу.');
      return;
    }
    exploreSpawn = { type, model, id: `explore-${Date.now().toString(36)}` };
  });
  survivalResumeButton.addEventListener('click', () => requestSurvival('resume', null, null,
    { profileKey: survivalProfile || readPreference(profilePreference) }));
  byId('survivalImportButton').addEventListener('click', () => {
    const profileKey = survivalImport.value.trim().toLowerCase();
    if (validProfile(profileKey)) requestSurvival('resume', null, null, { profileKey });
    else survivalStatus.textContent = 'Введите код персонажа из 64 знаков.';
  });
  byId('survivalCopy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(survivalProfile);
      showActivityNotice('Код персонажа скопирован.');
    } catch {
      survivalExport.select();
    }
  });
  byId('survivalJoin').addEventListener('click', () => requestSurvival('join'));
  byId('survivalCreate').addEventListener('click', () => requestSurvival('create'));
  byId('survivalJoinCode').addEventListener('click', () => {
    const code = byId('survivalCode').value.trim().toLowerCase();
    if (/^[a-f0-9]{8}$/.test(code)) requestSurvival('join', code);
    else survivalStatus.textContent = 'Введите код из восьми знаков.';
  });
  byId('survivalLeave').addEventListener('click', () => {
    byId('survivalIdentity').open = false;
    byId('survivalIdentity').hidden = true;
    survivalExport.value = '';
    survivalResumeButton.hidden = !validProfile(survivalProfile || readPreference(profilePreference));
    requestSurvival('leave');
  });
  inventoryButton.addEventListener('click', () => setInventory(inventoryPanel.hidden));
  windowButton.addEventListener('click', () => requestSurvival('window'));
  byId('inventoryClose').addEventListener('click', () => setInventory(false));
  byId('survivalDownLeave').addEventListener('click', () => requestSurvival('leave'));
  findAmmoButton.addEventListener('click', () => {
    const site = nearestAmmo(activeActor());
    if (!site) return;
    setGameMenu(false);
    setMap(true);
    overviewView.zoom = Math.max(140, overviewView.zoom);
    panMap(site.x, site.y);
    spawnStatus.textContent = `Патроны · ${site.area}${site.street ? `, ${site.street}` : ''}. Подойдите пешком и нажмите E.`;
  });
  policeStatus.addEventListener('click', () => {
    if (!localPoliceCall) return;
    setMap(true);
    overviewView.zoom = Math.max(32, overviewView.zoom);
    panMap(localPoliceCall.x, localPoliceCall.y);
    redrawOverview();
  });
  servicesButton.addEventListener('click', () => {
    if (!servicesMenu.hidden) return closeServices();
    closeSeatMenu();
    serviceSignature = '';
    servicesMenu.hidden = false;
    servicesButton.setAttribute('aria-expanded', 'true');
    updateServices();
  });
  byId('rescueButton').addEventListener('click', rescueToRoad);
  byId('lightToggle').addEventListener('click', () => { toggleDriveControl('headlights'); canvas.focus(); });
  byId('engineToggle').addEventListener('click', () => { toggleDriveControl('engine'); canvas.focus(); });
  const hudMode=byId('hudMode'), hudSwitch=byId('hudSwitch'), drawer=byId('toolDrawer');
  const hudTypes=['compact','focus','full'];
  const hudKey=compactTouch?'hm-touch-hud':'hm-desk-hud';
  const panels=['showRadar','showGauges','showClimate','showHints','showOutline','hapticFeedback'];
  let radarVisible=true;
  const rememberedHud=readPreference(hudKey);
  hudMode.value=hudTypes.includes(rememberedHud)?rememberedHud:compactTouch?'compact':'full';
  function applyHud(){
    gameRoot.dataset.hud=hudMode.value;
    hudSwitch.textContent='◫ '+({full:'Подробный',compact:'Компактный',focus:'Минимум'})[hudMode.value];
    byId('menuHud').textContent='Экран · '+hudSwitch.textContent.slice(2);
    for(const id of panels) gameRoot.classList.toggle('hide-'+id,!byId(id).checked);
    radarVisible=byId('showRadar').checked && hudMode.value!=='focus';
    lastMap=0;
  }
  function cycleHud(){
    hudMode.value=hudTypes[(hudTypes.indexOf(hudMode.value)+1)%3];
    storePreference(hudKey,hudMode.value);
    applyHud();
  }
  for(const id of panels){
    const option=byId(id);
    option.checked=id==='hapticFeedback'?readPreference(hudKey+id)==='yes':readPreference(hudKey+id)!=='no';
    option.addEventListener('change',()=>{storePreference(hudKey+id,option.checked?'yes':'no');applyHud();});
  }
  hudMode.addEventListener('change',()=>{storePreference(hudKey,hudMode.value);applyHud();});
  hudSwitch.addEventListener('click',cycleHud);
  byId('menuHud').addEventListener('click',cycleHud);
  let expandedTools=false, nextImpactCue=0;
  function showTools(open){
    expandedTools=open;
    drawer.setAttribute('aria-expanded',String(open));
    drawer.textContent=open?'×':'Ещё';
    gameRoot.classList.toggle('tools-open',open);
  }
  drawer.addEventListener('click',()=>showTools(!expandedTools));
  document.addEventListener('click',event=>{
    if(expandedTools && event.target!==drawer) showTools(false);
    if(compactTouch && byId('hapticFeedback').checked && event.target.closest?.('button')) window.navigator?.vibrate?.(12);
  });
  for(const id of ['panelAlpha','buttonAlpha']){
    const slider=byId(id);
    const key=hudKey+id;
    const min=id==='panelAlpha'?25:35;
    slider.value=String(clamp(Number(readPreference(key))||100,min,100));
    const apply=()=>gameRoot.style.setProperty('--'+id,String(Number(slider.value)/100));
    apply();
    slider.addEventListener('input',()=>{apply();storePreference(key,slider.value);});
  }
  applyHud();
  soundButton.addEventListener('click', () => { toggleSound(); canvas.focus(); });
  for (const slider of [audioVolume, vehicleVolume, natureVolume, windVolume, byId('rainVolume'), byId('shotVolume'), weatherCover, weatherEffects]) {
    const key = 'hm-' + slider.id;
    const remembered = readPreference(key);
    if (remembered !== null && /^\d{1,3}$/.test(remembered)) slider.value = String(clamp(Number(remembered), 0, 100));
    slider.addEventListener('input', () => storePreference(key, slider.value));
  }
  graphicsQualityInput.value = Object.hasOwn(graphicsProfiles, storedGraphics) ? storedGraphics : defaultGraphics;
  manualGearboxInput.checked = readPreference('hm-drive-manual-gearbox') === 'on';
  manualGearboxInput.addEventListener('change', () => {
    requestedGear = 0;
    storePreference('hm-drive-manual-gearbox', manualGearboxInput.checked ? 'on' : 'off');
  });
  byId('gearDownButton').addEventListener('click', () => shiftManual(-1));
  byId('gearUpButton').addEventListener('click', () => shiftManual(1));
  graphicsQualityInput.addEventListener('change', () => {
    const quality = graphicsQualityInput.value;
    if (!Object.hasOwn(graphicsProfiles, quality)) return;
    graphics = graphicsProfiles[quality];
    storePreference('hm-drive-graphics', quality);
    sceneCache.clear();
    satelliteSceneCache.clear();
    resize();
  });
  byId('recordCache').addEventListener('click',()=>requestSurvival('record',survivalWorld?.container?.key));
  byId('survivalCall').addEventListener('click',()=>requestSurvival('distress'));
  byId('stopWork').addEventListener('click',()=>requestSurvival('cancel-work'));
  byId('carryFriend').addEventListener('click',()=>requestSurvival('carry',null,survivalWorld?.self.casualty));
  byId('careFriend').addEventListener('click',()=>requestSurvival('treat',null,survivalWorld?.self.patient));
  byId('braceDoor').addEventListener('click',()=>requestSurvival('fortify'));
  byId('packGenerator').addEventListener('click',()=>requestSurvival('pack-generator'));
  byId('generatorButton').addEventListener('click',e=>requestSurvival('generator',null,e.currentTarget.dataset.action));
  byId('radioHelp').addEventListener('click',()=>requestSurvival('radio',null,'help'));
  byId('radioDanger').addEventListener('click',()=>requestSurvival('radio',null,'danger'));
  byId('markShelter').addEventListener('click', () => requestSurvival('shelter'));
  gameMenuButton.addEventListener('click', () => setGameMenu(true));
  fullscreenButton.addEventListener('click', toggleFullscreen);
  for (const name of ['fullscreenchange','webkitfullscreenchange']) document.addEventListener(name, () => {
    syncFullscreen();
    clearInput();
    requestAnimationFrame(resize);
  });
  for (const name of ['fullscreenerror','webkitfullscreenerror']) document.addEventListener(name,fullscreenError);
  closeGameMenu.addEventListener('click', () => setGameMenu(false));
  gameMenu.addEventListener('cancel', (event) => { event.preventDefault(); setGameMenu(false); });
  gameMenu.addEventListener('click', (event) => { if (event.target === gameMenu) setGameMenu(false); });
  settingsButton.addEventListener('click', () => {
    settingsFromMenu = Boolean(gameMenu.open);
    setGameMenu(false);
    setSettings(true);
  });
  const settingsTabs = ['settingsView', 'settingsCar', 'settingsSound'].map((id) => [byId(`${id}Tab`), byId(id)]);
  function selectSettingsPage(index) {
    settingsTabs.forEach(([tab, pane], i) => {
      const current = i === index;
      pane.hidden = !current;
      tab.tabIndex = current ? 0 : -1;
      tab.setAttribute('aria-selected', String(current));
    });
  }
  settingsTabs.forEach(([tab], index) => {
    tab.addEventListener('click', () => selectSettingsPage(index));
    tab.addEventListener('keydown', (event) => {
      const offset = { ArrowLeft: -1, ArrowRight: 1, Home: -index, End: settingsTabs.length - index - 1 }[event.key];
      if (offset === undefined) return;
      event.preventDefault();
      const next = (index + offset + settingsTabs.length) % settingsTabs.length;
      selectSettingsPage(next);
      settingsTabs[next][0].focus();
    });
  });
  byId('raceButton').addEventListener('click', () => { setGameMenu(false); });
  closeSettingsButton.addEventListener('click', () => setSettings(false));
  settingsPanel.addEventListener('cancel', (event) => {
    event.preventDefault();
    setSettings(false);
  });
  settingsPanel.addEventListener('click', (event) => {
    if (event.target === settingsPanel) setSettings(false);
  });
  colorInput.addEventListener('input', () => {
    carColor = colorInput.value;
    storePreference('hm-drive-color', carColor);
  });
  carModelInput.addEventListener('change', () => {
    selectedCar = normalizeId(carModelInput.value);
    showCarSelection();
    storePreference('hm-drive-model', selectedCar);
  });
  driftToggle.addEventListener('change', () => setDrift(driftToggle.checked));
  densityInput.addEventListener('input', () => {
    configureTraffic();
    storePreference('hm-drive-traffic', densityInput.value);
  });

  const adminDialog = byId('gameAdmin');
  const adminForm = byId('gameAdminForm');
  const adminPassword = byId('gameAdminPassword');
  const adminFields = byId('gameAdminSettings');
  const adminApply = byId('gameAdminApply');
  const adminStatus = byId('gameAdminStatus');
  const adminInputs = { trafficDensity: byId('gameAdminTraffic'), policeMaxCrews: byId('gameAdminCrews'),
    wantedSeconds: byId('gameAdminWanted') };
  let adminRequest = null;
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey && event.altKey && event.code === 'KeyG' && !adminDialog.open) {
      event.preventDefault();
      adminDialog.showModal();
    }
  });
  byId('gameAdminClose').addEventListener('click', () => adminDialog.close());
  adminDialog.addEventListener('close', () => {
    adminRequest?.abort();
    adminPassword.value = '';
    adminFields.hidden = adminFields.disabled = true;
    adminApply.textContent = 'Открыть настройки';
    adminStatus.textContent = '';
  });
  adminForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (adminRequest) return;
    const updating = !adminFields.disabled;
    const settings = updating ? Object.fromEntries(Object.entries(adminInputs).map(([key, input]) => [key, input.valueAsNumber])) : undefined;
    adminApply.disabled = true;
    adminRequest = new AbortController();
    try {
      const response = await fetch('/game-admin', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: adminPassword.value, settings }), signal: adminRequest.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      for (const [key, input] of Object.entries(adminInputs)) input.value = data[key];
      adminFields.hidden = adminFields.disabled = false;
      adminApply.textContent = 'Применить';
      adminStatus.textContent = updating ? 'Настройки применены.' : '';
    } catch (error) {
      if (adminDialog.open && !adminRequest.signal.aborted) adminStatus.textContent = error.message;
    } finally {
      adminRequest = null;
      adminApply.disabled = false;
    }
  });
  imageryModeInput.addEventListener('change', () => {
    if(gpuWanted && !['vector','archive'].includes(imageryModeInput.value)){
      previousBackground=null;
      setGpu(false);
    }
    imageryMode = imageryModeInput.value;
    storePreference(googleProfile ? 'hm-drive-google-imagery' : 'hm-drive-imagery', imageryMode);
    syncImagerySettings();
    lastMap = 0;
    redrawOverview();
  });
  ferryButton.addEventListener('click', boardFerry);
  byId('zoomInButton').addEventListener('click', () => changeCamera(1));
  byId('zoomOutButton').addEventListener('click', () => changeCamera(-1));
  window.addEventListener('resize', resize);
  window.addEventListener('resize', () => {
    redrawOverview();
    earthAtlas.redraw();
  });
  const storedColor = readPreference('hm-drive-color');
  if (/^#[0-9a-f]{6}$/i.test(storedColor || '')) colorInput.value = storedColor;
  carColor = colorInput.value || carColor;
  function showCarSelection() {
    const model = carModels[selectedCar];
    const drive = { fwd: 'передний', rwd: 'задний', awd: 'полный' }[model.drive];
    carModelInput.value = selectedCar;
    byId('carSpecs').textContent = `${model.variant} · ${Math.round(model.powerKw / 0.7355)} л. с. · ${model.torqueNm} Н·м · ${model.topSpeedKph} км/ч · привод ${drive}`;
  }
  for (const id of carCatalog) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = carModels[id].name;
    carModelInput.append(option);
    const choice = document.createElement('option');
    choice.value = `car:${id}`;
    choice.textContent = carModels[id].name;
    explorationVehicle.append(choice);
  }
  for (const [type, spec] of Object.entries(window.WorldActors.types)) {
    if (!spec.controls) continue;
    const choice = document.createElement('option');
    choice.value = type;
    choice.textContent = spec.name;
    explorationVehicle.append(choice);
  }
  selectedCar = normalizeId(readPreference('hm-drive-model'));
  driftToggle.checked = readPreference('hm-drive-drift') === 'on';
  showCarSelection();
  showSoundState();
  const storedDensity = readPreference('hm-drive-traffic');
  if (storedDensity !== null && Number.isFinite(Number(storedDensity))) densityInput.value = storedDensity;
  configureTraffic();
  setupWorld();
  prepareFerries();
  fitDistrict();
  reset();
  resize();
  if(readPreference(viewKey)==='on')setGpu(true,false);
  requestAnimationFrame(frame);
  window.requestIdleCallback?.(prepareAudio, { timeout: 500 });
})();
