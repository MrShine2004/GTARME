((root) => {
  'use strict';

  function create() {
    const points = [];
    return {
      add(time, { x, y, angle, altitude = 0 }, mode) {
        const last = points.at(-1);
        if (!Number.isFinite(time) || last && time < last.time) return;
        if (last && (mode !== last.mode || time - last.time > 600 ||
            Math.hypot(x - last.x, y - last.y) > 14 + (time - last.time) * 0.12)) points.length = 0;
        else if (time === last?.time) points.pop();
        points.push({ time, x, y, angle, altitude, mode });
        if (points.length > 10) points.shift();
      },
      sample(time, target) {
        if (!points.length) return false;
        while (points.length > 2 && points[1].time <= time) points.shift();
        const [from, to = from] = points;
        const span = to.time - from.time;
        const t = span ? Math.max(0, Math.min(1 + Math.min(35 / span, 0.65), (time - from.time) / span)) : 0;
        const turn = to.angle - from.angle;
        target.x = from.x + (to.x - from.x) * t;
        target.y = from.y + (to.y - from.y) * t;
        target.angle = from.angle + Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, t);
        target.altitude = Math.max(0, from.altitude + (to.altitude - from.altitude) * Math.min(1, t));
        return true;
      },
    };
  }

  function presentationClock(maximum = 220, minimum = 85) {
    let delay = minimum;
    let packetTime, frameTime, playhead;
    return {
      observe(time, received = time) {
        if (!Number.isFinite(time) || time <= packetTime) return;
        const interval = time - packetTime;
        packetTime = time;
        if (!(interval > 0) || interval > 1000) {
          delay = minimum;
          return;
        }
        // The simulation stamp can predate the HTTP response by a full tick.
        // Include that age in the buffer, particularly for the local survivor.
        const age = Math.max(0, received - time);
        const target = Math.max(minimum, Math.min(maximum, Math.max(interval * 1.65 + 18, age + interval + 10)));
        delay += (target - delay) * (target > delay ? 0.4 : 0.06);
      },
      sample(now) {
        const target = now - delay;
        const elapsed = now - frameTime;
        frameTime = now;
        if (!Number.isFinite(playhead) || elapsed > 1000 || elapsed < -100) playhead = target;
        else if (elapsed > 0) {
          // Changing the buffer should correct playback gradually, without rewinding a moving player.
          playhead += Math.max(elapsed * 0.65, Math.min(elapsed * 1.15, target - playhead));
        }
        return playhead;
      },
    };
  }

  const api = { create, presentationClock };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MotionTrack = api;
})(typeof window === 'object' ? window : globalThis);
