(() => {
  'use strict';

  let libraryPromise;
  let authFailed = false;
  const authListeners = new Set();

  async function load() {
    if (!libraryPromise) libraryPromise = (async () => {
      const response = await fetch('/map-config', { signal: AbortSignal.timeout(4000) });
      if (!response.ok) throw new Error('Конфигурация Google Maps недоступна.');
      const { googleMapsKey } = await response.json();
      if (!googleMapsKey) throw new Error('Google Maps требует разрешённой конфигурации и браузерного ключа.');
      return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const params = new URLSearchParams({
          key: googleMapsKey, loading: 'async', callback: 'gtaGoogleMapsReady', v: 'quarterly',
        });
        const timer = setTimeout(() => finish(null, 'Google Maps не ответил вовремя.'), 10000);
        function finish(library, message) {
          clearTimeout(timer);
          delete window.gtaGoogleMapsReady;
          if (library) resolve(library);
          else {
            script.remove();
            reject(new Error(message));
          }
        }
        window.gm_authFailure = () => {
          authFailed = true;
          finish(null, 'Google Maps отклонил авторизацию.');
          for (const listener of authListeners) listener();
        };
        window.gtaGoogleMapsReady = () => window.google.maps.importLibrary('maps')
          .then((library) => finish(library), () => finish(null, 'Библиотека Google Maps недоступна.'));
        script.async = true;
        script.referrerPolicy = 'strict-origin-when-cross-origin';
        script.src = `https://maps.googleapis.com/maps/api/js?${params}`;
        script.onerror = () => finish(null, 'Браузер не загрузил Google Maps.');
        document.head.append(script);
      });
    })();
    return libraryPromise;
  }

  const mercator = {
    toGlobalPixels([lat, lon], zoom) {
      const n = Math.sin(lat * Math.PI / 180);
      const size = 256 * 2 ** zoom;
      return [size * (lon + 180) / 360, size * (0.5 - Math.log((1 + n) / (1 - n)) / (4 * Math.PI))];
    },
  };

  function create(host, grid, onStatus) {
    let map, activeSlot, maxZoomService, previous, loadedView, surveyed, detailedAt;
    const renderers = new Map();
    let size, creditInset;
    let active = false, mode = null, loading = false, failed = false;
    let detailedZoom = null, lastSurvey = -Infinity;
    let awaiting = false, timeout = 0, lastCamera = -Infinity;
    let raster = false, transform;
    let creditObserver, creditChildren, creditFrame = 0;

    function measureCredits() {
      creditFrame = 0;
      if (host.id !== 'googleWorld' || !activeSlot || !active) return;
      const parent = host.parentElement;
      const area = parent.getBoundingClientRect();
      const credits = [...activeSlot.element.querySelectorAll('a[href], .gm-style-cc')];
      let left = 0, right = area.width;
      let leftFound = false, rightFound = false;
      for (const element of credits) {
        creditObserver?.observe(element);
        const bounds = element.getBoundingClientRect();
        if (!bounds.width || !bounds.height || bounds.bottom < area.bottom - creditInset) continue;
        if ((bounds.left + bounds.right) / 2 < (area.left + area.right) / 2) {
          leftFound = true;
          left = Math.max(left, bounds.right - area.left + 8);
        } else {
          rightFound = true;
          right = Math.min(right, bounds.left - area.left - 8);
        }
      }
      const usable = leftFound && rightFound && right - left > 80;
      if (usable) {
        parent.style.setProperty('--google-credit-left', `${Math.ceil(left)}px`);
        parent.style.setProperty('--google-credit-right', `${Math.floor(right)}px`);
      }
      parent.classList.toggle('google-credit-gap', usable);
    }

    function queueCredits() {
      if (host.id !== 'googleWorld' || creditFrame) return;
      creditFrame = requestAnimationFrame(measureCredits);
    }

    function setActive(value, stage, message) {
      active = value;
      host.classList.toggle('is-active', value);
      host.parentElement?.classList.toggle('google-visible', value);
      if (value) queueCredits();
      if (stage) onStatus(stage, message);
    }

    authListeners.add(() => {
      failed = true;
      if (mode) setActive(false, 'auth-error', 'Google Maps отклонил авторизацию. Показан резервный фон.');
    });

    function reset() {
      mode = null;
      previous = null;
      lastCamera = -Infinity;
      awaiting = false;
      clearTimeout(timeout);
      setActive(false);
    }

    function waitForTiles(keepVisible = () => false) {
      awaiting = true;
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        if (mode && awaiting && !keepVisible()) {
          setActive(false, 'tiles-unavailable', 'Тайлы Google Maps недоступны. Показан резервный фон.');
        }
      }, 12000);
    }

    async function start({ center, zoom, x, y, scale }) {
      if (loading || failed) return;
      loading = true;
      if (!maxZoomService) onStatus('script-loading', 'Подключаем Google Maps…');
      try {
        const { Map, MaxZoomService, RenderingType } = await load();
        if (!mode || authFailed) return;
        const rendering = raster ? RenderingType.RASTER : RenderingType.VECTOR;
        let slot = renderers.get(rendering);
        if (slot) {
          slot.element.hidden = false;
          slot.map.setMapTypeId(mode);
        } else {
          const element = document.createElement('div');
          element.style.width = element.style.height = '100%';
          host.append(element);
          const instance = new Map(element, {
            center, zoom, mapTypeId: mode, renderingType: rendering,
            tilt: 0, heading: 0, isFractionalZoomEnabled: true,
            disableDefaultUI: true, keyboardShortcuts: false, gestureHandling: 'none',
            clickableIcons: false, tiltInteractionEnabled: false, headingInteractionEnabled: false,
          });
          slot = { element, map: instance };
          renderers.set(rendering, slot);
          instance.addListener('tilesloaded', () => {
            if (!mode || authFailed || slot !== activeSlot) return;
            slot.loadedView = loadedView = previous;
            awaiting = false;
            clearTimeout(timeout);
            setActive(true, 'online', 'Сейчас показаны снимки Google Maps.');
          });
        }
        activeSlot = slot;
        map = slot.map;
        if (host.id === 'googleWorld' && typeof ResizeObserver === 'function') {
          creditObserver ??= new ResizeObserver(queueCredits);
          creditObserver.disconnect();
          creditObserver.observe(slot.element);
        }
        if (host.id === 'googleWorld' && typeof MutationObserver === 'function') {
          creditChildren ??= new MutationObserver(changes => {
            const selector = 'a[href], .gm-style-cc';
            if (changes.some(change => [...change.addedNodes, ...change.removedNodes]
              .some(node => node.matches?.(selector) || node.querySelector?.(selector)))) queueCredits();
          });
          creditChildren.disconnect();
          creditChildren.observe(slot.element, { childList: true, subtree: true });
        }
        previous = null;
        loadedView = slot.loadedView;
        maxZoomService ??= new MaxZoomService();
        if (loadedView?.type === mode && Math.abs(loadedView.zoom - zoom) < 0.001 &&
            Math.hypot(x - loadedView.x, y - loadedView.y) * scale < 0.5) {
          setActive(true, 'online', 'Сейчас показаны снимки Google Maps.');
        } else waitForTiles();
      } catch (error) {
        if (mode) {
          failed = true;
          setActive(false, 'google-error', error.message);
        }
      } finally {
        loading = false;
      }
    }

    function update(type, { x, y, scale, width, height, verticalScale = 1, raster: useRaster = false, compact = false }) {
      if (failed || width < 2 || height < 2 || scale <= 0) return;
      const view = window.DriveGeography.providerView(grid, mercator, x, y, scale, scale, height / (scale * verticalScale));
      const center = { lat: view.center[0], lng: view.center[1] };
      const desiredZoom = Math.max(1, view.zoom);
      const covered = detailedAt && Math.hypot(x - detailedAt.x, y - detailedAt.y) <= 5500;
      // Retain a conservative native zoom until the provider reports this area's actual limit.
      const zoom = Math.max(1, Math.min(desiredZoom, covered ? detailedZoom : 18));
      const now = performance.now();
      const changed = mode !== type;
      const gap = previous ? Math.hypot(x - previous.x, y - previous.y) * scale : Infinity;
      const jump = gap > Math.min(width, height) / 2;
      const cameraDue = changed || !previous || jump ||
        (compact ? now - lastCamera >= 33 && (gap >= 1.5 || Math.abs(zoom - previous.zoom) >= 0.025) :
          gap >= 0.25 || Math.abs(zoom - previous.zoom) > 0.0001);
      const actualZoom = compact && !cameraDue ? previous.zoom : zoom;
      const nativeScaleX = view.scaleX / 2 ** actualZoom;
      const nativeScaleY = view.scaleY * verticalScale / 2 ** actualZoom;
      const w = Math.max(1, Math.round(width / nativeScaleX * 64) / 64);
      const h = Math.max(1, Math.round(height / nativeScaleY * 64) / 64);
      // Subpixel changes in Mercator scale must not resize Google's renderer on every driving frame.
      const resizeThreshold = compact ? 6 : 2;
      if (!size || Math.abs(size.w - w) * nativeScaleX > resizeThreshold ||
          Math.abs(size.h - h) * nativeScaleY > resizeThreshold) {
        size = { w, h };
        host.style.width = `${w}px`;
        host.style.height = `${h}px`;
        host.parentElement?.classList.remove?.('google-credit-gap');
        queueCredits();
      }
      let offset = '';
      if (compact && !cameraDue) {
        const [px, py] = mercator.toGlobalPixels(previous.center, actualZoom);
        const [tx, ty] = mercator.toGlobalPixels(view.center, actualZoom);
        offset = ` translate(${((px - tx) * nativeScaleX).toFixed(2)}px, ${((py - ty) * nativeScaleY).toFixed(2)}px)`;
      }
      const desiredTransform = `translate(-50%, -50%)${offset} scale(${nativeScaleX.toFixed(5)}, ${nativeScaleY.toFixed(5)})`;
      if (desiredTransform !== transform) host.style.transform = transform = desiredTransform;
      const inset = Math.max(28, Math.ceil(25 * nativeScaleY));
      if (creditInset !== inset) {
        creditInset = inset;
        host.parentElement?.style?.setProperty('--google-attribution-inset', `${inset}px`);
        queueCredits();
      }
      mode = type;
      if (raster !== useRaster && activeSlot) {
        activeSlot.element.hidden = true;
        activeSlot = null;
        map = null;
        awaiting = false;
        clearTimeout(timeout);
        setActive(false, 'tiles-loading', 'Загружаем снимки Google Maps…');
      }
      raster = useRaster;
      if (!map) {
        start({ center, zoom, x, y, scale });
        return;
      }
      if (changed || previous && jump) {
        const reusable = loadedView?.type === type && Math.abs(loadedView.zoom - zoom) < 0.001 &&
          Math.hypot(x - loadedView.x, y - loadedView.y) * scale < 0.5;
        if (reusable) setActive(true, 'online', 'Сейчас показаны снимки Google Maps.');
        else {
          setActive(false, 'tiles-loading', 'Загружаем снимки Google Maps…');
          waitForTiles();
        }
      } else if (active && !awaiting && loadedView &&
          (Math.hypot(x - loadedView.x, y - loadedView.y) * scale > Math.min(width, height) * 0.5 ||
          Math.abs(zoom - loadedView.zoom) >= 0.75)) {
        waitForTiles(() => previous && loadedView &&
          Math.hypot(previous.x - loadedView.x, previous.y - loadedView.y) * scale < Math.min(width, height) * 1.35);
      }
      if (changed) map.setMapTypeId(type);
      if (desiredZoom >= 16 && (!surveyed || Math.hypot(x - surveyed.x, y - surveyed.y) >= 5000) && now - lastSurvey >= 1500) {
        const request = { x, y };
        surveyed = request;
        lastSurvey = now;
        maxZoomService.getMaxZoomAtLatLng(center).then(({ zoom: max }) => {
          if (surveyed === request && Number.isFinite(max)) {
            detailedZoom = max;
            detailedAt = request;
          }
        }).catch(() => {});
      }
      if (cameraDue) {
        previous = { x, y, zoom, type, center: view.center };
        lastCamera = now;
        map.moveCamera({ center, zoom, tilt: 0, heading: 0 });
      }
    }

    return { update, reset, get active() { return active; }, get renderer() { return map?.getRenderingType?.(); } };
  }

  window.GoogleImagery = { create };
})();
