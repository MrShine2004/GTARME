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

test('tyre feedback follows wheel slip and surface without squeal at parking speed',()=>{
  const sound=window.GameAudio.tyreSound;
  assert.equal(sound(1,3,'pavement').gain,0);
  assert.equal(sound(20,0,'pavement').gain,0);
  const loaded=sound(20,1,'pavement'),sliding=sound(20,3,'pavement');
  assert(loaded.gain>0 && loaded.gain<sliding.gain && sliding.gain<.06);
  assert(sound(20,3,'snow').hz<sliding.hz);
  assert.equal(sliding.spray,0);
  assert.equal(sound(0,0,'wet').spray,0);
  assert(sound(20,0,'wet').spray>sound(20,0,'slush').spray);
});

test('front steering and wheel rotation affect near geometry, distant cars stay cheap',()=>{
  function vertices(fields,far=false){
    const mesh=new Mesh(0,0);
    mesh.actor({type:'car',x:0,y:0,...fields},()=>0,far);
    assert(mesh.data.every(Number.isFinite));
    return mesh.data;
  }
  const straight=vertices({});
  assert.notDeepEqual(vertices({steering:.4}),straight);
  assert.notDeepEqual(vertices({rollAngle:.25}),straight);
  assert.deepEqual(vertices({steering:.4,rollAngle:1},true),vertices({},true));
  assert.notDeepEqual(vertices({type:'foot',stride:.2}),vertices({type:'foot',stride:-.2}));
});

test('centre stripes follow the terrain, keep phase and belong to just one tile',()=>{
  const road={paving:'asphalt',width:7};
  const segment={road,x:0,y:8,dx:32,dy:0,length:32,startAt:0};
  const sample=(x,segments)=>{
    const mesh=new Mesh(x,0);
    mesh.ground(16,3,(x,y)=>.08*x-.05*y);
    const start=mesh.data.length;
    mesh.roadMarkings(segments);
    assert.equal(mesh.data.length/stride,mesh.shadowStart);
    const stripes=[];
    for(let i=start;i<mesh.data.length;i+=stride){
      const X=mesh.data[i]+x,Y=mesh.data[i+1];
      assert.equal(mesh.data[i+9],11);
      assert(Math.abs(mesh.data[i+2]-(X*.08-Y*.05)-.024)<1e-6);
      if((i-start)%(stride*6)===0)stripes.push(X);
    }
    return stripes;
  };
  const sections=[{...segment,dx:10,length:10},{...segment,x:10,dx:22,length:22,startAt:10}];
  for(const parts of [[segment],sections]){
    assert.deepEqual([...sample(0,parts),...sample(16,parts)],[0,6,12,18,24,30]);
  }
  const residential={...road,width:6,kind:'residential'};
  assert.deepEqual(sample(0,[{...segment,road:residential}]),[0,6,12]);
  for(const oneway of [true,1,'yes',-1,'-1'])
    assert.deepEqual(sample(0,[{...segment,road:{...road,oneway}}]),[]);
  for(const fields of [{width:5.5},{kind:'service'}])
    assert.deepEqual(sample(0,[{...segment,road:{...residential,...fields}}]),[]);
  assert.deepEqual(sample(0,[{...segment,road:{...road,paving:'dirt'}}]),[]);
});

test('engine tone opens under load and has no pitch jump at idle or during shifts',()=>{
  const tone=window.GameAudio.engineTone;
  const idle=tone(0,0,false);
  assert(tone(.001,0,false).rate-idle.rate<.01);
  const loaded=tone(.6,1,false),coast=tone(.6,0,false);
  assert(loaded.cutoff>coast.cutoff && coast.cutoff>idle.cutoff);
  assert.equal(loaded.rate,coast.rate);
  assert.equal(tone(.6,1,true).cutoff,coast.cutoff);
  assert(tone(1,1,false).rate<2.3);
});
