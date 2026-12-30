'use strict';
// Compare the previous growable JS array + staging copy with direct writes.
// Isolate CPU preparation. This does not measure WebGL or the display rate.
const {Mesh,ActorVertices,stride}=require('../dist/gpu-geometry.js');
const people=Array.from({length:16},(_,i)=>({x:i*2,y:-i,angle:.6*i,type:'foot',
  role:i%4?'civilian':'police',look:i,held:i%5?'':'pistol',stride:Math.sin(i)*.27}));
const cars=Array.from({length:8},(_,i)=>({x:4*i,y:-i-3,angle:i*.1,type:'car',lights:true}));
const actors=[...people,...cars],terrain=(x,y)=>.012*x-.04*y;
const live=new Mesh(0,0);
live.data=new ActorVertices();
let stage=new Float32Array(0);
function draw(direct){
  const mesh=direct?live:new Mesh(0,0);
  mesh.data.length=0;
  for(const a of actors)mesh.actor(a,terrain,false,a.x*a.x+a.y*a.y>16**2);
  if(!direct){
    if(mesh.data.length>stage.length)stage=new Float32Array(mesh.data.length);
    stage.set(mesh.data);
  }
  return mesh.data.length;
}
const timings=[[],[]];
for(let frame=0;frame<140;frame++){
  for(const car of cars)car.rollAngle=frame*.037;
  for(const variant of [frame%2,1-frame%2]){
    const start=performance.now();
    draw(variant);
    if(frame>=40)timings[variant].push(performance.now()-start);
  }
}
console.log('Triangles',live.data.length/(stride*3),'bytes per upload',live.data.length*4);
for(const [i,t] of timings.entries()){
  t.sort((a,b)=>a-b);
  console.log(i?'Direct':'Array + copy','median',t[49].toFixed(2),'ms, p95',t[94].toFixed(2),'ms');
}
