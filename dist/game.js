(() => {
  'use strict';

  const city = window.CityData;
  const art = window.CityArt;
  const byId = (id) => document.getElementById(id);
  const canvas = byId('gameCanvas');
  const view = canvas.getContext('2d', { alpha: false });
  const miniMap = byId('miniMap');
  const overview = byId('overviewCanvas');
  const mapPanel = byId('mapPanel');
  const mapButton = byId('mapButton');
  const closeMapButton = byId('closeMapButton');
  const soundButton = byId('soundButton');
  const speedValue = byId('speedValue');
  const speedDial = speedValue.closest('.dashboard');
  const gearValue = byId('gearValue');
  const locationValue = byId('districtValue');
  const width = city.width;
  const height = city.height;
  const water = city.water || [];
  const parks = city.parks || [];
  const landmarks = city.landmarks || [];
  const metersPerUnit = city.metersPerUnit || 1;
  const tau = Math.PI * 2;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const distance = (x, y, otherX, otherY) => Math.hypot(x - otherX, y - otherY);
  const isNamed = (road) => typeof road.name === 'string' && road.name.trim();
  const roads = city.roads.map((road) => ({ ...road, width: road.width || (isNamed(road) ? 7 : 4.5) }));

  const tileSize = 128;
  const tileColumns = Math.ceil(width / tileSize);
  const tileRows = Math.ceil(height / tileSize);
  const tiles = Array.from({ length: tileColumns * tileRows }, () => ({ segments: [], buildings: [], trees: [], props: [] }));
  const tileAt = (x, y) => tiles[clamp(Math.floor(y / tileSize), 0, tileRows - 1) * tileColumns + clamp(Math.floor(x / tileSize), 0, tileColumns - 1)];

  function useTiles(x, y, endX, endY, visit) {
    const minY = clamp(Math.floor(y / tileSize), 0, tileRows - 1);
    const maxY = clamp(Math.floor(endY / tileSize), 0, tileRows - 1);
    const minX = clamp(Math.floor(x / tileSize), 0, tileColumns - 1);
    const maxX = clamp(Math.floor(endX / tileSize), 0, tileColumns - 1);
    for (let row = minY; row <= maxY; row++) {
      for (let col = minX; col <= maxX; col++) visit(tiles[row * tileColumns + col]);
    }
  }

  const segments = [];
  for (const road of roads) {
    for (let i = 1; i < road.points.length; i++) {
      const [x, y] = road.points[i - 1];
      const [endX, endY] = road.points[i];
      const dx = endX - x;
      const dy = endY - y;
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      const segment = { x, y, endX, endY, dx, dy, length, road };
      segments.push(segment);
      useTiles(Math.min(x, endX) - 62, Math.min(y, endY) - 62, Math.max(x, endX) + 62, Math.max(y, endY) + 62, (tile) => tile.segments.push(segment));
    }
  }

  function pointInPolygon(x, y, coordinates) {
    let inside = false;
    for (let i = 0, j = coordinates.length - 1; i < coordinates.length; j = i++) {
      const [ax, ay] = coordinates[i];
      const [bx, by] = coordinates[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  }

  function segmentDistance(x, y, segment) {
    const along = clamp(((x - segment.x) * segment.dx + (y - segment.y) * segment.dy) / (segment.length * segment.length), 0, 1);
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

  const mapRoads = new Map();
  for (const road of roads) {
    if (!mapRoads.has(road.width)) mapRoads.set(road.width, new Path2D());
    const lines = mapRoads.get(road.width);
    lines.moveTo(road.points[0][0], road.points[0][1]);
    for (const point of road.points.slice(1)) lines.lineTo(point[0], point[1]);
  }

  function dry(x, y) {
    return !water.some((polygon) => pointInPolygon(x, y, polygon));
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

  function indexBuilding(building) {
    const { x, y, width, height, points } = building;
    const radius = Math.hypot(width, height) / 2;
    const bounds = points ? boundsOf(points) : { left: x - radius, top: y - radius, right: x + radius, bottom: y + radius };
    building.radius = radius;
    useTiles(bounds.left - 5, bounds.top - 5, bounds.right + 5, bounds.bottom + 5, (tile) => tile.buildings.push(building));
  }

  function populate() {
    for (const entry of city.buildings || []) {
      if (!entry.points) {
        indexBuilding(entry);
        continue;
      }
      const { left, top, right, bottom } = boundsOf(entry.points);
      indexBuilding({
        ...entry,
        x: (left + right) / 2,
        y: (top + bottom) / 2,
        width: right - left,
        height: bottom - top,
        variant: Math.floor(random() * 8),
      });
    }

    for (let row = 0; row < tileRows; row++) {
      for (let column = 0; column < tileColumns; column++) {
        const originX = column * tileSize;
        const originY = row * tileSize;
        const tile = tiles[row * tileColumns + column];
        if (!tile.segments.length && !tile.buildings.length) continue;
        for (let i = 0; i < 27; i++) {
          const x = originX + random() * tileSize;
          const y = originY + random() * tileSize;
          const size = 1.45 + random() * 3.35;
          if (x > width || y > height || !dry(x, y) || roadClearance(x, y) < size + 0.8) continue;
          if (tile.buildings.some((building) => distance(x, y, building.x, building.y) < building.radius + size + 0.6)) continue;
          const grove = Math.sin(x * 0.027 + Math.cos(y * 0.034)) * Math.cos(y * 0.032);
          const park = parks.some((polygon) => pointInPolygon(x, y, polygon));
          if (random() > (park ? 0.86 : 0.3 + Math.max(0, grove) * 0.46)) continue;
          const tree = { x, y, size, variant: Math.floor(random() * 8) };
          useTiles(x - size - 3, y - size - 3, x + size + 3, y + size + 3, (neighbor) => neighbor.trees.push(tree));
        }
      }
    }

    for (const segment of segments) {
      if (segment.road.width < 6.5 || segment.length < 19 || random() > 0.14) continue;
      const angle = Math.atan2(segment.dy, segment.dx);
      const along = 0.28 + random() * 0.43;
      const offset = (segment.road.width / 2 - 1.04) * (random() < 0.5 ? -1 : 1);
      const x = segment.x + segment.dx * along - Math.sin(angle) * offset;
      const y = segment.y + segment.dy * along + Math.cos(angle) * offset;
      if (distance(x, y, city.spawn.x, city.spawn.y) < 24 || !dry(x, y)) continue;
      const otherRoad = tileAt(x, y).segments.some((candidate) => candidate.road !== segment.road && segmentDistance(x, y, candidate) < candidate.road.width / 2 + 3);
      if (otherRoad) continue;
      const prop = { x, y, angle, color: ['#a9a092', '#65818b', '#8b6e64', '#959982'][Math.floor(random() * 4)] };
      useTiles(x - 3, y - 3, x + 3, y + 3, (tile) => tile.props.push(prop));
    }
  }

  function paintWater(ctx, x, y) {
    for (const polygon of water) {
      ctx.beginPath();
      path(ctx, polygon, true);
      ctx.save();
      ctx.clip();
      ctx.fillStyle = '#315a65';
      ctx.fillRect(x - 1, y - 1, tileSize + 2, tileSize + 2);
      ctx.strokeStyle = '#80a2984a';
      ctx.lineWidth = 4.4;
      ctx.stroke();
      ctx.strokeStyle = '#acbda878';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      for (let i = 0; i < 35; i++) {
        const startX = x + random() * (tileSize - 16);
        const startY = y + random() * (tileSize - 2) + 1;
        const length = 2 + random() * 13;
        ctx.strokeStyle = i % 4 === 0 ? '#dce9df38' : '#b0d4cb28';
        ctx.lineWidth = i % 4 === 0 ? 0.32 : 0.2;
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.quadraticCurveTo(startX + length * 0.45, startY + 0.6, startX + length, startY - 0.75);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function paintParkedCar(ctx, prop) {
    ctx.save();
    ctx.translate(prop.x, prop.y);
    ctx.rotate(prop.angle);
    ctx.fillStyle = '#262d2caa';
    ctx.fillRect(-2.1, -0.65, 4.5, 2.05);
    ctx.fillStyle = prop.color;
    ctx.fillRect(-2.12, -0.89, 4.24, 1.78);
    ctx.fillStyle = '#354748';
    ctx.fillRect(-1.15, -0.72, 0.85, 1.44);
    ctx.fillRect(0.55, -0.72, 0.66, 1.44);
    ctx.restore();
  }

  const roofs = ['#8a6552', '#796653', '#818278', '#667772', '#786155', '#9a7c63', '#8c9082', '#676e64'];

  function paintBuilding(ctx, building) {
    const { points, x, y, width, height, angle, variant } = building;
    if (!points) {
      art.drawBuilding(ctx, x, y, width, height, angle || 0, variant || 0);
      return;
    }
    ctx.save();
    ctx.translate(1.3, 2.5);
    shape(ctx, points, '#26382b6d');
    ctx.restore();
    ctx.beginPath();
    path(ctx, points, true);
    ctx.fillStyle = roofs[variant % roofs.length];
    ctx.fill();
    ctx.strokeStyle = '#2d372d77';
    ctx.lineWidth = 0.36;
    ctx.stroke();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#221e2133';
    if (width >= height) {
      ctx.fillRect(x - width / 2, y, width, height / 2);
      ctx.fillStyle = '#eadac158';
      ctx.fillRect(x - width / 2, y - 0.2, width, 0.4);
    } else {
      ctx.fillRect(x, y - height / 2, width / 2, height);
      ctx.fillStyle = '#eadac158';
      ctx.fillRect(x - 0.2, y - height / 2, 0.4, height);
    }
    ctx.restore();
  }

  function paintRoadTile(ctx, tile) {
    const groups = new Map();
    for (const segment of tile.segments) {
      if (!groups.has(segment.road.width)) groups.set(segment.road.width, new Path2D());
      const lines = groups.get(segment.road.width);
      lines.moveTo(segment.x, segment.y);
      lines.lineTo(segment.endX, segment.endY);
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [roadWidth, lines] of groups) {
      ctx.strokeStyle = '#333f35';
      ctx.lineWidth = roadWidth + 1.8;
      ctx.stroke(lines);
      ctx.strokeStyle = '#918b77';
      ctx.lineWidth = roadWidth + 1.05;
      ctx.stroke(lines);
    }
    const narrowFirst = [...groups.entries()].sort((a, b) => a[0] - b[0]);
    for (const [roadWidth, lines] of narrowFirst) {
      ctx.strokeStyle = roadWidth >= 8 ? '#6c7066' : roadWidth >= 5 ? '#626860' : '#777766';
      ctx.lineWidth = roadWidth;
      ctx.stroke(lines);
    }
    ctx.lineCap = 'butt';
    ctx.setLineDash([1.8, 2.05]);
    ctx.strokeStyle = '#ddd6b184';
    ctx.lineWidth = 0.2;
    for (const [roadWidth, lines] of narrowFirst) {
      if (roadWidth >= 8.5) ctx.stroke(lines);
    }
    ctx.setLineDash([]);
  }

  const sceneCache = new Map();
  const tileResolution = 3;

  function makeSceneTile(column, row) {
    const index = row * tileColumns + column;
    const content = tiles[index];
    const scene = document.createElement('canvas');
    scene.width = tileSize * tileResolution;
    scene.height = tileSize * tileResolution;
    const ctx = scene.getContext('2d', { alpha: false });
    const x = column * tileSize;
    const y = row * tileSize;
    ctx.setTransform(tileResolution, 0, 0, tileResolution, -x * tileResolution, -y * tileResolution);
    ctx.fillStyle = '#52644d';
    ctx.fillRect(x - 1, y - 1, tileSize + 2, tileSize + 2);
    for (const park of parks) shape(ctx, park, '#465b44');
    const oldSeed = seed;
    seed = 170581 + index * 12227;
    for (let i = 0; i < 650; i++) {
      const speckX = x + random() * tileSize;
      const speckY = y + random() * tileSize;
      ctx.fillStyle = ['#bbaa7a27', '#3142363c', '#a4ab802e'][i % 3];
      ctx.fillRect(speckX, speckY, 0.18 + random() * 0.82, 0.18 + random() * 0.57);
    }
    paintWater(ctx, x, y);
    seed = oldSeed;
    paintRoadTile(ctx, content);
    for (const prop of content.props) paintParkedCar(ctx, prop);
    for (const building of content.buildings) paintBuilding(ctx, building);
    for (const tree of content.trees) art.drawTree(ctx, tree.x, tree.y, tree.size, tree.variant);
    return scene;
  }

  function sceneTile(column, row) {
    const key = row * tileColumns + column;
    const cached = sceneCache.get(key);
    if (cached) {
      sceneCache.delete(key);
      sceneCache.set(key, cached);
      return cached;
    }
    const scene = makeSceneTile(column, row);
    sceneCache.set(key, scene);
    if (sceneCache.size > 84) sceneCache.delete(sceneCache.keys().next().value);
    return scene;
  }

  populate();

  const car = { x: 0, y: 0, angle: 0, speed: 0, drift: 0 };
  const camera = { x: 0, y: 0, zoom: 6, mode: 1 };
  const keys = new Set();
  const touch = new Map();
  const particles = [];
  const skidMarks = [];
  const codeActions = {
    KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
    KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'brake',
  };
  function action(name) {
    for (const key of keys) if (codeActions[key] === name) return true;
    for (const pressed of touch.values()) if (pressed === name) return true;
    return false;
  }
  let mapOpen = false;
  let lastFrame = 0;
  let lastMap = 0;
  let lastStreet = '';
  let dustTime = 0;
  let viewportWidth = 1;
  let viewportHeight = 1;
  let ratio = 1;
  let audio = null;
  let muted = true;

  function reset() {
    Object.assign(car, city.spawn, { speed: 0, drift: 0 });
    camera.x = car.x;
    camera.y = car.y;
    particles.length = 0;
    skidMarks.length = 0;
  }

  function hitsBuilding(x, y) {
    for (const building of tileAt(x, y).buildings) {
      if (distance(x, y, building.x, building.y) > building.radius + 0.2) continue;
      if (building.points) {
        if (pointInPolygon(x, y, building.points)) return true;
        continue;
      }
      const dx = x - building.x;
      const dy = y - building.y;
      const cosine = Math.cos(building.angle || 0);
      const sine = Math.sin(building.angle || 0);
      if (Math.abs(dx * cosine + dy * sine) < building.width / 2 && Math.abs(dy * cosine - dx * sine) < building.height / 2) return true;
    }
    return false;
  }

  function hitsProps(x, y) {
    for (const prop of tileAt(x, y).props) {
      const dx = x - prop.x;
      const dy = y - prop.y;
      const cosine = Math.cos(prop.angle);
      const sine = Math.sin(prop.angle);
      if (Math.abs(dx * cosine + dy * sine) < 2.08 && Math.abs(dy * cosine - dx * sine) < 0.86) return true;
    }
    return tileAt(x, y).trees.some((tree) => tree.size > 3.5 && distance(x, y, tree.x, tree.y) < 0.45);
  }

  function blocked(x, y, angle) {
    if (x < 2.5 || y < 2.5 || x > width - 2.5 || y > height - 2.5) return true;
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    for (const length of [-1.94, 0, 1.94]) {
      for (const side of [-0.78, 0.78]) {
        const sampleX = x + cosine * length - sine * side;
        const sampleY = y + sine * length + cosine * side;
        if ((!dry(sampleX, sampleY) && roadClearance(sampleX, sampleY) > -0.18) || hitsBuilding(sampleX, sampleY) || hitsProps(sampleX, sampleY)) return true;
      }
    }
    return false;
  }

  function dust(x, y, amount) {
    particles.push({ x, y, radius: 0.25 + random() * 0.45, dx: (random() - 0.5) * 4.5, dy: (random() - 0.5) * 4, life: amount });
    if (particles.length > 60) particles.shift();
  }

  function updateCar(dt) {
    const forward = action('up');
    const reverse = action('down');
    const brake = action('brake');
    const turn = Number(action('right')) - Number(action('left'));
    const paved = roadClearance(car.x, car.y) < 0;
    const topSpeed = paved ? 37.5 : 13.5;
    const previousSpeed = car.speed;

    if (brake) car.speed = Math.sign(car.speed) * Math.max(0, Math.abs(car.speed) - 12 * dt);
    else if (forward) car.speed += (car.speed < -0.5 ? 9 : (paved ? 6.2 : 3.9) * (1 - Math.max(0, car.speed) / 53)) * dt;
    else if (reverse) car.speed -= (car.speed > 0.5 ? 10 : 3.6) * dt;
    else car.speed *= Math.max(0, 1 - (paved ? 0.52 : 1.2) * dt);
    if (car.speed > topSpeed) car.speed = Math.max(topSpeed, car.speed - (paved ? 5 : 9) * dt);
    car.speed = Math.max(car.speed, -8.2);
    if (!forward && !reverse && Math.abs(car.speed) < 0.08) car.speed = 0;

    const direction = Math.sign(car.speed);
    const absSpeed = Math.abs(car.speed);
    const turning = Math.min(absSpeed / 4.5, 1.55) / (1 + 0.0034 * absSpeed * absSpeed) * (brake ? 1.55 : 1);
    const angle = car.angle + turn * turning * direction * dt;
    car.drift += (turn * Math.min(absSpeed / 29, 1) * (brake ? 5.4 : 1.2) - car.drift) * Math.min(1, dt * 6.5);
    const dx = (Math.cos(angle) * car.speed + Math.sin(angle) * car.drift) * dt;
    const dy = (Math.sin(angle) * car.speed - Math.cos(angle) * car.drift) * dt;
    const x = car.x + dx;
    const y = car.y + dy;
    if (blocked(x, y, angle)) {
      if (!blocked(car.x, car.y, angle)) car.angle = angle;
      car.speed = -direction * Math.min(1.9, Math.abs(previousSpeed) * 0.2);
      car.drift = 0;
      if (Math.abs(previousSpeed) > 7) dust(x, y, 0.55);
    } else {
      car.angle = angle % tau;
      car.x = x;
      car.y = y;
    }

    dustTime -= dt;
    if (dustTime <= 0 && Math.abs(car.speed) > 3.4 && (!paved || (brake && turn))) {
      dustTime = 0.035;
      const rearX = car.x - Math.cos(car.angle) * 1.42;
      const rearY = car.y - Math.sin(car.angle) * 1.42;
      dust(rearX, rearY, paved ? 0.4 : 0.64);
      if (paved && brake) {
        for (const side of [-1, 1]) skidMarks.push({ x: rearX + Math.sin(car.angle) * side * 0.68, y: rearY - Math.cos(car.angle) * side * 0.68, angle: car.angle });
        if (skidMarks.length > 160) skidMarks.splice(0, 2);
      }
    }
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    viewportWidth = rect.width || window.innerWidth;
    viewportHeight = rect.height || window.innerHeight;
    ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(viewportWidth * ratio);
    canvas.height = Math.round(viewportHeight * ratio);
    lastMap = 0;
  }

  function paintScene(dt) {
    const center = Math.min(viewportWidth, viewportHeight);
    const baseZoom = clamp(center / 130, 5, 8.15);
    const zoom = baseZoom * [0.66, 1, 1.38][camera.mode];
    const motion = 1 - Math.exp(-dt * 5);
    const forward = clamp(car.speed * 0.68, -8, 26);
    camera.zoom += (zoom - camera.zoom) * motion;
    camera.x += (car.x + Math.cos(car.angle) * forward - camera.x) * motion;
    camera.y += (car.y + Math.sin(car.angle) * forward - camera.y) * motion;
    const zoomRatio = camera.zoom * ratio;
    const centerX = canvas.width / 2;
    const centerY = canvas.height * (viewportWidth < 580 ? 0.49 : 0.53);
    const left = camera.x - centerX / zoomRatio;
    const top = camera.y - centerY / zoomRatio;
    const endX = left + canvas.width / zoomRatio;
    const endY = top + canvas.height / zoomRatio;
    view.setTransform(1, 0, 0, 1, 0, 0);
    view.fillStyle = '#35483d';
    view.fillRect(0, 0, canvas.width, canvas.height);
    view.setTransform(zoomRatio, 0, 0, zoomRatio, -left * zoomRatio, -top * zoomRatio);
    const minColumn = clamp(Math.floor(left / tileSize), 0, tileColumns - 1);
    const maxColumn = clamp(Math.floor(endX / tileSize), 0, tileColumns - 1);
    const minRow = clamp(Math.floor(top / tileSize), 0, tileRows - 1);
    const maxRow = clamp(Math.floor(endY / tileSize), 0, tileRows - 1);
    for (let row = minRow; row <= maxRow; row++) {
      for (let column = minColumn; column <= maxColumn; column++) {
        view.drawImage(sceneTile(column, row), column * tileSize, row * tileSize, tileSize, tileSize);
      }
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
    view.save();
    view.translate(car.x, car.y);
    view.rotate(car.angle);
    view.scale(4.12 / 30.9, 1.65 / 14.4);
    art.drawCar(view, 0, 0, 0, { braking: action('brake') || (action('down') && car.speed > 0.55), headlights: true });
    view.restore();
  }

  function sizeMap(target) {
    const box = target.getBoundingClientRect();
    const mapWidth = Math.max(1, Math.round(box.width));
    const mapHeight = Math.max(1, Math.round(box.height));
    const pixelWidth = Math.round(mapWidth * ratio);
    const pixelHeight = Math.round(mapHeight * ratio);
    if (target.width !== pixelWidth || target.height !== pixelHeight) {
      target.width = pixelWidth;
      target.height = pixelHeight;
    }
    return { mapWidth, mapHeight };
  }

  function paintScale(ctx, scale, mapWidth, mapHeight, full) {
    const available = Math.min(mapWidth * 0.46, 106);
    const distances = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];
    const meters = distances.findLast((distance) => distance * scale / metersPerUnit <= available) || 10;
    const lineWidth = meters * scale / metersPerUnit;
    const label = meters >= 1000 ? `${meters / 1000} км` : `${meters} м`;
    const x = full ? 15 : 7;
    const y = mapHeight - (full ? 14 : 8);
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

  function paintMap(target, full) {
    const { mapWidth, mapHeight } = sizeMap(target);
    const ctx = target.getContext('2d');
    const scale = full ? Math.min((mapWidth - 24) / width, (mapHeight - 28) / height) : Math.min(mapWidth, mapHeight) / 285;
    if (scale <= 0) return;
    const centerX = full ? width / 2 : car.x;
    const centerY = full ? height / 2 : car.y;
    const left = mapWidth / 2 - centerX * scale;
    const top = mapHeight / 2 - centerY * scale;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#15242a';
    ctx.fillRect(0, 0, mapWidth, mapHeight);
    ctx.translate(left, top);
    ctx.scale(scale, scale);
    ctx.fillStyle = '#253735';
    ctx.fillRect(0, 0, width, height);
    for (const polygon of parks) shape(ctx, polygon, '#2d4440');
    for (const polygon of water) shape(ctx, polygon, '#234d5c');
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const [roadWidth, lines] of mapRoads) {
      ctx.strokeStyle = roadWidth < 5 ? '#586a65' : roadWidth < 8 ? '#8f9280' : '#c4ad8c';
      ctx.lineWidth = Math.max(roadWidth * (full ? 1.28 : 0.52), (full ? 0.66 : 0.85) / scale);
      ctx.stroke(lines);
    }

    if (full) {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const occupied = [];
      ctx.font = '500 12px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      for (const landmark of landmarks) {
        const x = left + landmark.x * scale;
        const y = top + landmark.y * scale;
        ctx.fillStyle = '#e4b17d';
        ctx.beginPath();
        ctx.arc(x, y, 2.7, 0, tau);
        ctx.fill();
        const labelWidth = ctx.measureText(landmark.name).width;
        const labelX = x + 7 + labelWidth < mapWidth - 4 ? x + 7 : x - 7 - labelWidth;
        const labelY = y < 16 ? y + 14 : y - 7;
        if (mapWidth < 480 || occupied.some((item) => labelX < item.end + 4 && labelX + labelWidth > item.start - 4 && Math.abs(labelY - item.y) < 13)) continue;
        occupied.push({ start: labelX, end: labelX + labelWidth, y: labelY });
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#172927';
        ctx.strokeText(landmark.name, labelX, labelY);
        ctx.fillStyle = '#e9e0ca';
        ctx.fillText(landmark.name, labelX, labelY);
      }
    }

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    paintScale(ctx, scale, mapWidth, mapHeight, full);
    const markerX = left + car.x * scale;
    const markerY = top + car.y * scale;
    ctx.translate(markerX, markerY);
    ctx.rotate(car.angle);
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, tau);
    ctx.fillStyle = '#e9a66a37';
    ctx.fill();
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
  }

  function setMap(nextOpen) {
    if (mapOpen === nextOpen) return;
    mapOpen = nextOpen;
    keys.clear();
    touch.clear();
    for (const button of document.querySelectorAll('[data-action]')) button.classList.remove('is-pressed');
    mapButton.setAttribute('aria-expanded', String(nextOpen));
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
    if (nextOpen) requestAnimationFrame(() => paintMap(overview, true));
    else mapButton.focus();
  }

  function toggleSound() {
    muted = !muted;
    if (!muted && !audio) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (Audio) {
        const context = new Audio();
        const wave = context.createOscillator();
        const filter = context.createBiquadFilter();
        const volume = context.createGain();
        wave.type = 'sawtooth';
        filter.type = 'lowpass';
        volume.gain.value = 0;
        wave.connect(filter).connect(volume).connect(context.destination);
        wave.start();
        audio = { context, wave, filter, volume };
      } else muted = true;
    }
    if (!muted && audio?.context.state === 'suspended') audio.context.resume().catch(() => {});
    soundButton.setAttribute('aria-pressed', String(!muted));
    soundButton.setAttribute('aria-label', muted ? 'Включить звук' : 'Выключить звук');
  }

  function updateHud() {
    const speed = Math.round(Math.abs(car.speed) * metersPerUnit * 3.6);
    const gear = car.speed < -0.45 ? 'R' : speed > 94 ? '5' : speed > 67 ? '4' : speed > 42 ? '3' : speed > 20 ? '2' : speed > 1 ? '1' : 'N';
    speedValue.textContent = String(speed).padStart(2, '0');
    gearValue.textContent = gear;
    speedDial.style.setProperty('--speed-progress', `${clamp(speed / 135, 0, 1) * 100}%`);
    const street = closestStreet(car.x, car.y)?.name || 'Козьмодемьянск';
    if (street !== lastStreet) {
      lastStreet = street;
      locationValue.textContent = street;
    }
    if (audio) {
      const currentTime = audio.context.currentTime;
      audio.wave.frequency.setTargetAtTime(37 + speed * 0.47 + (action('up') ? 12 : 0), currentTime, 0.09);
      audio.filter.frequency.setTargetAtTime(105 + speed * 1.3, currentTime, 0.11);
      audio.volume.gain.setTargetAtTime(muted || mapOpen || document.hidden ? 0 : 0.042 + speed * 0.0002, currentTime, 0.09);
    }
  }

  function frame(now) {
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.035) : 1 / 60;
    lastFrame = now;
    if (!mapOpen) updateCar(dt);
    paintScene(dt);
    if (now - lastMap > 78 || !lastMap) {
      lastMap = now;
      updateHud();
      paintMap(miniMap, false);
    }
    requestAnimationFrame(frame);
  }

  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyM' || (mapOpen && event.code === 'Escape')) {
      event.preventDefault();
      if (!event.repeat) setMap(!mapOpen);
      return;
    }
    if (mapOpen) return;
    if (event.code === 'KeyR' && !event.repeat) reset();
    if (event.code === 'KeyV' && !event.repeat) toggleSound();
    if (event.code === 'Equal' || event.code === 'NumpadAdd') camera.mode = Math.min(2, camera.mode + 1);
    if (event.code === 'Minus' || event.code === 'NumpadSubtract') camera.mode = Math.max(0, camera.mode - 1);
    if (!codeActions[event.code]) return;
    if (event.code === 'Space' && document.activeElement?.matches('button')) return;
    event.preventDefault();
    keys.add(event.code);
  });
  document.addEventListener('keyup', (event) => keys.delete(event.code));
  window.addEventListener('blur', () => {
    keys.clear();
    touch.clear();
    document.querySelectorAll('.is-pressed').forEach((button) => button.classList.remove('is-pressed'));
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && audio) audio.volume.gain.setTargetAtTime(0, audio.context.currentTime, 0.05);
  });

  for (const button of document.querySelectorAll('[data-action]')) {
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      touch.set(event.pointerId, button.dataset.action);
      button.classList.add('is-pressed');
    });
    for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(eventName, (event) => {
        touch.delete(event.pointerId);
        if (![...touch.values()].includes(button.dataset.action)) button.classList.remove('is-pressed');
      });
    }
  }

  canvas.addEventListener('pointerdown', () => canvas.focus());
  mapButton.addEventListener('click', () => setMap(!mapOpen));
  closeMapButton.addEventListener('click', () => setMap(false));
  mapPanel.addEventListener('cancel', (event) => {
    event.preventDefault();
    setMap(false);
  });
  mapPanel.addEventListener('click', (event) => {
    if (event.target === mapPanel) setMap(false);
  });
  byId('resetButton').addEventListener('click', () => { reset(); canvas.focus(); });
  soundButton.addEventListener('click', () => { toggleSound(); canvas.focus(); });
  byId('zoomInButton')?.addEventListener('click', () => { camera.mode = Math.min(2, camera.mode + 1); canvas.focus(); });
  byId('zoomOutButton')?.addEventListener('click', () => { camera.mode = Math.max(0, camera.mode - 1); canvas.focus(); });
  window.addEventListener('resize', resize);
  window.addEventListener('resize', () => {
    if (mapOpen) requestAnimationFrame(() => paintMap(overview, true));
  });
  reset();
  resize();
  requestAnimationFrame(frame);
})();
