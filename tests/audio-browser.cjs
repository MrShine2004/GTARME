'use strict';
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fsp = require('node:fs/promises');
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
  const profile = await fsp.mkdtemp(resolve('outputs/audio-chrome-'));
  const server = spawn(process.execPath, ['serve-lan.cjs', '127.0.0.1', '0'], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', MAP_PROFILE: 'standard', GOOGLE_MAPS_BROWSER_KEY: '',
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
    const command = (method, params = {}) => new Promise((ok, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { pending.delete(id); reject(Error(method)); }, 20000);
      pending.set(id, (packet) => { clearTimeout(timer); pending.delete(id); packet.error ? reject(Error(packet.error.message)) : ok(packet.result); });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => {
      const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    await command('Runtime.enable');
    await command('Page.enable');
    await until(async()=>{ const r=await fetch(url+'multiplayer');await r.body.cancel();return r.ok; });
    await command('Page.navigate',{url:url+'audio-credits.html'});
    await until(()=>evaluate("document.querySelector('audio')!==null"));
    for (const script of ['car-models.js','driving-physics.js','game-audio.js']) {
      await evaluate(`new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='${script}';s.onload=()=>resolve(true);s.onerror=reject;document.head.append(s)})`);
    }
    const result=await evaluate(`(async()=>{
      const expected=document.querySelectorAll('option').length;
      const ctx=new OfflineAudioContext(2,48000*2,48000);
      const old=window.fetch, loaded=[], started=[];
      window.fetch=async (url,...args)=>{
        const r=await old(url,...args);
        if(String(url).includes('sfx-'))loaded.push([url,r.status,r.headers.get('content-type')]);
        return r;
      };
      const decoded=[];
      const decode=ctx.decodeAudioData.bind(ctx);
      ctx.decodeAudioData=async bytes=>{
        const buffer=await decode(bytes);
        decoded.push(buffer);
        return buffer;
      };
      const orig=ctx.createBufferSource.bind(ctx);
      ctx.createBufferSource=()=>{
        const s=orig(), start=s.start.bind(s);
        s.start=(...args)=>{started.push([s.buffer.duration,s.loop,s.playbackRate.value,decoded.includes(s.buffer)]);start(...args)};
        return s;
      };
      const mix=GameAudio.create(ctx);
      const update=(fields={})=>mix.update({dt:0.1,volume:1,speed:0,footSpeed:0,windSpeed:0,windLevel:0,surface:'snow',...fields});
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      update({volume:0});
      const muted=loaded.length;
      for(const surface of ['grass','snow','pavement','wet','slush','gravel','floor'])update({surface});
      update({type:'car',windSpeed:9,windLevel:1,rain:1,rainLevel:1});
      update({type:'bicycle',speed:6});
      const fleet=['car','van','tractor','snowcat','snowmobile','scooter','motorcycle','plane','helicopter','motorboat','jetski','kayak','skis'];
      for (const type of fleet) update({type,speed:8,surface:'pavement'});
      const carFrame = model => ({type:'car',model,speed:14,engineState:{rpm:3500,load:0.85}});
      for(const model of DriveCars.catalog)update(carFrame(model));
      for(let i=0;i<80&&decoded.length<expected;i++)await wait(100);
      await wait(350);
      update({remote:{model:'vaz2107',type:'car',speed:14,level:0.2,pan:0.8}});
      const before=started.length;
      for(const surface of ['grass','snow','pavement','wet','slush','gravel','floor'])update({surface,footSpeed:15});
      for(const kind of ['inventory','backpack','kits','food','optics'])mix.play(kind);
      const events=started.slice(before);
      const paused=ctx.suspend(0.9);
      const rendered=ctx.startRendering();
      await paused;
      await wait(50);
      const effectsStart=started.length;
      for(const kind of ['zombie-growl','zombie-swipe','zombie-hit','flashlight','bump','repair','water','fuel','hammer','boards','shutter','reload'])mix.play(kind);
      const actions=started.slice(effectsStart);
      const b=started.length;
      for(let i=0;i<30;i++)update({type:'car',speed:i,windSpeed:9,windLevel:1,rain:1,rainLevel:1});
      update({type:'mountainbike',speed:6});
      const loops=started.slice(b);
      const checkpoints=[];
      for (const type of fleet) {
        update({type,speed:0,engineOff:true});
        const start=started.length;
        update({type,speed:8,surface:'pavement'});
        update({type,speed:12,surface:'pavement'});
        checkpoints.push([type,started.length-start]);
      }
      // A shift is a one-shot too. Release the 12 action voices before checking it.
      const shifted=ctx.suspend(1.9);
      await ctx.resume();
      await shifted;
      await wait(50);
      const carChecks=[];
      for(const model of DriveCars.catalog){
        update({type:'car',engineOff:true});
        const start=started.length;
        update(carFrame(model));
        for(let i=0;i<30;i++){
          update({...carFrame(model),engineState:{rpm:i<15?3500:2100,load:i%2?0:0.85,cut:carChecks.length===0 && (i===15 || i===16) ? 0.12 : 0}});
        }
        carChecks.push([model,started.slice(start)]);
      }
      // Same road speed, different gear. The passing engine and road loop
      // are independent of the listener's parked, switched-off car.
      const exteriorChecks=[];
      for (const gear of [2,4]) {
        const seat={type:'car',model:'vaz2107',engineOff:true};
        update(seat);
        const start=started.length;
        const remote={id:'pass',model:seat.model,type:'car',speed:12,gear,level:.3,pan:0,distanceM:3};
        for(let i=0;i<60;i++)update({...seat,remote});
        exteriorChecks.push(started.slice(start));
      }
      await ctx.resume();
      const mixed=await rendered;
      const peak=mixed.getChannelData(0).reduce((max,x)=>Math.max(max,Math.abs(x)),0);
      const shot=async level=>{
        const c=new OfflineAudioContext(2,48000,48000), m=GameAudio.create(c);
        m.update({dt:0.1,volume:1,speed:0,footSpeed:0,windSpeed:0,windLevel:0,shotLevel:level,surface:'wet'});
        await wait(450);
        m.play('pistol',1,-0.75);
        const r=await c.startRendering();
        return [0,1].map(i=>Math.sqrt(r.getChannelData(i).reduce((a,x)=>a+x*x,0)/r.length));
      };
      async function drive() {
        const c=new OfflineAudioContext(2,48000*6,48000), m=GameAudio.create(c), engineState={};
        const model='vaz2107';
        const frame=speed=>m.update({dt:0.1,volume:0.85,speed,footSpeed:0,windSpeed:4,windLevel:0.7,
          surface:'pavement',type:'car',model,engineState:DrivePhysics.engineState(engineState,DriveCars.models[model],
          {speed,pedal:speed>0?0.86:0},0.1)});
        frame(0); frame(9); await wait(600); frame(0);
        const stops=Array.from({length:59},(_,i)=>c.suspend((i+1)/10));
        const render=c.startRendering();
        for(let i=0;i<stops.length;i++) {
          await stops[i];
          frame(Math.max(0,i-8)*0.4);
          await c.resume();
        }
        const buffer=await render;
        const data=buffer.getChannelData(0);
        const rms=Array.from({length:6},(_,i)=>Math.sqrt(data.subarray(i*48000,i*48000+48000)
          .reduce((a,v)=>a+v*v,0)/48000));
        return {rms,peak:data.reduce((a,v)=>Math.max(a,Math.abs(v)),0)};
      }
      async function pass(cabin,engineOff=false) {
        const c=new OfflineAudioContext(2,48000*3,48000), m=GameAudio.create(c);
        const car={engineOff,id:'npc',npcDriver:'driver',model:'vaz2107',type:'car',speed:14,y:3};
        const update=i=>{
          car.x=(i-15)*1.4;
          const remote=GameAudio.nearbyMotor({x:0,y:0},1,null,[car],car.id);
          m.update({dt:0.1,volume:1,speed:0,footSpeed:0,windSpeed:0,windLevel:0,surface:'wet',
            type:cabin?'car':null,engineOff:cabin,model:car.model,remote});
        };
        update(0);
        await wait(650);
        update(0);
        const stops=Array.from({length:29},(_,i)=>c.suspend((i+1)/10));
        const render=c.startRendering();
        for(let i=0;i<stops.length;i++) {
          await stops[i];
          update(i+1);
          await c.resume();
        }
        const buffer=await render;
        return [0,1].map(channel=>{
          const data=buffer.getChannelData(channel);
          const power=(start,end)=>{
            const span=data.subarray(start*48000,end*48000);
            return Math.sqrt(span.reduce((sum,v)=>sum+v*v,0)/span.length);
          };
          return [power(0.65,1.3),power(1.95,2.6),power(0,3),data.reduce((max,v)=>Math.max(max,Math.abs(v)),0)];
        });
      }
      const urls=new Set(loaded.map(x=>x[0]));
      const missing=Array.from(document.querySelectorAll('option'),o=>'sfx-'+o.value+'.mp3').filter(url=>!urls.has(url));
      const total=loaded.length, bad=loaded.filter(x=>x[1]!==200||x[2]!=='audio/mpeg');
      return {carChecks,exteriorChecks,peak,actions,seconds:decoded.reduce((sum,b)=>sum+b.duration,0),expected,checkpoints,missing,muted,total,bad,events,loops,left:await shot(1),off:await shot(0),drive:await drive(),street:await pass(false),cabin:await pass(true),coast:await pass(false,true)};
    })()`);
    const steps=await evaluate(`(async()=>{
      const c=new OfflineAudioContext(2,48000*2,48000), m=GameAudio.create(c);
      const update=()=>m.update({dt:.05,volume:1,speed:0,footSpeed:0,windSpeed:0,windLevel:0,surface:'snow'});
      const start=c.createBufferSource.bind(c);
      let heard=0;
      c.createBufferSource=()=>{
        const node=start(),run=node.start.bind(node);
        node.start=(...args)=>{if(!node.loop && decoded.has(node.buffer))heard++;run(...args)};
        return node;
      };
      const decode=c.decodeAudioData.bind(c),decoded=new Set();
      c.decodeAudioData=async bytes=>{const b=await decode(bytes);decoded.add(b);return b;};
      update();
      for(let i=0;i<60 && decoded.size<5;i++)await new Promise(r=>setTimeout(r,60));
      const left=c.suspend(.18),right=c.suspend(1.13),out=c.startRendering();
      await left;m.footstep('snow',false,.65,-.87);await c.resume();
      await right;m.footstep('snow',true,.65,.87);await c.resume();
      const audio=await out;
      return {heard,energy:[0,1].map(i=>{
        const samples=audio.getChannelData(i);
        return [0,48000].map(a=>samples.subarray(a,a+48000).reduce((sum,v)=>sum+v*v,0));
      })};
    })()`);
    assert.equal(steps.heard,2);
    assert(steps.energy[0][0]>steps.energy[1][0]*3 && steps.energy[0][1]*3<steps.energy[1][1]);
    console.log('Recorded footsteps, left/right energy',steps.energy);
    // Render through the actual master filter, panner and waveshaper.
    // Keep this deterministic with respect to network and decoding times.
    const extra=await evaluate(`(async()=>{
      async function render(settings,signal=false){
        const c=new OfflineAudioContext(2,48000*2,48000);
        c.decodeAudioData=undefined;
        const gain=c.createGain.bind(c);
        let master;
        c.createGain=()=>{const node=gain();master??=node;return node};
        const mix=GameAudio.create(c);
        mix.update({dt:.1,volume:1,speed:0,footSpeed:0,windSpeed:0,windLevel:0,surface:'pavement',...settings});
        if(signal){
          const test=c.createConstantSource();
          test.offset.value=.02;
          test.offset.setValueAtTime(.9,1);
          test.connect(master);test.start();
        }
        const buffer=await c.startRendering();
        return [0,1].map(i=>{
          const data=buffer.getChannelData(i);
          const rms=(a,b)=>Math.sqrt(data.subarray(a,b).reduce((s,v)=>s+v*v,0)/(b-a));
          return [rms(35000,45000),rms(70000,90000),data.reduce((max,v)=>Math.max(max,Math.abs(v)),0)];
        });
      }
      const shore={scene:{shore:1,leaves:0,pan:.85},natureLevel:1};
      const vehicle={type:'car',speed:14,lateralSpeed:4};
      return {shore:await render(shore),muted:await render({...shore,natureLevel:0}),
        inside:await render({...shore,indoor:true}),vehicle:await render(vehicle),
        quiet:await render({...vehicle,vehicleLevel:0}),soft:await render({},true),dry:await render({softPeaks:false},true)};
    })()`);
    assert(extra.shore[1][1]>2*extra.shore[0][1] && extra.shore[1][1]>0);
    for(const silent of [extra.muted,extra.inside,extra.quiet])assert(silent.every(ch=>ch[2]===0));
    assert(extra.vehicle[0][1]>0);
    assert(Math.abs(extra.soft[0][0]-extra.dry[0][0])<.00001);
    assert(extra.dry[0][2]>.6 && extra.soft[0][2]<=.171 && extra.soft[0][1]>.16);
    console.log('Offline mix, quiet RMS and peaks with/without softening',extra.soft[0],extra.dry[0]);
    console.log('Drive through gears',result.drive);
    assert(result.drive.peak<1 && result.drive.rms.every(x=>x>0));
    console.log('Passing NPC, RMS before/after/total and peak',result.street,result.cabin,result.coast);
    for(const [left,right] of [result.street,result.cabin,result.coast]){
      assert(left[0]>2*right[0] && right[1]>2*left[1], 'pan travels across the listener');
      assert(left[3]<1 && right[3]<1 && left[2]>0 && right[2]>0, 'audible without clipping');
    }
    assert(result.coast[0][2]<result.street[0][2],'a coasting vehicle retains road hiss without its engine');
    assert(result.cabin[0][2]<result.street[0][2],'closed cabin attenuates passing traffic');
    const [second,fourth]=result.exteriorChecks;
    for (const pair of [second,fourth]) {
      assert.equal(pair.length,2,'one engine and one road loop across 60 updates');
      assert(pair.every(entry=>entry[1] && entry[3]));
    }
    assert(second[0][2]>fourth[0][2],'gear affects the passing motor inside a vehicle');
    assert.equal(second[1][2],fourth[1][2],'gear does not retune the tyres');
    assert.deepEqual(result.missing,[]);
    assert.deepEqual(errors,[]);
    assert(result.peak>0 && result.peak<1);
    assert.equal(result.actions.length,12);
    assert([...result.events,...result.actions,...result.loops].every(entry=>entry[3]));
    assert.equal(result.carChecks.length,20);
    for(const [model,layers] of result.carChecks){
      assert.equal(layers.filter(entry=>entry[1]).length,2,model);
      assert.equal(layers.filter(entry=>!entry[1]).length,model===result.carChecks[0][0]?1:0,model+' shift click');
      assert(layers.every(entry=>entry[3]),model);
    }
    assert(result.seconds<120,'decoded audio stays under 120 mono seconds');
    assert(result.events.every(([length,loop])=>!loop && length<1));
    assert(result.loops.every(([,loop])=>loop));
    for (const [type,count] of result.checkpoints) {
      assert.equal(count,['car','van','tractor','snowcat','snowmobile','scooter','motorcycle'].includes(type)?2:1,type);
    }
    assert.equal(result.total,result.expected);assert.equal(result.bad.length,0);assert.equal(result.muted,0);
    assert.equal(result.events.length,12);assert.equal(result.loops.length,4);assert(result.left[0]>result.left[1]);assert.deepEqual(result.off,[0,0]);
    console.log('Chrome audio OK', result.total, 'clips, seconds',result.seconds,'stereo RMS', result.left);
  } finally {
    ws?.close();
    chrome.kill();
    server.kill();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
