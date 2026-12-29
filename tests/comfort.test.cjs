'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {Mesh,stride}=require('../dist/gpu-geometry.js');
const {followYaw,wrap}=require('../dist/survey-camera.js');
const {frame}=require('../dist/perspective.js');
const window={};
vm.runInNewContext(fs.readFileSync(require.resolve('../dist/game-audio.js'),'utf8'),{window});
const {nearbyMotor,surroundings,screenPan,smoothLoop,peakCurve}=window.GameAudio;
const close=(a,b,tol=1e-6)=>assert(Math.abs(a-b)<tol,`${a} vs ${b}`);

test('camera right controls stereo without affecting distance, audibility or source selection',()=>{
  const listener={x:2,y:3};
  const fleet=[{x:2,y:8,speed:5,id:'van',npcDriver:'npc',type:'van'}];
  const hear=yaw=>nearbyMotor(listener,2,null,fleet,null,null,null,null,yaw);
  const a=hear(0),b=hear(Math.PI/2),c=hear(-Math.PI/2);
  assert.equal(a.id,b.id);assert.equal(c.id,b.id);
  assert.equal(a.distanceM,10);assert.equal(c.level,b.level);
  close(a.pan,0);close(b.pan,-.91);close(c.pan,.91);
  close(screenPan(1,0,Math.PI),-1/3);
  close(screenPan(0,0),0);
  fleet[0].y=30;
  assert.equal(hear(-Math.PI/2),undefined);
});

test('nearby shore has a direction and fades with distance, forest excludes open water',()=>{
  const at=x=>surroundings(x,0,2,(u,v)=>u>1,()=>true);
  const edge=at(0),inland=at(-10),forest=at(-30),water=at(30);
  assert(edge.shore>inland.shore && inland.shore>0);
  assert(edge.dx>0);close(edge.dy,0);
  close(forest.shore,0);close(forest.leaves,1);
  close(water.leaves,0);close(water.shore,1);close(water.dx,0);
});

test('loop seam continues from the head on both channels and preserves the attack',()=>{
  const channels=[1,-1].map(sign=>Float32Array.from({length:100},(_,i)=>sign*(.01*i-.5)));
  const before=channels.map(data=>data.slice());
  const start=smoothLoop({numberOfChannels:2,length:100,sampleRate:100,getChannelData:i=>channels[i]},.18);
  close(start,.18);
  for(const [i,data] of channels.entries()){
    assert.deepEqual(data.slice(0,83),before[i].slice(0,83));
    close(data.at(-1),data[start*100-1]);
    close(Math.abs(data.at(-1)-data[start*100]),.01);
  }
  assert.equal(smoothLoop({length:4,sampleRate:10},1),0);
});

test('soft peak curve stays symmetric, monotone and linear near silence',()=>{
  const curve=peakCurve(),mid=(curve.length-1)/2;
  for(let i=0;i<curve.length;i++){
    close(curve[i],-curve[2*mid-i]);
    if(i>0)assert(curve[i]>=curve[i-1]);
    if(Math.abs(i-mid)/mid<=.065)close(curve[i],(i-mid)/mid);
  }
  close(curve.at(-1),.17);
});

test('auto-follow is bounded through a U-turn or a stalled frame',()=>{
  for(const calm of [true,false]){
    let angle=0;
    for(const dt of [0,2,...Array(420).fill(1/60)]){
      const next=followYaw(angle,Math.PI/2,dt,calm);
      assert(Math.abs(wrap(next-angle))<=(calm?70:120)*Math.PI/180*Math.min(.1,dt)+1e-8);
      angle=next;
    }
    close(Math.abs(angle),Math.PI);
  }
});

test('leaving a wall cannot jump to full distance, a new obstruction takes priority',()=>{
  const p={x:0,y:0,yaw:0,tilt:78,zoom:50,lift:1};
  const at=(previous,limit=100,dt=.016,calm=false,previousTarget)=>frame(p,900,600,()=>0,
    {previous,previousTarget,limit:()=>limit,dt,calm});
  let cam=at(10,.35);
  close(cam.length,.35);
  assert(at(.35,100,2).length<=.35*1.35);
  assert(at(.35,100,.016,true).length<at(.35).length);
  for(let i=0;i<180;i++){
    const next=at(cam.length);
    assert(next.length>=cam.length && next.length<=cam.length*1.35);
    cam=next;
  }
  close(cam.length,cam.targetLength);
  p.zoom/=2;
  close(at(cam.length,100,.016,false,cam.targetLength).length,cam.length*2);
  close(at(cam.length,.53).length,.53);
});

test('street lights separate solid geometry from the six vertices of a glow',()=>{
  const m=new Mesh(100000,100000);
  m.lamp(100011,100002,12);
  const n=m.data.length;
  assert(n>0 && n%(3*stride)===0);
  const simple=new Mesh(m.x,m.y);
  simple.lamp(100011,100002,12,true);
  assert.equal(simple.data.length,n/2);
  assert.deepEqual(simple.emitters,m.emitters);
  m.appendHalos();
  assert(m.data.every(Number.isFinite));
  assert.equal(m.data.length-n,6*stride);
  for(let i=0;i<m.data.length;i+=stride){
    assert.equal(m.data[i+9]===6,i>=n);
    if(i>=n)assert.deepEqual(m.data.slice(i,i+3),[11,2,18.66]);
  }
});
