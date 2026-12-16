(() => {
  'use strict';
  const profiles = {
    car: [31, 118, 0.070], van: [26, 102, 0.078], tractor: [22, 92, 0.078],
    snowmobile: [42, 155, 0.049], snowcat: [21, 86, 0.066],
    scooter: [54, 184, 0.052], motorcycle: [43, 164, 0.062],
    plane: [48, 230, 0.066], helicopter: [26, 190, 0.072],
    jetski: [42, 155, 0.061], motorboat: [35, 130, 0.063],
  };
  const rolling = { bicycle: [600, 0.011], mountainbike: [420, 0.017], skis: [650, 0.024], kayak: [320, 0.021] };
  const surfaces = { snow: [300, 0.045], slush: [440, 0.045], wet: [860, 0.034],
    pavement: [285, 0.030], gravel: [1100, 0.038], grass: [540, 0.029], floor: [240, 0.023] };
  // Game mix: body tone, decay and outdoor reflection time, in seconds.
  const reports = {
    pistol:[142,0.11,0.115], shotgun:[81,0.22,0.145], revolver:[119,0.16,0.135],
    carbine:[166,0.10,0.098], sniper:[101,0.21,0.18], pumpShotgun:[74,0.24,0.158]
  };
  const effects = {
    pistol: [[0, 680, 0.095, 0.18], [0, 170, 0.16, 0.13]],
    shotgun: [[0, 460, 0.15, 0.23], [0, 115, 0.24, 0.18]],
    revolver: [[0, 890, 0.075, 0.19], [0.008, 235, 0.18, 0.15]],
    crossbow: [[0, 1240, 0.075, 0.07, 455], [0.035, 700, 0.058, 0.052]],
    carbine: [[0, 1130, 0.084, 0.20], [0.014, 280, 0.17, 0.11], [0.085, 1680, 0.04, 0.045]],
    sniper: [[0, 1000, 0.10, 0.22], [0.01, 240, 0.20, 0.14], [0.32, 1420, 0.05, 0.06]],
    pumpShotgun: [[0, 400, 0.14, 0.21], [0, 98, 0.27, 0.17], [0.20, 770, 0.085, 0.07]],
    fists: [[0, 330, 0.09, 0.068], [0.024, 240, 0.105, 0.044]],
    throw: [[0, 650, 0.13, 0.041], [0.115, 340, 0.10, 0.045]],
    'zombie-growl': [[0, 260, 0.27, 0.066, 89], [0.094, 430, 0.23, 0.058], [0.21, 200, 0.31, 0.042, 71]],
    'zombie-swipe': [[0, 405, 0.12, 0.074, 124], [0.094, 760, 0.13, 0.054]],
    'zombie-hit': [[0, 300, 0.12, 0.075], [0.03, 195, 0.12, 0.060]],
    'battle-warning': [[0, 830, 0.12, 0.052, 420], [0.17, 970, 0.15, 0.048, 520]],
    reload: [[0, 1320, 0.04, 0.07], [0.19, 810, 0.065, 0.08], [0.43, 1730, 0.034, 0.048]],
    'reload-shell': [[0, 820, 0.065, 0.064], [0.28, 440, 0.078, 0.07], [0.52, 1450, 0.052, 0.057]],
    'reload-bolt': [[0, 550, 0.17, 0.042], [0.27, 1100, 0.06, 0.055], [0.67, 850, 0.08, 0.045]],
    dry: [[0, 1610, 0.045, 0.042]],
    knife: [[0, 1520, 0.098, 0.065]],
    hammer: [[0.04, 375, 0.12, 0.092], [0.04, 900, 0.036, 0.050]],
    crowbar: [[0.025, 570, 0.088, 0.070], [0.054, 850, 0.145, 0.038, 315]],
    bat: [[0, 410, 0.08, 0.043], [0.045, 265, 0.13, 0.077]],
    hatchet: [[0, 930, 0.045, 0.038], [0.04, 520, 0.108, 0.078]],
    spear: [[0, 1100, 0.072, 0.037], [0.075, 620, 0.07, 0.038]],
    boards: [[0, 360, 0.11, 0.078], [0.21, 520, 0.094, 0.065]],
    repair: [[0, 1080, 0.065, 0.067], [0.16, 1400, 0.092, 0.055]],
    kits: [[0, 1480, 0.16, 0.045], [0.19, 720, 0.13, 0.041]],
    food: [[0, 1200, 0.055, 0.052], [0.15, 460, 0.19, 0.044]],
    water: [[0, 935, 0.08, 0.037], [0.09, 305, 0.22, 0.054], [0.24, 280, 0.095, 0.028]],
    snacks: [[0, 1320, 0.12, 0.033], [0.16, 825, 0.085, 0.038]],
    thermos: [[0, 690, 0.09, 0.035], [0.13, 268, 0.26, 0.043]],
    bandage: [[0, 980, 0.095, 0.029], [0.09, 445, 0.19, 0.043]],
    fuel: [[0, 390, 0.11, 0.075], [0.10, 255, 0.45, 0.073]],
    cloth: [[0, 520, 0.32, 0.07]],
    optics: [[0, 770, 0.12, 0.047], [0.09, 1400, 0.045, 0.04]],
    flashlight: [[0, 1045, 0.041, 0.040], [0.08, 670, 0.065, 0.035]],
    backpack: [[0, 485, 0.21, 0.042], [0.12, 1100, 0.048, 0.036]],
    cartridge: [[0, 1570, 0.04, 0.051, 390], [0.06, 1720, 0.057, 0.043]],
    shell: [[0, 900, 0.05, 0.047], [0.07, 560, 0.065, 0.039]],
    bump: [[0, 170, 0.21, 0.16], [0.023, 530, 0.095, 0.062]],
    inventory: [[0, 680, 0.10, 0.046]],
    shutter: [[0, 310, 0.21, 0.096], [0.16, 700, 0.05, 0.06]],
  };
  const limit = (n, max = 1) => Math.max(0, Math.min(max, n));

  const recorded = {
    pistol:'report0', revolver:'report1', carbine:'report1', shotgun:'report2',
    pumpShotgun:'report2', sniper:'report3', inventory:'item1', backpack:'item2',
    cloth:'item2', bandage:'item2', kits:'item3', food:'item4', snacks:'item4',
    optics:'item5', cartridge:'item5', shell:'item5'
  };
  const steps = {
    pavement:['pavement'], grass:['grass','grass2'], floor:['floor','floor2'],
    wet:['wet'], gravel:['gravel'], snow:['snow1','snow2'], slush:['slush1','slush2']
  };
  const pitchScale = {car:1, van:0.87, tractor:0.72, snowcat:0.69, motorboat:0.94,
    motorcycle:1.28, scooter:1.47, snowmobile:1.21, jetski:1.18};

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
    function channel(kind, filterType, loop = true, spatial = false) {
      const source = kind === 'noise' ? context.createBufferSource() : context.createOscillator();
      if (kind === 'noise') { source.buffer = noise; source.loop = loop; }
      else source.type = kind;
      const filter = context.createBiquadFilter();
      filter.type = filterType;
      filter.Q.value = 0.5;
      const gain = context.createGain();
      gain.gain.value = 0;
      const pan=spatial && context.createStereoPanner?.();
      source.connect(filter).connect(gain);
      if(pan) gain.connect(pan).connect(master);
      else gain.connect(master);
      if (loop) source.start();
      return { source, filter, gain, pan };
    }
    const motor = channel('triangle', 'lowpass',true,true);
    const harmonic = channel('sine', 'lowpass',true,true);
    const tyres = channel('noise', 'bandpass');
    const wind = channel('noise', 'lowpass');
    const rainBed = channel('noise', 'bandpass');
    let stride = 0, time = 0, shotMix=0.8, enclosed=false;
    let lastReport=-Infinity, lastReflection=-Infinity;
    const aim = (parameter, value, decay = 0.12) => parameter.setTargetAtTime(value, context.currentTime, decay);

    // Never replay a late event. The existing synth covers cold and failed loads.
    const cache = new Map(), pending = [], loops = new Map();
    let loading = 0, voices = 0, warmed = false, stepIndex = 0;
    function pump() {
      while (loading < 2 && pending.length) {
        const name = pending.shift();
        loading++;
        fetch('sfx-' + name + '.mp3')
          .then(response => {
            if (!response.ok) throw Error(response.status);
            return response.arrayBuffer();
          })
          .then(bytes => context.decodeAudioData(bytes))
          .then(buffer => cache.set(name, buffer))
          .catch(() => { cache.set(name, null); })
          .finally(() => { loading--; pump(); });
      }
    }
    function sample(name) {
      if (!name || !context.decodeAudioData || typeof fetch !== 'function') return null;
      if (!cache.has(name)) {
        cache.set(name, null);
        pending.push(name);
        pump();
      }
      return cache.get(name);
    }
    function voice(buffer, loop, bearing) {
      const source = context.createBufferSource(), gain = context.createGain();
      const pan = (loop || Math.abs(bearing)>0.02) && context.createStereoPanner?.();
      source.buffer = buffer;
      source.loop = loop;
      source.connect(gain);
      if (pan) {
        pan.pan.value = Math.max(-1, Math.min(1, bearing));
        gain.connect(pan).connect(master);
      } else gain.connect(master);
      source.onended = () => {
        source.disconnect(); gain.disconnect();
        if (pan) pan.disconnect();
        if (!loop) voices--;
      };
      return {source, gain, pan};
    }
    function hit(name, level, bearing=0, rate=1) {
      if (!name || level < 0.0001) return false;
      const buffer = sample(name);
      if (!buffer) return false;
      if (voices >= 12) return true;
      const v = voice(buffer, false, bearing);
      voices++;
      v.gain.gain.value = level;
      v.source.playbackRate.value = rate * (0.97 + Math.random()*0.06);
      v.source.start();
      return true;
    }
    function bed(name, level, rate=1, bearing=0) {
      let v = loops.get(name);
      if (level < 0.0003) {
        if (v) {
          aim(v.gain.gain, 0, 0.045);
          v.source.stop(context.currentTime + 0.27);
          loops.delete(name);
        }
        return false;
      }
      if (!v) {
        const buffer = sample(name);
        if (!buffer) return false;
        v = voice(buffer, true, bearing);
        v.gain.gain.value = 0;
        v.source.playbackRate.value = rate;
        v.source.start();
        loops.set(name, v);
      }
      aim(v.gain.gain, level);
      aim(v.source.playbackRate, rate, 0.09);
      if (v.pan) aim(v.pan.pan, bearing, 0.07);
      return true;
    }

    function transient(delay, frequency, duration, volume, pitch, bearing=0, attack=0.017) {
      if (volume <= 0.0001) return;
      const voice = channel(pitch ? 'sine' : 'noise', 'bandpass', false, Math.abs(bearing)>0.02);
      if(voice.pan) voice.pan.pan.value=Math.max(-1,Math.min(1,bearing));
      const now = context.currentTime + delay;
      voice.filter.frequency.value = frequency * (0.92 + Math.random() * 0.16);
      if (pitch) voice.source.frequency.value = pitch;
      voice.gain.gain.setValueAtTime(0, now);
      voice.gain.gain.linearRampToValueAtTime(volume, now + Math.min(attack, duration / 3));
      voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      voice.source.onended = () => { voice.source.disconnect(); voice.filter.disconnect(); voice.gain.disconnect(); if(voice.pan) voice.pan.disconnect(); };
      if (pitch) voice.source.start(now);
      else voice.source.start(now, 0.08 + Math.random() * 0.85);
      voice.source.stop(now + duration + 0.01);
    }

    function footstep(surface, fast) {
      const [frequency, volume] = surfaces[surface];
      const variants = steps[surface];
      const name = variants[stepIndex++ % variants.length];
      const level = surface === 'floor' ? 0.076 : 0.13;
      if (hit(name, level * (fast ? 1.2 : 0.78), 0, fast ? 1.07 : 1)) return;
      transient(0, frequency, surface === 'snow' ? 0.17 : 0.12, volume * (fast ? 1.25 : 0.85));
    }

    function play(kind, level = 1, bearing=0) {
      if (!Object.hasOwn(effects, kind)) return;
      if(Object.hasOwn(reports,kind)){
        const [tone,decay,echo]=reports[kind];
        const now=context.currentTime;
        // Leave headroom for several players firing in the same update.
        const strength=limit(level)*shotMix*(now-lastReport<0.065?0.57:1);
        if(strength<0.002)return;
        lastReport=now;
        const tint=(0.95+Math.random()*0.1)*(0.55+0.45*Math.sqrt(limit(level)));
        const captured = hit(recorded[kind], strength * (kind==='sniper'?0.36:0.48), bearing,
          kind==='carbine'?1.13:kind==='pumpShotgun'?0.89:1);
        if (!captured) {
          for(const [delay,hz,length,gain] of effects[kind]){
            transient(delay,hz*tint,length,gain*strength*0.9,null,bearing,0.003);
          }
          transient(0,2400*tint,0.038,0.125*strength,null,bearing,0.002);
        }
        transient(0.004,tone*2,decay,0.054*strength,tone*tint,bearing,0.005);
        if(now-lastReflection>0.095 && strength>0.065){
          lastReflection=now;
          transient(enclosed?0.034:echo,enclosed?940:530,enclosed?0.155:0.29,
            strength*(enclosed?0.097:0.056),null,bearing*0.38,0.012);
        }
        return;
      }
      if (hit(recorded[kind], 0.13 * limit(level), bearing)) return;
      for (const [delay, frequency, duration, volume, pitch] of effects[kind]) {
        transient(delay, frequency, duration, volume * limit(level), pitch, bearing);
      }
    }

    function update({ dt, volume, type, speed, throttle, footSpeed, gait, surface, indoor, windSpeed, windLevel, remote, engineOff, rain=0, rainLevel=0, shotLevel=0.8 }) {
      shotMix=limit(shotLevel);
      enclosed=!!indoor;
      time += dt;
      aim(master.gain, volume * 0.75);
      const distant = !type && remote;
      const bearing=distant && distant.pan || 0;
      if(motor.pan){
        aim(motor.pan.pan,bearing,0.07);
        aim(harmonic.pan.pan,bearing,0.07);
      }
      const profile = engineOff ? null : profiles[type] || (distant ? profiles[remote.type] : null);
      const revs = profile ? limit((distant ? remote.speed : speed) / 32) : 0;
      if (profile) {
        const base = profile[0] * (1 + revs * 1.48 + (throttle && !distant ? 0.17 : 0));
        aim(motor.source.frequency, base);
        aim(harmonic.source.frequency, base * 1.99);
        aim(motor.filter.frequency, profile[1] + revs * 95);
        aim(harmonic.filter.frequency, profile[1] * 1.7);
      }
      const engine = profile ? profile[2] * (0.67 + revs * 0.33) * (distant ? remote.level : 1) : 0;
      const pitch = pitchScale[distant ? remote.type : type];
      const rate = (pitch || 1) * (0.85 + revs * 1.22 + (throttle && !distant ? 0.13 : 0));
      const captured = bed('motor', volume && pitch ? engine * 1.35 : 0, rate, bearing);
      aim(motor.gain.gain, engine * (captured ? 0.16 : 1));
      aim(harmonic.gain.gain, engine * 0.24);
      const roll = rolling[type];
      aim(tyres.filter.frequency, roll?.[0] || (surface === 'pavement' ? 420 : 660));
      aim(tyres.gain.gain, type ? limit(speed / (roll ? 9 : 28)) * (roll?.[1] || 0.024) : 0);
      const bike = type === 'bicycle' || type === 'mountainbike';
      bed('spokes', volume && bike ? limit(speed/7)*0.043 : 0, 0.5 + limit(speed/13)*0.86);
      const gust = 0.82 + Math.sin(time * 0.58) * 0.11 + Math.sin(time * 1.57) * 0.07;
      // Rain sounds softer under a roof and lower against the vehicle cabin.
      const shower=limit(rain)*limit(rainLevel);
      aim(rainBed.filter.frequency, indoor ? 490 : type ? 980 : 1850, 0.32);
      const raining = bed('rain', volume ? shower * gust * (indoor ? 0.035 : type ? 0.095 : 0.17) : 0);
      aim(rainBed.gain.gain, (raining ? 0.22 : 1) * shower * (indoor ? 0.024 : 0.087) * gust, 0.38);
      const breeze = limit((windSpeed + speed * (type ? rolling[type] ? 0.35 : 0.10 : 0)) / 16);
      aim(wind.filter.frequency, 160 + 440 * breeze);
      const windy = bed('wind', volume ? breeze * gust * windLevel * (indoor ? 0.013 : 0.09) : 0);
      aim(wind.gain.gain, (windy ? 0.25 : 1) * breeze * 0.055 * gust * windLevel * (indoor ? 0.15 : 1), 0.24);
      if (!type && volume > 0) {
        for (const name of steps[surface] || []) sample(name);
        if (!warmed) {
          warmed = true;
          for (const name of new Set(Object.values(recorded))) sample(name);
        }
      }
      if (!type && footSpeed > 0.18 && volume > 0) {
        const length = gait === 'crouch' ? 0.61 : gait === 'slow' ? 0.76 : gait === 'sprint' ? 1.69 : 1.22;
        stride += dt * footSpeed / length;
        if (stride >= 1) { stride %= 1; footstep(surface, gait === 'sprint'); }
      } else stride = 0;
    }
    return { context, update, play, silence: () => aim(master.gain, 0, 0.045) };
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
