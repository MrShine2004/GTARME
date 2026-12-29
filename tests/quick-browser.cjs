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
      if (packet.method === 'Runtime.exceptionThrown') { errors.push(packet.params.exceptionDetails); console.error(packet.params.exceptionDetails.exception?.description?.slice(0,340)); }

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
    if(process.env.QUICK_RELIEF && !process.env.QUICK_GOOGLE)
      await command('Page.addScriptToEvaluateOnNewDocument',{source:`
        Object.defineProperty(window,'YandexImagery',{configurable:true,set(api){
          const create=api.create;
          api.create=(host,...args)=>{
            const layer=create(host,...args);
            const set=layer.setMap;
            layer.setMap=map=>{if(host.id==='satelliteWorld')window.testYandex=map;set(map);};
            return layer;
          };
          Object.defineProperty(window,'YandexImagery',{value:api});
        }});`});
    await metrics(390,844);
    // Observe both real renderers. Record transient draws between CDP polls.
    const combatProbe=`
      window.streetProbe={attacks:[],traces:0};
      Object.defineProperty(window,'GpuWorld',{configurable:true,set(api){
        const create=api.create;
        api.create=(...args)=>{
          const gpu=create(...args), render=gpu.render;
          gpu.render=(frame,actors)=>{
            const ok=render(frame,actors);
            if(ok){
              const {camera}=frame;
              if(frame.contact?.foot){
                const self=camera.screen(camera);
                streetProbe.shoulder=self.x/innerWidth;
                const expected=Math.atan2(camera.basis[1],camera.basis[0])-Math.PI/2+.116;
                const point=camera.screen({x:camera.x+8*Math.cos(expected),y:camera.y+8*Math.sin(expected)},1.18);
                streetProbe.aim={x:point.x,y:point.y,expected,actual:frame.contact.angle};
              }
              streetProbe.near=actors.filter(a=>a.type==='foot' && Math.hypot(a.x-camera.x,a.y-camera.y)<12)
                .map(p=>[p.held||'fists',p.flashlightOn]);
              for(const a of actors){
                if(a.type==='trace')streetProbe.traces++;
                if(a.attack && !streetProbe.attacks.includes(a.attack.weapon))streetProbe.attacks.push(a.attack.weapon);
              }
            }
            return ok;
          };
          return gpu;
        };
        Object.defineProperty(window,'GpuWorld',{value:api});
      }});`;
    if(process.env.QUICK_COMBAT)await command('Page.addScriptToEvaluateOnNewDocument',{source:combatProbe});
    await command('Page.navigate',{url});
    await until(()=>evaluate("document.querySelector('#multiplayerStatus.is-online')!==null"));
    if (process.env.QUICK_WEATHER) {
      await until(()=>evaluate("weatherStatus.textContent.includes('°C')"),15000);
      console.log('Live weather in game',await evaluate("weatherStatus.textContent"));
    }
    const shot=async n=>fsp.writeFile('outputs/quick-'+n+'.png',Buffer.from((await command('Page.captureScreenshot')).data,'base64'));
    if(process.env.QUICK_COMBAT){
      const {targetId}=await command('Target.createTarget',{url:'about:blank',newWindow:true});
      const {sessionId}=await command('Target.attachToTarget',{targetId,flatten:true});
      await command('Page.enable',{},sessionId);
      await command('Runtime.enable',{},sessionId);
      await command('Page.addScriptToEvaluateOnNewDocument',{source:combatProbe},sessionId);
      await command('Page.navigate',{url},sessionId);
      const peer=expr=>evaluate(expr,sessionId);
      await until(()=>peer("document.querySelector('#multiplayerStatus.is-online')!==null"));
      assert.notEqual(await peer("sessionStorage.getItem('hm-drive-player-id')"),await evaluate("sessionStorage.getItem('hm-drive-player-id')"));
      for(const check of [peer,evaluate]){
        await check("if(!gpuCamera.checked)viewButton.click()");
        await until(()=>check('window.gpuWorld && !gpuWorld.hidden'));
      }
      const both=async expr=>{
        try{await until(async()=>await evaluate(expr) && await peer(expr),12000);}
        catch(error){console.log(expr,await evaluate('streetProbe'),await peer('streetProbe'));throw error;}
      };
      const tap=async id=>{
        const point=await evaluate(`(()=>{const b=document.getElementById('${id}').getBoundingClientRect();
          return {x:b.x+b.width/2,y:b.y+b.height/2};})()`);
        assert(point.x>0 && point.x<390 && point.y>0 && point.y<844,id+' is visible on mobile');
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      };
      await evaluate('vehicleToggle.click()');
      await both("streetProbe.near.some(([item])=>item==='pistol')");
      await evaluate("lightToggle.click()");
      await both("streetProbe.near.some(([item,light])=>item==='pistol' && light)");
      await until(()=>evaluate("streetProbe.shoulder<.36 && streetProbe.shoulder>.3"),6000);
      await sleep(600);
      await shot('combat-foot');
      await tap('touchFire');
      await both("streetProbe.attacks.includes('pistol') && streetProbe.traces>0");
      await sleep(350);
      const counts=await Promise.all([evaluate('streetProbe.traces'),peer('streetProbe.traces')]);
      for(const weapon of ['bat','fists']){
        await tap('touchSwap');
        await both(`streetProbe.near.some(([item])=>item==='${weapon}')`);
        await sleep(650);
        await tap('touchFire');
        await both(`streetProbe.attacks.includes('${weapon}')`);
      }
      assert.deepEqual(await Promise.all([evaluate('streetProbe.traces'),peer('streetProbe.traces')]),counts);
      await tap('touchSwap');
      await both("streetProbe.near.some(([item])=>item==='pistol')");
      await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:82,y:367}]});
      await command('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:263,y:367}]});
      await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await sleep(500);
      await shot('combat-orbit');
      await metrics(1120,680);
      await command('Emulation.setTouchEmulationEnabled',{enabled:false});
      await until(()=>evaluate('streetProbe.aim.x>500'));
      const {x,y,expected}=await evaluate('streetProbe.aim');
      await command('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
      await until(()=>evaluate(`Math.cos(streetProbe.aim.actual-(${expected}))>.9999`),6000);
      await shot('combat-aim');
      await evaluate("shoulderCamera.click()");
      await until(()=>evaluate("Math.abs(streetProbe.shoulder-.5)<.004"),6000);
      assert.equal(await evaluate("localStorage.getItem('hm-shoulder-camera')"),'off');
      for(const check of [peer,evaluate])assert.equal(await check("gpuWorld.getContext('webgl2').getError()"),0);
      assert.deepEqual(errors,[]);
      console.log('Two street clients: torch with pistol, shots, bat and fists, mobile swap and fire OK');
      return;
    }
    if(process.env.QUICK_FULLSCREEN){
      await command('Page.bringToFront');
      const state=async on=>{
        try {
          await until(()=>evaluate(`!!document.fullscreenElement===${on} &&
            fullscreenButton.getAttribute('aria-pressed')==='${on}' && !gameMenu.open`),6000);
        }catch(e){
          console.log(await evaluate("[document.fullscreenElement?.tagName,fullscreenButton.outerHTML,gameMenu.open,fullscreenHint.outerHTML,innerWidth,innerHeight,document.hasFocus()]"));
          await shot('fullscreen-failure');
          throw e;
        }
      };
      const tap=async id=>{
        const point=await evaluate(`(()=>{
          const el=document.getElementById('${id}');
          el.scrollIntoView({block:'nearest'});
          const r=el.getBoundingClientRect();
          return {x:r.x+r.width/2,y:r.y+r.height/2};
        })()`);
        await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      };
      const key=async(code,modifiers=0)=>{
        for(const type of ['keyDown','keyUp'])await command('Input.dispatchKeyEvent',{type,code,key:code==='Enter'?code:'p',modifiers});
      };
      const manifest=await (await fetch(url+'manifest.json')).json();
      assert.equal(manifest.display,'fullscreen');
      await tap('gameMenuButton');
      await until(()=>evaluate("gameMenu.open && !fullscreenButton.hidden"),4500);
      await shot('fullscreen-menu');
      await tap('fullscreenButton');
      await state(true);
      await metrics(844,390);
      await until(()=>evaluate("innerWidth>innerHeight && gameCanvas.width>gameCanvas.height"));
      await shot('fullscreen-phone');
      await tap('gameMenuButton');
      await until(()=>evaluate("gameMenu.open"));
      await tap('fullscreenButton');
      await state(false);
      await command('Emulation.setTouchEmulationEnabled',{enabled:false});
      await metrics(1180,720);
      if(!process.env.QUICK_GOOGLE){
        await key('KeyP');
        await until(()=>evaluate("gpuCamera.checked && !gpuWorld.hidden"),12000);
      }
      await key('Enter',1);
      await state(true);
      await sleep(900);
      await shot('fullscreen-desktop');
      await key('Enter',1);
      await state(false);
      await key('Enter',1);
      await state(true);
      await evaluate("document.exitFullscreen()");
      await state(false);
      assert.deepEqual(errors,[]);
      console.log('Fullscreen menu, phone rotation, desktop Alt+Enter and external exit OK');
      return;
    }
    if(process.env.QUICK_FIRS){
      await evaluate(`(()=>{
        const at=Festivals.at, tree=CityArt.drawTree;
        window.firTest={date:${process.env.QUICK_FIRS==='live'?'null':"Date.parse('2026-12-28T17:00Z')"},seen:0,plain:0};
        Festivals.at=(now,...args)=>at(firTest.date??now,...args);
        CityArt.drawTree=(...args)=>{
          if(args[4]%3===0)firTest[args[10]?.firColors?'seen':'plain']++;
          return tree(...args);
        };
        const gl=WebGL2RenderingContext.prototype, send=gl.uniform3fv;
        gl.uniform3fv=function(loc,value,...args){
          if(value.length===12)firTest.palette=Array.from(value);
          return send.call(this,loc,value,...args);
        };
      })()`);
      await until(()=>evaluate("firTest.seen>0"),10000);
      assert.equal(await evaluate("firTest.plain"),0);
      await shot('fir-mobile');
      await metrics(1180,720);
      await evaluate("cameraTilt.value='32';cameraTilt.dispatchEvent(new Event('input'))");
      await sleep(1600);
      await shot('fir-tilt');
      await evaluate("for(let i=0;i<4;i++)zoomInButton.click()");
      await sleep(1600);
      await shot('fir-close');
      await evaluate("for(let i=0;i<4;i++)zoomOutButton.click()");
      const mapKey=async()=>{
        for(const type of ['keyDown','keyUp'])await command('Input.dispatchKeyEvent',{type,code:'KeyM',key:'m'});
      };
      await mapKey();
      await until(()=>evaluate("!surveyPanel.hidden"));
      await evaluate("firTest.seen=0;for(let i=0;i<5;i++)surveyIn.click()");
      await until(()=>evaluate("firTest.seen>0 && !surveyPanel.hidden"));
      await sleep(1400);
      await shot('fir-survey');
      await mapKey();
      await until(()=>evaluate("surveyPanel.hidden"));
      await evaluate("gpuCamera.click()");
      await until(()=>evaluate("!gpuWorld.hidden && firTest.palette?.[0]>0"),15000);
      await sleep(3200);
      await shot('fir-street');
      await evaluate("firTest.date=Date.parse('2027-01-16T17:00Z')");
      await until(()=>evaluate('firTest.palette.every(v=>v===0)'),5000);
      assert.equal(await evaluate("gpuWorld.getContext('webgl2').getError()"),0);
      await evaluate("gpuCamera.click()");
      await until(()=>evaluate('firTest.plain>0'),5000);
      assert.deepEqual(errors,[]);
      console.log('Decorated and plain crowns, WebGL palette switch OK',await evaluate('firTest'));
      return;
    }
    if (process.env.QUICK_GPU) {
      const key=async code=>{
        for(const type of ['keyDown','keyUp'])await command('Input.dispatchKeyEvent',{type,code,key:code.slice(3).toLowerCase()});
      };
      const ready="gpuCamera.checked && window.gpuWorld && !gpuWorld.hidden";
      const checkGL=async()=>{
        const status=await evaluate(`(()=>{
          const gl=gpuWorld.getContext('webgl2');
          return [gl.isContextLost(),gl.getError(),gl.drawingBufferWidth,gl.drawingBufferHeight];
        })()`);
        assert.deepEqual(status.slice(0,2),[false,0]);
        assert(status[2]>0 && status[3]>0);
      };
      const original=await evaluate('[cameraTilt.value,followCamera.checked,imageryMode.value,cameraTilt.max]');
      if(process.env.QUICK_GOOGLE)assert.equal(original[2],'google');
      assert.equal(await evaluate('viewButton.textContent'),'3D');
      const point=await evaluate(`(()=>{
        const rect=viewButton.getBoundingClientRect();
        return {x:rect.x+rect.width/2,y:rect.y+rect.height/2,width:rect.width,height:rect.height};
      })()`);
      assert(point.width>=44 && point.height>=44);
      await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:point.x,y:point.y}]});
      await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await until(()=>evaluate(ready));
      assert.deepEqual(await evaluate("[viewButton.textContent,localStorage.getItem('hm-view-3d')]"),['2D','on']);
      await checkGL();
      assert.equal(await evaluate('imageryMode.value'),'vector');
      assert.equal(await evaluate('cameraTilt.max'),'85');
      await metrics(1080,640);
      await command('Emulation.setTouchEmulationEnabled',{enabled:false});
      await command('Input.dispatchMouseEvent',{type:'mousePressed',x:405,y:414,button:'right',buttons:2,clickCount:1});
      await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:550,y:118,button:'right',buttons:2});
      await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:550,y:118,button:'right',clickCount:1});
      await until(()=>evaluate("cameraTilt.value==='85'"));
      await key('KeyM');
      await until(()=>evaluate("!surveyPanel.hidden && surveyInfo.textContent.includes('км')"));
      await evaluate("for(let i=0;i<5;i++)surveyOut.click()");
      await until(()=>evaluate('gpuWorld.hidden && !surveyPanel.hidden'));
      await key('KeyM');
      await until(()=>evaluate(ready+' && surveyPanel.hidden'));
      await checkGL();
      // Verify gameplay keeps advancing in the new renderer.
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'w',code:'KeyW'});
      await until(()=>evaluate("Number(speedValue.textContent)>0"),15000);
      await command('Input.dispatchKeyEvent',{type:'keyUp',key:'w',code:'KeyW'});
      await checkGL();
      await key('KeyP');
      await until(()=>evaluate('gpuWorld.hidden && !gpuCamera.checked'));
      assert.deepEqual(await evaluate('[cameraTilt.value,followCamera.checked,imageryMode.value,cameraTilt.max]'),original);
      assert.deepEqual(await evaluate("[viewButton.textContent,localStorage.getItem('hm-view-3d')]"),['3D','off']);
      await key('KeyP');
      await until(()=>evaluate(ready));
      await checkGL();
      const lost=await evaluate(`(()=>{
        const ext=gpuWorld.getContext('webgl2').getExtension('WEBGL_lose_context');
        if(ext)ext.loseContext();
        return !!ext;
      })()`);
      if(lost){
        await until(()=>evaluate("gpuWorld.hidden && !gpuCamera.checked"));
        assert.deepEqual(await evaluate('[imageryMode.value,cameraTilt.max]'),original.slice(2));
      }
      assert.equal(errors.length,0);
      console.log('GPU camera, resize, 85 degrees, M, region, return, toggle OK. Context loss tested:',lost);
      return;
    }
    if(process.env.QUICK_SURVEY) {
      const key=async(code,modifiers=0)=>{
        await command('Input.dispatchKeyEvent',{type:'keyDown',key:code.slice(3).toLowerCase(),code,modifiers});
        await command('Input.dispatchKeyEvent',{type:'keyUp',key:code.slice(3).toLowerCase(),code,modifiers});
      };
      if(process.env.QUICK_GOOGLE) {
        await evaluate("imageryMode.value='google';imageryMode.dispatchEvent(new Event('change'))");
        await until(()=>evaluate("googleWorld.classList.contains('is-active')"));
      }
      if(!process.env.QUICK_GOOGLE) {
        const touch=(type,touchPoints)=>command('Input.dispatchTouchEvent',{type,touchPoints});
        await touch('touchStart',[{x:140,y:365}]);
        await touch('touchMove',[{x:270,y:300}]);
        await touch('touchEnd',[]);
        await until(()=>evaluate("!cameraNorth.hidden && Number(cameraTilt.value)>0"));
        await evaluate("cameraNorth.click()");
        await until(()=>evaluate("cameraNorth.hidden"));
        await metrics(1180,720);
        await command('Emulation.setTouchEmulationEnabled',{enabled:false});
        await evaluate("worldDepth.value='terrain';worldDepth.dispatchEvent(new Event('change'))");
        const drag=async()=>{
          await command('Input.dispatchMouseEvent',{type:'mousePressed',x:390,y:500,button:'right',buttons:2,clickCount:1});
          await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:652,y:180,button:'right',buttons:2});
          await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:652,y:180,button:'right',clickCount:1});
        };
        await drag();
        await until(()=>evaluate("cameraBearing.textContent==='270°' && cameraTilt.value==='60'"));
        await shot('drive-orbit');
        await key('KeyM');
        await until(()=>evaluate("surveyTilt.textContent==='60°' && surveyCompass.style.transform.startsWith('rotate(1.57')"));
        await evaluate('surveyNorth.click()');
        await until(()=>evaluate("surveyCompass.style.transform==='rotate(0rad)'"));
        await key('KeyM');
        await until(()=>evaluate("surveyPanel.hidden && !cameraNorth.hidden && cameraBearing.textContent==='270°'"));
        await key('KeyY');
        await until(()=>evaluate("followCamera.checked && cameraNorth.dataset.follow==='on'"));
        await drag();
        await until(()=>evaluate("cameraBearing.textContent!=='270°'"));
        await key('Home');
        await until(()=>evaluate("cameraNorth.hidden && !followCamera.checked"));
        await evaluate("cameraTilt.value=0;cameraTilt.dispatchEvent(new Event('change'))");
        await metrics(390,844);
        await command('Emulation.setTouchEmulationEnabled',{enabled:true});
        console.log('Mobile orbit, desktop tilt, survey return and north reset OK');
      }
      const player=async()=> (await (await fetch(url+'multiplayer')).json()).players[0];
      const origin=await player();
      await evaluate("worldDepth.value='auto';worldDepth.dispatchEvent(new Event('change'))");
      await key('KeyM');
      await sleep(1800);
      assert(await evaluate("!surveyPanel.hidden && !surveyTilt.hidden"));
      if(await evaluate("surveyTilt.textContent==='0°'")){
        await evaluate("surveyTilt.click()");
        await until(()=>evaluate("surveyTilt.textContent==='15°'"));
        assert.equal(await evaluate("cameraTilt.value"),'0','map tilt is separate from driving');
      }
      const settleGoogle=async()=>{
        if(!process.env.QUICK_GOOGLE)return;
        await sleep(6000);
        await until(()=>evaluate("googleWorld.classList.contains('is-active')"),12000);
      };
      await key('F3');
      await until(()=>evaluate("showFrameStats.checked && !frameStats.hidden && frameStats.textContent.includes('P95')"),12000);
      assert(await evaluate("getComputedStyle(frameStats).visibility==='visible' && frameStats.getBoundingClientRect().right<innerWidth"));
      await shot('survey-mobile');
      await key('F3');
      assert(await evaluate("!showFrameStats.checked && frameStats.hidden"));
      await metrics(1180,720);
      await command('Emulation.setTouchEmulationEnabled',{enabled:false});
      await evaluate("calmCamera.checked=false;worldDepth.value='terrain';worldDepth.dispatchEvent(new Event('change'));heightFactor.value='3';surveyIn.click();surveyIn.click()");
      await sleep(1600);
      if(!process.env.QUICK_GOOGLE) {
        await until(()=>evaluate("!!document.querySelector('.terrain-output:not([hidden])')"),4000);
        await command('Input.dispatchMouseEvent',{type:'mousePressed',x:415,y:340,button:'right',buttons:2,clickCount:1});
        await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:540,y:280,button:'right',buttons:2});
        await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:540,y:280,button:'right',clickCount:1});
        await until(()=>evaluate("surveyCompass.style.transform!=='rotate(0rad)'"),3000);
      }
      await sleep(850);await settleGoogle();
      await shot('survey-'+(process.env.QUICK_GOOGLE?'sat':'orbit'));
      const frames=await evaluate(`new Promise(resolve=>{
        const times=[],start=performance.now();
        for(let i=0;i<9;i++)surveyOut.click();
        function frame(time){
          times.push(time);
          if(time-start>2100)resolve(times);else requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      })`);
      const gaps=frames.slice(1).map((t,i)=>t-frames[i]).sort((a,b)=>a-b);
      console.log('Zoom rAF intervals (ms), median and p95',...[0.5,0.95].map(q=>Math.round(gaps[Math.floor(q*gaps.length)])));
      await sleep(400);await shot('survey-region');
      await evaluate("surveyMap.click()");
      await until(()=>evaluate("mapPanel.open"),5000);
      await evaluate("destinationFilter.value='Йошкар-Ола';destinationFilter.dispatchEvent(new Event('input'));destinationSelect.value=destinationResults.firstElementChild.value;destinationSelect.dispatchEvent(new Event('change'))");
      await sleep(500);
      await evaluate("surveyHere.click()");
      await sleep(400);
      await evaluate("for(let i=0;i<5;i++)surveyIn.click()");
      await sleep(3300);await settleGoogle();await shot(process.env.QUICK_GOOGLE?'survey-google-city':'survey-city');
      const still=await player();
      assert(Math.hypot(still.x-origin.x,still.y-origin.y)<1);
      await key('KeyM');
      await until(()=>evaluate("surveyPanel.hidden"),6000);
      await key('KeyM',8);
      await until(()=>evaluate("mapPanel.open"),4000);
      await evaluate("destinationFilter.value='Йошкар-Ола';destinationFilter.dispatchEvent(new Event('input'));destinationSelect.value=destinationResults.firstElementChild.value;destinationSelect.dispatchEvent(new Event('change'));travelButton.click()");
      await until(()=>evaluate("surveyPanel.classList.contains('in-flight')&&!surveyPanel.hidden"),12000);
      await sleep(1450);await shot('survey-cloud');
      await until(()=>evaluate("surveyPanel.hidden && !mapPanel.open"),8000);
      await sleep(900);
      const landed=await player();
      assert(Math.hypot(landed.x-origin.x,landed.y-origin.y)>30000);
      await shot('survey-arrival');
      if(!process.env.QUICK_GOOGLE) {
        await key('KeyM',8);
        await until(()=>evaluate("mapPanel.open"));
        await evaluate("mapRegion.value='paris';mapRegion.dispatchEvent(new Event('change'));surveyHere.click()");
        await until(()=>evaluate("!surveyPanel.hidden && surveyName.textContent.includes('Париж')"),7000);
        await evaluate("surveyIn.click();surveyIn.click();surveyIn.click()");
        await sleep(2200);
        await shot('survey-paris');
        const beforeTravel=await player();
        assert(Math.hypot(beforeTravel.x-landed.x,beforeTravel.y-landed.y)<1);
        await evaluate('surveyTravel.click()');
        await until(()=>evaluate("surveyPanel.classList.contains('in-flight')&&!surveyPanel.hidden"),12000);
        await until(()=>evaluate("surveyPanel.hidden && !mapPanel.open"),8000);
        await until(()=>evaluate("hudRegion.textContent.includes('Париж')"),7000);
        const abroad=await player();
        const regions=require('../dist/landmark-regions.js').layout(require('../dist/volga-regions.js').extent);
        assert.equal(regions.locate(landed.x,landed.y)?.id,'volga');
        assert.equal(regions.locate(abroad.x,abroad.y)?.id,'paris');
      }
      assert.deepEqual(errors,[]);
      console.log('Survey, orbit/zoom, passive city inspection and trip OK');
      return;
    }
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
        const label=CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText=function(text,...rest){
          if(text==='Sever42' && this.canvas.id==='gameCanvas' && probe.gpu && document.getElementById('gpuWorld')?.hidden===false)
            probe.label=true;
          return label.call(this,text,...rest);
        };
        Object.defineProperty(window,'GpuWorld',{configurable:true,set(api){
          const create=api.create;
          api.create=(...args)=>{
            const gpu=create(...args), render=gpu.render;
            gpu.render=(frame,actors)=>{
              const result=render(frame,actors);
              probe.gpu=result;
              probe.gpuSurvey=frame.contact===null;
              probe.lights=frame.roadLights?.lights.map(l=>[l.owner,l.half])||[];
              probe.cars=actors.filter(a=>a.type==='car' && Math.hypot(a.x-frame.camera.x,a.y-frame.camera.y)<10).length;
              probe.handLamp=actors.some(a=>a.type==='foot' && a.flashlightOn);
              if(!probe.gpuSurvey && actors.some(a=>a.type==='car' && a.rollAngle &&
                  Math.hypot(a.x-frame.camera.x,a.y-frame.camera.y)>2))probe.rolled=true;
              return result;
            };
            return gpu;
          };
          Object.defineProperty(window,'GpuWorld',{value:api});
        }});
        Object.defineProperty(window,'NightScene',{configurable:true,set(api){
          const create=api.create;
          api.create=(...args)=>{
            const scene=create(...args),paint=scene.paint;
            return {...scene,paint(...args){
              probe.beams=args[5].map(l=>l.half);
              probe.survey=args[1].worldSpace===true;
              probe.frames++;
              return paint.apply(scene,args);
            }};
          };
          Object.defineProperty(window,'NightScene',{value:api});
        }});
        Object.defineProperty(window,'GameAudio',{configurable:true,set(api){
          const mix=api.create;
          api.create=(...args)=>{
            const audio=mix(...args), step=audio.footstep;
            audio.footstep=(...args)=>{
              probe.lastStep=args;
              probe.steps=(probe.steps||0)+1;
              step(...args);
            };
            return audio;
          };
          const pick=api.nearbyMotor;
          api.nearbyMotor=(...args)=>{
            const list=Array.from(args[2]||[]);
            const chosen=pick(args[0],args[1],list,...args.slice(3));
            probe.players=list.map(p=>[p.id,p.mode,!!p.engineOff,!!p.headlightsOff,!!p.flashlightOn]);
            const peer=list.find(p=>p.id==='${first}');
            probe.gap=peer?Math.hypot(peer.x-args[0].x,peer.y-args[0].y):0;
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
      async function inspectBeam(half) {
        await command('Input.dispatchKeyEvent',{type:'keyDown',key:'m',code:'KeyM'},sessionId);
        await command('Input.dispatchKeyEvent',{type:'keyUp',key:'m',code:'KeyM'},sessionId);
        await read('surveyIn.click();surveyIn.click();surveyIn.click()');
        await until(()=>read("probe.survey && surveyInfo.textContent.includes('Наблюдение')"),8000);
        await until(()=>read('!probe.beams.includes('+half+')'));
        await evaluate('lightToggle.click()');
        await until(()=>read('probe.survey && probe.beams.includes('+half+')'),5000);
        await evaluate('lightToggle.click()');
        await until(()=>read('probe.survey && !probe.beams.includes('+half+')'),5000);
        await read('surveyBack.click()');
        await until(()=>read('surveyPanel.hidden && !probe.survey'));
      }
      await inspectBeam(0.35);
      await evaluate('vehicleToggle.click()');
      await expect('foot',false,false,false);
      await evaluate('lightToggle.click()');
      await expect('foot',false,false,true);
      await evaluate('lightToggle.click()');
      await expect('foot',false,false,false);
      await inspectBeam(0.60);
      await evaluate("playerNickname.value='Sever42';playerNickname.dispatchEvent(new Event('change'))");
      await read("viewButton.click()");
      const peerLight=async half=>{
        try {
          await until(async()=>{
            const p=await read('probe');
            return p.gpu && (p.lights.find(l=>l[0]===first)?.[1]||0)===half;
          },16000);
        }catch(e){console.error('3D light',half,await read('probe'));throw e;}
      };
      await peerLight(0);
      await until(()=>read("probe.label && probe.cars>=2"),12000);
      const photo=async name=>fsp.writeFile('outputs/quick-3d-'+name+'.png',
        Buffer.from((await command('Page.captureScreenshot',{},sessionId)).data,'base64'));
      await evaluate("lightToggle.click()");
      await peerLight(.60);
      assert.equal(await read("probe.handLamp"),true);
      await photo('torch');
      await evaluate("lightToggle.click()");
      await peerLight(0);
      assert.equal(await read("probe.handLamp"),false);
      assert.equal(await read('probe.steps||0'),0);
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'w',code:'KeyW'});
      try { await until(()=>read('probe.steps || probe.gap>4.5'),5000); }
      finally { await command('Input.dispatchKeyEvent',{type:'keyUp',key:'w',code:'KeyW'}); }
      await until(()=>read('probe.steps>0'),4000);
      const [surface,,level,pan]=await read('probe.lastStep');
      assert(surface && level>0 && level<.25 && Math.abs(pan)<=1);
      await sleep(350);
      const stopped=await read('probe.steps');
      await sleep(350);
      assert.equal(await read('probe.steps'),stopped);
      await evaluate("vehicleToggle.click()");
      await until(async()=> (await read('probe')).players.some(p=>p[0]===first && p[1]==='car'),8000);
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'w',code:'KeyW'});
      try { await until(()=>read('probe.gap>7'),12000); }
      finally { await command('Input.dispatchKeyEvent',{type:'keyUp',key:'w',code:'KeyW'}); }
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space'});
      await evaluate("lightToggle.click()");
      await peerLight(.35);
      await until(()=>read("probe.rolled"),6000);
      await photo('headlights');
      await evaluate("lightToggle.click()");
      await peerLight(0);
      await photo('dark');
      await command('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space'});
      for(const type of ['keyDown','keyUp'])await command('Input.dispatchKeyEvent',{type,key:'m',code:'KeyM'},sessionId);
      await read("for(let i=0;i<4;i++)surveyIn.click()");
      await until(()=>read("probe.gpuSurvey && surveyInfo.textContent.includes('Наблюдение')"),10000);
      await evaluate("lightToggle.click()");
      await until(()=>read("probe.gpuSurvey && probe.lights.some(l=>l[1]===.35)"),8000);
      await evaluate("lightToggle.click()");
      await until(()=>read("probe.gpuSurvey && !probe.lights.some(l=>l[1]===.35)"),8000);
      await read('surveyBack.click()');
      await until(()=>read('surveyPanel.hidden && !probe.gpuSurvey'));
      assert.equal(await read("gpuWorld.getContext('webgl2').getError()"),0);
      console.log('3D name, parked car, torch and headlights OK');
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
            const profiles=process.env.QUICK_RELIEF?[[1,0],[1,3],[4,3],[4,0]]:[[1,null],[4,null]];
            for(const [rate,relief] of profiles){
              if(relief!==null) {
                await evaluate("heightFactor.value='"+relief+"';heightFactor.dispatchEvent(new Event('change'))");
                await sleep(300);
              }
              await command('Emulation.setCPUThrottlingRate',{rate});
              const timing=await evaluate(`new Promise(resolve=>{
                const gaps=[]; let first,last,missing=0,fastest=0,moving=0;
                function frame(t){
                  first??=t;
                  if(!googleWorld.classList.contains('is-active') && !satelliteWorld.classList.contains('is-active')) missing++;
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
              if(provider==='Google' || provider==='Yandex') assert.equal(timing.missing,0,'online map stays active throughout the drive');
              else delete timing.missing;
              console.log(provider,'gas held, CPU slowdown x'+rate,'terrain',relief,timing);
              assert(timing.moving>timing.frames*0.8,'drive must be moving during the benchmark');
            }
          }finally{await command('Emulation.setCPUThrottlingRate',{rate:1});}
        }
      } finally {
        await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        if(process.env.QUICK_TIMINGS) await evaluate('explorationToggle.click()');
      }
    }
    if(process.env.QUICK_RELIEF) {
      const google=!!process.env.QUICK_GOOGLE;
      const provider=google?'google':'yandex';
      const host=google?'googleWorld':'satelliteWorld';
      const active=host+".classList.contains('is-active')";
      await evaluate("worldDepth.value='terrain';worldDepth.dispatchEvent(new Event('change'));heightFactor.value='3';imageryMode.value='"+(google?'google':'auto')+"';imageryMode.dispatchEvent(new Event('change'))");
      try {await until(()=>evaluate(active),55000);}
      catch(e){console.log('Layer',await evaluate("worldSatelliteStatus.textContent"));throw e;}
      const setTilt=value=>evaluate("cameraTilt.value='"+value+"';cameraTilt.dispatchEvent(new Event('change'))");
      await setTilt(35);
      await sleep(2200);
      const settle=async()=>{
        await until(()=>evaluate(active+" && worldSurface.style.filter.includes('reliefProjection')"),30000);
        if(!google)await until(()=>evaluate(`(()=>{
          let ready=0,total=0;
          function count(layer){
            if(!layer.getTileStatus)return layer.each?.(count);
            const s=layer.getTileStatus();
            ready+=s.readyTileNumber;total+=s.totalTileNumber;
          }
          testYandex.layers.each(count);
          return total>0 && ready>=total*0.95 && satelliteWorld.classList.contains('is-active');
        })()`),30000);
      };
      await settle();
      console.log('Mobile field',await evaluate("[worldSurface.style.filter,reliefShift.getAttribute('scale'),worldSatelliteStatus.textContent]"));
      if(!google) console.log('Yandex coverage',await evaluate(`(async()=>{
        const m=window.testYandex;
        const reports=[];
        function layer(l){if(l.getTileStatus)reports.push([l.getTileStatus(),l.getZoomRange?.(m.getCenter())]);else l.each?.(layer);}
        m.layers.each(layer);
        return JSON.stringify([m.getZoom(),m.zoomRange.getCurrent(),await m.zoomRange.get(m.getCenter()),await Promise.all(reports.map(async([s,r])=>[s,r&&await r]))]);
      })()`));
      await shot('relief-'+provider+'-mobile');
      if(process.env.QUICK_TIMINGS){
        await drive(google?'Google':'Yandex');
        await evaluate("heightFactor.value='3';heightFactor.dispatchEvent(new Event('change'))");
      }
      await metrics(1180,720);
      await command('Emulation.setTouchEmulationEnabled',{enabled:false});
      await setTilt(0);
      await sleep(1100);
      assert.equal(await evaluate('worldSurface.style.filter'),'');
      await command('Input.dispatchMouseEvent',{type:'mousePressed',x:440,y:410,button:'right',buttons:2,clickCount:1});
      await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:440,y:225,button:'right',buttons:2});
      await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:440,y:225,button:'right',clickCount:1});
      await sleep(1200);
      assert.equal(await evaluate("cameraTilt.value"),'35');
      assert.equal(await evaluate("localStorage.getItem('hm-camera-tilt')"),'35');
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'m',code:'KeyM'});
      await command('Input.dispatchKeyEvent',{type:'keyUp',key:'m',code:'KeyM'});
      await sleep(5000);
      try {await settle();}
      catch(err) {
        console.log('Overview load failure',await evaluate("worldSatelliteStatus.textContent"));
        await shot('relief-'+provider+'-delayed');
        throw err;
      }
      console.log('Overview field',await evaluate("[surveyInfo.textContent,worldSurface.style.filter,reliefShift.getAttribute('scale'),worldSatelliteStatus.textContent]"));
      await shot('relief-'+provider);
      await evaluate("heightFactor.value='0';heightFactor.dispatchEvent(new Event('change'))");
      await until(()=>evaluate("!worldSurface.style.filter"),2400);
      await shot('relief-'+provider+'-flat');
      await evaluate("surveyMap.click()");
      await until(()=>evaluate("mapPanel.open"));
      await evaluate("for(let i=0;i<20;i++)mapZoomIn.click()");
      await until(()=>evaluate("mapZoomIn.disabled && mapPanel.open && /[12] м$/.test(overviewMapScale.textContent)"),5000);
      await until(()=>evaluate((google?'googleOverview':'satelliteOverview')+".classList.contains('is-active')"),40000);
      await sleep(1200);
      await shot('relief-'+provider+'-street');
      await evaluate("closeMapButton.click()");
      await until(()=>evaluate("!mapPanel.open && surveyPanel.hidden"));
      for(let i=0;i<18;i++)await command('Input.dispatchMouseEvent',{type:'mouseWheel',x:502,y:340,deltaX:0,deltaY:125});
      await sleep(350);
      assert(await evaluate("!mapPanel.open && surveyPanel.hidden"),'wheel at the driving limit never opens a map');
      assert.deepEqual(errors,[]);
      console.log('Satellite view and RMB tilt passed',provider);
      return;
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
          const screen=googleWorld.closest('main');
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
