((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WeatherView = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  const radians = Math.PI / 180;
  const cap = (value) => Math.max(0, Math.min(1, value));
  const wrap = (value, span) => ((value % span) + span) % span;
  const regionalTime = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });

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

  function solarDeclination(time) {
    const date = new Date(time);
    const day = (time - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000;
    return 23.44 * Math.sin(2 * Math.PI * (day - 80) / 365.2422) * radians;
  }

  function daylight(time, latitude, longitude) {
    const declination = solarDeclination(time);
    const hour = wrap(time / 3600000, 24) + longitude / 15;
    const hourAngle = (hour - 12) * Math.PI / 12;
    const lat = latitude * radians;
    const altitude = Math.asin(Math.sin(lat) * Math.sin(declination) +
      Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle)) / radians;
    const east = -Math.sin(hourAngle) * Math.cos(declination);
    const north = Math.cos(lat) * Math.sin(declination) - Math.sin(lat) * Math.cos(declination) * Math.cos(hourAngle);
    const direction = Math.hypot(east, north) || 1;
    return { altitude, descending: Math.sin(hourAngle) > 0, east: east / direction, north: north / direction,
      night: 1 - cap((altitude + 11) / 23), twilight: 1 - cap(Math.abs(altitude - 2) / 10) };
  }

  function previewTime(time, phase, latitude, longitude) {
    if (!['dawn', 'day', 'dusk', 'night'].includes(phase)) return time;
    const noon = 12 - longitude / 15;
    let hour = phase === 'night' ? noon + 12 : noon;
    if (phase === 'dawn' || phase === 'dusk') {
      const lat = latitude * radians, declination = solarDeclination(time);
      const ratio = (Math.sin(2 * radians) - Math.sin(lat) * Math.sin(declination)) / (Math.cos(lat) * Math.cos(declination));
      const distance = Math.acos(Math.max(-1, Math.min(1, ratio))) * 12 / Math.PI;
      hour += phase === 'dusk' ? distance : -distance;
    }
    const localDay = Math.floor((time + 3 * 3600000) / 86400000) * 86400000;
    return localDay + hour * 3600000;
  }

  function seasonAt(time) {
    const month = new Date(time + 3 * 3600000).getUTCMonth();
    if (month < 2 || month === 11) return 'winter';
    if (month < 5) return 'spring';
    return month < 8 ? 'green' : 'autumn';
  }

  function lighting(conditions, sun) {
    const cloud = cap(conditions.cloudVisual || 0);
    const low = cap(conditions.lowCloudVisual ?? cloud * 0.85);
    const high = cap(conditions.highCloudVisual ?? cloud * 0.35);
    const storm = cap(conditions.stormVisual || 0);
    const fog = cap(conditions.fogVisual || 0);
    const haze = 1 - fog * 0.55;
    const opening = (1 - low * 0.87) * (1 - storm * 0.76);
    const clearing = cap(conditions.stormClearing || 0);
    const glow = sun.twilight * opening * haze;
    return {
      darkness: Math.min(0.68, sun.night * (0.40 - cap(conditions.snow || 0) * 0.07) + low * 0.13 + storm * 0.16),
      cloud: cloud * 0.06 + storm * 0.08,
      warmth: glow * (sun.descending ? 0.24 : 0.16) * (1 + clearing * 0.45),
      afterglow: (sun.descending ? 1 : 0.38) * glow * (high * 0.19 + clearing * 0.32),
      east: sun.east || 0, north: sun.north || 0,
    };
  }

  function create(reducedMotion = false) {
    let current = null;
    let seconds = 0;
    function paint(ctx, frame, conditions, sun, effects = 1, particleDensity = 1) {
      const { width, height, ratio, dt } = frame;
      if (!width || !height) return;
      seconds += dt;
      const target = { ...lighting(conditions, sun), fog: (conditions.fogVisual || 0) * effects,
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
        ctx.fillStyle = `rgba(18,30,59,${current.darkness})`;
        ctx.fillRect(0, 0, width, height);
      }
      if (current.cloud > 0.002) {
        ctx.fillStyle = `rgba(92,113,127,${current.cloud})`;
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
        ctx.fillStyle = `rgba(218,95,132,${current.afterglow * 0.27})`;
        ctx.fillRect(0, 0, width, height);
      }
      if (current.fog > 0.01) {
        const haze = ctx.createRadialGradient(width / 2, height * 0.52, Math.min(width, height) * 0.08,
          width / 2, height * 0.52, Math.hypot(width, height) / 2);
        haze.addColorStop(0, `rgba(190,208,220,${current.fog * 0.12})`);
        haze.addColorStop(1, `rgba(190,208,220,${current.fog * 0.72})`);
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

  return { create, daylight, previewTime, seasonAt, lighting, clock, formatTime: (time) => regionalTime.format(time) };
});
