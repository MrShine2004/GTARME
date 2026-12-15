((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WeatherView = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  const radians = Math.PI / 180;
  const cap = (value) => Math.max(0, Math.min(1, value));
  const wrap = (value, span) => ((value % span) + span) % span;
  const smooth = (value) => { const t = cap(value); return t * t * (3 - 2 * t); };
  const timeFormats = new Map();
  function formatTime(time, timeZone = 'Europe/Moscow') {
    if (!timeFormats.has(timeZone)) timeFormats.set(timeZone, new Intl.DateTimeFormat('ru-RU', {
      timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }));
    return timeFormats.get(timeZone).format(time);
  }

  function clock(startTime, startTick) {
    let anchorTime = startTime, anchorTick = startTick;
    let synchronized = false;
    const now = (tick) => anchorTime + tick - anchorTick;
    function observe(serverTime, sent, received) {
      const latency = received - sent;
      if (!Number.isFinite(serverTime) || latency < 0 || latency > 4000) return;
      const estimated = serverTime + latency / 2;
      const actual = now(received);
      const adjustment = Math.max(0, received - anchorTick) * 0.10;
      anchorTime = synchronized ? actual + Math.max(-adjustment, Math.min(adjustment, estimated - actual)) : estimated;
      anchorTick = received;
      synchronized = true;
    }
    return { now, observe };
  }

  function solarInfo(time) {
    const date = new Date(time);
    const year = date.getUTCFullYear();
    const start = Date.UTC(year, 0, 1);
    const angle = Math.PI * 2 * ((time - start) / 86400000 - 0.5) / ((Date.UTC(year + 1, 0, 1) - start) / 86400000);
    const cos = Math.cos(angle), sin = Math.sin(angle), cos2 = Math.cos(2 * angle), sin2 = Math.sin(2 * angle);
    return {
      declination: 0.006918 - 0.399912 * cos + 0.070257 * sin - 0.006758 * cos2 + 0.000907 * sin2 -
        0.002697 * Math.cos(3 * angle) + 0.00148 * Math.sin(3 * angle),
      minutes: 229.18 * (0.000075 + 0.001868 * cos - 0.032077 * sin - 0.014615 * cos2 - 0.040849 * sin2),
    };
  }

  function daylight(time, latitude, longitude) {
    const { declination, minutes } = solarInfo(time);
    const hour = wrap(time / 3600000 + longitude / 15 + minutes / 60, 24);
    const hourAngle = (hour - 12) * Math.PI / 12;
    const lat = latitude * radians;
    const altitude = Math.asin(Math.sin(lat) * Math.sin(declination) +
      Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle)) / radians;
    const east = -Math.sin(hourAngle) * Math.cos(declination);
    const north = Math.cos(lat) * Math.sin(declination) - Math.sin(lat) * Math.cos(declination) * Math.cos(hourAngle);
    const direction = Math.hypot(east, north) || 1;
    return { altitude, descending: Math.sin(hourAngle) > 0, east: east / direction, north: north / direction,
      night: 1 - smooth((altitude + 14) / 24), twilight: 1 - smooth(Math.abs(altitude - 1) / 11) };
  }

  function moonlight(time, latitude, longitude) {
    const days = (time - Date.UTC(2000, 0, 1, 12)) / 86400000;
    const longitudeMoon = (218.316 + 13.176396 * days + 6.289 * Math.sin((134.963 + 13.064993 * days) * radians)) * radians;
    const latitudeMoon = 5.128 * Math.sin((93.272 + 13.229350 * days) * radians) * radians;
    const longitudeSun = (280.46 + 0.9856474 * days + 1.915 * Math.sin((357.528 + 0.9856003 * days) * radians)) * radians;
    const tilt = 23.44 * radians;
    const south = Math.sin(latitudeMoon) * Math.sin(tilt);
    const ascension = Math.atan2(Math.sin(longitudeMoon) * Math.cos(tilt) - south / Math.cos(latitudeMoon), Math.cos(longitudeMoon));
    const declination = Math.asin(Math.sin(latitudeMoon) * Math.cos(tilt) + Math.cos(latitudeMoon) * Math.sin(tilt) * Math.sin(longitudeMoon));
    const hour = wrap(280.46061837 + 360.98564736629 * days + longitude, 360) * radians - ascension;
    const lat = latitude * radians;
    const altitude = Math.asin(Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hour)) / radians;
    const fraction = (1 - Math.cos(longitudeMoon - longitudeSun)) / 2;
    return { altitude, fraction, intensity: smooth(altitude / 48) * fraction ** 2 };
  }

  function previewTime(time, phase, latitude, longitude) {
    if (!['dawn', 'day', 'dusk', 'night'].includes(phase)) return time;
    const localDay = Math.floor((time + 3 * 3600000) / 86400000) * 86400000;
    const { declination, minutes } = solarInfo(localDay + 12 * 3600000);
    const noon = 12 - longitude / 15 - minutes / 60;
    let hour = phase === 'night' ? noon + 12 : noon;
    if (phase === 'dawn' || phase === 'dusk') {
      const lat = latitude * radians;
      const ratio = (Math.sin(2 * radians) - Math.sin(lat) * Math.sin(declination)) / (Math.cos(lat) * Math.cos(declination));
      const distance = Math.acos(Math.max(-1, Math.min(1, ratio))) * 12 / Math.PI;
      hour += phase === 'dusk' ? distance : -distance;
    }
    return localDay + hour * 3600000;
  }

  function seasonAt(time, latitude = 56) {
    if (Math.abs(latitude) < 12) return 'green';
    const month = (new Date(time + 3 * 3600000).getUTCMonth() + (latitude < 0 ? 6 : 0)) % 12;
    if (month < 2 || month === 11) return 'winter';
    if (month < 5) return 'spring';
    return month < 8 ? 'green' : 'autumn';
  }

  function seasonTime(time, season, latitude = 56) {
    const dates = { spring: [2, 20], green: [5, 21], autumn: [8, 23], winter: [11, 21] };
    if (!Object.hasOwn(dates, season)) return time;
    const date = dates[season];
    const offset = 3 * 3600000;
    const month = (date[0] + (latitude < 0 ? 6 : 0)) % 12;
    return Date.UTC(new Date(time + offset).getUTCFullYear(), month, date[1]) + wrap(time + offset, 86400000) - offset;
  }

  function lighting(conditions, sun, moon = 0) {
    const cloud = cap(conditions.cloudVisual || 0);
    const low = cap(conditions.lowCloudVisual ?? cloud * 0.85);
    const high = cap(conditions.highCloudVisual ?? cloud * 0.35);
    const storm = cap(conditions.stormVisual || 0);
    const fog = cap(conditions.fogVisual || 0);
    const haze = 1 - fog * 0.55;
    const opening = (1 - low * 0.87) * (1 - storm * 0.76);
    const clearing = cap(conditions.stormClearing || 0);
    const glow = sun.twilight * opening * haze;
    const snow = cap(conditions.snow || 0);
    const lunar = cap(moon) * opening * haze * sun.night;
    const twilightDim = (1 - smooth(((sun.altitude ?? 2) + 1) / 12)) * (1 - sun.night) * 0.4;
    const artificial = Number.isFinite(sun.altitude) ? 1 - smooth((sun.altitude + 9) / 12) : sun.night;
    return {
      darkness: Math.min(0.97, sun.night * (0.91 - snow * 0.027) - lunar * (0.13 + snow * 0.063) +
        twilightDim + low * 0.12 + storm * 0.22),
      cloud: cloud * 0.06 + storm * 0.08,
      warmth: glow * (sun.descending ? 0.18 : 0.13) * (1 + clearing * 0.45),
      afterglow: (sun.descending ? 1 : 0.38) * glow * (high * 0.19 + clearing * 0.32),
      direct: smooth(((sun.altitude ?? 15) + 1) / 14) * opening * haze,
      urbanGlow: artificial * (0.68 + low * 0.24 + fog * 0.18 + snow * 0.16 + cap(conditions.wet || 0) * 0.09),
      fixtures: cap(artificial + storm * 0.25),
      east: sun.east || 0, north: sun.north || 0,
    };
  }

  function create(reducedMotion = false) {
    let current = null;
    let seconds = 0;
    function paint(ctx, frame, conditions, sun, effects = 1, particleDensity = 1, moon = 0, paintNight) {
      const { width, height, ratio, dt } = frame;
      if (!width || !height) return;
      seconds += dt;
      const target = { ...lighting(conditions, sun, moon), fog: (conditions.fogVisual || 0) * effects,
        rain: (conditions.rainVisual || 0) * effects, snow: (conditions.snowVisual || 0) * effects,
        wind: conditions.windX || 0 };
      if (!current) current = target;
      else {
        const blend = 1 - Math.exp(-dt * 1.7);
        for (const key in current) current[key] += (target[key] - current[key]) * blend;
      }
      ctx.save();
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (current.darkness > 0.002) {
        if (paintNight) paintNight(ctx, current.darkness, current.fixtures, current.urbanGlow);
        else {
          ctx.fillStyle = `rgba(5,9,19,${current.darkness})`;
          ctx.fillRect(0, 0, width, height);
        }
      }
      if (current.cloud > 0.002) {
        ctx.fillStyle = `rgba(52,68,83,${current.cloud})`;
        ctx.fillRect(0, 0, width, height);
      }
      if (current.warmth > 0.01) {
        const dx = current.east * width * 0.5, dy = -current.north * height * 0.5;
        const warm = ctx.createLinearGradient(width / 2 + dx, height / 2 + dy, width / 2 - dx + 0.01, height / 2 - dy);
        warm.addColorStop(0, `rgba(255,137,78,${current.warmth})`);
        warm.addColorStop(0.48, `rgba(245,155,107,${current.warmth * 0.53})`);
        warm.addColorStop(1, `rgba(176,112,171,${current.afterglow})`);
        ctx.fillStyle = warm;
        ctx.fillRect(0, 0, width, height);
      }
      if (current.afterglow > 0.015) {
        ctx.fillStyle = `rgba(218,95,132,${current.afterglow * 0.20})`;
        ctx.fillRect(0, 0, width, height);
      }
      if (current.fog > 0.01) {
        const haze = ctx.createRadialGradient(width / 2, height * 0.52, Math.min(width, height) * 0.08,
          width / 2, height * 0.52, Math.hypot(width, height) / 2);
        const fogColor = [190, 208, 220].map((value) => Math.round(value * (1 - current.darkness * 0.83))).join(',');
        haze.addColorStop(0, `rgba(${fogColor},${current.fog * 0.12})`);
        haze.addColorStop(1, `rgba(${fogColor},${current.fog * 0.72})`);
        ctx.fillStyle = haze;
        ctx.fillRect(0, 0, width, height);
      }
      const area = Math.min(1.25, width * height / 760000) * particleDensity;
      if (!reducedMotion && current.rain > 0.04) {
        ctx.beginPath();
        const slant = 24 + current.wind * 5;
        for (let i = 0; i < Math.round((45 + current.rain * 140) * area); i++) {
          const x = wrap(i * 193.7 + seconds * slant, width + 100) - 50;
          const y = wrap(i * 137.3 + seconds * (480 + i % 9 * 23), height + 35) - 20;
          ctx.moveTo(x, y);
          ctx.lineTo(x + slant * 0.033, y + 11 + i % 8);
        }
        ctx.lineWidth = 0.9;
        ctx.strokeStyle = `rgba(190,222,244,${0.12 + current.rain * 0.24})`;
        ctx.stroke();
      }
      if (!reducedMotion && current.snow > 0.04) {
        ctx.beginPath();
        for (let i = 0; i < Math.round((40 + current.snow * 150) * area); i++) {
          const x = wrap(i * 157.7 + seconds * current.wind * 3 + Math.sin(seconds * 1.4 + i) * 8, width + 20) - 10;
          const y = wrap(i * 101.3 + seconds * (20 + i % 8 * 4), height + 20) - 10;
          const radius = 0.65 + (i % 5) * 0.27;
          ctx.moveTo(x + radius, y);
          ctx.arc(x, y, radius, 0, Math.PI * 2);
        }
        ctx.fillStyle = `rgba(236,247,255,${0.24 + current.snow * 0.37})`;
        ctx.fill();
      }
      ctx.restore();
    }
    return { paint };
  }

  const plainWeather = { temperature: 16, wet: 0, snow: 0, ice: 0, windSpeed: 0, windX: 0, windY: 0 };
  const presets = {
    clear: { ...plainWeather, label: 'Сухо' },
    rain: { ...plainWeather, label: 'Дождь', wet: 0.9, rainVisual: 0.68, cloudVisual: 0.75 },
    storm: { ...plainWeather, label: 'Гроза', wet: 1, rainVisual: 0.96, cloudVisual: 0.94, lowCloudVisual: 0.87,
      highCloudVisual: 0.69, stormVisual: 0.92, windSpeed: 9, windX: 8, windY: 4 },
    clearing: { ...plainWeather, label: 'После грозы', wet: 0.72, cloudVisual: 0.45, lowCloudVisual: 0.16,
      highCloudVisual: 0.61, stormClearing: 0.93, windSpeed: 2.6, windX: 2.6 },
    snow: { ...plainWeather, label: 'Снег', temperature: -5, snow: 0.92, snowDepth: 0.27, snowVisual: 0.64, cloudVisual: 0.6 },
    ice: { ...plainWeather, label: 'Гололёд и замёрзшие пруды',
      temperature: -2, wet: 0.12, ice: 1, waterFreeze: 1, cloudVisual: 0.55 },
  };

  function matchClimate(input) {
    return {
      weather: typeof input?.weather==='string' && Object.hasOwn(presets,input.weather) ? input.weather : 'live',
      time:['dawn','day','dusk','night'].includes(input?.time)?input.time:'live',
      season:['spring','green','autumn','winter'].includes(input?.season)?input.season:'live'
    };
  }
  function climateTime(now,climate,lat,lon){
    if (!climate) return now;
    return previewTime(seasonTime(now,climate.season,lat),climate.time,lat,lon);
  }

  return { presets, matchClimate, climateTime, create, daylight, moonlight, previewTime, seasonAt, seasonTime, lighting, clock, formatTime };
});
