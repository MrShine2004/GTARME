'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {Mesh,stride}=require('../dist/gpu-geometry.js');
const {at}=require('../dist/festivals.js');

test('holiday crowns are cached separately and only evergreens get ornaments',()=>{
  const window={};
  const document={createElement(){
    const sprite={paints:[],getContext(){
      return new Proxy({globalAlpha:1,fill(){sprite.paints.push(this.fillStyle);},
        createRadialGradient(){return {addColorStop(){}};}
      },{get:(target,key)=>target[key]??(()=>{})});
    }};
    return sprite;
  }};
  vm.runInNewContext(fs.readFileSync('dist/art.js','utf8'),{document,window});
  const date=Date.parse('2026-12-28T12:00Z');
  const festival=at(date,{id:'volga',timeZone:'Europe/Moscow'});
  const other=at(date,{id:'paris',timeZone:'Europe/Paris'});
  for(const detail of [0,1,2])for(const snow of [0,.6])for(let i=0;i<8;i++){
    let sprite;
    const draw=(theme,lower=false)=>{
      window.CityArt.drawTree({drawImage(s){sprite=s;}},0,0,3,i,'winter',snow,detail,1,10,theme,lower);
      return sprite;
    };
    const plain=draw(null),dressed=draw(festival);
    assert.equal(dressed,draw(festival));
    assert.equal(plain,draw(null));
    if(i%3){assert.equal(plain,dressed);continue;}
    assert(dressed.paints.includes('#ff5757'));
    assert(dressed.paints.includes('#fff4af'));
    assert(!draw(festival,true).paints.includes('#fff4af'),'no second star on lower tier');
    assert(!plain.paints.includes('#ff5757'));
    assert(draw(other).paints.includes('#ffe597'));
  }
});

test('WebGL strings follow all three conifer tiers with no extra triangles',()=>{
  for(let i=0;i<8;i++){
    const mesh=new Mesh(0,0);
    mesh.tree(0,0,0,3,i);
    const vertices=mesh.data.length/stride;
    assert.equal(vertices,4*6*6);
    let trimmed=0;
    for(let k=0;k<mesh.data.length;k+=stride) {
      if(mesh.data[k+9]!==9)continue;
      assert(mesh.data[k+2]>0);
      trimmed++;
    }
    assert.equal(trimmed,i%3===0?3*6*6:0);
  }
});
