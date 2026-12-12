((root, factory) => {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EarthView = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  const radians = Math.PI / 180;
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const wrap = (lon) => ((lon + 180) % 360 + 360) % 360 - 180;
  const tileRoot = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/BlueMarble_ShadedRelief_Bathymetry/default/500m';

  function advance({ lat, lon, heading }, meters) {
    if (!meters) return { lat, lon, heading };
    const a = lat * radians, bearing = heading * radians, distance = meters / 6371008.8;
    const b = Math.asin(clamp(Math.sin(a) * Math.cos(distance) + Math.cos(a) * Math.sin(distance) * Math.cos(bearing), -1, 1));
    const east = Math.atan2(Math.sin(bearing) * Math.sin(distance) * Math.cos(a), Math.cos(distance) - Math.sin(a) * Math.sin(b));
    const reverse = Math.atan2(-Math.sin(east) * Math.cos(a), Math.cos(b) * Math.sin(a) - Math.sin(b) * Math.cos(a) * Math.cos(east));
    return { lat: b / radians, lon: wrap(lon + east / radians), heading: wrap(reverse / radians + 180) };
  }

  function visibleTiles(left, top, right, bottom, level) {
    const cells = [];
    const span = 288 / 2 ** level;
    const maxCol = Math.ceil(360 / span) - 1, maxRow = Math.ceil(180 / span) - 1;
    for (let row = Math.max(0, Math.floor((90 - top) / span)); row <= Math.min(maxRow, Math.ceil((90 - bottom) / span) - 1); row++) {
      for (let col = Math.max(0, Math.floor((left + 180) / span)); col <= Math.min(maxCol, Math.ceil((right + 180) / span) - 1); col++) {
        const west = -180 + col * span, north = 90 - row * span;
        cells.push({ key: `${level}/${row}/${col}`, west, north, span,
          width: Math.min(span, 180 - west), height: Math.min(span, north + 90) });
      }
    }
    return cells;
  }

  const maxZoom = 4096;

  function footprint(place, scale, zoom) {
    if (!place.bounds || zoom <= 1) return null;
    const { west, east, north, south } = place.bounds;
    const width = (east - west) * scale, height = (north - south) * scale;
    if (Math.min(width, height) < 11) return null;
    return { lon: (east + west) / 2, lat: (north + south) / 2, width, height };
  }

  function create(get, destinations = [], openDestination = () => {}) {
    const canvas = get('earthCanvas');
    const area = get('earthAtlas');
    const ctx = canvas.getContext('2d');
    const status = get('earthStatus');
    const flightButton = get('earthFlight');
    const flightControls = get('earthFlightControls');
    const destination = get('earthDestination');
    const openButton = get('earthOpenDestination');
    if (destination) {
      for (const { id, name } of [{ id: '', name: 'Игровые локации' }, ...destinations]) {
        const option = document.createElement('option');
        option.value = id;
        option.textContent = name;
        destination.append(option);
      }
      destination.addEventListener('change', () => {
        openButton.disabled = !destination.value;
        const place = destinations.find(({ id }) => id === destination.value);
        if (place) {
          setFlight(false);
          const box = place.bounds;
          if (box) {
            const { width, height } = transform();
            const fit = Math.max((box.east - box.west) * height, (box.north - box.south) * width);
            const zoom = 0.62 * width * height / Math.max(1, fit) / Math.max(1, Math.min(width / 360, height / 180));
            Object.assign(view, { lon: (box.west + box.east) / 2, lat: (box.north + box.south) / 2, zoom: clamp(zoom, 2, maxZoom) });
          } else {
            Object.assign(view, { lon: place.lon, lat: place.lat, zoom: 64 });
          }
          selected = place;
          redraw();
        }
      });
      openButton.addEventListener('click', () => { if (destination.value) openDestination(destination.value); });
    }
    const view = { lon: 0, lat: 0, zoom: 1 };
    const tiles = new Map();
    let base, selected, regionMarker, flight, drag, queued = false, lastFlight = 0, shownAt = 0;
    let inflight = 0, fallbackLevel = -1;

    function redraw() {
      if (area.hidden || queued) return;
      queued = true;
      requestAnimationFrame(paint);
    }

    function transform() {
      const { width, height, left, top } = canvas.getBoundingClientRect();
      return { width, height, left, top, scale: Math.min(width / 360, height / 180) * view.zoom };
    }

    function requestTile(cell) {
      if (tiles.has(cell.key) || inflight >= 6) return;
      const tile = { image: new Image(), loading: true };
      tile.image.decoding = 'async';
      tiles.set(cell.key, tile);
      inflight++;
      const finish = (ready) => {
        inflight--;
        tile.loading = false;
        tile.ready = ready;
        if (!ready) tile.image = null;
        redraw();
      };
      tile.image.onload = () => finish(true);
      tile.image.onerror = () => finish(false);
      tile.image.src = `${tileRoot}/${cell.key}.jpeg`;
    }

    function imagery(width, height, scale, ratio) {
      const left = view.lon - width / (2 * scale), right = view.lon + width / (2 * scale);
      const top = view.lat + height / (2 * scale), bottom = view.lat - height / (2 * scale);
      const level = scale * ratio < 13 ? -1 : clamp(Math.round(Math.log2(scale * ratio * 288 / 512)), 3, 7);
      let ready = 0;
      const wanted = new Map();
      for (let turn = Math.floor((left + 180) / 360); turn <= Math.floor((right + 180) / 360); turn++) {
        const offset = turn * 360;
        const start = (offset - 180 - left) * scale;
        const north = (top - 90) * scale;
        if (base?.naturalWidth) ctx.drawImage(base, start, north, 360 * scale, 180 * scale);
        if (level < 0) continue;
        for (const z of fallbackLevel >= 0 && fallbackLevel < level ? [fallbackLevel, level] : [level]) {
          for (const cell of visibleTiles(left - offset, top, right - offset, bottom, z)) {
            const tile = tiles.get(cell.key);
            if (!tile) {
              if (z === level) wanted.set(cell.key, cell);
              continue;
            }
            tiles.delete(cell.key);
            tiles.set(cell.key, tile);
            if (!tile.ready) continue;
            if (z === level) ready++;
            const pixels = tile.image.naturalWidth / cell.span;
            ctx.drawImage(tile.image, 0, 0, cell.width * pixels, cell.height * pixels,
              (cell.west + offset - left) * scale, (top - cell.north) * scale, cell.width * scale, cell.height * scale);
          }
        }
      }
      if (ready && !wanted.size) fallbackLevel = level;
      for (const cell of wanted.values()) requestTile(cell);
      for (const [key, tile] of tiles) {
        if (tiles.size <= 36) break;
        if (!tile.loading) tiles.delete(key);
      }
      return ready > 0;
    }

    function paint(now) {
      queued = false;
      if (area.hidden) return;
      if (flight) {
        const elapsed = lastFlight ? Math.min((now - lastFlight) / 1000, 0.05) : 0;
        lastFlight = now;
        if (elapsed > 0) Object.assign(flight, advance(flight, flight.speed / 3.6 * elapsed * 60));
        Object.assign(view, { lon: flight.lon, lat: flight.lat });
      }
      const { width, height, scale } = transform();
      if (!scale) return;
      const ratio = Math.min(2, devicePixelRatio || 1);
      const w = Math.round(width * ratio), h = Math.round(height * ratio);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = '#101f2b';
      ctx.fillRect(0, 0, width, height);
      const detail = imagery(width, height, scale, ratio);
      const xAt = (lon) => width / 2 + wrap(lon - view.lon) * scale;
      const yAt = (lat) => height / 2 + (view.lat - lat) * scale;
      ctx.font = '600 12px system-ui, sans-serif';
      for (const place of destinations) {
        if (!place.bounds && view.zoom < 32 && selected !== place) continue;
        const box = footprint(place, scale, view.zoom);
        const x = xAt(box?.lon ?? place.lon), y = yAt(box?.lat ?? place.lat);
        const dx = (box?.width || 0) / 2, dy = (box?.height || 0) / 2;
        if (x + dx < 0 || x - dx > width || y + dy < 0 || y - dy > height) continue;
        if (box) {
          ctx.fillStyle = 'rgba(255,191,132,0.12)';
          ctx.fillRect(x - dx, y - dy, box.width, box.height);
          ctx.strokeStyle = '#ffbf84';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x - dx, y - dy, box.width, box.height);
        } else {
          ctx.beginPath();
          ctx.arc(x, y, 4, 0, Math.PI * 2);
          ctx.fillStyle = '#ffcb93';
          ctx.fill();
          ctx.strokeStyle = '#18313d';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        if (view.zoom >= 2 || selected === place) {
          const labelX = clamp(x - dx + 7, 7, Math.max(7, width - ctx.measureText(place.name).width - 7));
          const labelY = clamp(y - dy - 6, 14, height - 6);
          ctx.strokeStyle = '#132430';
          ctx.lineWidth = 3;
          ctx.strokeText(place.name, labelX, labelY);
          ctx.fillStyle = '#fff2df';
          ctx.fillText(place.name, labelX, labelY);
        }
      }
      const point = flight || selected || regionMarker;
      ctx.save();
      ctx.translate(xAt(point.lon), yAt(point.lat));
      ctx.beginPath();
      if (flight) {
        const angle = flight.heading * radians;
        ctx.rotate(Math.atan2(Math.sin(angle), Math.cos(angle) * Math.max(0.015, Math.cos(point.lat * radians))));
        ctx.moveTo(0, -13); ctx.lineTo(3, -3); ctx.lineTo(11, 5); ctx.lineTo(3, 3);
        ctx.lineTo(0, 10); ctx.lineTo(-3, 3); ctx.lineTo(-11, 5); ctx.lineTo(-3, -3);
        ctx.closePath();
      } else ctx.arc(0, 0, 5, 0, Math.PI * 2);
      ctx.strokeStyle = '#10202a';
      ctx.lineWidth = 2.5;
      ctx.fillStyle = '#b9f0ff';
      ctx.stroke();
      ctx.fill();
      ctx.restore();
      if (!flight || now > shownAt + 200) {
        shownAt = now;
        const position = `${point.lat.toFixed(3)}°, ${point.lon.toFixed(3)}°`;
        const quality = detail ? 'NASA GIBS' : base?.naturalWidth ? 'Архив NASA · 8 км/пиксель' :
          base?.complete ? 'Архивный снимок недоступен' : 'Загрузка снимка Земли…';
        status.textContent = `${position} · ${flight ? `${Math.round(flight.speed)} км/ч · время ×60` : quality}`;
      }
      if (flight) redraw();
    }

    function zoom(factor, x = 0, y = 0) {
      const { scale } = transform();
      const next = clamp(view.zoom * factor, 1, maxZoom);
      if (!scale || view.zoom === next) return;
      const change = (1 - view.zoom / next) / scale;
      if (!flight) {
        view.lon = wrap(view.lon + x * change);
        view.lat = clamp(view.lat - y * change, -90, 90);
      }
      view.zoom = next;
      redraw();
    }

    function setFlight(value) {
      if (value) {
        flight = { ...(selected || regionMarker), heading: 0, speed: 720 };
        view.zoom = Math.max(view.zoom, 12);
        canvas.focus();
      } else if (flight) {
        selected = { lat: flight.lat, lon: flight.lon };
        flight = null;
      }
      lastFlight = 0;
      flightButton.textContent = flight ? 'Завершить полёт' : 'Обзорный полёт';
      flightButton.setAttribute('aria-pressed', String(Boolean(flight)));
      flightControls.hidden = !flight;
      redraw();
    }

    function steer(turn, speed) {
      if (!flight) return;
      flight.heading = wrap(flight.heading + turn);
      flight.speed = clamp(flight.speed + speed, 220, 920);
    }

    get('earthFit').addEventListener('click', () => {
      setFlight(false);
      Object.assign(view, { lon: 0, lat: 0, zoom: 1 });
      redraw();
    });
    get('earthZoomIn').addEventListener('click', () => zoom(2));
    get('earthZoomOut').addEventListener('click', () => zoom(0.5));
    flightButton.addEventListener('click', () => setFlight(!flight));
    get('earthTurnLeft').addEventListener('click', () => steer(-12, 0));
    get('earthTurnRight').addEventListener('click', () => steer(12, 0));
    get('earthSlow').addEventListener('click', () => steer(0, -50));
    get('earthFast').addEventListener('click', () => steer(0, 50));
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      const { width, height, left, top } = transform();
      zoom(Math.exp(clamp(-event.deltaY * 0.002, -0.65, 0.65)), event.clientX - left - width / 2, event.clientY - top - height / 2);
    }, { passive: false });
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || flight || drag) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, lon: view.lon, lat: view.lat, moved: false };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (drag?.id !== event.pointerId) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      const { scale } = transform();
      if (!scale || !drag.moved || view.zoom === 1) return;
      view.lon = wrap(drag.lon - dx / scale);
      view.lat = clamp(drag.lat + dy / scale, -90, 90);
      redraw();
    });
    canvas.addEventListener('pointerup', (event) => {
      if (drag?.id !== event.pointerId) return;
      if (!drag.moved) {
        const { width, height, left, top, scale } = transform();
        const lon = view.lon + (event.clientX - left - width / 2) / scale;
        const lat = view.lat - (event.clientY - top - height / 2) / scale;
        if (lat >= -90 && lat <= 90) {
          let nearest, enclosing, limit = 12;
          for (const place of destinations) {
            if (!place.bounds && view.zoom < 32) continue;
            const box = footprint(place, scale, view.zoom);
            const dx = wrap((box?.lon ?? place.lon) - lon) * scale;
            const dy = ((box?.lat ?? place.lat) - lat) * scale;
            if (box && Math.abs(dx) <= box.width / 2 && Math.abs(dy) <= box.height / 2) enclosing = place;
            const gap = box ? Infinity : Math.hypot(dx, dy);
            if (gap < limit) { limit = gap; nearest = place; }
          }
          nearest ||= enclosing;
          selected = nearest || { lon: wrap(lon), lat };
          if (destination) {
            destination.value = nearest?.id || '';
            openButton.disabled = !nearest;
          }
        }
        redraw();
      }
      drag = null;
    });
    canvas.addEventListener('lostpointercapture', () => { drag = null; });
    canvas.addEventListener('keydown', (event) => {
      const edit = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
      if (event.key === '+' || event.key === '=') zoom(2);
      else if (event.key === '-') zoom(0.5);
      else if (edit && flight) steer(edit[0] * 8, edit[1] * 25);
      else if (edit && view.zoom > 1) {
        const { scale } = transform();
        view.lon = wrap(view.lon + edit[0] * 48 / scale);
        view.lat = clamp(view.lat + edit[1] * 48 / scale, -90, 90);
        redraw();
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });

    return {
      show(position) {
        regionMarker = position;
        area.hidden = false;
        base = new Image();
        base.decoding = 'async';
        base.onload = redraw;
        base.onerror = redraw;
        base.src = 'earth-blue-marble.webp';
        canvas.focus();
        redraw();
      },
      hide() {
        area.hidden = true;
        setFlight(false);
        base = null;
        tiles.clear();
        fallbackLevel = -1;
      },
      redraw,
    };
  }

  return { create, advance, visibleTiles, footprint };
});
