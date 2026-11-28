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

  function daylight(time, latitude, longitude) {
    const date = new Date(time);
    const day = (time - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000;
    const declination = 23.44 * Math.sin(2 * Math.PI * (day - 80) / 365.2422) * radians;
    const hour = wrap(time / 3600000, 24) + longitude / 15;
    const hourAngle = (hour - 12) * Math.PI / 12;
    const lat = latitude * radians;
    const altitude = Math.asin(Math.sin(lat) * Math.sin(declination) +
      Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle)) / radians;
    return { night: 1 - cap((altitude + 11) / 23), twilight: 1 - cap(Math.abs(altitude - 2) / 9) };
  }

  function create(reducedMotion = false) {
    const current = { night: 0, twilight: 0, fog: 0, rain: 0, snow: 0, cloud: 0, wind: 0 };
    let seconds = 0;
    function paint(ctx, frame, conditions, sun, effects = 1, particleDensity = 1) {
      const { width, height, ratio, dt } = frame;
      if (!width || !height) return;
      seconds += dt;
      const target = { night: sun.night, twilight: sun.twilight, fog: (conditions.fogVisual || 0) * effects,
        rain: (conditions.rainVisual || 0) * effects, snow: (conditions.snowVisual || 0) * effects,
        cloud: conditions.cloudVisual || 0, wind: conditions.windX || 0 };
      const blend = 1 - Math.exp(-dt * 1.7);
      for (const key in current) current[key] += (target[key] - current[key]) * blend;
      ctx.save();
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = `rgba(22,34,65,${current.night * 0.38 + current.cloud * 0.08})`;
      ctx.fillRect(0, 0, width, height);
      if (current.twilight > 0.01) {
        ctx.fillStyle = `rgba(239,165,101,${current.twilight * (1 - current.cloud * 0.75) * 0.14})`;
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

  return { create, daylight, clock, formatTime: (time) => regionalTime.format(time) };
});
