const {test}=require('node:test');
const assert=require('node:assert/strict');
const camera=require('../dist/survey-camera.js');

test('survey preserves the world point under the cursor through zoom and orbit',()=>{
  const pose={x:1644,y:834,zoom:1.75,yaw:1.12,tilt:35};
  const a=camera.offset(pose,-191,308);
  const x=pose.x+a.x,y=pose.y+a.y;
  for(const zoom of [0.002,0.12,14,48,1.75]){
    camera.zoomAt(pose,zoom,-191,308);
    const b=camera.offset(pose,-191,308);
    assert.ok(Math.hypot(pose.x+b.x-x,pose.y+b.y-y)<1e-8);
  }
});

test('rotated and tilted survey bounds cover all four corners, including portrait',()=>{
  for(const yaw of [0,-0.23,1.33,Math.PI,5.1]){
    const p={x:4,y:6,zoom:0.31,tilt:35,yaw};
    for(const [w,h] of [[390,844],[1200,680]]){
      const box=camera.bounds(p,w,h);
      for(const x of [-w/2,w/2])for(const y of [-h/2,h/2]){
        const d=camera.offset(p,x,y);
        assert.ok(p.x+d.x>=box.left && p.x+d.x<=box.right && p.y+d.y>=box.top && p.y+d.y<=box.bottom);
      }
    }
  }
  assert.deepEqual(camera.limit({x:1,y:18},{left:2,top:2,right:3,bottom:9}),{x:2,y:9});
});

test('flight fits the route above the region, switching independent projections only behind cloud',()=>{
  const from={x:204,y:320,zoom:14,yaw:0.9,tilt:28},to={x:89701,y:5432,zoom:8,yaw:0,tilt:0};
  for(const same of [true,false]){
    let prior;
    for(let t=0;t<=3200;t+=10) {
      const p=camera.flight(from,to,t,1280,720,same);
      assert.ok(p.zoom>0 && p.zoom<=14.001);
      if(!same) {
        assert.ok(p.x===from.x || p.x===to.x);
        if(prior && prior.x!==p.x)assert.equal(p.cloud,1);
      } else {
        if(prior)assert.ok(prior.x<=p.x);
        if(t===1680)assert.ok((to.x-from.x)*p.zoom<720);
      }
      if(t===0||t===3200) {
        const point=t===0?from:to;
        for(const key of Object.keys(point))assert.ok(Math.abs(point[key]-p[key])<1e-7);
        assert.equal(p.cloud,0);
      }
      prior=p;
    }
  }
});

test('driving uses one transform for aiming, terrain, the light mask and culling',()=>{
  for(const yaw of [0,Math.PI/2,Math.PI,-2.782,Math.PI*0.25]){
    for(const sy of [1,0.5,0.74]){
      for(const [w,h,pivot] of [[390,844,0.49],[1360,768,0.53]]){
        const pose={x:59660.72,y:112524.12,yaw,zoom:11.303};
        const f=camera.driveFrame(pose,w,h,sy,pivot);
        const center=f.screen(pose);
        assert.equal(center.x,w/2);
        assert.equal(center.y,h*pivot);
        const {left,top,right,bottom}=f.box;
        let matrix;
        f.transform({setTransform(...args){matrix=args;}},0.56,0.61);
        const [a,b,c,d,e,g]=matrix;
        for(const u of [0,w*0.316,w])for(const v of [0,h/2,h]){
          const p=f.world(u,v);
          assert(p.x>=left-1e-9 && p.x<=right+1e-9 && p.y>=top-1e-9 && p.y<=bottom+1e-9);
          const screen=f.screen(p);
          assert(Math.hypot(screen.x-u,screen.y-v)<1e-8);
          assert(Math.hypot(a*p.x+c*p.y+e-u*0.56,b*p.x+d*p.y+g-v*0.61)<1e-8);
          const dx=f.plane.left+u/pose.zoom-pose.x,dy=f.plane.top+v/(pose.zoom*sy)-pose.y;
          assert(Math.hypot(pose.x+dx*f.c+dy*f.s-p.x,pose.y+dy*f.c-dx*f.s-p.y)<1e-8);
        }
      }
    }
  }
});

test('heading follow takes the short arc and keeps the bonnet pointing up',()=>{
  const rad=Math.PI/180;
  let yaw=179*rad;
  const heading=89*rad;
  const first=camera.followYaw(yaw,heading,1/60);
  assert(first>yaw && first-yaw<rad);
  for(let i=0;i<160;i++)yaw=camera.followYaw(yaw,heading,1/60);
  assert(Math.abs(camera.wrap(yaw+heading+Math.PI/2))<1e-6);
  const p={x:1,y:3,zoom:20,tilt:60,yaw:179*rad};
  for(let t=0;t<=3200;t+=100){
    const flight=camera.flight(p,{...p,yaw:-179*rad},t,800,600,true);
    assert(Math.abs(flight.yaw)>178*rad);
  }
});

test('walk and analogue input keep on-screen direction without adding speed',()=>{
  for(const yaw of [0,0.53,Math.PI/2,-Math.PI,11])for(const sy of [1,0.5]){
    for(const [x,y] of [[0,0],[0,-1],[1,0],[1,-1],[-0.25,0.3]]){
      const v=camera.movement(x,y,yaw,sy);
      const u=v.x*Math.cos(yaw)-v.y*Math.sin(yaw),w=(v.x*Math.sin(yaw)+v.y*Math.cos(yaw))*sy;
      assert(Math.abs(u*y-w*x)<1e-8);
      assert(x*u+y*w>=0);
      assert(Math.abs(Math.min(1,Math.hypot(x,y))-Math.hypot(v.x,v.y))<1e-8);
    }
  }
});

test('a courtyard and a diagonal near miss stay visible while an obstructing wall fades',()=>{
  const {rayBuilding}=require('../dist/geography.js');
  const ring=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
  const focus={x:0,y:0};
  const blocks=(rings,yaw,rise)=>camera.obscures(rings,focus,0.6,Math.cos(yaw),Math.sin(yaw),rise,rayBuilding);
  assert(blocks([ring(-1,5,2,3)],0,6));
  assert(!blocks([ring(-1,5,2,3)],0,3));
  assert(!blocks([ring(-1,5,2,3)],Math.PI,6));
  assert(blocks([ring(-7,-1,2,2)],-Math.PI/2,6));
  assert(!blocks([ring(1,6,1,1)],Math.PI/4,10));
  assert(blocks([ring(5,5,1,1)],Math.PI/4,10));
  const courtyard=[ring(-20,-20,40,40),ring(-10,-10,20,20)];
  assert(!blocks(courtyard,0,6));
  assert(blocks(courtyard,0,12));
});

test('text stays horizontal at the same projected point inside a rotated room',()=>{
  let matrix;
  const m={a:0,b:3,c:-6,d:0,e:6,f:15};
  camera.upright({getTransform:()=>m,setTransform:(...v)=>{matrix=v;}},7,3);
  const [a,b,c,d,e,f]=matrix;
  assert.deepEqual([a,b,c,d],[6,0,0,6]);
  assert.equal(a*7+e,-12);
  assert.equal(d*3+f,36);
});
