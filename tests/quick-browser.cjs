'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fsp = require('node:fs/promises');
const { randomUUID,randomBytes } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { resolve } = require('node:path');

async function until(read, limit = 90000) {
  const deadline = Date.now() + limit;
  do {
    try { const value = await read(); if (value) return value; } catch (e) { if(process.env.DEBUG) console.log(e.message) }
    await sleep(140);
  } while (Date.now() < deadline);
  throw Error('Timed out waiting for browser state '+String(read));
}

async function main() {
  await fsp.mkdir('outputs',{recursive:true});
  const profile = await fsp.mkdtemp(resolve('outputs/quick-chrome-'));
  const server = spawn(process.execPath, ['serve-lan.cjs', '127.0.0.1', '0'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', ...(process.env.QUICK_GOOGLE ? { MAP_PROFILE:'google' } : { MAP_PROFILE:'standard', GOOGLE_MAPS_BROWSER_KEY:'' }),
      SURVIVAL_SAVE_FILE: '' }, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
  });
  const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--no-first-run',
    '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1280,850',
    '--disable-background-timer-throttling', 'about:blank'], { stdio: 'ignore', windowsHide: true });
  let ws;
  try {
    let logs = '';
    server.stdout.on('data', (chunk) => { logs += chunk; });
    const url = await until(() => logs.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]);
    const port = await until(async () => (await fsp.readFile(`${profile}/DevToolsActivePort`, 'utf8')).split(/\r?\n/)[0]);
    const { webSocketDebuggerUrl } = await until(async () => {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      return targets.find(target => target.type === 'page' && target.url === 'about:blank');
    });
    ws = new WebSocket(webSocketDebuggerUrl);
    await new Promise((ok) => ws.addEventListener('open', ok, { once: true }));
    const pending = new Map(), errors = [];
    let sequence = 0;
    ws.addEventListener('message', ({ data }) => {
      const packet = JSON.parse(data);
      if (packet.method === 'Runtime.exceptionThrown') errors.push(packet.params.exceptionDetails);

      pending.get(packet.id)?.(packet);
    });
    const command = (method, params = {}, sessionId) => new Promise((ok, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(Error(method)); }, 20000);
      pending.set(id, (packet) => { clearTimeout(timer); pending.delete(id); packet.error ? reject(Error(packet.error.message)) : ok(packet.result); });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
    const evaluate = async (expression, sessionId) => {
      const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    await command('Runtime.enable');
    await command('Page.enable');
    await until(async()=>{ const r=await fetch(url+'multiplayer');await r.body.cancel();return r.ok; });

    const metrics=(width,height)=>command('Emulation.setDeviceMetricsOverride',{width,height,mobile:width<1000,deviceScaleFactor:1});
    await command('Page.addScriptToEvaluateOnNewDocument',{source:"localStorage.setItem('hm-drive-imagery','vector')"});
    await command('Emulation.setTouchEmulationEnabled',{enabled:true});
    await metrics(390,844);
    await command('Page.navigate',{url});
    await until(()=>evaluate("document.querySelector('#multiplayerStatus.is-online')!==null"));
    if (process.env.QUICK_WEATHER) {
      await until(()=>evaluate("weatherStatus.textContent.includes('°C')"),15000);
      console.log('Live weather in game',await evaluate("weatherStatus.textContent"));
    }
    const shot=async n=>fsp.writeFile('outputs/quick-'+n+'.png',Buffer.from((await command('Page.captureScreenshot')).data,'base64'));
    if(process.env.QUICK_SWITCHES) {
      // Two real clients in separate windows, with independent session storage.
      const enter = "explorationToggle.click();explorationTime.value='night';explorationCollision.checked=false;explorationButton.click()";
      await evaluate(enter);
      await until(()=>evaluate("multiplayerText.textContent.includes('Исследование')"));
      await evaluate('engineToggle.click();lightToggle.click()');
      const first=await evaluate("sessionStorage.getItem('hm-drive-player-id')");
      const {targetId}=await command('Target.createTarget',{url:'about:blank',newWindow:true});
      const {sessionId}=await command('Target.attachToTarget',{targetId,flatten:true});
      const read=expr=>evaluate(expr,sessionId);
      await command('Runtime.enable',{},sessionId);
      await command('Page.enable',{},sessionId);
      // Observe the actual light list and the selected sound source without
      // replacing network state, light calculations or the audio mixer.
      await command('Page.addScriptToEvaluateOnNewDocument',{source:`
        window.probe={frames:0,mixes:0};
        Object.defineProperty(window,'NightScene',{configurable:true,set(api){
          const create=api.create;
          api.create=(...args)=>{
            const scene=create(...args),paint=scene.paint;
            return {...scene,paint(...args){
              probe.beams=args[5].map(l=>l.half);
              probe.frames++;
              return paint.apply(scene,args);
            }};
          };
          Object.defineProperty(window,'NightScene',{value:api});
        }});
        Object.defineProperty(window,'GameAudio',{configurable:true,set(api){
          const pick=api.nearbyMotor;
          api.nearbyMotor=(...args)=>{
            const list=Array.from(args[2]||[]);
            const chosen=pick(args[0],args[1],list,...args.slice(3));
            probe.players=list.map(p=>[p.id,p.mode,!!p.engineOff,!!p.headlightsOff,!!p.flashlightOn]);
            probe.motor=chosen?.id||null;probe.mixes++;
            return chosen;
          };
          Object.defineProperty(window,'GameAudio',{value:api});
        }});`},sessionId);
      await command('Page.navigate',{url},sessionId);
      await until(()=>read("document.querySelector('#multiplayerStatus.is-online')!==null"));
      assert.notEqual(await read("sessionStorage.getItem('hm-drive-player-id')"),first);
      await read(enter);
      await until(()=>read("multiplayerText.textContent.includes('Исследование')"));
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'l',code:'KeyL'},sessionId);
      await command('Input.dispatchKeyEvent',{type:'keyUp',key:'l',code:'KeyL'},sessionId);
      async function expect(mode,motor,lights,torch) {
        try {
          await until(async()=>{
            const state=await read('probe');
            const player=state.players?.find(p=>p[0]===first);
            return state.frames && player && player[1]===mode && player[2]===(mode==='car' && !motor) &&
              player[3]===(mode==='car' && !lights) && player[4]===torch &&
              (state.motor===first)===motor && state.beams.includes(0.35)===lights && state.beams.includes(0.60)===torch;
          },6500);
        } catch(e) {
          console.error('Switch check',mode,motor,lights,torch,await read('probe'),errors.slice(-1));
          throw e;
        }
      }
      await expect('car',false,false,false);
      await evaluate('lightToggle.click()');
      await expect('car',false,true,false);
      await evaluate('engineToggle.click()');
      await expect('car',true,true,false);
      await evaluate('lightToggle.click()');
      await expect('car',true,false,false);
      await evaluate('vehicleToggle.click()');
      await expect('foot',false,false,false);
      await evaluate('lightToggle.click()');
      await expect('foot',false,false,true);
      await evaluate('lightToggle.click()');
      await expect('foot',false,false,false);
      assert.deepEqual(errors,[]);
      console.log('Late join, independent engine and headlights, exit and flashlight OK across two Chrome clients');
      return;
    }
    async function drive(provider){
      if (process.env.QUICK_TIMINGS) {
        // Use the ordinary exploration controls to keep the benchmark in
        // motion even if an NPC has parked in front of the starting point.
        await evaluate("explorationToggle.click();explorationCollision.checked=false;explorationButton.click()");
        await until(()=>evaluate("multiplayerText.textContent.includes('Исследование')"),12000);
      }
      const gas=await evaluate("(()=>{const b=touchDrivePedals.firstElementChild.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()");
      await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[gas]});
      try {
        await until(()=>evaluate("Number(speedValue.textContent)>2"),5000);
        await shot(provider==='Google'?'google-drive':'drive');
        if(process.env.QUICK_TIMINGS){
          try{
            for(const rate of [1,4]){
              await command('Emulation.setCPUThrottlingRate',{rate});
              const timing=await evaluate(`new Promise(resolve=>{
                const gaps=[]; let first,last,missing=0,fastest=0,moving=0;
                function frame(t){
                  first??=t;
                  if(!googleWorld.classList.contains('is-active')) missing++;
                  const speed=Number(speedValue.textContent);
                  fastest=Math.max(fastest,speed);
                  if(speed>2) moving++;
                  if(last) gaps.push(t-last);
                  last=t;
                  if(t-first<4000) return requestAnimationFrame(frame);
                  gaps.sort((a,b)=>a-b);
                  resolve({frames:gaps.length,fps:Math.round(gaps.length*1000/(t-first)),p95ms:Math.round(gaps[Math.floor(gaps.length*.95)]),over100:gaps.filter(d=>d>100).length,missing,fastest,moving});
                }
                requestAnimationFrame(frame);
              })`);
              if(provider==='Google') assert.equal(timing.missing,0,'online map stays active throughout the drive');
              else delete timing.missing;
              console.log(provider,'gas held, CPU slowdown x'+rate,timing);
              assert(timing.moving>timing.frames*0.8,'drive must be moving during the benchmark');
            }
          }finally{await command('Emulation.setCPUThrottlingRate',{rate:1});}
        }
      } finally {
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        if(process.env.QUICK_TIMINGS) await evaluate('explorationToggle.click()');
      }
    }
    if (process.env.QUICK_GOOGLE) {
      // Opt in explicitly. A local fallback is not evidence that the SDK worked.
      await until(()=>evaluate("googleWorld.classList.contains('is-active') && !!googleWorld.querySelector('a[href]')"));
      await evaluate("worldDepth.value='models';worldDepth.dispatchEvent(new Event('change'));cameraTilt.value='35';cameraTilt.dispatchEvent(new Event('change'))");
      let native;
      for(const [w,h,step] of [[390,844,0],[390,844,9],[844,390,0],[1180,720,0]]){
        await metrics(w,h);
        await evaluate(`for(let i=0;i<${step};i++)zoomInButton.click()`);
        await sleep(1800);
        const info=await evaluate(`(()=>{
          const screen=googleWorld.parentElement;
          const credits=Array.from(googleWorld.querySelectorAll('a[href],.gm-style-cc'),a=>a.getBoundingClientRect())
            .filter(r=>r.width>0 && r.height>0 && r.bottom>innerHeight-30);
          return {width:credits.find(r=>r.left<80)?.width, on:googleWorld.classList.contains('is-active'),
            inside:credits.length>=2 && credits.every(r=>r.left>=-2 && r.right<=innerWidth+2 && r.bottom<=innerHeight+2),
            gap:screen.classList.contains('google-credit-gap'),
            ground:googleWorld.querySelector('.terrain-projection')?.getBoundingClientRect().width};
        })()`);
        assert(info.on && info.inside && info.gap && info.width>0, JSON.stringify(info));
        native ??= info.width;
        assert(Math.abs(info.width-native)<2,'logo follows screen pixels');
        if (step) assert(info.ground>w*1.5,'digital zoom still enlarges the ground');
        await shot('google-'+w+'-'+step);
      }
      assert.equal(errors.length,0);
      if(process.env.QUICK_TIMINGS){
        await metrics(390,844);
        await evaluate("for(let i=0;i<6;i++) zoomOutButton.click()");
        await sleep(1800);
        await drive('Google');
        assert.equal(errors.length,0);
      }
      console.log('Google Maps OK, logo width',native);
      return;
    }
    async function tap(id){
      const point=await evaluate(`(()=>{const b=document.querySelector('#${id}').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()`);
      await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
      await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await sleep(350);
    }
    await until(()=>evaluate("activityHint.textContent.includes('Слева руль')"),30000);
    await shot('start');
    assert(await evaluate("!hudSwitch.offsetWidth && touchInteract.innerText==='Выйти'"));
    await tap('gameMenuButton');
    await shot('menu');
    assert(await evaluate("gameMenu.open && !gameMenu.querySelector('#quickPlay')"));
    for (const mode of ['focus','full','compact']) {
      await tap('menuHud');
      assert.equal(await evaluate("document.querySelector('main').dataset.hud"),mode);
    }
    await tap('closeGameMenu');
    if(process.env.QUICK_DEPTH){
      assert.equal(await evaluate('cameraTilt.value'),'0');
      await evaluate("cameraTilt.value='35';cameraTilt.dispatchEvent(new Event('change'))");
      const modes = ['flat','models','terrain','flat'];
      const setMode = async mode => {
        await evaluate(`worldDepth.value='${mode}'; worldDepth.dispatchEvent(new Event('change'))`);
        await sleep(450);
      };
      for(let i=0;i<4;i++)await evaluate('zoomInButton.click()');
      for(const mode of modes){
        await setMode(mode);
        assert.equal(await evaluate('worldDepth.value'), mode);
        assert.equal(await evaluate('cameraTilt.disabled'),mode==='flat');
        if(mode==='terrain'){
          const visible=await evaluate("!!document.querySelector('.terrain-output:not([hidden])')");
          console.log('Height mesh visible:',visible);
          if(process.env.REQUIRE_WEBGL)assert(visible);
        } else {
          assert(await evaluate("!document.querySelector('.terrain-output:not([hidden])') && gameCanvas.style.opacity!=='0'"));
        }
        await shot('depth-'+mode);
      }
      await setMode('models');
      await evaluate("cameraTilt.value='0';cameraTilt.dispatchEvent(new Event('change'))");
      await sleep(250);
      await shot('same-scale-vertical');
      for(let i=0;i<4;i++)await evaluate('zoomOutButton.click()');
    }
    const onMap=async label=>{
      await evaluate("mapButton.click(); if(nearbyList.hidden) nearbyActivities.click()");
      await until(()=>evaluate(`Array.from(nearbyList.children).some(b=>b.textContent.includes('${label}'))`),7000);
      await evaluate(`Array.from(nearbyList.children).find(b=>b.textContent.includes('${label}')).click()`);
    };
    await onMap('Круг по району');
    await until(()=>evaluate("activityHint.textContent.includes('по дороге')"),7000);
    await shot('lap');
    await onMap('Выйти ·');
    await until(()=>evaluate("!activityHint.textContent.includes('старту')"));
    await tap('vehicleToggle');
    await sleep(500);
    assert.equal(await evaluate('vehicleToggle.getAttribute("aria-label")'),'Сесть в свою машину');
    const beforeZoom=await evaluate('localStorage.getItem("hm-driving-zoom-step")');
    await evaluate("zoomInButton.click()");
    assert.equal(await evaluate('localStorage.getItem("hm-driving-zoom-step")'),beforeZoom);
    assert.equal(await evaluate('localStorage.getItem("hm-walking-zoom-step")'),'5');
    await sleep(500);
    await shot('foot');
    if(process.env.QUICK_DEPTH) await evaluate("worldDepth.value='auto';worldDepth.dispatchEvent(new Event('change'))");
    assert.equal(await evaluate("touchInteract.innerText"),"Сесть");
    await tap('toolDrawer');
    await shot('tools');
    assert(await evaluate("lightToggle.offsetWidth && engineToggle.hidden && !engineToggle.offsetWidth"));
    await tap('servicesButton');
    await until(()=>evaluate("servicesMenu.innerText.includes('300 ₽') && servicesMenu.innerText.includes('прохожему')"));
    assert(await evaluate("servicesMenu.textContent.includes('Козьмодемьянск') && servicesMenu.textContent.includes('Йошкар-Ола')"));
    await shot('services');
    await evaluate("servicesMenu.querySelector('summary').click()");
    await evaluate("[...servicesMenu.querySelectorAll('button')].find(b=>b.textContent.includes('Позвать попутчиков')).click()");
    await until(()=>evaluate("servicesMenu.innerText.includes('Отключить сбор')"),5000);
    await sleep(650);
    await evaluate("[...servicesMenu.querySelectorAll('button')].find(b=>b.textContent.includes('Разбить лагерь')).click()");
    await until(()=>evaluate("servicesMenu.innerText.includes('200 ₽')"),5000);
    await shot('camp');
    await evaluate("servicesButton.click()");
    const [local]=(await (await fetch(url+'multiplayer')).json()).players;
    if(process.env.QUICK_DEPTH) {
      await evaluate(`window.nameStats=[];
        const originalText=CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText=function(label,x,y,...rest){
          if(label==='Сосед' && this.canvas===gameCanvas) {
            const m=this.getTransform();
            nameStats.push({x:m.a*x+m.e,y:m.d*y+m.f,scale:m.d});
          }
          return originalText.call(this,label,x,y,...rest);
        }`);
    }
    const host={id:randomUUID(),sessionToken:randomBytes(24).toString('hex'),name:'Сосед',mode:'foot',
      x:local.x+5,y:local.y,angle:0,model:'vaz'};
    const sync=async action=>{
      const response=await fetch(url+'multiplayer',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...host,excursion:action && {id:randomUUID(),action}})});
      assert(response.ok);
      return (await response.json()).excursion.game;
    };
    const peerView=await (await fetch(url+'multiplayer',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(host)})).json();
    assert.equal(peerView.services.life.camps.length,1);
    assert.equal(peerView.services.life.group.length,1);
    if(process.env.QUICK_DEPTH) {
      await until(()=>evaluate('nameStats.length>0'),5000);
      const name=await evaluate('nameStats.at(-1)');
      assert(name.y>0 && name.y<844*0.49-18, 'another driver’s name clears the focus');
      assert.equal(name.scale,1);
    }
    const open=await sync('open-grid');
    assert(open.waiting);
    await onMap('Войти · Энергосеть');
    await until(()=>evaluate("activityHint.textContent.includes('Пара собрана')"),3000);
    const joined=await sync();
    assert.equal(joined.serial,open.serial);
    assert.equal(joined.kind,'grid');
    assert(!joined.waiting);
    await sync('quit');
    await until(()=>evaluate("activityHint.textContent.includes('отменён')"),5000);
    await onMap('Закрыть');
    await evaluate('closeMapButton.click()');
    for(const [w,h] of [[844,390],[320,640],[1280,720]]){
      if(w===1280)await command('Emulation.setTouchEmulationEnabled',{enabled:false});
      await metrics(w,h); await sleep(700);
      if(w===1280){
        // A separate desktop visitor should see the onboarding hint, even
        // if the mobile driver has already started a pursuit or a challenge.
        await evaluate("sessionStorage.clear()");
        await command('Page.reload');
        await until(()=>evaluate("document.querySelector('#multiplayerStatus.is-online') && activityHint.textContent.includes('WASD')"),30000);
        assert(await evaluate("hudSwitch.offsetWidth>0 && !touchInteract.offsetWidth"));
      }
      await shot(w);
      if(w===320 && process.env.QUICK_TILT_DRIVE) {
        await evaluate("worldDepth.value='models';worldDepth.dispatchEvent(new Event('change'));cameraTilt.value='35';cameraTilt.dispatchEvent(new Event('change'))");
      }
      if(w===320){
        await tap('vehicleToggle');
        await until(()=>evaluate("touchInteract.innerText==='Выйти'"),5000);
        await drive('320x640 vector');
      }
    }
    if(process.env.QUICK_SURVIVAL){
      await evaluate("gameMenuButton.click();survivalButton.click();survivalCreate.click()");
      await until(()=>evaluate("!inventoryButton.hidden"),20000);
      await evaluate('inventoryButton.click()');
      await until(()=>evaluate("!survivalInventory.hidden && fieldAdvice.innerText.includes('дом')"),10000);
      await shot('shelter');
      await command('Emulation.setTouchEmulationEnabled',{enabled:true});
      for (const [w,h] of [[640,320],[320,640],[390,844]]) {
        await metrics(w,h);
        await sleep(450);
        const layout=await evaluate(`(()=>{
          survivalInventory.scrollTop=survivalInventory.scrollHeight;
          const close=inventoryClose.getBoundingClientRect();
          const slots=survivalHotbar.getBoundingClientRect();
          const source=document.querySelector('.navigation-footer a:last-child').getBoundingClientRect();
          return {source:source.width>0 && source.bottom<=survivalInventory.getBoundingClientRect().top,
            close:document.elementFromPoint(close.x+10,close.y+10)===inventoryClose,
            slots:slots.y>=survivalInventory.getBoundingClientRect().bottom && slots.bottom<=innerHeight,
            fits:survivalInventory.scrollWidth<=survivalInventory.clientWidth+1};
        })()`);
        assert(layout.close && layout.slots && layout.fits && layout.source,w+' inventory '+JSON.stringify(layout));
        await evaluate("survivalInventory.scrollTop=0");
        await shot('shelter-touch-'+w);
      }
      await shot('shelter-mobile');
      assert(await evaluate("survivalInventory.scrollWidth<=survivalInventory.clientWidth+1"));
      await tap('inventoryClose');
      await until(()=>evaluate("survivalInventory.hidden"),5000);
      assert(await evaluate("touchFire.innerText==='Удар' && ![...survivalHotbar.children].some(b=>b.offsetWidth && !b.querySelector('span'))"));
      await shot('survival-street');
      if(process.env.QUICK_TIMINGS){
        try {
          await command('Emulation.setCPUThrottlingRate',{rate:4});
          const survivalStats=await evaluate(`new Promise(resolve=>{
            let previous,start;
            const durations=[];
            function sample(t){
              start??=t;
              if(previous) durations.push(t-previous);
              previous=t;
              if(t-start<5500) return requestAnimationFrame(sample);
              durations.sort((a,b)=>a-b);
              resolve({fps:Math.round(durations.length*1000/(t-start)),p95:Math.round(durations[Math.floor(durations.length*.95)]),
                stalls:durations.filter(g=>g>100).length});
            }
            requestAnimationFrame(sample);
          })`);
          console.log('Survival, stationary, 390x844, CPU x4',survivalStats);
        }finally{await command('Emulation.setCPUThrottlingRate',{rate:1});}
      }
    }
    assert.deepEqual(errors,[]);
    console.log('Quick play OK');
  } finally {
    ws?.close();
    chrome.kill();
    server.kill();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
