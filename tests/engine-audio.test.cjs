'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {catalog,models} = require('../dist/car-models.js');
const {transmission,engineState} = require('../dist/driving-physics.js');
const dt=1/30;
test('footfalls follow visible displacement, hearing range and camera yaw, with bounded crowd cost',()=>{
  const window={};
  require('node:vm').runInNewContext(require('node:fs').readFileSync('dist/game-audio.js','utf8'),{window});
  const {begin,observe,beats}=window.GameAudio.createFootfalls();
  const listener={x:0,y:0};
  const crowd=[-4,9,2,6,25].map(x=>({x,y:0}));
  function walk(ms,distance,angle=0,gait='walk'){
    begin(listener,1,angle,ms);
    for(const p of crowd){p.y+=distance;observe(p,gait);}
  }
  walk(0,0);
  walk(100,.65);
  assert.equal(beats.length,0);
  walk(200,.65);
  assert.equal(beats.length,2);
  assert.equal(beats[0].x,2);assert.equal(beats[1].x,-4);
  assert(beats[0].level>beats[1].level && beats[0].pan>0 && beats[1].pan<0);
  walk(300,0);assert.equal(beats.length,0);
  walk(400,-.65,Math.PI);walk(500,-.65,Math.PI);
  assert(beats[0].pan<0 && beats[1].pan>0);
  walk(600,.65,0,'crouch');
  assert.equal(beats.length,1);assert(beats[0].level<.1);
  walk(700,7);assert.equal(beats.length,0);
  walk(1300,-1.3);assert.equal(beats.length,0);
  begin(listener,1,0,1400);
  walk(1500,-1.27);assert.equal(beats.length,0);
});

test('all production cars use transmission RPM, including R and neutral',()=>{
  for(const id of catalog){
    const model=models[id];
    const frame=(manual,pedal=0,speed=10)=>engineState({},model,{manual,pedal,speed},dt);
    assert.equal(frame(2).rpm,transmission(model,2,10).rpm,id);
    assert(frame(2).rpm>frame(4).rpm,id);
    assert.equal(frame(0).rpm,850);
    assert(frame(0,1,0).rpm>5000);
    assert(frame(-1,1,-3).load>0);
    assert.equal(frame(2,-1).load,0);
    assert.equal(frame(2,0.5).gear,2);
  }
});

test('load responds to terrain and throttle at constant road speed',()=>{
  const read=(pedal,slope,boost=false)=>engineState({},models.vaz2107,{speed:12,manual:2,pedal,slope,boost},dt);
  assert(read(1,0.1).load>read(1,-0.1).load);
  assert(read(1,0,true).load>read(1,0).load);
  assert.equal(read(0,0.1).load,0);
  assert.equal(read(1,0).rpm,read(0,0).rpm);
});

test('upshift interrupts torque and drops RPM without hunting',()=>{
  for(const id of catalog){
    const model=models[id], state={};
    const update=(speed,pedal)=>engineState(state,model,{speed,pedal},dt);
    const threshold=transmission(model,1,0).limit*5700/6400;
    update(threshold-0.1,1);
    const before=state.rpm;
    update(threshold+0.1,1);
    assert.equal(state.gear,2,id);
    assert(state.cut>0 && state.load<0.4 && state.rpm<before,id);
    for(let i=0;i<60;i++)assert.equal(update(threshold,1).gear,2,id);
    assert(state.load>0.6 && !state.cut);
    assert.equal(update(-2,-1).gear,-1);
  }
});

test('nearby motor follows the audible driver, never a passenger, a parked car or our own seat',()=>{
  const window={};
  require('node:vm').runInNewContext(require('node:fs').readFileSync('dist/game-audio.js','utf8'),{window});
  const listener={x:0,y:0};
  const npc={id:'a',npcDriver:'agent',type:'van',speed:9,x:-8,y:0};
  const player={id:'b',vehicleId:'p',mode:'car',speed:9,x:25,y:0,drawPose:{x:7,y:0}};
  const pick=(players,fleet,old,seat)=>window.GameAudio.nearbyMotor(listener,1,players,fleet,old,seat);
  const driver={...player,speed:undefined};
  const vehicles=new Map([['p',{driver:'b',speed:14}]]);
  const passing=()=>window.GameAudio.nearbyMotor(listener,1,[driver],[],null,null,null,vehicles);
  assert.equal(passing().speed,14);
  vehicles.get('p').engineOff=true;
  assert.equal(passing().engineOff,true);
  vehicles.get('p').speed=0;
  assert.equal(passing(),undefined);
  vehicles.get('p').driver='another';
  assert.equal(passing().speed,0);
  assert.equal(pick([player],[npc]).id,'b');
  assert.equal(pick([player],[npc],'a').id,'a');
  assert(pick([player],[npc],null,'p').pan<0);
  assert(pick([player],[npc],null,'a').pan>0);
  assert.equal(pick([{...player,mode:'passenger'}],[{...npc,npcDriver:null}]),undefined);
  assert.equal(pick([],[{...npc,engineOff:true,speed:0},{...npc,altitude:60},{...npc,type:'bicycle'}]),undefined);
  const local={segment:{},speed:11,x:6,y:0};
  assert.equal(pick([],[local]).id,local);
});

test('one passing transmission follows the same car on foot and in a cabin, resets after cuts and source changes',()=>{
  const states=[];
  const window={DriveCars:{models},DrivePhysics:{engineState(...args){
    const state=engineState(...args);
    states.push({...state});
    return state;
  }}};
  require('node:vm').runInNewContext(require('node:fs').readFileSync('dist/game-audio.js','utf8'),{window});
  const param=()=>({setTargetAtTime(value){assert(Number.isFinite(value));}});
  const node=()=>({gain:param(),frequency:param(),Q:{},connect(next){return next;},start(){}});
  let filters=0;
  const mix=window.GameAudio.create({currentTime:0,sampleRate:8000,createGain:node,createOscillator:node,
    createBufferSource:node,createBiquadFilter(){filters++;return node();},
    createBuffer:(_,length)=>({getChannelData:()=>new Float32Array(length)})});
  const car={id:'driver',vehicleId:'one',mode:'car',model:'vaz2107',x:3,y:0,speed:12,gear:2};
  function update(type='car',elapsed=dt){
    const remote=window.GameAudio.nearbyMotor({x:0,y:0},1,[car]);
    mix.update({dt:elapsed,volume:1,speed:0,footSpeed:0,windSpeed:0,windLevel:0,surface:'pavement',
      type,model:car.model,engineOff:true,remote});
    return states.at(-1);
  }
  const second=update();
  assert.equal(second.rpm,transmission(models.vaz2107,2,12).rpm);
  car.gear=4;
  const fourth=update(null);
  assert(fourth.cut>0 && fourth.rpm<second.rpm);
  const count=filters;
  for(let i=0;i<60;i++)update();
  assert.equal(states.length,62);
  assert.equal(filters,count);
  car.engineOff=true;
  update(null);update();
  assert.equal(states.length,62);
  car.engineOff=false;
  car.gear=null;
  car.speed=0;
  assert.equal(update().rpm,850);
  assert.equal(states.at(-1).load,0);
  car.speed=-2;
  assert.equal(update().gear,-1);
  car.speed=3;
  car.vehicleId='another';
  const fresh=update();
  assert.equal(fresh.gear,1);
  assert.equal(fresh.cut,0);
  assert.equal(fresh.acceleration,0);
  for(let i=0;i<15;i++){if(i%3===0)car.speed+=.3;update();}
  assert(states.at(-1).load>fresh.load);
  assert.equal(update('car',.8).acceleration,0);
  car.speed=2;
  car.reverse=true;
  assert.equal(update().gear,-1);
});
