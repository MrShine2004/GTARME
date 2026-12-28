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
        const timer = setTimeout(() => finish(null, 'Google Maps не ответил вовремя.'), 45000);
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
    const frame = () => host.parentElement?.id === 'worldSurface' ? host.parentElement.parentElement : host.parentElement;
    const renderers = new Map();
    let size, creditInset;
    let active = false, mode = null, loading = false, failed = false;
    let detailedZoom = null, lastSurvey = -Infinity;
    let awaiting = false, timeout = 0, lastCamera = -Infinity;
    let raster = false, transform;
    let creditObserver, creditChildren, creditFrame = 0;

    // Locate the projection through the Maps API. Only the ground follows
    // digital zoom. Leave the SDK's own controls in screen space, including
    // its automatic compact attribution layout and accessible links.
    function attachProjection(slot) {
      const Overlay = window.google.maps.OverlayView;
      if (!Overlay || !window.CSS?.supports('scale', '1 1') || !['googleWorld', 'googleOverview'].includes(host.id)) return;
      const overlay = new Overlay();
      overlay.onAdd = () => {
        let layer = overlay.getPanes()?.mapPane;
        const root = layer?.closest('.gm-style');
        if (!root || !slot.element.contains(root)) return;
        while (layer && layer.parentElement !== root) layer = layer.parentElement;
        if (!layer || layer.querySelector('.gm-style-cc, a[href]') || layer === root) return;
        layer.classList.add('terrain-projection');
        slot.scale = slot.shift = slot.edge = null;
        slot.projection = layer;
      };
      overlay.draw = () => {};
      overlay.onRemove = () => {
        if (slot.projection) {
          slot.projection.classList.remove('terrain-projection');
          slot.projection.style.scale = slot.projection.style.translate = '';
          slot.projection = null;
        }
      };
      overlay.setMap(slot.map);
      slot.overlay = overlay;
    }

    function measureCredits() {
      creditFrame = 0;
      if (!activeSlot || !active) return;
      const parent = frame();
      const area = parent.getBoundingClientRect();
      let left = 0, right = area.width, leftHeight = 0, rightHeight = 0;
      for (const element of activeSlot.element.querySelectorAll('a[href], .gm-style-cc')) {
        creditObserver?.observe(element);
        const bounds = element.getBoundingClientRect();
        if (!bounds.width || !bounds.height || bounds.bottom < area.bottom - creditInset) continue;
        const height = Math.ceil(area.bottom - bounds.top) + 2;
        if ((bounds.left + bounds.right) / 2 < (area.left + area.right) / 2) {
          leftHeight = Math.max(leftHeight, height);
          left = Math.max(left, bounds.right - area.left + 2);
        } else {
          rightHeight = Math.max(rightHeight, height);
          right = Math.min(right, bounds.left - area.left - 2);
        }
      }
      const usable = leftHeight && rightHeight && right > left;
      if (usable) {
        parent.style.setProperty('--google-credit-left', Math.ceil(left)+'px');
        parent.style.setProperty('--google-credit-right', Math.floor(right)+'px');
        parent.style.setProperty('--credit-logo', leftHeight+'px');
        parent.style.setProperty('--credit-data', rightHeight+'px');
      }
      parent.classList.toggle('google-credit-gap', !!usable);
    }

    function queueCredits() {
      if (!['googleWorld', 'googleOverview'].includes(host.id) || creditFrame) return;
      creditFrame = requestAnimationFrame(measureCredits);
    }

    function setActive(value, stage, message) {
      active = value;
      host.classList.toggle('is-active', value);
      frame()?.classList.toggle('google-visible', value);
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
      const slow = setTimeout(() => {
        if (mode && !active && !authFailed) onStatus('script-slow', 'Ждём ответ Google Maps. Пока включён резервный фон.');
      }, 9000);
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
          attachProjection(slot);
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
        if (typeof ResizeObserver === 'function') {
          creditObserver ??= new ResizeObserver(queueCredits);
          creditObserver.disconnect();
          creditObserver.observe(slot.element);
        }
        if (typeof MutationObserver === 'function') {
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
        clearTimeout(slow);
        loading = false;
      }
    }

    function update(type, { x, y, scale, width, height, verticalScale = 1, night = 0, raster: useRaster = false, compact = false }) {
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
      const plane = activeSlot?.projection?.isConnected ? activeSlot.projection : null;
      // Fit at least one screen of imagery, expanding on a compressed
      // axis for tilt. Keep the legacy whole-map transform as a fallback.
      const fitX = plane ? Math.min(1, nativeScaleX) : nativeScaleX;
      const fitY = plane ? Math.min(1, nativeScaleY) : nativeScaleY;
      const w = Math.max(1, Math.round(width / fitX * 64) / 64);
      const h = Math.max(1, Math.round(height / fitY * 64) / 64);
      // Subpixel changes in Mercator scale must not resize Google's renderer on every driving frame.
      const resizeThreshold = compact ? 3 : 1;
      if (!size || Math.abs(size.w - w) * fitX > resizeThreshold ||
          Math.abs(size.h - h) * fitY > resizeThreshold) {
        size = { w, h };
        host.style.width = `${w}px`;
        host.style.height = `${h}px`;
        queueCredits();
      }
      let dx = 0, dy = 0;
      if (compact && !cameraDue) {
        const [px, py] = mercator.toGlobalPixels(previous.center, actualZoom);
        const [tx, ty] = mercator.toGlobalPixels(view.center, actualZoom);
        dx = (px - tx) * nativeScaleX;
        dy = (py - ty) * nativeScaleY;
      }
      if (plane) {
        const scale = (nativeScaleX/fitX).toFixed(5)+' '+(nativeScaleY/fitY).toFixed(5);
        const shift = (dx/fitX).toFixed(2)+'px '+(dy/fitY).toFixed(2)+'px';
        if (activeSlot.scale !== scale) {
          plane.style.scale = activeSlot.scale = scale;
        }
        if (activeSlot.shift !== shift) plane.style.translate = activeSlot.shift = shift;
        // Continue ambient darkness on the ground behind the SDK controls.
        // Screen-space height stays constant even at the last digital zoom.
        const shade = Math.round(night * 70) / 100;
        const edge = ((height / 2 + 3) / nativeScaleY).toFixed(2);
        if (activeSlot.edge !== edge || activeSlot.shade !== shade || activeSlot.screenHeight !== height) {
          activeSlot.edge = edge;
          activeSlot.screenHeight = height;
          activeSlot.shade = shade;
          plane.style.setProperty('--edge-offset', edge+'px');
          plane.style.setProperty('--edge-height', (48 / nativeScaleY).toFixed(2)+'px');
          plane.style.setProperty('--edge-darkness', String(shade));
        }
      }
      const offset = !plane && (dx || dy) ? ' translate('+dx.toFixed(2)+'px, '+dy.toFixed(2)+'px)' : '';
      const desiredTransform = `translate(-50%, -50%)${offset} scale(${fitX.toFixed(5)}, ${fitY.toFixed(5)})`;
      if (desiredTransform !== transform) host.style.transform = transform = desiredTransform;
      const inset = Math.max(28, Math.ceil(25 * fitY));
      if (creditInset !== inset) {
        creditInset = inset;
        frame()?.style?.setProperty('--google-attribution-inset', `${inset}px`);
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
