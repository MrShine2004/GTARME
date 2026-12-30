'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Mesh,stride,roof}=require('../dist/gpu-geometry.js');
const {profile,frame,streetZoom,offset,limitEye}=require('../dist/perspective.js');
const {rayBuilding}=require('../dist/geography.js');
const {edges}=require('../dist/scene-light.js');

const flat=()=>0;
const close=(a,b,tol=1e-6)=>assert(Math.abs(a-b)<tol,`${a} vs ${b}`);
const rect=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];

test('concave roofs respect holes, duplicate vertices and ring orientation',()=>{
  const shell=[[0,0],[10,0],[10,5],[6,5],[6,8],[0,8],[0,0]];
  const hole=rect(1,1,2,3);
  for(const outer of [shell,shell.toReversed()])for(const inner of [hole,hole.toReversed()]){
    let area=0;
    roof([outer,inner],(x,y,u,v,a,b)=>{
      const part=((u-x)*(b-y)-(v-y)*(a-x))/2;
      assert(part>0);
      area+=part;
      const cx=(x+u+a)/3,cy=(y+v+b)/3;
      assert(!(cx>1 && cx<3 && cy>1 && cy<4));
      assert(!(cx>6 && cy>5));
    });
    close(area,62);
  }
  let triangle=0;
  roof([[[0,0],[4,2],[0,4]]],(x,y,u,v,a,b)=>triangle+=((u-x)*(b-y)-(v-y)*(a-x))/2);
  close(triangle,8);
});

test('walls on a slope meet the horizontal roof, normals face outwards, positions are local',()=>{
  const m=new Mesh(300000,90000);
  const rings=[rect(m.x,m.y,5,8)];
  m.building(rings,edges(rings),4,x=>10+(x-m.x)*.5,'#123456',3,true);
  assert.equal(m.data.length,30*stride);
  const data=new Float32Array(m.data);
  for(let i=0;i<data.length;i+=stride){
    const [x,y,z,nx,ny,nz,,, ,kind]=data.slice(i,i+stride);
    assert([9.35,16.5].some(v=>Math.abs(v-z)<.001));
    if(kind===3){close(z,16.5);close(nz,1);}
    else {assert.equal(kind,2);assert(nx*(x-2.5)+ny*(y-4)>0);}
  }
  m.tree(m.x,m.y,0,2,5);
  m.actor({type:'foot',x:m.x,y:m.y,stride:.13},flat);
  m.actor({type:'car',x:m.x,y:m.y,angle:Math.PI},flat);
  assert.equal(m.data.length%(stride*3),0);
  assert(m.data.every(Number.isFinite));
});

test('perspective projects to the same pixel as the shader and picks a sloped street at every heading',()=>{
  const terrain=(x,y)=>30+.015*(x-30000)-.02*(y-70000);
  for(const [w,h] of [[1200,680],[390,844]])for(const tilt of [0,45,78,85])for(const yaw of [-3.14,-1.7,.3,Math.PI]){
    const p={x:30000,y:70000,yaw,tilt,lift:1.18,zoom:streetZoom(6,tilt,3,w,h,false)};
    const cam=frame(p,w,h,terrain);
    const [c,ns,st,ct]=cam.basis;
    const point={x:p.x+1.25,y:p.y-2.4};
    const px=cam.screen(point);
    const dx=point.x-p.x,dy=point.y-p.y,dz=terrain(point.x,point.y)-cam.z;
    const v=-dx*ns+dy*c,k=1-(v*st+dz*ct)*cam.lens[2];
    close(px.x,w/2*(1+(dx*c+dy*ns)*cam.lens[0]/k));
    close(px.y,h/2*(1-cam.lens[3]-(-v*ct+dz*st)*cam.lens[1]/k));
    const pick=cam.world(px.x,px.y);
    close(point.x,pick.x,.02);close(point.y,pick.y,.02);
    assert(cam.sees(dx,dy,2));
    assert(!cam.sees(0,10000,1));
  }
});

test('shoulder camera, pointer and shader agree at torso height on slopes and in a narrow alley',()=>{
  const terrain=(x,y)=>.012*x-.015*y;
  for(const [w,h] of [[390,844],[1280,720]])for(const yaw of [-2,-.4,1.3,2.7])for(const tilt of [0,55,78,85]){
    const p={x:200,y:90,yaw,tilt,lift:1.18,zoom:streetZoom(6,tilt,4,w,h,true)};
    const c=Math.cos(yaw),s=Math.sin(yaw);
    for(const limit of [undefined,()=>1.5]){
      const cam=frame(p,w,h,terrain,{shoulder:1,limit});
      const self=cam.screen(p,p.lift);
      if(tilt===0)close(self.x,w/2);
      else assert(self.x<w/2 && self.x>=w*.3);
      close(self.x,w/2*(1-cam.lens[0]*cam.clip[2]));
      close(cam.eye[0]*c-cam.eye[1]*s,cam.clip[2]);
      for(const lift of [0,1.18]){
        const target={x:p.x-6*s+.55*c,y:p.y-6*c-.55*s};
        const pixel=cam.screen(target,lift);
        const pick=cam.world(pixel.x,pixel.y,lift);
        close(pick.x,target.x,.03);close(pick.y,target.y,.03);
      }
    }
  }
});

test('torso aim stays forward past the camera pitch on steep uphill and downhill streets',()=>{
  for(const [w,h] of [[390,844],[1280,720]])for(const yaw of [0,.83,Math.PI]){
    const tilt=85,c=Math.cos(yaw),s=Math.sin(yaw);
    const p={x:0,y:0,yaw,tilt,lift:1.18,zoom:streetZoom(6,tilt,4,w,h,true)};
    for(const grade of [-.17,-.1,0,.1,.17]){
      const cam=frame(p,w,h,(x,y)=>grade*(s*x+c*y),{shoulder:1});
      const target={x:c-8*s,y:-s-8*c};
      const pixel=cam.screen(target,p.lift);
      assert(pixel.visible && pixel.x>0 && pixel.x<w && pixel.y>0 && pixel.y<h);
      const pick=cam.world(pixel.x,pixel.y,p.lift);
      close(pick.x,target.x,.01);close(pick.y,target.y,.01);
      if(!grade){
        const sky=cam.world(w/2,0,p.lift);
        assert(sky.x*s+sky.y*c < -100);
      }
    }
  }
});

test('85° horizon, bounded sky picking and continuous transition to the regional map',()=>{
  const p={x:0,y:0,yaw:0,tilt:97,zoom:60};
  const cam=frame(p,1200,720,flat);
  close(cam.tilt,85);
  assert(cam.screen({x:0,y:-1e5}).y>0);
  assert(!cam.screen({x:0,y:20}).visible);
  assert(Math.abs(cam.world(600,0).y)<400);
  for(const span of [20,100,450,1250,1899,1900,2600]){
    const pose={...p,zoom:1200/span,yaw:.7};
    const view=frame(pose,1200,720,flat);
    const anchor=offset(pose,1200,720,107,80);
    const pixel=view.screen(anchor);
    close(pixel.x,707);close(pixel.y,440);
    if(span>=1900){
      close(profile(pose,1200,720).tilt,0);
      close(Math.hypot(anchor.x,anchor.y)*pose.zoom,Math.hypot(107,80));
    }
  }
});

test('camera stops before walls and hills but sees over low roofs and through courtyards',()=>{
  const target={x:0,y:0,z:1};
  const hit=(house,dir=[0,1,0])=>limitEye(target,dir,12,flat,[house],rayBuilding);
  const wall={rings:[rect(-4,5,10,1)],top:8};
  close(hit(wall),4.52);
  close(hit({...wall,top:2},[0,.8,.6]),12);
  close(hit({rings:[rect(-8,-8,16,16),rect(-6,-6,12,12)],top:9}),5.52);
  const hill=limitEye(target,[0,1,0],12,(x,y)=>y>4?2:0,[],rayBuilding);
  assert(hill>3 && hill<4);
  const tree=[{x:1,y:5,size:2,variant:1}];
  close(limitEye(target,[0,1,0],12,flat,[],rayBuilding,tree),12);
  assert(limitEye({...target,z:6},[0,1,0],12,flat,[],rayBuilding,tree)<4);
});

test('an obstruction shortens the boom immediately and release eases out',()=>{
  const p={x:0,y:0,yaw:0,tilt:80,zoom:50,lift:1.1};
  const before=frame(p,1000,600,flat);
  const blocked=frame(p,1000,600,flat,{limit:()=>3,previous:before.length});
  const after=frame(p,1000,600,flat,{limit:()=>before.length,previous:blocked.length,dt:.016});
  close(blocked.length,3);
  assert(after.length>3 && after.length<before.length);
  close(before.zoom*before.length,blocked.zoom*blocked.length);
});

test('adaptive resolution ignores throttled map frames and recovers only after sustained headroom',()=>{
  const scale=require('../dist/perspective.js').resolutionControl();
  for(let i=0;i<80;i++)close(scale(.2,false),1);
  for(let i=0;i<9;i++)close(scale(.055,true),1);
  close(scale(.055,true),.8);
  for(let i=0;i<40;i++)scale(.055,true);
  for(let i=0;i<99;i++)close(scale(.016,true),.5);
  close(scale(.016,true),.625);
  for(let i=0;i<200;i++)scale(.016,true);
  close(scale(.016,true),1);
});

test('the 120 Hz local pose is continuous at 60, 90 and 144 Hz and never changes simulation state',()=>{
  const {simulationSteps}=require('../dist/driving-physics.js');
  const {poseTrack}=require('../dist/perspective.js');
  for(const hz of [60,90,144]){
    const track=poseTrack(),car={x:0,y:8,angle:0};
    let remainder=0;
    for(let i=1;i<=hz;i++){
      const tick=simulationSteps(1/hz,remainder);
      remainder=tick.remainder;
      for(let j=0;j<tick.steps;j++){
        track.begin(car);
        car.x+=20/120;
        track.finish(car);
      }
      const state={...car};
      const visual=track.sample(car,remainder);
      close(visual.x,Math.max(0,20*(i/hz-1/120)));
      close(visual.y,8);
      assert.deepEqual(car,state);
    }
    close(car.x,20);
  }
});

test('local pose takes the short turn and snaps on teleport, correction, pause or seat change',()=>{
  const track=require('../dist/perspective.js').poseTrack();
  const car={x:12,y:14,angle:Math.PI-.1};
  track.begin(car);
  car.angle=.1-Math.PI;
  track.finish(car);
  close(track.sample(car,1/240).angle,Math.PI);
  const foot={...car};
  assert.equal(track.sample(foot,0),foot);
  car.x+=.1;
  assert.equal(track.sample(car,0),car);
  track.begin(car);
  car.x+=12;
  track.finish(car);
  assert.equal(track.sample(car,0),car);
  track.begin(car);
  track.finish(foot);
  assert.equal(track.sample(foot,0),foot);
  track.begin(foot);
  foot.y+=.1;
  track.finish(foot);
  track.reset();
  assert.equal(track.sample(foot,0),foot);
});
