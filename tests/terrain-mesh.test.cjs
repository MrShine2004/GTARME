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
