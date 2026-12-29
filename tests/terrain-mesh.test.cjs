'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('terrain preserves projected pointer positions, borders and flat fallback', () => {
  let offsets;
  const gl = new Proxy({
    getProgramParameter:()=>true,
    isContextLost:()=>false,
    bufferData:(_,data)=>{if(data instanceof Float32Array) offsets=data;},
  },{get:(obj,key)=>obj[key] || (()=>{})});
  const output = {getContext:()=>gl,addEventListener(){},setAttribute(){}};
  const window={};
  vm.runInNewContext(fs.readFileSync('dist/terrain-mesh.js','utf8'),
    {window,document:{createElement:()=>output},Float32Array});
  const canvas={style:{},width:1024,height:768,after(){}};
  const scene={left:0,right:320,top:0,bottom:240};
  const camera={x:160,y:120};
  const mesh=window.TerrainMesh.create(canvas,(x,y)=>x*0.12+Math.sin(y/17)*30,1);
  mesh.render(true,scene,camera);
  assert.equal(output.hidden,false);
  const cols=32,rows=24;
  for(let col=0;col<cols;col++) for(let row=0;row<rows;row++){
    const n=row*(cols+1)+col;
    for(const [u,v] of [[0,0],[0.2,0.3],[0.8,0.65],[1,1]]){
      const offset=u+v<=1?offsets[n]*(1-u-v)+offsets[n+1]*u+offsets[n+cols+1]*v:
        offsets[n+cols+2]*(u+v-1)+offsets[n+1]*(1-v)+offsets[n+cols+1]*(1-u);
      const y=(row+v)/rows;
      assert(Math.abs(mesh.unproject((col+u)/cols,y-offset)-y)<1e-6);
    }
  }
  mesh.render(false,scene,camera);
  assert.equal(output.hidden,true);
  assert.equal(canvas.style.opacity,'');
  assert.equal(mesh.unproject(0.5,0.3),0.3);
});

test('level cars stay centred and upright in a nadir view, incline follows the ground', () => {
  const window={};
  vm.runInNewContext(fs.readFileSync('dist/world-volume.js','utf8'),{window});
  const { cameraProjection, projection } = window.WorldVolume;
  for(const angle of [0,Math.PI/2,Math.PI,0.46]) {
    const top=cameraProjection(0,0.14);
    assert.equal(top.lift,0);
    assert.equal(top.scaleY,1);
    const level=projection(angle,0,0,top.lift);
    assert.deepEqual(level(1,0,0),level(1,0,1.5));
    const uphill=projection(angle,Math.atan(0.13),0,top.lift);
    const downhill=projection(angle,-Math.atan(0.13),0,top.lift);
    const [ux,uy]=uphill(0,0,1.5), [dx,dy]=downhill(0,0,1.5);
    assert(ux*Math.cos(angle)+uy*Math.sin(angle)<0);
    assert(Math.abs(ux+dx)+Math.abs(uy+dy)<1e-8);
    const bank=projection(angle,0,Math.atan(0.1),top.lift)(0,0,1);
    assert(bank[0]*Math.sin(angle)-bank[1]*Math.cos(angle)>0);
  }
  for(const slope of [-0.12,0,0.12]){
    const {scaleY,lift}=cameraProjection(35,slope);
    assert(Math.abs(scaleY*lift-Math.sin(35*Math.PI/180))<1e-8);
    assert(scaleY>0 && scaleY<1);
  }
});

test('wheel heights drive pitch and bank symmetrically, DEM seams fall back to the road grade',()=>{
  const window={};
  vm.runInNewContext(fs.readFileSync('dist/world-volume.js','utf8'),{window});
  const {wheelTilt} = window.WorldVolume;
  const model = {wheelbaseM:2.5,trackM:1.6};
  const read = (fn,angle=0)=>wheelTilt(fn,10,20,angle,model,0.5,{pitch:0,roll:0});
  const road=(x,y)=>100+(x-10)*0.05-(y-20)*0.03;
  const east=read(road),north=read(road,-Math.PI/2);
  assert(Math.abs(Math.tan(east.pitch)-0.1)<1e-9);
  assert(Math.abs(Math.tan(east.roll)+0.06)<1e-9);
  assert(Math.abs(north.pitch+east.roll)<1e-9);
  assert(Math.abs(north.roll-east.pitch)<1e-9);
  for(const fn of [()=>null,()=>6,x=>x>10?120:2]) {
    const {pitch,roll}=read(fn);
    assert.equal(pitch,0);
    assert.equal(roll,0);
  }
});

test('online terrain projects independent elevations with matching inverse input and a bounded mobile field',()=>{
  const window={CSS:{supports:()=>true}};
  const stage={style:{}};
  let fields=0, samples=0, errors;
  const field={addEventListener(type,fn){errors=fn;},setAttribute(){fields++;}};
  const shift={setAttribute(key,value){this[key]=Number(value);}};
  const texture={getContext:()=>({
    createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(){}
  }),toDataURL:()=>''};
  vm.runInNewContext(fs.readFileSync('dist/terrain-mesh.js','utf8'),
    {window,document:{createElement:()=>texture}});
  const height=(x,y)=>{samples++;return 20+Math.sin((x-160)/40)*14;};
  const mesh=window.TerrainMesh.create({style:{}},height,1,{stage,field,shift});
  const box={left:0,right:320,top:0,bottom:240},camera={x:160,y:120};
  const frame={now:0,width:1024,height:768,economy:false};
  mesh.render(true,box,camera,0.7,0,frame);
  assert.equal(stage.style.filter,'url(#reliefProjection)');
  assert(shift.scale>1);
  const left=mesh.unproject(0.3,0.5),right=mesh.unproject(0.7,0.5);
  assert(left<0.47 && right>0.53,'valley and ridge project in opposite directions');
  assert(Math.abs(mesh.unproject(0.5,0.5)-0.5)*768<0.5);
  assert(Math.abs(mesh.unproject(0.7,0.99)-0.99)*768<0.5,'keep credits in place');
  const before=samples;
  for(let i=1;i<=100;i++)mesh.render(true,box,camera,0.7,0,{...frame,now:i*16});
  assert.equal(samples,before,'no per-frame DEM pass when stationary');
  assert.equal(fields,1);
  mesh.render(true,box,camera,0.7,0,{...frame,economy:true});
  assert(samples-before<=190,'mobile street view limits DEM samples');
  assert.equal(texture.width,33);
  assert.equal(texture.height,25);
  assert(Math.abs(right-mesh.unproject(0.7,0.5))*768<1);
  mesh.render(false);
  assert.equal(stage.style.filter,'');
  assert.equal(mesh.unproject(0.3,0.5),0.5);
  mesh.render(true,box,camera,0.7,0,frame);
  errors();
  assert.equal(stage.style.filter,'');
  assert.equal(mesh.satellite,false);
});

test('stationary WebGL terrain reuses heights and buffer, but never freezes the scene texture', () => {
  let samples=0, uploads=0, textures=0, lost=false;
  const events={};
  const gl=new Proxy({
    getProgramParameter:()=>true, isContextLost:()=>lost,
    bufferData:(_,data)=>{ if(data instanceof Float32Array && data.length===33*25) uploads++; },
    texImage2D:()=>textures++,
  },{get:(obj,key)=>obj[key] || (()=>{})});
  const output={getContext:()=>gl,addEventListener:(key,handler)=>events[key]=handler,setAttribute(){}};
  const window={};
  vm.runInNewContext(fs.readFileSync('dist/terrain-mesh.js','utf8'),
    {window,document:{createElement:()=>output},Float32Array});
  const canvas={style:{},width:1024,height:768,after(){}};
  const mesh=window.TerrainMesh.create(canvas,(x,y)=>{samples++;return 90+0.1*x+0.03*y;},1);
  const box={left:0,right:320,top:0,bottom:240}, pose={x:160,y:120};
  for(let i=0;i<30;i++)mesh.render(true,box,pose,0.6);
  assert.deepEqual([samples,uploads,textures],[760,1,30]);
  mesh.render(true,box,pose,0.6,0.1);
  mesh.render(true,box,pose,0.8,0.1);
  box.bottom+=2;
  mesh.render(true,box,pose,0.8,0.1);
  pose.x++;
  mesh.render(true,box,pose,0.8,0.1);
  assert.deepEqual([samples,uploads,textures],[3800,5,34]);
  mesh.render(true,box,pose,0.8,0.1,null,true);
  assert.equal(samples,3800+188);
  lost=true;
  events.webglcontextlost({preventDefault(){}});
  assert.equal(canvas.style.opacity,'');
  lost=false;
  events.webglcontextrestored();
  mesh.render(true,box,pose,0.8,0.1,null,true);
  assert.deepEqual([samples,uploads,textures],[3988,7,36]);
  assert.equal(canvas.style.opacity,'0');
});
