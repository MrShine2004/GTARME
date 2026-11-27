(() => {
  'use strict';
  const profiles = {
    car: [31, 118, 0.070], van: [26, 102, 0.078], tractor: [22, 92, 0.078],
    scooter: [54, 184, 0.052], motorcycle: [43, 164, 0.062],
    plane: [48, 230, 0.066], helicopter: [26, 190, 0.072],
    jetski: [42, 155, 0.061], motorboat: [35, 130, 0.063],
  };
  const rolling = { bicycle: [600, 0.011], mountainbike: [420, 0.017], skis: [650, 0.024], kayak: [320, 0.021] };
  const surfaces = { snow: [300, 0.045], slush: [440, 0.045], wet: [860, 0.034],
    pavement: [285, 0.030], gravel: [1100, 0.038], grass: [540, 0.029], floor: [240, 0.023] };
  const limit = (n, max = 1) => Math.max(0, Math.min(max, n));

  function create(context) {
    const master = context.createGain();
    master.gain.value = 0;
    master.connect(context.destination);
    const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const data = noise.getChannelData(0);
    let low = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      low = low * 0.76 + white * 0.24;
      const fade = Math.min(1, i / 120, (data.length - i - 1) / 120);
      data[i] = (low * 0.75 + white * 0.25) * fade;
    }
    function channel(kind, filterType, loop = true) {
      const source = kind === 'noise' ? context.createBufferSource() : context.createOscillator();
      if (kind === 'noise') { source.buffer = noise; source.loop = loop; }
      else source.type = kind;
      const filter = context.createBiquadFilter();
      filter.type = filterType;
      filter.Q.value = 0.5;
      const gain = context.createGain();
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(master);
      if (loop) source.start();
      return { source, filter, gain };
    }
    const motor = channel('triangle', 'lowpass');
    const harmonic = channel('sine', 'lowpass');
    const tyres = channel('noise', 'bandpass');
    const wind = channel('noise', 'lowpass');
    let stride = 0, time = 0;
    const aim = (parameter, value, decay = 0.12) => parameter.setTargetAtTime(value, context.currentTime, decay);

    function footstep(surface, fast) {
      const [frequency, volume] = surfaces[surface];
      const foot = channel('noise', 'bandpass', false);
      const now = context.currentTime;
      foot.filter.frequency.value = frequency * (0.87 + Math.random() * 0.26);
      foot.gain.gain.setValueAtTime(0, now);
      foot.gain.gain.linearRampToValueAtTime(volume * (fast ? 1.25 : 0.85), now + 0.017);
      foot.gain.gain.exponentialRampToValueAtTime(0.0001, now + (surface === 'snow' ? 0.17 : 0.12));
      foot.source.onended = () => { foot.source.disconnect(); foot.filter.disconnect(); foot.gain.disconnect(); };
      foot.source.start(now, Math.random());
      foot.source.stop(now + 0.20);
    }

    function update({ dt, volume, type, speed, throttle, footSpeed, gait, surface, indoor, windSpeed, windLevel, remote }) {
      time += dt;
      aim(master.gain, volume * 0.75);
      const distant = !type && remote;
      const profile = profiles[type] || (distant ? profiles[remote.type] : null);
      const revs = profile ? limit((distant ? remote.speed : speed) / 32) : 0;
      if (profile) {
        const base = profile[0] * (1 + revs * 1.48 + (throttle && !distant ? 0.17 : 0));
        aim(motor.source.frequency, base);
        aim(harmonic.source.frequency, base * 1.99);
        aim(motor.filter.frequency, profile[1] + revs * 95);
        aim(harmonic.filter.frequency, profile[1] * 1.7);
      }
      const engine = profile ? profile[2] * (0.67 + revs * 0.33) * (distant ? remote.level : 1) : 0;
      aim(motor.gain.gain, engine);
      aim(harmonic.gain.gain, engine * 0.24);
      const roll = rolling[type];
      aim(tyres.filter.frequency, roll?.[0] || (surface === 'pavement' ? 420 : 660));
      aim(tyres.gain.gain, type ? limit(speed / (roll ? 9 : 28)) * (roll?.[1] || 0.024) : 0);
      const gust = 0.82 + Math.sin(time * 0.58) * 0.11 + Math.sin(time * 1.57) * 0.07;
      const breeze = limit((windSpeed + speed * (type ? rolling[type] ? 0.35 : 0.10 : 0)) / 16);
      aim(wind.filter.frequency, 160 + 440 * breeze);
      aim(wind.gain.gain, breeze * 0.055 * gust * windLevel * (indoor ? 0.15 : 1), 0.24);
      if (!type && footSpeed > 0.18 && volume > 0) {
        const length = gait === 'crouch' ? 0.61 : gait === 'slow' ? 0.76 : gait === 'sprint' ? 1.69 : 1.22;
        stride += dt * footSpeed / length;
        if (stride >= 1) { stride %= 1; footstep(surface, gait === 'sprint'); }
      } else stride = 0;
    }
    return { context, update, silence: () => aim(master.gain, 0, 0.045) };
  }

  function surface(material, weather, indoor) {
    if (indoor) return 'floor';
    if ((weather.slush || 0) > 0.20) return 'slush';
    if ((weather.snow || 0) > 0.17) return (weather.wet || 0) > 0.3 ? 'slush' : 'snow';
    if ((weather.wet || 0) > 0.24) return 'wet';
    if (/asphalt|concrete|pav|stone/.test(material)) return 'pavement';
    return /dirt|gravel|sand|unpaved/.test(material) ? 'gravel' : 'grass';
  }

  window.GameAudio = { create, surface, motorized: (type) => Boolean(profiles[type]) };
})();
