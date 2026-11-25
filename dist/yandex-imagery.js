(() => {
  'use strict';

  function create(host, grid, onStatus) {
    let map = null;
    let active = false;
    let previous = null;
    let readySince = null;
    let incompleteSince = null;
    let viewSince = 0;
    let nextCheck = 0;

    function setActive(value) {
      if (active === value) return;
      active = value;
      host.classList.toggle('is-active', value);
    }

    function reset(now = performance.now()) {
      setActive(false);
      previous = null;
      readySince = null;
      incompleteSince = null;
      viewSince = now;
      nextCheck = now;
    }

    function setMap(instance) {
      map = instance;
      reset();
    }

    function check(now = performance.now()) {
      if (!map || now < nextCheck) return;
      nextCheck = now + 120;
      let total = 0;
      let ready = 0;
      function count(layer) {
        if (layer.getTileStatus) {
          const status = layer.getTileStatus();
          total += status.totalTileNumber;
          ready += status.readyTileNumber;
        } else layer.each?.(count);
      }
      map.layers.each(count);
      if (total > 0 && ready === total) {
        incompleteSince = null;
        readySince ??= now;
        if (now - readySince >= 300) {
          setActive(true);
          onStatus('online', 'Сейчас показаны снимки Яндекс Карт.');
        }
        return;
      }
      readySince = null;
      incompleteSince ??= now;
      if (active && now - incompleteSince < 1800) return;
      setActive(false);
      const unavailable = now - viewSince > 6500;
      onStatus(unavailable ? 'tiles-unavailable' : 'tiles-loading',
        unavailable ? 'Часть снимков Яндекса недоступна.' : 'Загружаем снимки Яндекса…');
    }

    function update({ x, y, scale, width, height, pixelRatio }, now = performance.now()) {
      if (!map || width < 2 || height < 2 || scale <= 0) return;
      const projection = map.options.get('projection') || window.ymaps.projection.wgs84Mercator;
      const view = window.DriveGeography.providerView(grid, projection, x, y, scale, scale, height / scale);
      const [min, max] = map.zoomRange?.getCurrent() || [1, 21];
      const requestedZoom = Math.ceil(view.zoom + Math.log2(pixelRatio));
      const zoom = Math.max(min, Math.min(max, requestedZoom));
      const jump = previous && Math.hypot(x - previous.x, y - previous.y) * Math.min(scale, previous.scale) >
        Math.min(width, height) * 0.5;
      if (jump) reset(now);
      const w = Math.max(1, Math.round(width * 2 ** zoom / view.scaleX));
      const h = Math.max(1, Math.round(height * 2 ** zoom / view.scaleY));
      const resized = !previous || w !== previous.w || h !== previous.h || width !== previous.width || height !== previous.height;
      const moved = !previous || Math.hypot(x - previous.x, y - previous.y) * scale > 0.05;
      if (resized || moved || zoom !== previous.zoom) {
        if (resized) {
          host.style.width = `${w}px`;
          host.style.height = `${h}px`;
          host.style.transform = `translate(-50%, -50%) scale(${width / w}, ${height / h})`;
          map.container.fitToViewport();
        }
        const request = { x, y, zoom, w, h, width, height, scale };
        previous = request;
        const center = projection.toGlobalPixels(view.center, zoom);
        map.setGlobalPixelCenter(center, zoom, { duration: 0 }).then(null, () => {
          if (previous !== request) return;
          reset();
          onStatus('camera-error', 'Яндекс не применил координаты карты. Показан резервный фон.');
        });
        if (jump || !active) nextCheck = Math.max(nextCheck, now + (jump ? 300 : 0));
      }
      check(now);
    }

    return { setMap, reset, update, check, get active() { return active; } };
  }

  window.YandexImagery = { create };
})();
