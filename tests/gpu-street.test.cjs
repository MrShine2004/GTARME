'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Mesh,stride,packTile,packTileSteps,casts}=require('../dist/gpu-geometry.js');
const {frame,streetZoom}=require('../dist/perspective.js');
const {edges}=require('../dist/scene-light.js');
const {models}=require('../dist/car-models.js');
const flat=()=>0;
const close=(a,b,tol=1e-5)=>assert(Math.abs(a-b)<tol,`${a} vs ${b}`);

test('static blocks keep all triangles, the caster boundary, packed normals, UVs and trailing halos',()=>{
  const mesh=new Mesh(300000,90000);
  mesh.ground(256,24,(x,y)=>.05*x+.02*y);
  const start=mesh.data.length/stride;
  for(let i=0;i<24;i++)mesh.tree(mesh.x+i*10,mesh.y+15,27,3,i);
  mesh.lamp(mesh.x+20,mesh.y+31,20);
  const opaque=mesh.data.length/stride;
  mesh.appendHalos();
  const {buffer,blocks}=packTile(mesh,start,opaque,256);
  const floats=new Float32Array(buffer),signed=new Int8Array(buffer),bytes=new Uint8Array(buffer);
  assert.equal(buffer.byteLength,mesh.data.length/stride*32);
  assert(blocks.length>2 && blocks.length<=32);
  let next=0;
  for(const block of blocks){
    assert.equal(block.start,next);
    assert(block.end<=start||block.start>=start);
    assert.equal((block.end-block.start)%3,0);
    for(let i=block.start;i<block.end;i++){
      assert(Math.abs(floats[i*8]+mesh.x-block.x)<=block.rx);
      assert(Math.abs(floats[i*8+1]+mesh.y-block.y)<=block.ry);
      assert(Math.abs(floats[i*8+2]-block.z)<=block.rz);
    }
    next=block.end;
  }
  assert.equal(next,opaque);
  const before=[],after=[];
  for(let i=0;i<mesh.data.length/stride;i++){
    const src=mesh.data.slice(i*stride,(i+1)*stride);
    const dst=[...floats.slice(i*8,i*8+3),...floats.slice(i*8+5,i*8+8)];
    before.push(new Float32Array([...src.slice(0,3),...src.slice(9)]).join());
    after.push(dst.join());
    assert.equal(dst[3]===6,i>=opaque);
    if(i>=opaque){
      for(let j=0;j<3;j++){
        close(signed[i*32+12+j]/127,src[3+j],.004);
        close(bytes[i*32+16+j]/255,src[6+j],.002);
      }
    }
  }
  assert.deepEqual(after.sort(),before.sort());
});

test('resuming a dense tile after a buffer grows preserves walls, crowns, markings and lamp halos',()=>{
  function make(vertices){
    const m=new Mesh(86000,90000,vertices);
    m.ground(256,24,flat);
    m.roadMarkings([{x:m.x,y:m.y+40,dx:150,dy:0,length:150,startAt:0,road:{kind:'primary',width:8,paving:'asphalt'}}]);
    assert(m.shadowStart>24*24*6);
    const ring=[[0,0],[10,0],[10,8],[0,8]].map(([u,v])=>[m.x+u,m.y+v]);
    m.building([ring],edges([ring]),8,flat,'#765432',1,true,'house');
    for(let i=0;i<80;i++)m.tree(m.x+6+i%10*24,m.y+8+(i>>4)*30,3,3,i);
    m.lamp(m.x+5,m.y+15,3);
    const end=m.data.length/stride;
    m.appendHalos();
    return [m,m.shadowStart,end,256,8];
  }
  const plain=make(),typed=make(3);
  assert(typed[0].data.buffer.length>typed[0].data.length);
  const task=packTileSteps(...typed);
  let step,pauses=0;
  while(!(step=task.next()).done)pauses++;
  assert(pauses>=4);
  const a=packTile(...plain),b=step.value;
  assert.equal(a.buffer.byteLength,b.buffer.byteLength);
  assert.deepEqual(a.blocks.map(v=>v.end),b.blocks.map(v=>v.end));
  const floats=new Float32Array(b.buffer);
  assert.equal(floats.at(-3),6);
  for(let i=0;i<plain[0].data.length;i++)
    close(typed[0].values[i],plain[0].data[i],.0001);
});

test('camera culling keeps every projected corner and does not determine shadow visibility',()=>{
  const x=300000,y=90000;
  for(const [w,h] of [[1080,640],[390,844]])for(const tilt of [0,35,78,85])for(const yaw of [-2.7,-1,0,1.3,3.14]){
    const cam=frame({x,y,tilt,yaw,lift:1,zoom:streetZoom(6,tilt,3,w,h,false)},w,h,flat);
    for(let i=-210;i<=210;i+=35)for(let j=-210;j<=210;j+=35){
      const b={x:x+i,y:y+j,z:13,rx:14,ry:22,rz:18};
      if(cam.seesBlock(b))continue;
      for(const dx of [-14,14])for(const dy of [-22,22])for(const dz of [-18,18]){
        const p=cam.screen({x:b.x+dx,y:b.y+dy,z:b.z+dz});
        assert(!(p.visible && p.x>=0 && p.x<=w && p.y>=0 && p.y<=h));
      }
    }
  }
  const hazy=frame({x,y,tilt:85,yaw:0,zoom:55},1080,640,flat,{fog:1});
  const far={x,y:y-hazy.fogEnd-20,z:0,rx:5,ry:8,rz:6};
  assert(hazy.seesBlock(far));
  assert(!hazy.seesBlock(far,true));
  assert(hazy.seesBlock({...far,ry:42},true)); // nearest edge protrudes through the haze
  const behind={x,y:y+30,z:4,rx:4,ry:4,rz:6};
  assert(!frame({x,y,tilt:78,yaw:0,zoom:55},1080,640,flat).seesBlock(behind));
  const light=[.02,0,0,0,.02,0,0,0,.02];
  assert(casts(behind,x,y,0,light));
  assert(!casts({...behind,y:y+70},x,y,0,light));
});

test('pitched roofs preserve the height envelope, both windings and flat industrial roofs',()=>{
  const ring=[[0,0],[12,0],[12,8],[0,8]];
  for(const outline of [ring,ring.toReversed()])for(const kind of ['house','industrial']){
    const m=new Mesh(0,0);
    m.building([outline],edges([outline]),6.85,flat,'#765432',1,true,kind);
    const roof=[];
    for(let i=0;i<m.data.length;i+=stride){
      assert(m.data[i+2]<=6.85);
      if(m.data[i+9]!==3)continue;
      assert(m.data[i+5]>0);
      roof.push(m.data[i+2]);
    }
    assert.equal(Math.max(...roof),6.85);
    assert.equal(Math.min(...roof)<6.85,kind==='house');
  }
});

test('body style changes the silhouette and cached shells follow slope, colour, brake and steering',()=>{
  function vertices(model,fields={},height=flat){
    const m=new Mesh(300000,90000);
    m.actor({x:m.x,y:m.y,type:'car',length:model.lengthM,width:model.widthM,bodyStyle:model.bodyStyle,
      wheelbase:model.wheelbaseM,...fields},height);
    assert.equal(m.data.length%(stride*3),0);
    assert(m.data.every(Number.isFinite));
    return m.data;
  }
  for(const model of Object.values(models)){
    const a=vertices(model);
    assert.deepEqual(vertices(model),a);
    assert.notDeepEqual(vertices(model,{brake:true}),a);
  }
  const car=models.camry,base=vertices(car);
  assert.notDeepEqual(vertices(car,{bodyStyle:'shortSuv'}),base);
  assert.notDeepEqual(vertices(car,{color:'#e4b22e'}),base);
  assert.notDeepEqual(vertices(car,{steering:.2}),base);
  const slope=vertices(car,{},x=>(x-300000)*.08);
  for(let i=0;i<base.length;i+=stride)close(slope[i+2],base[i+2]+base[i]*.08);
});

test('visual suspension settles independently of refresh rate and keeps wheels on the road',()=>{
  const {suspension}=require('../dist/gpu-geometry.js');
  const car={speed:20,yawRate:.6,accel:-6};
  const sample=hz=>{
    const s={pitch:0,roll:0};
    for(let i=0;i<hz;i++)suspension(s,car,1/hz,1,false);
    return s;
  };
  const state=sample(30);
  close(state.pitch,sample(120).pitch);
  close(state.roll,sample(120).roll);
  assert(state.pitch<0 && state.pitch>=-.026 && state.roll>0 && state.roll<=.044);
  const a=new Mesh(0,0),b=new Mesh(0,0);
  a.actor({x:0,y:0,type:'car'},flat);
  b.actor({x:0,y:0,type:'car',dive:state.pitch,lean:state.roll},flat);
  let wheels=0;
  for(let i=0;i<a.data.length;i+=stride){
    if(a.data[i+2]>.1)continue;
    wheels++;
    close(a.data[i+2],b.data[i+2]);
  }
  assert(wheels>0);
  suspension(state,car,1,1,true);
  close(state.pitch,0);close(state.roll,0);
});

test('dynamic vertices match a full mesh and reuse storage after a crowd leaves',()=>{
  const {ActorVertices}=require('../dist/gpu-geometry.js');
  const live=new Mesh(301000,90000),ref=new Mesh(live.x,live.y);
  live.data=new ActorVertices();
  const initial=live.data.buffer;
  for(const type of ['car','foot','van','trace','helicopter','motorboat']){
    const actor={x:live.x+.125,y:live.y-.1875,angle:.2,type,length:2,held:'bat'};
    for(const mesh of [live,ref])mesh.actor(actor,flat);
  }
  const grown=live.data.buffer;
  assert.notEqual(grown,initial);
  assert.deepEqual(grown.subarray(0,live.data.length),new Float32Array(ref.data));
  live.data.length=0;
  live.actor({x:live.x,y:live.y,type:'foot'},flat,true);
  assert.equal(live.data.buffer,grown);
  assert.equal(live.data.length,30*stride);
});

test('street texture upgrades reuse geometry, account for memory once and clean up GL resources',()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const allocations=new Set(),draws=[];
  let uploads=0,painted=0,clock=1,slow=false,extraTile=false;
  const gl=new Proxy({
    FRAMEBUFFER_COMPLETE:1,checkFramebufferStatus:()=>1,
    getProgramParameter:()=>true,getShaderParameter:()=>true,getExtension:()=>null,
    bufferData(){uploads++;},
    drawArrays(mode,start,count){draws.push(count/3);},
  },{
    get(target,k){
      if(k in target)return target[k];
      if(/^create(Buffer|VertexArray|Texture|Framebuffer)$/.test(k))return ()=>{
        const id={};allocations.add(id);return id;
      };
      if(/^delete(Buffer|VertexArray|Texture|Framebuffer)$/.test(k))return id=>assert(allocations.delete(id));
      return ()=>{};
    }
  });
  const canvas={before(){}},window={GpuGeometry:require('../dist/gpu-geometry.js')};
  const document={createElement:()=>({addEventListener(){},setAttribute(){},getContext:()=>gl})};
  vm.runInNewContext(fs.readFileSync(require.resolve('../dist/gpu-world.js'),'utf8'),{window,document,performance:{now:()=>clock}});
  const renderer=window.GpuWorld.create(canvas,{mobile:true,height:flat,failure(){assert.fail('GL failure');},
    *tile(mesh,cell,frame,preview,coarse){
      if(preview){
        assert(extraTile);
        return {width:96,height:96};
      }
      if(mesh.surfaceOnly)painted++;
      else {
        mesh.tree(cell.x+64,cell.y+64,0,3,1);
        for(let i=0;i<8;i++)mesh.lamp(cell.x+3+i*4,128,0,true);
      }
      if(slow){clock+=6;yield;}
      mesh.surfaceMask={width:128,height:128};
      return {width:coarse?256:512,height:coarse?256:512};
    }
  });
  const draw=(x,fixtures=0,fast=true)=>{
    const camera=frame({x,y:128,yaw:0,tilt:78,zoom:30},500,300,flat);
    camera.radius=200;
    // Keep only tile [256,512) x [0,256) and the moving vehicle.
    camera.sees=(dx,dy,r)=>r<10 || ((x+dx===384 || (extraTile && x+dx===128)) && dy===0);
    const f={camera,height:300,width:500,daylight:{altitude:0,east:0,north:1,night:0,twilight:0},
      span:20,lighting:{direct:0,fixtures},scale:1,fast};
    draws.length=0;
    assert(renderer.render(f,[{x,y:128,type:'car'}]));
    // The sky and the two triangles per lamp halo are separate passes.
    assert.equal(renderer.stats.triangles+1+(fixtures?32:0),draws.reduce((a,b)=>a+b,0));
    return renderer.stats.mb;
  };
  const coarse=draw(128),initial=uploads;
  const resources=allocations.size;
  slow=true;
  assert.equal(draw(180),coarse); // promotion exceeded its time slice
  assert.equal(renderer.stats.waiting,1);
  assert.equal(allocations.size,resources);
  assert.equal(uploads,initial);
  const sharp=draw(180);
  assert.equal(renderer.stats.waiting,0);
  assert(sharp>coarse);
  for(const x of [128,180,159,161])assert.equal(draw(x),sharp);
  assert.equal(uploads,initial);
  assert.equal(painted,1);
  renderer.invalidate();
  assert.equal(draw(180),sharp);
  assert.equal(renderer.stats.waiting,1);
  assert.equal(uploads,initial);
  // A chunk changed mid-build. Do not upload the now stale mesh.
  renderer.invalidate({left:256,top:0,right:257,bottom:1});
  assert.equal(draw(180),sharp);
  assert.equal(renderer.stats.waiting,1);
  assert.equal(uploads,initial);
  assert.equal(allocations.size,resources);
  draw(180);
  assert.equal(renderer.stats.waiting,0);
  assert.equal(uploads,initial+1);
  extraTile=true;
  draw(275); // second tile is 19 units away, first slice only
  assert.equal(renderer.stats.nearPreview,true);
  assert.equal(renderer.stats.waiting,1);
  const preview=draw(275);
  assert.equal(renderer.stats.nearPreview,false);
  assert.equal(renderer.stats.waiting,0);
  assert.equal(draw(275),preview);
  assert.equal(renderer.stats.bulbs,0);
  draw(275,1);
  assert.equal(renderer.stats.bulbs,3);
  draw(275,1,false);
  assert.equal(renderer.stats.bulbs,6);
  draw(275,0);
  assert.equal(renderer.stats.bulbs,0);
  renderer.release();
  assert.equal(allocations.size,0);
});

test('wind weights survive dense spatial sorting and match at shared crown vertices',()=>{
  const mesh=new Mesh(86000,90000);
  for(let i=0;i<64;i++)mesh.tree(mesh.x+16+(i%8)*32,mesh.y+16+(i>>3)*32,12,3,i);
  const count=mesh.data.length/stride;
  const {buffer,blocks}=packTile(mesh,0,count,256,8);
  assert.equal(blocks.length,64);
  assert.equal(buffer.byteLength,count*32);
  const normal=new Int8Array(buffer),color=new Uint8Array(buffer),point=new Float32Array(buffer);
  const joined=new Map();
  let duplicates=0;
  for(const b of blocks)for(let i=b.start;i<b.end;i++){
    const u=normal[32*i+15],v=color[32*i+19]-128;
    const k=8*i,kind=point[k+5];
    if(kind!==9 && kind!==10){assert.equal(Math.abs(u)+Math.abs(v),0);continue;}
    const w=Math.min(1,(point[k+2]-12)/(1.7+3*2.6))**2;
    close(Math.hypot(u,v)/127,w,.006);
    const key=point.slice(k,k+3).join();
    if(joined.has(key)){assert.deepEqual(joined.get(key),[u,v]);duplicates++;}
    joined.set(key,[u,v]);
    assert(Math.abs(point[k]+mesh.x-b.x)+.22<=b.rx);
    assert(Math.abs(point[k+1]+mesh.y-b.y)+.22<=b.ry);
  }
  assert(duplicates>1000);
});

test('street wheels track each presented car independently, excluding slides, jumps and long pauses',()=>{
  const {wheelPhase}=require('../dist/gpu-geometry.js');
  const driver={},peer={};
  close(wheelPhase(driver,{x:0,y:0},0),0);
  close(wheelPhase(peer,{x:0,y:0},0),0);
  close(wheelPhase(driver,{x:.34,y:0},20),-1);
  close(wheelPhase(peer,{x:0,y:-.68,angle:Math.PI/2},20),2);
  close(wheelPhase(driver,{x:.34,y:.5},40),-1);
  close(wheelPhase(peer,{x:99,y:88},40),2);
  close(wheelPhase(driver,{x:.68,y:.5},500),-1);
  close(wheelPhase(driver,{x:.34,y:.5},520),0);
});

test('a switched-on torch follows the right hand and facing, without adding distant geometry',()=>{
  const actor=(angle,flashlightOn,far=false)=>{
    const mesh=new Mesh(0,0);
    mesh.actor({x:0,y:0,type:'foot',angle,flashlightOn,stride:.2},flat,far);
    return mesh.data;
  };
  const lens=data=>data.filter((_,i)=>i%stride===0 && data[i+9]===4);
  assert.equal(lens(actor(0,false)).length,0);
  const forward=lens(actor(0,true)),side=lens(actor(Math.PI/2,true));
  assert(forward.length>0 && forward.every(x=>x>.65));
  assert(side.length>0 && side.every(x=>x<-.2));
  assert.deepEqual(actor(0,true,true),actor(0,false,true));
});

for(const medium of [false,true])test('street equipment, attack and downed poses at '+(medium?'medium':'close')+' range',()=>{
  const person=props=>{
    const mesh=new Mesh(0,0);
    mesh.actor({type:'foot',x:0,y:0,...props},flat,false,medium);
    assert(mesh.data.every(Number.isFinite));
    return mesh.data;
  };
  const flash=data=>data.filter((_,i)=>i%stride===9 && data[i]===4).length;
  const pistol=person({held:'pistol'});
  const bat=person({held:'bat'});
  assert.notDeepEqual(pistol,bat);
  assert.equal(flash(pistol),0);
  assert(flash(person({held:'pistol',flashlightOn:true}))>0);
  assert(flash(person({held:'pistol',attack:{weapon:'pistol',progress:.1}}))>0);
  const firing=person({held:'pistol',flashlightOn:true,attack:{weapon:'pistol',progress:.1}});
  const glowY=firing.filter((v,i)=>i%stride===1 && firing[i+8]===4);
  assert(glowY.some(y=>y<-.2) && glowY.some(y=>y>0));
  assert.equal(flash(person({held:'pistol',attack:{weapon:'pistol',progress:.9}})),0);
  for(const weapon of ['bat','fists']){
    const strike=person({held:weapon,attack:{weapon,progress:.5}});
    assert.notDeepEqual(strike,person({held:weapon}));
    assert.equal(flash(strike),0);
  }
  const down=person({role:'police',down:true,held:'pistol',flashlightOn:true});
  assert.equal(flash(down),0);
  assert(down.every((v,i)=>i%stride!==2 || v<=.31));
  if(!medium)assert.notDeepEqual(person({role:'police'}),person({role:'civilian'}));
});

test('close pedestrians keep a stable appearance, distant ones keep their gait at lower cost',()=>{
  const person=(fields,medium=false)=>{
    const mesh=new Mesh(100,200);
    mesh.actor({x:100,y:200,type:'foot',color:'#678386',stride:.17,...fields},flat,false,medium);
    return mesh.data;
  };
  const warm=person({look:0}),winter=person({look:0,winter:true});
  assert.notDeepEqual(warm,winter);
  assert.notDeepEqual(warm,person({look:5}));
  assert.deepEqual(warm,person({look:0}));
  const mid=person({look:0},true);
  assert(mid.length<warm.length/4);
  assert.notDeepEqual(mid,person({look:0,stride:-.17},true));
  assert(winter.length/(3*stride)<480);
});

test('3D tracer geometry follows the grade and ends at the server-clipped point',()=>{
  for(const length of [.035,2.4]){
    const mesh=new Mesh(0,0);
    mesh.actor({x:0,y:0,type:'trace',length,angle:Math.PI/2},(_,y)=>.2*y);
    let end=0;
    for(let i=0;i<mesh.data.length;i+=stride){
      const y=mesh.data[i+1],z=mesh.data[i+2];
      assert(y>=-1e-8 && y<=length+1e-8);
      assert(Math.abs(z-1.31-.2*y)<.04);
      end=Math.max(y,end);
    }
    close(end,length);
  }
});

test('wheel UVs rotate without moving tyre contact and both sides face outwards',()=>{
  const shell=phase=>{
    const mesh=new Mesh(0,0);
    mesh.actor({x:0,y:0,type:'car',bodyStyle:'samara',rollAngle:phase},flat);
    assert(mesh.data.length/(stride*3)<=400);
    return mesh.data;
  };
  const still=shell(0),moving=shell(.72);
  let faces=0;
  for(let i=0;i<still.length;i+=stride){
    if(still[i+9]!==12)continue;
    for(let k=0;k<6;k++)close(still[i+k],moving[i+k]);
    assert(still[i+1]*still[i+4]>0);
    const u=still[i+10],v=still[i+11];
    close(moving[i+10],u*Math.cos(.72)+v*Math.sin(.72));
    close(moving[i+11],v*Math.cos(.72)-u*Math.sin(.72));
    faces++;
  }
  assert.equal(faces,4*10*3);
});
