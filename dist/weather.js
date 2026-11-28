(() => {
  'use strict';

  const refreshInterval = 15 * 60 * 1000;
  const fields = 'temperature_2m,rain,showers,snowfall,snow_depth,weather_code,wind_speed_10m,wind_direction_10m,cloud_cover';
  const neutral = Object.freeze({ label: 'Погода недоступна', wet: 0, snow: 0, ice: 0, windX: 0, windY: 0, windSpeed: 0 });
  const cap = (value, max = 1) => Math.min(max, Math.max(0, value));
  const waterIce = typeof module === 'object' && module.exports ? require('./water-ice.js') : window.WaterIce;

  function decode(data) {
    const { temperature_2m: temperature, weather_code: code, wind_speed_10m: wind, wind_direction_10m: direction } = data;
    if (![temperature, code, wind, direction].every(Number.isFinite)) throw new Error('Incomplete weather data');
    const rain = (data.rain || 0) + (data.showers || 0);
    const snow = cap((data.snow_depth || 0) * 16 + (data.snowfall || 0) * 4);
    const freezing = [56, 57, 66, 67].includes(code);
    const wet = cap(rain * 2 + (code >= 51 && code <= 67 ? 0.25 : 0) + (code >= 80 && code <= 99 && code < 85 ? 0.3 : 0));
    const ice = freezing ? 0.85 : temperature < 0 ? cap(wet * 0.38) : 0;
    const angle = direction * Math.PI / 180;
    const description = freezing ? 'Гололёд' : code >= 95 ? 'Гроза' : snow > 0.15 || code >= 71 && code <= 77 ? 'Снег' : wet > 0 ? 'Дождь' : code >= 45 && code <= 48 ? 'Туман' : code > 1 ? 'Облачно' : 'Ясно';
    const fallingSnow = (code >= 71 && code <= 77) || code === 85 || code === 86;
    const fallingRain = (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95;
    return { label: `${description}, ${Math.round(temperature)} °C`, temperature, wet, snow, ice, windSpeed: wind,
      rainVisual: cap(rain * 0.9 + (fallingRain ? 0.26 : 0)),
      snowVisual: cap((data.snowfall || 0) * 1.8 + (fallingSnow ? 0.28 : 0)),
      fogVisual: code === 45 || code === 48 ? 0.64 : 0,
      cloudVisual: Number.isFinite(data.cloud_cover) ? cap(data.cloud_cover / 100) : code <= 3 ? code / 3 : 0.9,
      windX: -Math.sin(angle) * wind, windY: Math.cos(angle) * wind };
  }

  function cell(latitude, longitude) {
    latitude = Math.round(latitude * 24) / 24;
    longitude = Math.round(longitude * 16) / 16;
    return { latitude, longitude, key: `${latitude}:${longitude}` };
  }

  async function fetchWeather(region, fetchData = fetch) {
    const { latitude, longitude } = region;
    const query = new URLSearchParams({ latitude, longitude, current: fields, wind_speed_unit: 'ms',
      hourly: 'temperature_2m', past_days: 12, forecast_days: 1, timeformat: 'unixtime' });
    const response = await fetchData(`https://api.open-meteo.com/v1/forecast?${query}`, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Weather service unavailable');
    const sample = await response.json();
    return { ...decode(sample.current), waterFreeze: waterIce.strength(sample.hourly, Date.now() / 1000) };
  }

  function create(grid, onChange) {
    const cache = new Map();
    let active = neutral;
    let lastCheck = -Infinity;
    let running = false;
    let sharedSample = '';
    function accept(sample) {
      const key = sample ? `${sample.key}:${sample.observed}:${sample.stale}:${sample.weather?.waterFreeze}` : 'unavailable';
      if (sharedSample === key) return;
      sharedSample = key;
      active = sample?.weather || neutral;
      if (sample?.stale) active = { ...active, label: `${active.label} · сохранено` };
      onChange(active);
    }
    function update(now, x, y) {
      if (running || now - lastCheck < 15000 || document.hidden) return;
      lastCheck = now;
      const { lat, lon } = grid.toGeo(x, y);
      const region = cell(lat, lon);
      const { key } = region;
      const cached = cache.get(key);
      if (cached && now < cached.expires) {
        if (active !== cached.weather) onChange(active = cached.weather);
        return;
      }
      running = true;
      fetchWeather(region)
        .then((conditions) => {
          active = conditions;
          cache.set(key, { weather: active, expires: performance.now() + refreshInterval });
          if (cache.size > 48) cache.delete(cache.keys().next().value);
          onChange(active);
        })
        .catch(() => {
          active = cached ? { ...cached.weather, label: `${cached.weather.label} · сохранено` } : neutral;
          cache.set(key, { weather: active, expires: performance.now() + 120000 });
          onChange(active);
        })
        .finally(() => { running = false; });
    }
    return { accept, update, get current() { return active; } };
  }

  const api = { create, decode, cell, fetchWeather, refreshInterval };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.DriveWeather = api;
})();
