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
    'help-call': [[0, 360, .21, .03, 520], [.32, 490, .21, .035, 310]],
    'car-alarm': [[0, 840, 0.26, 0.05, 1050], [.35, 1050, .28, .05, 780], [.72, 840, .23, .052, 1030]],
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
    optics:'item5', cartridge:'item5', shell:'item5',
    bump:'crash', flashlight:'switch', shutter:'shutter', repair:'ratchet',
    water:'drink', thermos:'drink', fuel:'pour', boards:'wood',
    'zombie-growl':'growl', 'zombie-swipe':'swing', 'zombie-hit':'punch',
    fists:'punch', throw:'swing', knife:'swing', spear:'swing', bat:'wood',
    hammer:'clang', crowbar:'clang', hatchet:'wood', crossbow:'twang',
    reload:'latch', 'reload-bolt':'latch', 'reload-shell':'latch', dry:'switch'
  };
  const variations = {
    bump:[0.33,1], 'zombie-growl':[0.074,0.87], 'zombie-hit':[0.19,0.8],
    'zombie-swipe':[0.17,0.76], knife:[0.14,1.3], spear:[0.14,0.9],
    bat:[0.23,0.76], hammer:[0.1,0.82], crowbar:[0.09,1.13],
    hatchet:[0.23,1.09], fists:[0.2,1], thermos:[0.15,0.89], dry:[0.18,0.76],
    reload:[0.2,1], 'reload-bolt':[0.21,0.77], 'reload-shell':[0.18,1.18]
  };
  const steps = {
    pavement:['pavement'], grass:['grass','grass2'], floor:['floor','floor2'],
    wet:['wet'], gravel:['gravel'], snow:['snow1','snow2'], slush:['slush1','slush2']
  };
  // Recording, idle playback rate, speed range, mix compensation, speed at full pitch (m/s).
  const engines = {
    car:['motor',0.85,1.22,1.25,32], van:['diesel',0.97,0.89,3.8,28],
    tractor:['tractor',0.94,0.45,2.6,10], snowcat:['plow',0.89,0.4,2.6,12],
    motorcycle:['bike',0.93,1.28,1.05,29], scooter:['scooter',0.76,0.65,2.1,16],
    snowmobile:['snowmobile',0.78,0.62,2.4,24], jetski:['jetski',0.72,0.6,1.7,23],
    motorboat:['boat',0.79,0.54,2.2,18], plane:['plane',0.9,0.27,2,58],
    helicopter:['helicopter',0.98,0.055,1.7,45]
  };

  // Base recording, loaded recording, tuning and level. These are sound design
  // approximations, not measured engine curves. See audio-credits.html for donors.
  const cars = {
    vaz2107:['lada','running',1,3.1], vaz2109:['izh','running',1.04,3.3],
    vaz:['compact','running',1.05,2.4], vaz2110:['compact','running',0.98,2.3],
    granta:['compact','running',1.02,2.2], priora:['compact','running',1.09,2.4],
    vesta:['compact','running',0.96,2.1], nexia:['compact','running',0.92,2.5],
    niva:['traffic','running',0.94,2.7], 'chevrolet-niva':['traffic','running',0.9,2.5],
    rio:['i20','running',1.02,2.1], solaris:['elantra','running',1,2.2],
    focus:['mazda','running',1.06,1.7], octavia:['mazda','running',0.99,1.6],
    camry:['camry','running',0.96,2.4], corolla:['corolla','running',1,1.6],
    logan:['megane','renrev',1,2.25], sandero:['megane','renrev',1.03,2.2],
    polo:['polo','running',1,2.45], duster:['duster','rev',0.96,1.8]
  };

  // Pan along the right vector of the *displayed* view. Distance and
  // audibility are always measured from the listener, never the camera.
  function screenPan(dx,dy,yaw=0,distance=Math.hypot(dx,dy)) {
    return Math.max(-1,Math.min(1,(dx*Math.cos(yaw)-dy*Math.sin(yaw))/Math.max(3,distance)));
  }

  function stepLength(gait){
    return gait==='crouch' ? .61 : gait==='slow' ? .76 : gait==='sprint'||gait==='run' ? 1.69 : 1.22;
  }
  // Use stable interpolated poses as keys. No network event for every step,
  // and no permanent history for actors that have left the area.
  function createFootfalls(){
    const tracks=new WeakMap(),beats=[];
    let frame=0,listener,unit,yaw,now;
    function begin(origin,metres,angle,stamp){
      listener=origin;unit=metres;yaw=angle;now=stamp;frame++;
      beats.length=0;
    }
    function observe(pose,gait){
      const {x,y}=pose;
      const dx=(x-listener.x)*unit,dy=(y-listener.y)*unit;
      if(dx*dx+dy*dy>=18*18)return;
      let state=tracks.get(pose);
      if(!state){
        tracks.set(pose,{x,y,frame,now,phase:0});
        return;
      }
      if(frame===state.frame)return;
      const dt=(now-state.now)/1000,travel=Math.hypot(x-state.x,y-state.y)*unit;
      const skip=frame!==state.frame+1 || dt<=0 || dt>.24 || travel>Math.min(2,.2+dt*11);
      state.x=x;state.y=y;state.now=now;state.frame=frame;
      if(skip){state.phase=0;return;}
      if(travel<.1*dt)return;
      const pace=gait||(travel>5.6*dt?'run':'walk');
      const fast=pace==='sprint'||pace==='run';
      state.phase+=travel/stepLength(pace);
      if(state.phase<1)return;
      state.phase%=1;
      const quiet=pace==='slow'||pace==='crouch';
      const distance=Math.hypot(dx,dy),range=fast?18:quiet?5:12;
      const level=(quiet ? .2 : .72)*limit(1-distance/range)**2;
      if(level<.024 || (beats.length===2 && level<=beats[1].level))return;
      const beat={x,y,level,fast,pan:.88*screenPan(dx,dy,yaw,distance)};
      if(!beats.length || level>beats[0].level){
        if(beats.length)beats[1]=beats[0];
        beats[0]=beat;
      }else beats[1]=beat;
    }
    return {begin,observe,beats};
  }

  // Crossfade the end of a decoded bed into its own beginning once, keeping
  // the first attack on the initial pass. Never modify a one-shot sample.
  function smoothLoop(buffer,seconds) {
    const n=Math.min(Math.floor(buffer.length/5),Math.round(buffer.sampleRate*seconds));
    if(!(n>1))return 0;
    for(let c=0;c<buffer.numberOfChannels;c++) {
      const data=buffer.getChannelData(c),start=data.length-n;
      for(let i=0;i<n;i++) {
        const t=i/(n-1),mix=t*t*(3-2*t);
        data[start+i]+=(data[i]-data[start+i])*mix;
      }
    }
    return n/buffer.sampleRate;
  }

  // Transparent around zero. Only loud peaks bend towards the ceiling.
  function peakCurve() {
    const curve=new Float32Array(4097);
    for(let i=0;i<curve.length;i++){
      const x=i/2048-1,over=Math.max(0,Math.abs(x)-.065);
      curve[i]=over?Math.sign(x)*(.065+.105*Math.tanh(over/.105)):x;
    }
    return curve;
  }

  // Sparse, listener-centred samples. A solid water surface has no surf.
  function surroundings(x,y,metres,water,forest){
    let dx=0,dy=0,shore=0,leaves=0;
    for(const [radius,weight] of [[10,.65],[35,.35]]){
      for(let i=0;i<8;i++){
        const a=i*Math.PI/4,u=Math.cos(a),v=Math.sin(a);
        const px=x+u*radius/metres,py=y+v*radius/metres;
        if(water(px,py)){
          shore+=weight;dx+=u*weight;dy+=v*weight;
        }else if(forest(px,py))leaves+=weight;
      }
    }
    return {x,y,shore:limit(shore/3),leaves:limit(leaves/5),dx,dy};
  }

  // Follow one audible neighbour, even on crowded streets. A small
  // advantage for the current source avoids alternating engines at ties.
  function nearbyMotor(listener, unit, players, fleet, previous, occupied, poses, vehiclesById, yaw=0) {
    let best, strongest=0;
    function consider(source, type, pose) {
      if (!profiles[type] ||
          source.marker || source.health===0 || source.mode==='passenger' ||
          (occupied && (occupied===source.id || occupied===source.vehicleId))) return;
      const dx=(pose.x-listener.x)*unit, dy=(pose.y-listener.y)*unit;
      if (Math.abs(dx)>36 || Math.abs(dy)>36) return;
      const dz=(pose.altitude||0)-(listener.altitude||0);
      const gap=Math.sqrt(dx*dx+dy*dy+dz*dz);
      if (!(gap<36)) return;
      const id=source.id ?? source;
      // Driver snapshots carry the pose. The matching fleet entry carries velocity.
      const entry = source.vehicleId && vehiclesById?.get(source.vehicleId);
      const vehicle = entry && entry.driver === source.id ? entry : null;
      const velocity = vehicle?.speed ?? source.speed ?? source.vehicleSpeed ?? 0;
      const speed = Math.abs(velocity) * unit;
      const engineOff = Boolean(source.engineOff || vehicle?.engineOff || source.broken || source.emptyTank);
      if (engineOff && (speed < 0.12 || !['car','van','motorcycle','scooter'].includes(type))) return;
      const level=((engineOff ? 0 : 0.12)+0.27*Math.min(1,speed/12))*(1-gap/36)**2;
      const score=level*(id===previous ? 1.22 : 1);
      if (score<=strongest || level<0.003) return;
      strongest=score;
      best={id,type,model:vehicle?.model ?? source.model,engineOff,speed,distanceM:gap,level,
        motorId:source.vehicleId ?? id,reverse:velocity<0 || Boolean(vehicle?.reverse || source.reverse),
        gear:vehicle?.gear ?? source.gear,boost:Boolean(source.nitroActive || vehicle?.nitro),
        pan:0.91*screenPan(dx,dy,yaw,gap)};
    }
    if(players) for(const player of players) {
      if (player.mode==='car' || player.mode==='transport') consider(player,
        player.mode==='car'?'car':player.transport,player.drawPose || player);
    }
    if(fleet) for(const vehicle of fleet) {
      // Local road traffic always has a driver. Parked network vehicles do not.
      if (!vehicle.driver && !vehicle.npcDriver && !vehicle.segment) continue;
      consider(vehicle,vehicle.type || 'car',poses?.get(vehicle.id) || vehicle);
    }
    return best;
  }

  // Snapshots give us velocity, sometimes a selected gear, but no throttle.
  // Smooth the speed derivative across network ticks before estimating demand.
  function passingDrive(state,source,dt) {
    const model=source?.type==='car' && !source.engineOff && Object.hasOwn(cars,source.model)
      && window.DriveCars?.models?.[source.model];
    if (!model || !window.DrivePhysics?.engineState) {
      state.model=null;
      return null;
    }
    const id=source.motorId ?? source.id;
    const speed=source.speed;
    if (state.model!==model || state.id!==id || !(dt>0 && dt<=.25) || Math.abs(speed-state.speed)>5) {
      state.model=null;
      state.acceleration=0;
    } else {
      state.acceleration+=((speed-state.speed)/dt-state.acceleration)*(1-Math.exp(-dt/.16));
    }
    const manual=Number.isInteger(source.gear) && source.gear>=-1 && source.gear<=model.gearCount
      ? source.gear : null;
    const gas=speed<.35 || manual===0 ? 0 : source.boost ? 1 : limit(.18+state.acceleration/4);
    return window.DrivePhysics.engineState(state,model,{id,manual,boost:source.boost,
      speed:source.reverse ? -speed : speed,pedal:source.reverse && manual===null ? -gas : gas},dt);
  }

  function create(context) {
    const master = context.createGain();
    master.gain.value = 0;
    // One shared acoustic path instead of a filter for every clip and every footstep.
    const environment = context.createBiquadFilter();
    environment.type = 'lowpass';
    environment.frequency.value = Math.min(19500, context.sampleRate*0.46);
    environment.Q.value = -3;
    const softener=context.createWaveShaper?.();
    const curve=softener && peakCurve();
    let soft=true;
    master.connect(environment);
    if(softener){
      softener.curve=curve;
      environment.connect(softener).connect(context.destination);
    }else environment.connect(context.destination);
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
    let shore,foliage,spray;
    const loopStarts=new WeakMap();
    let stride = 0, time = 0, shotMix=0.8, enclosed=false;
    let lastReport=-Infinity, lastReflection=-Infinity;
    // A scheduled exponential continues on its own. Do not enqueue
    // identical events on every tick for stationary or muted sources.
    const targets=new WeakMap();
    function aim(parameter,value,decay=.12){
      const last=targets.get(parameter);
      if(last && last.value===value && last.decay===decay)return;
      parameter.setTargetAtTime(value,context.currentTime,decay);
      if(last){last.value=value;last.decay=decay;}
      else targets.set(parameter,{value,decay});
    }
    let engineFilter, outsideFilter;
    function motorFilter() {
      const filter=context.createBiquadFilter();
      filter.type='lowpass';
      filter.Q.value=-3;
      filter.connect(master);
      return filter;
    }

    // Never replay a late event. The existing synth covers cold and failed loads.
    const cache = new Map(), pending = [], loops = new Map();
    let activeMotor, activeRoll, activePower, passingMotor;
    const remoteState = {};
    let lastSource, lastDistance, radialSpeed = 0, lastCut = false;
    function passBy(source, dt) {
      // Filter the derivative of sampled network positions. Never interpret
      // switching to a different nearest driver or a teleport as acceleration.
      if (!Number.isFinite(source?.distanceM)) {
        lastDistance = null;
        radialSpeed = 0;
        return 1;
      }
      const delta = lastDistance - source.distanceM;
      const id=source.motorId ?? source.id;
      if (lastDistance == null || lastSource !== id || dt <= 0 || dt > 0.25 || Math.abs(delta)>5) {
        radialSpeed = 0;
      } else {
        const velocity = Math.max(-40,Math.min(40,delta/dt));
        radialSpeed += (velocity-radialSpeed)*(1-Math.exp(-dt/0.115));
      }
      lastDistance = source.distanceM;
      lastSource = id;
      return 343/(343-radialSpeed);
    }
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
    function sample(name, background=false) {
      if (!name || !context.decodeAudioData || typeof fetch !== 'function') return null;
      if (!cache.has(name)) {
        cache.set(name, null);
        if (background) pending.push(name);
        else pending.unshift(name);
        pump();
      }
      return cache.get(name);
    }
    function voice(buffer, loop, bearing, output=master) {
      const source = context.createBufferSource(), gain = context.createGain();
      const pan = (loop || Math.abs(bearing)>0.02) && context.createStereoPanner?.();
      source.buffer = buffer;
      source.loop = loop;
      source.connect(gain);
      if (pan) {
        pan.pan.value = Math.max(-1, Math.min(1, bearing));
        gain.connect(pan).connect(output);
      } else gain.connect(output);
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
    function bed(name, level, rate=1, bearing=0, slot=name, output=master) {
      let v = loops.get(slot);
      if (level < 0.0003) {
        if (v) {
          aim(v.gain.gain, 0, 0.045);
          v.source.stop(context.currentTime + 0.27);
          loops.delete(slot);
        }
        return false;
      }
      if (!v) {
        const buffer = sample(name);
        if (!buffer) return false;
        if(!loopStarts.has(buffer))loopStarts.set(buffer,smoothLoop(buffer,
          name==='wind'||name==='rain' ? .23 : name==='road' ? .085 : .028));
        v = voice(buffer, true, bearing, output);
        v.source.loopStart=loopStarts.get(buffer);
        v.gain.gain.value = 0;
        v.source.playbackRate.value = rate;
        v.source.start();
        loops.set(slot, v);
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

    let footBudget=2,budgetAt=0;
    function spatialStep(surface,fast,gain,pan){
      // Reserve voices for the listener, weapons and collisions, even
      // when a large group moves in step.
      footBudget=Math.min(2,footBudget+10*(context.currentTime-budgetAt));
      budgetAt=context.currentTime;
      if(gain<=0 || footBudget<1 || voices>=7)return;
      footBudget--;
      footstep(surface,fast,gain,pan);
    }
    function footstep(surface, fast, gain=1, pan=0) {
      const [frequency, volume] = surfaces[surface];
      const variants = steps[surface];
      const name = variants[stepIndex++ % variants.length];
      const level = surface === 'floor' ? 0.076 : 0.13;
      if (hit(name, level * (fast ? 1.2 : 0.78)*gain, pan, fast ? 1.07 : 1)) return;
      transient(0, frequency, surface === 'snow' ? 0.17 : 0.12, volume * (fast ? 1.25 : 0.85)*gain,null,pan);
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
      const variation = variations[kind];
      if (hit(recorded[kind], (variation?.[0] ?? 0.13) * limit(level), bearing, variation?.[1])) return;
      for (const [delay, frequency, duration, volume, pitch] of effects[kind]) {
        transient(delay, frequency, duration, volume * limit(level), pitch, bearing);
      }
    }

    function ambient(scene,level,gust,breeze) {
      // Use independent filters with slowly changing swells, no scheduled
      // sounds and no voice allocation on repeated entries to the same area.
      if(!shore && scene?.shore && level)shore=channel('noise','bandpass',true,true);
      if(!foliage && scene?.leaves && level)foliage=channel('noise','bandpass');
      if(shore){
        const swell=(.5+.32*Math.sin(time*1.71)+.18*Math.sin(time*.89))**2;
        aim(shore.filter.frequency,370+swell*710,.32);
        aim(shore.gain.gain,level*(scene?.shore||0)*(.027+.077*swell),.48);
        if(shore.pan)aim(shore.pan.pan,scene?.pan||0,.18);
      }
      if(foliage){
        aim(foliage.filter.frequency,1460+gust*920,.61);
        aim(foliage.gain.gain,level*(scene?.leaves||0)*gust*(.011+.032*breeze),.73);
      }
    }

    function update({ dt, volume, type, vehicleLevel=1, natureLevel=.55, scene, softPeaks=true, speed, model, lateralSpeed=0, engineState, throttle, footSpeed, gait, surface, indoor, windSpeed, windLevel, remote, engineOff, rain=0, rainLevel=0, shotLevel=0.8 }) {
      if(softener && soft!==softPeaks){
        soft=softPeaks;
        softener.curve=soft ? curve : null;
      }
      const vehicles=limit(vehicleLevel);
      shotMix=limit(shotLevel);
      enclosed=!!indoor;
      time += dt;
      aim(master.gain, volume * 0.75);
      const neighbour = volume && vehicles && !indoor && remote;
      const distant = !type && neighbour;
      const passing=passingDrive(remoteState,neighbour,dt);
      const passingPitch = passBy(neighbour,dt);
      const doppler = distant ? passingPitch : 1;
      const cabin = type === 'car' || type === 'van' || type === 'tractor';
      // Slot names keep another car of the same model from retuning
      // the driver's engine or tyre loops. No new audio nodes per frame.
      const exterior=neighbour && !remote.engineOff && type && engines[remote.type];
      const otherCar=exterior && remote.type==='car' && cars[remote.model];
      const nextPass=exterior ? otherCar?.[0] || exterior[0] : null;
      if (passingMotor && passingMotor!==nextPass) bed(passingMotor,0,1,0,'outside');
      passingMotor=nextPass;
      const bleed = vehicles * (cabin ? 0.43 : 0.87);
      if (nextPass) {
        const rpm=passing && limit((passing.rpm-850)/5550);
        const colour=passing && engineTone(rpm,passing.load,passing.cut>0);
        const pitch=otherCar ? otherCar[2]*(colour ? colour.rate : 0.92+Math.min(0.94,remote.speed/20)) :
          exterior[1]+exterior[2]*limit(remote.speed/exterior[4]);
        const power=passing ? (.67+.33*rpm)*(.86+.44*passing.load)*(passing.cut>0 ? .72 : 1) : 1;
        if (passing) outsideFilter??=motorFilter();
        if (outsideFilter) aim(outsideFilter.frequency,Math.min(context.sampleRate*.46,colour?.cutoff ?? 18000),.11);
        bed(nextPass,remote.level*profiles[remote.type][2]*(otherCar?.[3]||exterior[3])*bleed*power,
          pitch*passingPitch,remote.pan,'outside',outsideFilter);
      }
      const tyresOutside=neighbour && ['car','van','motorcycle','scooter'].includes(remote.type);
      if (tyresOutside || loops.has('passingRoad')) {
        const rate=tyresOutside ? limit(remote.speed/22) : 0;
        const wash=tyresOutside ? remote.level*rate*bleed*(surface==='wet'?0.138:surface==='snow'?0.036:0.083) : 0;
        bed('road',wash,(0.68+0.64*rate)*passingPitch,remote?.pan||0,'passingRoad');
      }
      const cutoff = indoor ? 3200 : cabin ? 5600 : 19500;
      aim(environment.frequency, Math.min(cutoff,context.sampleRate*0.46), 0.16);
      const bearing=distant && distant.pan || 0;
      if(motor.pan){
        aim(motor.pan.pan,bearing,0.07);
        aim(harmonic.pan.pan,bearing,0.07);
      }
      const vehicle = distant ? remote.type : type;
      const profile = (distant ? remote.engineOff : engineOff) ? null : profiles[vehicle];
      const spec = profile && engines[vehicle];
      const modelId = distant ? remote.model : model;
      const car = vehicle === 'car' && profile && Object.hasOwn(cars,modelId) && cars[modelId];
      if (distant) engineState=passing;
      const drive = car && engineState;
      const revs = drive ? limit((drive.rpm - 850) / 5550) :
        profile ? limit((distant ? remote.speed : speed) / (spec?.[4] || 32)) : 0;
      if (profile) {
        const base = profile[0] * (1 + revs * 1.48 + (throttle && !distant ? 0.17 : 0));
        aim(motor.source.frequency, base * doppler);
        aim(harmonic.source.frequency, base * 1.99 * doppler);
        aim(motor.filter.frequency, profile[1] + revs * 95);
        aim(harmonic.filter.frequency, profile[1] * 1.7);
      }
      const engine = profile ? vehicles * profile[2] * (0.67 + revs * 0.33) * (distant ? remote.level : 1) : 0;
      const nextMotor = volume && spec ? (car ? car[0] : spec[0]) : null;
      if (volume && type && !cache.has('crash')) sample('crash', true);
      if (activeMotor && activeMotor !== nextMotor) bed(activeMotor, 0);
      activeMotor = nextMotor;
      const load = throttle && !distant ? 0.11 : 0;
      const demand = drive ? drive.load : load;
      const cutting = Boolean(drive?.cut > 0 && !distant);
      if (cutting && !lastCut && volume && speed > 2) hit('latch',vehicles*(0.032 + demand*0.018),0,0.72);
      lastCut = cutting;
      const shift = drive?.cut > 0 ? .72 : 1;
      // Both engine recordings share one filter. Opening the throttle
      // brings back upper harmonics without turning up tyres or rain.
      const tone=drive && engineTone(revs,demand,drive.cut>0);
      if(car && volume) engineFilter??=motorFilter();
      if(engineFilter)aim(engineFilter.frequency,Math.min(context.sampleRate*.46,
        tone ? tone.cutoff : 18000),.11);
      const power = drive ? limit(revs * 1.8 + demand * 0.32) * (0.22 + demand * 0.78) : 0;
      // Keep the loaded loop through shifts and small throttle fluctuations.
      const threshold = activePower && drive && activePower === car[1] ? 0.012 : 0.045;
      const nextPower = activeMotor && drive && power > threshold ? car[1] : null;
      if (activePower && activePower !== nextPower) bed(activePower, 0);
      activePower = nextPower;
      const loaded = activePower && bed(activePower, engine * shift * power * (activePower === 'rev' ? 1.4 : 2.45),
        (0.61 + revs * 0.84) * car[2] * doppler, bearing,activePower,engineFilter);
      const captured = activeMotor && (car ?
        bed(activeMotor, engine * car[3] * shift * (0.86 + demand * 0.44 - (loaded ? power * 0.62 : 0)),
          car[2] * (tone ? tone.rate : .92+1.55*Math.sqrt(revs)) * doppler, bearing,activeMotor,engineFilter) :
        bed(activeMotor, engine * spec[3], (spec[1] + spec[2] * (revs + load)) * doppler, bearing));
      aim(motor.gain.gain, captured ? 0 : engine);
      aim(harmonic.gain.gain, captured ? 0 : engine * 0.24);
      const roll = rolling[type];
      const contact=tyreSound(speed,cabin?lateralSpeed:0,surface);
      aim(tyres.filter.frequency, roll?.[0] || contact.hz,.075);
      const wheels = type === 'car' || type === 'van' || type === 'tractor' ||
        type === 'motorcycle' || type === 'scooter';
      const trail = type === 'snowcat' || type === 'snowmobile' || type === 'skis';
      const movement = trail ? 'glide' : type === 'kayak' ? 'paddle' : roll ? 'spokes' :
        wheels && (surface === 'pavement' || surface === 'wet') ? 'road' : null;
      const nextRoll = volume && speed > 0.12 ? movement : null;
      if (activeRoll && activeRoll !== nextRoll) bed(activeRoll, 0);
      activeRoll = nextRoll;
      const pace = limit(speed / (type === 'kayak' ? 4 : roll ? 9 : 28));
      const rollingLevel = vehicles * pace * (roll?.[1] || 0.024);
      const rollingClip = activeRoll && bed(activeRoll, rollingLevel *
        (movement === 'road' ? 1.4 : movement === 'spokes' ? 3 : 4), 0.64 + pace * 0.65);
      aim(tyres.gain.gain, vehicles*contact.gain + (!rollingClip && (wheels || roll || trail) ? rollingLevel : 0),
        contact.gain>0 ? .045 : .13);
      const wash=wheels ? vehicles*contact.spray : 0;
      if(wash && volume && !spray)spray=channel('noise','bandpass');
      if(spray){
        aim(spray.filter.frequency,980+1100*pace,.16);
        aim(spray.gain.gain,wash,.18);
      }
      const gust = 0.82 + Math.sin(time * 0.58) * 0.11 + Math.sin(time * 1.57) * 0.07;
      // Rain sounds softer under a roof and lower against the vehicle cabin.
      const shower=limit(rain)*limit(rainLevel);
      aim(rainBed.filter.frequency, indoor ? 490 : type ? 980 : 1850, 0.32);
      const raining = bed('rain', volume ? shower * gust * (indoor ? 0.035 : type ? 0.095 : 0.17) : 0);
      aim(rainBed.gain.gain, (raining ? 0 : shower) * (indoor ? 0.024 : 0.087) * gust, 0.38);
      const breeze = limit((windSpeed + speed * (type ? rolling[type] ? 0.35 : 0.10 : 0)) / 16);
      ambient(scene,volume && !indoor ? limit(natureLevel)*(cabin ? .17 : 1)*(1-.78*shower)*(1-.8*pace) : 0,gust,breeze);
      aim(wind.filter.frequency, 160 + 440 * breeze);
      const windy = bed('wind', volume ? breeze * gust * windLevel * (indoor ? 0.013 : 0.09) : 0);
      aim(wind.gain.gain, (windy ? 0 : breeze) * 0.055 * gust * windLevel * (indoor ? 0.15 : 1), 0.24);
      if (!type && volume > 0) {
        for (const name of steps[surface] || []) sample(name);
        if (!warmed) {
          warmed = true;
          for (const name of new Set(Object.values(recorded))) sample(name, true);
        }
      }
      if (!type && footSpeed > 0.18 && volume > 0) {
        const length = stepLength(gait);
        stride += dt * footSpeed / length;
        if (stride >= 1) { stride %= 1; footstep(surface, gait === 'sprint',gait==='crouch' ? .32 : gait==='slow' ? .55 : 1); }
      } else stride = 0;
    }
    return { context, update, play, footstep:spatialStep, silence: () => aim(master.gain, 0, 0.045) };
  }

  function engineTone(revs,load,cut){
    const r=limit(revs),demand=cut ? 0 : limit(load);
    // Finite slope at idle, less whine near the limiter.
    return {rate:.92+1.62*(Math.sqrt(r+.04)-.2),cutoff:1150+1450*r+2180*demand};
  }

  // Scrub starts as the front tyres begin sliding. Gate low-speed
  // steering noise and keep spray separate from the falling rain.
  function tyreSound(speed, lateral, surface) {
    const snowy=surface==='snow'||surface==='slush';
    const loose=surface==='gravel'||surface==='grass';
    const wet=surface==='wet';
    const pace=limit((speed-2.5)/6);
    const slip=limit((lateral-.38)/2.75)*pace;
    return {
      gain:slip*(snowy ? .026 : loose ? .036 : wet ? .04 : .053),
      hz:snowy ? 265+slip*170 : loose ? 520+slip*180 : (wet?470:610)+slip*780,
      spray:(wet ? .039 : surface==='slush' ? .019 : 0)*limit((speed-2.5)/19),
    };
  }

  function surface(material, weather, indoor) {
    if (indoor) return 'floor';
    if ((weather.slush || 0) > 0.20) return 'slush';
    if ((weather.snow || 0) > 0.17) return (weather.wet || 0) > 0.3 ? 'slush' : 'snow';
    if ((weather.wet || 0) > 0.24) return 'wet';
    if (/asphalt|concrete|pav|stone/.test(material)) return 'pavement';
    return /dirt|gravel|sand|unpaved/.test(material) ? 'gravel' : 'grass';
  }

  window.GameAudio = { create, createFootfalls, engineTone, tyreSound, surface, nearbyMotor, screenPan, smoothLoop, surroundings, peakCurve, motorized: (type) => Boolean(profiles[type]) };
})();
