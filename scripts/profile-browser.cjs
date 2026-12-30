'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { mkdtemp, mkdir, readFile, realpath, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:net');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const chromium = process.env.GTA_CHROME || (process.platform === 'win32'
  ? path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe') : 'google-chrome');

async function until(read, timeout = 45_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const result = await read(); if (result) return result; } catch {}
    await sleep(120);
  }
  throw new Error('Timed out waiting for the browser or game');
}

async function freePort() {
  const listener = createServer();
  await new Promise((resolve, reject) => listener.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  return port;
}

async function connect(url) {
  const socket = new WebSocket(url);
  const pending = new Map(), events = new Map();
  let serial = 0;
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.(message);
    events.get(message.method)?.(message.params);
  });
  function command(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const deadline = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`DevTools timed out in ${method}`));
      }, 30_000);
      pending.set(id, ({ result, error }) => {
        pending.delete(id);
        clearTimeout(deadline);
        if (error) reject(new Error(error.message));
        else resolve(result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const { result, exceptionDetails } = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }
  return { command, evaluate, on: (method, callback) => events.set(method, callback), close: () => socket.close() };
}

const probeScript = `
  localStorage.setItem('hm-drive-imagery', 'vector');
  localStorage.setItem('hm-drive-muted', 'on');
  window.driveProfile = { long: [], network: [] };
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) driveProfile.long.push({
      at: entry.startTime, ms: Math.round(entry.duration),
      renderAt: entry.renderStart ? Math.round(entry.renderStart - entry.startTime) : undefined,
      layoutAt: entry.styleAndLayoutStart ? Math.round(entry.styleAndLayoutStart - entry.startTime) : undefined,
      scripts: (entry.scripts || []).slice(0, 4).map(s => [s.sourceURL?.split('/').at(-1)?.split('?')[0],s.sourceFunctionName,Math.round(s.duration)]),
    });
  }).observe({ type: 'long-animation-frame' });
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) if (entry.name.endsWith('/multiplayer')) {
      driveProfile.network.push({ at: entry.startTime, ms: entry.duration });
    }
  }).observe({ type: 'resource' });
`;

async function openPage(port, origin, sources, name) {
  const base = `http://127.0.0.1:${port}/json`;
  const tab = await (await fetch(`${base}/new?about:blank`, { method: 'PUT' })).json();
  const page = await connect(tab.webSocketDebuggerUrl);
  page.assetCounts = { google: 0, yandex: 0 };
  page.errors = [];
  page.on('Runtime.exceptionThrown', ({ exceptionDetails }) => page.errors.push(exceptionDetails.text));
  page.on('Network.responseReceived', ({ response }) => {
    if (response.status < 200 || response.status >= 300) return;
    const address = new URL(response.url);
    if (/googleapis\.com$|gstatic\.com$/.test(address.hostname) && /vt|kh|tile|photometa/i.test(address.pathname)) page.assetCounts.google++;
    if (/yandex\.(ru|net|com)$|yastatic\.net$/.test(address.hostname) && /tile|sat/i.test(address.pathname)) page.assetCounts.yandex++;
  });
  page.on('Fetch.requestPaused', async ({ requestId, request }) => {
    try {
      const source = sources.get(new URL(request.url).pathname.split('/').at(-1));
      await page.command('Fetch.fulfillRequest', { requestId, responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }], body: source });
    } catch (error) { page.errors.push(error.message); }
  });
  await page.command('Network.enable');
  await page.command('Runtime.enable');
  await page.command('Page.enable');
  await page.command('Page.addScriptToEvaluateOnNewDocument', { source: `${probeScript}
    localStorage.setItem('hm-player-name', ${JSON.stringify(name)});` });
  await page.command('Fetch.enable', { patterns: [...sources.keys()].map(filename => ({
    urlPattern: `*/${filename}`, requestStage: 'Response',
  })) });
  await page.command('Page.bringToFront');
  if (process.env.GTA_PROFILE_TOUCH) {
    await page.command('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 2, mobile: true });
    await page.command('Emulation.setTouchEmulationEnabled', { enabled: true });
  }
  if (process.env.GTA_SESSION) await page.command('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.command('Page.navigate', { url: origin });
  await until(() => page.evaluate('Boolean(window.driveDebug?.id && driveDebug.loaded)'));
  return page;
}

const configure = (id, value) => `(() => {
  const input = document.getElementById(${JSON.stringify(id)});
  if (input.value === ${JSON.stringify(value)}) return;
  input.value = ${JSON.stringify(value)};
  input.dispatchEvent(new Event('change'));
})()`;

async function measure(page, peer, { provider, rate, quality, duration, mobile }) {
  await page.command('Page.bringToFront');
  await page.command('Emulation.setCPUThrottlingRate', { rate });
  if (mobile) {
    await page.command('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 2, mobile: true });
    await page.command('Emulation.setTouchEmulationEnabled', { enabled: true });
  } else {
    await page.command('Emulation.clearDeviceMetricsOverride');
    await page.command('Emulation.setTouchEmulationEnabled', { enabled: false });
  }
  await page.evaluate(configure('graphicsQuality', quality));
  assert.equal(await page.evaluate("document.getElementById('graphicsQuality').value"), quality);
  await page.evaluate('driveDebug.restart(0, -1.2)');
  await page.evaluate(configure('imageryMode', provider));
  const expected = { google: 'google', auto: 'yandex', archive: 'archive', vector: 'vector' }[provider];
  if (expected !== 'vector') await until(() => page.evaluate(`driveDebug.imagery === '${expected}'`), 15_000).catch(() => {});
  if (peer) await peer.evaluate('driveDebug.restart(38, 1.2); driveDebug.hold(true)');
  await sleep(350);
  if (process.env.GTA_SESSION) {
    const coop = process.env.GTA_SESSION === 'coop';
    if (coop && !peer) throw new Error('Use two clients for co-op');
    if (coop) {
      await page.evaluate("driveDebug.join()");
      const code = await until(() => page.evaluate("driveDebug.room"));
      await peer.evaluate("driveDebug.join('" + code + "')");
      await until(async () => await peer.evaluate('driveDebug.room') === code);
      assert.equal(await peer.evaluate('driveDebug.room'),code);
    }
    for (const phase of coop ? ['survival'] : ['idle','walk','menu','map','drive']) {
      const row = await page.evaluate(`new Promise(resolve => {
        const start = performance.now(), spans = [], poses = [];
        let last = start;
        window.frameCosts = {}; driveDebug.scenario('${phase}');
        function frame() {
          const now = performance.now();
          spans.push(now-last); last = now;
          poses.push(driveDebug.pose());
          if (now-start < ${duration}) return requestAnimationFrame(frame);
          const first = poses[0], end = poses.at(-1);
          const dist = (a,b,i) => Math.hypot(a[i]-b[i], a[i+1]-b[i+1]);
          const p = n => Math.round(spans.sort((a,b)=>a-b)[Math.floor(n*(spans.length-1))]);
          const walking = poses.slice(15,-3);
          const frozen = ['walk','survival'].includes('${phase}') ? walking.filter((a,i)=>i && dist(a,walking[i-1],3)<0.0001).length : undefined;
          resolve({ frozen, calm:document.getElementById('calmCamera')?.checked, costs:frameCosts, mode:end[5], imagery:driveDebug.imagery, frames:spans.length,
            firstFrame:Math.round(spans[0]), p50:p(.5), p95:p(.95), worst:p(1),
            over50:spans.filter(x=>x>50).length, travel:+dist(first,end,3).toFixed(2),
            cameraMaxPx:+Math.max(...poses.map((a,i)=>dist(a,poses[i-1]||a,0)*a[2])).toFixed(2),
            long:driveProfile.long.filter(e=>e.at>=start).sort((a,b)=>b.ms-a.ms).slice(0,1) });
        }
        requestAnimationFrame(frame);
      })`);
      console.log(JSON.stringify({ provider, phase, ...row }));
    }
    await page.evaluate('driveDebug.hold(false)');
    if (coop) {
      const room = await page.evaluate('driveDebug.room');
      assert(room);
      assert.equal(room,await peer.evaluate('driveDebug.room'));
      await Promise.all([page,peer].map(client=>client.evaluate('driveDebug.leave()')));
      await until(async () => !(await page.evaluate('driveDebug.room')) && !(await peer.evaluate('driveDebug.room')));
    }
    return { errors:page.errors };
  }
  const capture = process.env.GTA_DRIVE_PROFILE && rate > 1;
  if (capture) {
    await page.command('Profiler.enable');
    await page.command('Profiler.start');
  }
  const assetsBefore = { ...page.assetCounts };
  const result = await page.evaluate(`new Promise(resolve => {
    const start = performance.now(), spans = [], netPoses = [], providers = {};
    let last = start, blocked = 0, advancing = 0, peerCount = 0;
    let previousPose, peerDistance = 0, peerMoving = 0, peerHolds = 0, peerTeleports = 0, lastPeerMove = -Infinity;
    const speed = document.getElementById('speedValue');
    driveDebug.hold(true);
    function sample(now) {
      const span = now - last;
      spans.push(span);
      last = now;
      const imagery = driveDebug.imagery;
      providers[imagery] = (providers[imagery] || 0) + 1;
      if (!driveDebug.loaded) blocked++;
      if (Number(speed.textContent) > 3) advancing++;
      const peer = driveDebug.others.find(p => p.name === 'Profile-2');
      if (peer) {
        peerCount++;
        const { x, y } = peer.drawPose || peer;
        if (previousPose) {
          const ds = Math.hypot(x - previousPose.x, y - previousPose.y);
          if (ds > 3 + span * 0.14) peerTeleports++;
          else peerDistance += ds;
          if (peer.poseTime !== previousPose.time) {
            netPoses.push(peer.poseTime - previousPose.time);
            if (Math.hypot(peer.x - previousPose.rawX, peer.y - previousPose.rawY) > 0.02) lastPeerMove = now;
          }
          if (now - lastPeerMove < 250) {
            peerMoving++;
            if (ds < 0.001) peerHolds++;
          }
        }
        previousPose = { x, y, rawX:peer.x, rawY:peer.y, time:peer.poseTime };
      }
      if (now - start < ${duration}) return requestAnimationFrame(sample);
      driveDebug.hold(false);
      setTimeout(() => {
        const p = (values, n) => Math.round(values.sort((a,b) => a-b)[Math.floor((values.length-1)*n)] || 0);
        const network = driveProfile.network.filter(e => e.at >= start && e.at < now).map(e => e.ms);
        const long = driveProfile.long.filter(e => e.at >= start && e.at < now);
        resolve({ frames:spans.length, frameP50:p(spans,.5), frameP95:p(spans,.95), frameMax:Math.round(Math.max(...spans)),
          framesOver33:spans.filter(x=>x>33.4).length, framesOver50:spans.filter(x=>x>50).length, blocked, advancing, providers,
          peerCount, peerMoving, peerHolds, peerTeleports, peerDistance:Math.round(peerDistance), poseGapP95:p(netPoses,.95),
          updates:network.length, requestP95:p(network,.95), long });
      }, 120);
    }
    requestAnimationFrame(sample);
  })`);
  if (capture) {
    const { profile } = await page.command('Profiler.stop');
    await writeFile(`outputs/drive-${provider}-${quality}.cpuprofile`, JSON.stringify(profile));
  }
  if (peer) await peer.evaluate('driveDebug.hold(false)');
  return { provider, rate, quality, mobile, clients: peer ? 2 : 1, ...result,
    googleRenderer: await page.evaluate('driveDebug.googleRenderer'),
    status: await page.evaluate("document.getElementById('worldSatelliteStatus').textContent"),
    assetsDuring: Object.fromEntries(Object.entries(page.assetCounts).map(([key, count]) => [key, count - assetsBefore[key]])),
    assetsTotal: page.assetCounts };
}

async function launchChrome(dimensions) {
  const profile = await mkdtemp(path.resolve('outputs/drive-profile-'));
  const port = await freePort();
  const process = spawn(chromium, ['--headless=new', '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`, `--window-size=${dimensions}`, '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', 'about:blank'], { stdio: 'ignore', windowsHide: true });
  return { port, process, profile };
}

async function closeChrome(chrome) {
  if (!chrome) return;
  chrome.process.kill();
  const resolved = await realpath(chrome.profile);
  if (path.dirname(resolved) === await realpath('outputs') && path.basename(resolved).startsWith('drive-profile-')) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

// Only injected into the profiler's tab. Replaying exactly the same orbit separates
// time spent issuing drawing commands from the interval between rendered frames.
const orbitProbe = `
  viewTime = () => Date.UTC(2026,5,19,5,45);
  activeWeather = () => window.WeatherView.presets.clear;
  const originalSurvey = drawSurvey;
  let sample = null;
  drawSurvey = (now,dt) => {
    if (!sample) return originalSurvey(now,dt);
    const pose = {...survey.target,yaw:0.2 + sample.times.length*0.009};
    placeSurvey(pose,false);
    const start = performance.now();
    originalSurvey(now,dt);
    sample.times.push(now);
    sample.cpu.push(performance.now()-start);
    if (sample.times.length === 60) {
      const {times,cpu,resolve} = sample;
      sample = null;
      const gaps = times.slice(1).map((t,i)=>t-times[i]);
      function percentiles(values) {
        values.sort((a,b)=>a-b);
        const at = q => +values[Math.ceil(q*values.length)-1].toFixed(2);
        return {median:at(0.5), p95:at(0.95)};
      }
      resolve({drawMs:percentiles(cpu), intervalsMs:percentiles(gaps)});
    }
  };
  window.orbitProbe = {
    show(span) {
      const p = {x:59660,y:112524,tilt:35,zoom:viewportWidth/span,yaw:0.2};
      if (!survey) startSurvey(p,p.zoom);
      placeSurvey(p,false);
    },
    measure:()=>new Promise(resolve=>{sample={times:[],cpu:[],resolve};}),
  };
`;

async function measureSurvey(page, revision) {
  await page.command('Emulation.setDeviceMetricsOverride', {width:1280,height:720,deviceScaleFactor:1,mobile:false});
  await page.evaluate(configure('worldDepth','models'));
  await page.evaluate(configure('graphicsQuality','balanced'));
  for (const span of [1350,2800,420,158]) {
    await page.evaluate(`orbitProbe.show(${span})`);
    await sleep(1300);
    const result = await page.evaluate('orbitProbe.measure()');
    console.log(JSON.stringify({ revision:revision || 'working', span, ...result }));
  }
  assert.deepEqual(page.errors,[]);
}

// Fixed weather, resolution, heading and starting point. Record requestAnimationFrame
// intervals separately from synchronous JS that submits a scene to the renderer.
const snowNight=process.env.GTA_PROFILE_NIGHT==='1';
const breakdown=process.env.GTA_PROFILE_BREAKDOWN==='1';
const gpuProbe = `
  viewTime = () => ${snowNight?Date.UTC(2026,11,28,21,30):Date.UTC(2026,5,19,5,45)};
  activeWeather = () => window.WeatherView.presets.${snowNight?'snow':'clear'};
  const drawStreet = paintScene;
  let sample = null;
  const stages={};
  if(${breakdown}){
    const timed=(key,fn)=>function(...args){
      const start=performance.now();
      try{return fn.apply(this,args);}
      finally{if(window.gpuTimes)gpuTimes[key]=(gpuTimes[key]||0)+performance.now()-start;}
    };
    gpuActors=timed('actors',gpuActors);
    cameraClearance=timed('clearance',cameraClearance);
    gpu.render=timed('webgl',gpu.render);
    nightScene.roadBeams=timed('beams',nightScene.roadBeams);
  }
  paintScene = (...args) => {
    // Replay the same camera path independent of frame rate. Once the
    // drive starts, count streaming and upload frames as well as clean ones.
    const moving=sample?.route && sample.warm>=32 && sample.cpu.length<50;
    if(moving){
      const step=sample.cpu.length+1;
      driveDebug.restart(step*2,0);
      camera.yaw=-Math.PI/2-car.angle+.86*Math.sin(step*Math.PI/25);
    }
    if(moving && ${breakdown})window.gpuTimes={};
    const start = performance.now();
    const scene = drawStreet(...args);
    if (sample && sample.cpu.length<50) {
      if (!moving && (detailsLoading || (gpuVisible && gpu.stats?.waiting))) {
        sample.warm=0;
        sample.last=0;
      }else if (++sample.warm>=32) {
        if (sample.last) {
          sample.times.push(lastFrame-sample.last);
          sample.cpu.push(performance.now()-start);
          if(moving && ${breakdown}){
            for(const key of ['actors','clearance','beams','webgl','stream'])
              (stages[key]??=[]).push(gpuTimes[key]||0);
            window.gpuTimes=null;
          }
          if(moving){
            sample.triangles+=gpu.stats.triangles;
            sample.uploads+=gpu.stats.prepared;
            if(gpu.stats.waiting)sample.waiting++;
            if(gpu.stats.nearPreview)sample.nearPreview++;
            sample.peakMB=Math.max(sample.peakMB,gpu.stats.mb);
          }
        }
        sample.last = lastFrame;
      }
    }
    return scene;
  };
  window.gpuProbe = {
    start(enable,tilt,street,route) {
      if(street)driveDebug.restart(0,0);
      setGpu(enable);
      if (enable!==gpuWanted) throw Error('WebGL 2 unavailable');
      // Keep the pixel budget identical across revisions, even on software GL.
      if(street)renderScale=()=>.625;
      setFollow(false);
      camera.yaw = -Math.PI/2-car.angle;
      setTilt(tilt);
      camera.initialized = false;
      sample = {warm:0,times:[],cpu:[],route,triangles:0,uploads:0,waiting:0,nearPreview:0,peakMB:0};
    },
    read() {
      if (sample.cpu.length<50) return null;
      const stats = values => {
        values.sort((a,b)=>a-b);
        return {median:+values[24].toFixed(2),p95:+values[47].toFixed(2)};
      };
      return {drawMs:stats(sample.cpu),intervalsMs:stats(sample.times),
        fps:+(50000/sample.times.reduce((a,b)=>a+b,0)).toFixed(2),
        route:sample.route?{meanTriangles:Math.round(sample.triangles/sample.cpu.length),
          uploads:sample.uploads,waitingFrames:sample.waiting,
          nearPreviewFrames:'nearPreview' in gpu.stats?sample.nearPreview:undefined,peakMB:sample.peakMB}:undefined,
        stages:Object.fromEntries(Object.entries(stages).map(([k,v])=>[k,stats(v)])),
        gpu:gpuVisible?gpu.stats:null};
    }
  };
`;

async function measureGpu(page) {
  const route=process.env.GTA_PROFILE_GPU==='route';
  const street=route || process.env.GTA_PROFILE_GPU==='street';
  const rate=Number(process.env.GTA_PROFILE_RATE||1);
  assert(Number.isFinite(rate) && rate>=1 && rate<=8);
  await page.command('Emulation.setCPUThrottlingRate',{rate});
  if(!process.env.GTA_PROFILE_TOUCH)
    await page.command('Emulation.setDeviceMetricsOverride',{width:1080,height:640,deviceScaleFactor:1,mobile:false});
  await page.evaluate(configure('worldDepth','models'));
  await page.evaluate(configure('graphicsQuality','balanced'));
  for(const [webgl,tilt] of street?[[true,78]]:[[false,35],[true,35],[true,78]]){
    await page.evaluate(`gpuProbe.start(${webgl},${tilt},${street},${route})`);
    const result = await until(()=>page.evaluate('gpuProbe.read()'),street?300000:120000);
    assert.equal(Boolean(result.gpu),webgl);
    console.log(JSON.stringify({webgl,tilt,rate,snowNight,revision:process.env.GTA_DRIVE_BASELINE||'working',...result}));
  }
  assert.deepEqual(page.errors,[]);
}

async function main() {
  await mkdir('outputs', { recursive: true });
  const chrome = await launchChrome('1280,850');
  const server = spawn(process.execPath, ['--env-file-if-exists=.env', 'serve-lan.cjs', '127.0.0.1', '0'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', MAP_PROFILE: process.env.GTA_PROFILE_GOOGLE_ONLY ? 'google' : 'standard', GOOGLE_MAPS_PERMITTED: 'true',
      SURVIVAL_SAVE_FILE: '', GAME_TRAFFIC_DENSITY: process.env.GTA_SESSION ? '1' : '0' },
    stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
  });
  let first, second, peerChrome;
  try {
    let logs = '';
    server.stdout.on('data', chunk => { logs += chunk; });
    const origin = await until(() => logs.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]);
    await until(async () => (await fetch(`http://127.0.0.1:${chrome.port}/json/version`)).ok);
    const revision = process.env.GTA_DRIVE_BASELINE;
    if (revision) assert(/^[a-f0-9]{7,40}$/.test(revision), 'Use a Git commit hash for GTA_DRIVE_BASELINE');
    const sourceOf = (filename) => revision
      ? execFileSync('git', ['show', `${revision}:dist/${filename}`], { encoding: 'utf8' })
      : readFile(path.join('dist', filename), 'utf8');
    let game = (await sourceOf('game.js')).replace(/\}\)\(\);\s*$/, `
      // Start on a straight mapped stretch of Likhatcheva Street in Kozmodemyansk.
      const profileStart = { ...car, x: 59660, y: 112523.95, angle: 0.54533 };
      window.driveDebug = {
        get room() { return survivalWorld?.code; },
        leave() { keys.clear(); requestSurvival('leave'); },
        join(code) { requestSurvival(code ? 'join' : 'create', code, null, { spawn:{x:car.x,y:car.y} }); },
        scenario(name) {
          if (mapOpen) setMap(false);
          if (gameMenu.open) setGameMenu(false);
          keys.clear();
          if (name === 'survival') keys.add('KeyD');
          if (name === 'walk') { toggleVehicleMode(); keys.add('KeyD'); }
          if (name === 'menu') setGameMenu(true);
          if (name === 'map') setMap(true);
          if (name === 'drive') { playerMode = 'car'; keys.add('KeyW'); }
        },
        pose() { const a = activeActor(); return [camera.x, camera.y, camera.zoom, a.x, a.y, playerMode]; },
        get id() { return multiplayerId; },
        get loaded() { return !detailsLoading; },
        get googleRenderer() { return googleDriving.renderer; },
        get others() { return [...multiplayerPlayers.values()]; },
        get imagery() { return googleDriving.active ? 'google' : drivingSatellite.active ? 'yandex' :
          localSatelliteStatus.textContent.includes('Sentinel') ? 'archive' : 'vector'; },
        restart(lead, lane) {
          const cos = Math.cos(profileStart.angle), sin = Math.sin(profileStart.angle);
          Object.assign(car, profileStart, { x: profileStart.x + lead * cos - lane * sin,
            y: profileStart.y + lead * sin + lane * cos, speed: 0 });
          Object.assign(camera, { x: car.x, y: car.y });
        },
        hold(value) { if (value) keys.add('KeyW'); else keys.delete('KeyW'); },
      };
    })();`);
    if (process.env.GTA_SESSION) {
      game = game.replace('window.driveDebug = {', `
        window.frameCosts = {};
        const timed = (key, fn) => function(...args) {
          const start = performance.now();
          try { return fn.apply(this,args); }
          finally {
            const ms = performance.now()-start;
            frameCosts[key] = Math.max(frameCosts[key] || 0, Math.round(ms));
          }
        };
        ${['setMap','paintMap','paintMapGround','paintMapRoads','paintPlaceLabels','paintScene','updateHud','makeSceneTile','updateVisibility','ensureGeography','updateCar','animateSurvivors','mapTerrain.relief','nightScene.paint','groundWeather.paint','terrainWeather.form','googleDriving.update','googleOverview.update','worldActors.drawMap','paintBoundary','paintRaster','sizeMap','localImagery.ready','paintScale','races.drawMap'].map(name=>name+" = timed('"+name+"',"+name+");").join('\n')}
        window.driveDebug = {`);
    }
    if (process.env.GTA_PROFILE_SURVEY) game = game.replace('window.driveDebug = {', orbitProbe+'window.driveDebug = {');
    if (process.env.GTA_PROFILE_GPU) game = game.replace('window.driveDebug = {', gpuProbe+'window.driveDebug = {');
    const sources = new Map([['game.js', Buffer.from(game).toString('base64')]]);
    if (revision) {
      for (const asset of ['art.js', 'google-imagery.js', 'night-scene.js', 'motion-track.js', 'yandex-imagery.js', 'geo-chunks.js', 'driving-physics.js']) {
        sources.set(asset, Buffer.from(await sourceOf(asset)).toString('base64'));
      }
    }
    if (revision && process.env.GTA_PROFILE_GPU) {
      for (const asset of ['gpu-world.js','gpu-geometry.js','perspective.js','survey-camera.js','world-actors.js','world-sight.js','game-audio.js','survival-view.js']) {
        sources.set(asset, Buffer.from(await sourceOf(asset)).toString('base64'));
      }
    }
    if (breakdown && process.env.GTA_PROFILE_GPU==='route') {
      const js=await sourceOf('gpu-world.js');
      const probe=js.replace('function advance(job,deadline) {',`function advance(job,deadline) {
        const start=performance.now();
        try{return stepJob(job,deadline);}
        finally{if(window.gpuTimes)gpuTimes.stream=(gpuTimes.stream||0)+performance.now()-start;}
      }
      function stepJob(job,deadline) {`);
      assert.notEqual(probe,js);
      sources.set('gpu-world.js',Buffer.from(probe).toString('base64'));
    }
    if (revision && process.env.GTA_PROFILE_SURVEY) {
      for (const asset of ['terrain-mesh.js','world-volume.js','survey-camera.js','world-actors.js','survival-view.js','races.js']) {
        sources.set(asset, Buffer.from(await sourceOf(asset)).toString('base64'));
      }
    }
    const duration = Number(process.env.GTA_DRIVE_SAMPLE_MS) || 5500;
    const scenarios = (process.argv[2] || 'vector:1:balanced:1,vector:1:balanced:2,archive:4:performance:2,google:1:balanced:2,google:4:performance:2,auto:1:balanced:2')
      .split(',').map(spec => {
        const [provider, cpu, quality, clients, screen] = spec.split(':');
        return { provider, rate: Number(cpu), quality, clients: Number(clients), mobile: screen === 'mobile', duration };
      });
    const start = Date.now();
    first = await openPage(chrome.port, origin, sources, 'Profile-1');
    if (process.env.GTA_PROFILE_GPU) {
      await measureGpu(first);
      return;
    }
    if (process.env.GTA_PROFILE_SURVEY) {
      await measureSurvey(first,revision);
      return;
    }
    if (process.env.GTA_SESSION) console.log({ readyMs: Date.now()-start });
    for (const scenario of scenarios) {
      if (!second && scenario.clients === 2) {
        peerChrome = await launchChrome('850,530');
        await until(async () => (await fetch(`http://127.0.0.1:${peerChrome.port}/json/version`)).ok);
        second = await openPage(peerChrome.port, origin, sources, 'Profile-2');
        await until(() => first.evaluate("driveDebug.others.some(p => p.name === 'Profile-2')"));
      }
      assert(!second || scenario.clients === 2, 'Place single-client scenarios first');
      const result = await measure(first, second, scenario);
      console.log(JSON.stringify({ revision: revision || 'working', ...result }));
    }
    assert.deepEqual([...first.errors, ...(second?.errors || [])], []);
  } finally {
    first?.close();
    second?.close();
    server.kill();
    await Promise.all([closeChrome(chrome), closeChrome(peerChrome)]);
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
