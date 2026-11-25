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
    let map, maxZoomService, previous, loadedView, surveyed, detailedAt;
    let active = false, mode = null, loading = false, failed = false;
    let detailedZoom = null, lastSurvey = -Infinity;
    let awaiting = false, timeout = 0;

    function setActive(value, stage, message) {
      active = value;
      host.classList.toggle('is-active', value);
      host.parentElement?.classList.toggle('google-visible', value);
      if (stage) onStatus(stage, message);
    }

    function reset() {
      mode = null;
      previous = null;
      awaiting = false;
      clearTimeout(timeout);
      setActive(false);
    }

    function waitForTiles() {
      awaiting = true;
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        if (mode && awaiting) setActive(false, 'tiles-unavailable', 'Тайлы Google Maps недоступны. Показан резервный фон.');
      }, 12000);
    }

    async function start(center, zoom) {
      if (loading || failed) return;
      loading = true;
      onStatus('script-loading', 'Подключаем Google Maps…');
      try {
        const { Map, MaxZoomService, RenderingType } = await load();
        if (!mode || authFailed) return;
        map = new Map(host, {
          center, zoom, mapTypeId: mode, renderingType: RenderingType.VECTOR,
          tilt: 0, heading: 0, isFractionalZoomEnabled: true,
          disableDefaultUI: true, keyboardShortcuts: false, gestureHandling: 'none',
          clickableIcons: false, tiltInteractionEnabled: false, headingInteractionEnabled: false,
        });
        maxZoomService = new MaxZoomService();
        authListeners.add(() => {
          failed = true;
          if (mode) setActive(false, 'auth-error', 'Google Maps отклонил авторизацию. Показан резервный фон.');
        });
        map.addListener('tilesloaded', () => {
          if (!mode || authFailed) return;
          loadedView = previous;
          awaiting = false;
          clearTimeout(timeout);
          setActive(true, 'online', 'Сейчас показаны снимки Google Maps.');
        });
        waitForTiles();
      } catch (error) {
        if (mode) {
          failed = true;
          setActive(false, 'google-error', error.message);
        }
      } finally {
        loading = false;
      }
    }

    function update(type, { x, y, scale, width, height }) {
      if (width < 2 || height < 2 || scale <= 0) return;
      const view = window.DriveGeography.providerView(grid, mercator, x, y, scale, scale, height / scale);
      const center = { lat: view.center[0], lng: view.center[1] };
      const zoom = Math.max(1, view.zoom);
      const changed = mode !== type;
      mode = type;
      if (!map) {
        start(center, zoom);
        return;
      }
      if (failed) return;
      if (changed || (previous && Math.hypot(x - previous.x, y - previous.y) * scale > Math.min(width, height) / 2)) {
        const reusable = loadedView?.type === type && Math.abs(loadedView.zoom - zoom) < 0.001 &&
          Math.hypot(x - loadedView.x, y - loadedView.y) * scale < 0.5;
        if (reusable) setActive(true, 'online', 'Сейчас показаны снимки Google Maps.');
        else {
          setActive(false, 'tiles-loading', 'Загружаем снимки Google Maps…');
          waitForTiles();
        }
      } else if (active && !awaiting && loadedView &&
          Math.hypot(x - loadedView.x, y - loadedView.y) * scale > Math.min(width, height) * 0.5) {
        waitForTiles();
      }
      if (changed) map.setMapTypeId(type);
      const now = performance.now();
      if (zoom >= 16 && (!surveyed || Math.hypot(x - surveyed.x, y - surveyed.y) >= 5000) && now - lastSurvey >= 1500) {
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
      const h = Math.max(1, Math.round(height * view.scaleX / view.scaleY));
      if (!previous || h !== previous.h || height !== previous.height) {
        host.style.height = `${h}px`;
        host.style.transform = `translate(-50%, -50%) scaleY(${height / h})`;
      }
      if (changed || !previous || Math.hypot(x - previous.x, y - previous.y) * scale >= 0.05 ||
          Math.abs(zoom - previous.zoom) > 0.0001 || h !== previous.h || height !== previous.height) {
        previous = { x, y, zoom, h, height, type };
        map.moveCamera({ center, zoom, tilt: 0, heading: 0 });
      }
    }

    function maximumScale(x, y) {
      if (!detailedAt || Math.hypot(x - detailedAt.x, y - detailedAt.y) > 5500) return Infinity;
      const view = window.DriveGeography.providerView(grid, mercator, x, y, 1, 1);
      return 2 ** detailedZoom / view.scaleX;
    }

    return { update, reset, maximumScale, get active() { return active; } };
  }

  window.GoogleImagery = { create };
})();
