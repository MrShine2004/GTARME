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
