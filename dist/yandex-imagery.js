(() => {
  'use strict';

  const guard = 8;
  const nativeStep = 32;
  const fit = (size, scale) => Math.ceil((size + guard * 4) / scale / nativeStep) * nativeStep;

  function create(host, grid, onStatus) {
    let map = null;
    let active = false;
    let previous = null;
    let request = null;
    let size = null;
    let survey = null;
    let detailed = null;
    let lastSurvey = -Infinity;
    let readySince = null;
    let incompleteSince = null;
    let viewSince = 0;
    let nextCheck = 0;
    let limitingZoom = false;
    let status = null;

    function report(stage, message) {
      if (status === stage) return;
      status = stage;
      onStatus(stage, message);
    }

    function setActive(value) {
      if (active === value) return;
      active = value;
      host.classList.toggle('is-active', value);
    }

    function reset(now = performance.now()) {
      setActive(false);
      previous = null;
      request = null;
      status = null;
      readySince = null;
      incompleteSince = null;
      viewSince = now;
      nextCheck = now;
      limitingZoom = false;
    }

    function setMap(instance) {
      map = instance;
      size = null;
      survey = detailed = null;
      lastSurvey = -Infinity;
      reset();
    }

    function check(now = performance.now()) {
      if (!map || !previous || limitingZoom || now < nextCheck) return;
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
          report('online', 'Сейчас показаны снимки Яндекс Карт.');
        }
        return;
      }
      readySince = null;
      if (active && total > 0 && (ready >= total - 1 && ready >= 3 || ready / total >= 0.82)) {
        incompleteSince = null;
        return;
      }
      incompleteSince ??= now;
      if (active && now - incompleteSince < 2800) return;
      setActive(false);
      const unavailable = now - viewSince > 6500;
      report(unavailable ? 'tiles-unavailable' : 'tiles-loading',
        unavailable ? 'Часть снимков Яндекса недоступна.' : 'Загружаем снимки Яндекса…');
    }

    function update({ x, y, scale, width, height, pixelRatio }, now = performance.now()) {
      if (!map || width < 2 || height < 2 || scale <= 0) return;
      const projection = map.options.get('projection') || window.ymaps.projection.wgs84Mercator;
      const view = window.DriveGeography.providerView(grid, projection, x, y, scale, scale, height / scale);
      const jump = previous && Math.hypot(x - previous.x, y - previous.y) * Math.min(scale, previous.scale) >
        Math.min(width, height) * 0.5;
      if (jump) reset(now);
      if (map.zoomRange?.get && (!survey || Math.hypot(x - survey.x, y - survey.y) > 1500) && now - lastSurvey > 1800) {
        const location = { x, y };
        survey = location;
        lastSurvey = now;
        map.zoomRange.get(view.center).then((range) => {
          if (survey === location && Array.isArray(range) && range.length === 2 && range.every(Number.isFinite)) {
            detailed = { ...location, range };
          }
        }, () => {});
      }
      const localRange = detailed && Math.hypot(x - detailed.x, y - detailed.y) <= 1600 ? detailed.range : null;
      const [min, max] = localRange || map.zoomRange?.getCurrent() || [1, 21];
      const ratio = Math.max(1, pixelRatio || 1);
      const exactZoom = view.zoom + Math.log2(ratio);
      let desiredZoom = Math.ceil(exactZoom);
      if (request && desiredZoom === request.zoom - 1 && exactZoom > desiredZoom - 0.15) desiredZoom = request.zoom;
      const zoom = Math.max(min, Math.min(max, desiredZoom));
      previous = { x, y, scale };
      const stretch = Math.max(view.scaleX, view.scaleY) / 2 ** zoom;
      if (localRange && zoom === max && stretch > (limitingZoom ? 1.36 : 1.55)) {
        limitingZoom = true;
        setActive(false);
        readySince = incompleteSince = null;
        report('zoom-limit', 'На таком приближении показана игровая карта. У Яндекса здесь нет более детального снимка.');
        return;
      }
      if (limitingZoom) {
        limitingZoom = false;
        viewSince = now;
      }
      const nativeX = view.scaleX / 2 ** zoom;
      const nativeY = view.scaleY / 2 ** zoom;
      const center = projection.toGlobalPixels(view.center, zoom);
      const resize = !size || size.w * nativeX < width + guard * 2 || size.h * nativeY < height + guard * 2 ||
        size.w * nativeX > width * 1.19 + 56 || size.h * nativeY > height * 1.19 + 56;
      if (resize) {
        const w = fit(width, nativeX), h = fit(height, nativeY);
        size = { w, h };
        host.style.width = `${w}px`;
        host.style.height = `${h}px`;
        const inset = [Math.ceil(guard * 2 / nativeY), Math.ceil(guard * 2 / nativeX)];
        map.margin?.setDefaultMargin?.(inset);
        map.container.fitToViewport();
      }
      if (!request || request.zoom !== zoom || Math.hypot((center[0] - request.center[0]) * nativeX,
        (center[1] - request.center[1]) * nativeY) > guard) {
        const changedZoom = !request || request.zoom !== zoom;
        const next = { zoom, center: center.map(Math.round) };
        request = next;
        if (!active && changedZoom) nextCheck = Math.max(nextCheck, now + 60);
        map.setGlobalPixelCenter(next.center, zoom, { duration: 0, useMapMargin: false }).then(null, () => {
          if (request !== next) return;
          reset();
          report('camera-error', 'Яндекс не применил координаты карты. Показан резервный фон.');
        });
      }
      const actualZoom = map.getZoom?.() ?? request.zoom;
      const actualCenter = map.getGlobalPixelCenter?.() || request.center;
      const actualTarget = actualZoom === zoom ? center : projection.toGlobalPixels(view.center, actualZoom);
      const sx = view.scaleX / 2 ** actualZoom, sy = view.scaleY / 2 ** actualZoom;
      const dx = (actualCenter[0] - actualTarget[0]) * sx, dy = (actualCenter[1] - actualTarget[1]) * sy;
      host.style.transform = `translate(-50%, -50%) translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
      check(now);
    }

    return { setMap, reset, update, check, get active() { return active; }, get limited() { return limitingZoom; } };
  }

  window.YandexImagery = { create };
})();
