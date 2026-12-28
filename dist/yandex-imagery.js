(() => {
  'use strict';

  const guard = 48;
  const nativeStep = 32;
  function fit(size, scale) {
    const step = Math.max(1, Math.min(nativeStep, Math.floor(nativeStep / scale)));
    return Math.ceil((size + guard * 4) / scale / step) * step;
  }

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
    let limited=null, levelSince=0;
    let incompleteSince = null;
    let viewSince = 0;
    let nextCheck = 0;
    let inset;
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
    }

    function setMap(instance) {
      map = instance;
      size = null;
      inset = null;
      survey = detailed = limited = null;
      lastSurvey = -Infinity;
      reset();
    }

    function check(now = performance.now()) {
      if (!map || !previous || now < nextCheck) return;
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
      if (total > 0 && ready / total >= 0.88) {
        incompleteSince = null;
        readySince ??= now;
        if (now - readySince >= 300) {
          setActive(true);
          report('online', 'Сейчас показаны снимки Яндекс Карт.');
        }
        return;
      }
      readySince = null;
      if (active && total > 0 && ready / total >= 0.60) {
        incompleteSince = null;
        return;
      }
      incompleteSince ??= now;
      // Don't downgrade for an individual slow tile. In a stalled viewport
      // request one less detailed level from the same SDK for this area only.
      if(request && total>=4 && ready/total<0.6 && request.zoom>2 && !limited &&
          now-Math.max(levelSince,incompleteSince)>5200) {
        limited={x:previous.x,y:previous.y,zoom:request.zoom-1,until:now+45000};
      }
      if (active && now - incompleteSince < 2800) return;
      setActive(false);
      const unavailable = now - viewSince > 6500;
      report(unavailable ? 'tiles-unavailable' : 'tiles-loading',
        unavailable ? 'Часть снимков Яндекса недоступна.' : 'Загружаем снимки Яндекса…');
    }

    function update({ x, y, scale, width, height, verticalScale = 1, pixelRatio, compact=false, transitioning=false }, now = performance.now()) {
      if (!map || width < 2 || height < 2 || scale <= 0) return;
      const projection = map.options.get('projection') || window.ymaps.projection.wgs84Mercator;
      const view = window.DriveGeography.providerView(grid, projection, x, y, scale, scale, height / (scale * verticalScale));
      const jump = previous && Math.hypot(x - previous.x, y - previous.y) * Math.min(scale, previous.scale) >
        Math.min(width, height) * 0.5;
      if (jump) reset(now);
      // During SDK boot the generic 0..23 range may be returned before the
      // satellite layer has its coverage. Ask again once tiles are ready.
      const needsRange=!survey || Math.hypot(x-survey.x,y-survey.y)>1500 ||
        (detailed?.location!==survey && now-lastSurvey>4500) ||
        (active && !survey.ready && detailed?.location===survey && detailed.range[1]>19);
      if (map.zoomRange?.get && needsRange && now - lastSurvey > 1800) {
        const location = { x, y, ready:active };
        survey = location;
        lastSurvey = now;
        map.zoomRange.get(view.center).then((range) => {
          if (survey === location && Array.isArray(range) && range.length === 2 && range.every(Number.isFinite)) {
            detailed = { location, range };
          }
        }, () => {});
      }
      const localRange = detailed && Math.hypot(x - detailed.location.x, y - detailed.location.y) <= 1600 ? detailed.range : null;
      const [min, limit] = localRange || map.zoomRange?.getCurrent() || [1, 21];
      const max=map.zoomRange?.get && (!localRange || (limit>19 && !detailed?.location.ready)) ?
        Math.min(18,limit) : limit;
      const ratio = Math.max(1, pixelRatio || 1);
      // Do not reallocate several native resolution levels on every frame
      // of the animated trip. Resolve the final level as the camera settles.
      const exactZoom = view.zoom + (transitioning ? -0.7 : Math.log2(ratio));
      let desiredZoom = Math.ceil(exactZoom);
      if (request && desiredZoom === request.zoom - 1 && exactZoom > desiredZoom - 0.15) desiredZoom = request.zoom;
      if(limited && (now>=limited.until || Math.hypot(x-limited.x,y-limited.y)>900))limited=null;
      let zoom = Math.max(min, Math.min(max, desiredZoom, limited?.zoom ?? Infinity));
      if(compact) {
        const area=(width+guard*4)*(height+guard*4)/(view.scaleX*view.scaleY*verticalScale);
        while(zoom>min && area*4**zoom>3800000)zoom--;
      }
      previous = { x, y, scale };
      const nativeX = view.scaleX / 2 ** zoom;
      const nativeY = view.scaleY * verticalScale / 2 ** zoom;
      const center = projection.toGlobalPixels(view.center, zoom);
      const resize = !size || size.w * nativeX < width + guard * 2 || size.h * nativeY < height + guard * 2 ||
        size.w * nativeX > width * 1.19 + guard * 4 + 56 || size.h * nativeY > height * 1.19 + guard * 4 + 56;
      if (resize) {
        const w = fit(width, nativeX), h = fit(height, nativeY);
        size = { w, h };
        host.style.width = `${w}px`;
        host.style.height = `${h}px`;
        map.container.fitToViewport();
      }
      if (!request || request.zoom !== zoom || Math.hypot((center[0] - request.center[0]) * nativeX,
        (center[1] - request.center[1]) * nativeY) > guard) {
        const changedZoom = !request || request.zoom !== zoom;
        if(changedZoom) {
          levelSince=now;
          readySince=incompleteSince=null;
          viewSince=now;
        }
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
      const sx = view.scaleX / 2 ** actualZoom, sy = view.scaleY * verticalScale / 2 ** actualZoom;
      const dx = (actualCenter[0] - actualTarget[0]) * sx, dy = (actualCenter[1] - actualTarget[1]) * sy;
      const marginY = Math.max(0, Math.ceil((size.h - height / sy) / 2 + guard / sy));
      const marginX = Math.max(0, Math.ceil((size.w - width / sx) / 2 + guard / sx));
      if (map.margin && (inset?.[0] !== marginY || inset?.[1] !== marginX)) {
        inset = [marginY, marginX];
        map.margin.setDefaultMargin(inset);
      }
      host.style.transform = `translate(-50%, -50%) translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
      check(now);
    }

    return { setMap, reset, update, check, get active() { return active; } };
  }

  window.YandexImagery = { create };
})();
