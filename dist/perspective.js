// The same pinhole model drives GL, screen labels and pointer picking.
// Positive Y points south in this map. Angles start at the downward vertical.
((root,make)=>{
  if(typeof module==='object' && module.exports)module.exports=make();
  else root.Perspective=make();
})(typeof window==='object'?window:globalThis,()=>{
  'use strict';
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  function ramp(a,b,x) {
    const t=clamp((x-a)/(b-a),0,1);
    return t*t*(3-2*t);
  }
  // Only count uninterrupted gameplay. The map intentionally runs at a
  // lower cadence. Require sustained headroom before restoring resolution.
  function resolutionControl() {
    const scales=[1,.8,.625,.5];
    let level=0,slow=0,fast=0;
    return function sample(dt,playing) {
      if(playing && dt>0 && dt<=.25){
        slow=dt>.038?slow+1:Math.max(0,slow-2);
        fast=dt<.023?fast+1:0;
        if(slow>=10 || fast>=100){
          level=clamp(level+(slow>=10?1:-1),0,scales.length-1);
          slow=fast=0;
        }
      }
      return scales[level];
    };
  }
  // Present one fixed step behind the clock. Interpolate only a complete
  // pair of local poses and never move the authoritative actor or predict
  // through a collision. A reset or external correction invalidates the pair.
  function poseTrack(){
    let owner=null,x,y,angle,endX,endY,endAngle;
    const pose={};
    function begin(actor){
      owner=actor;
      x=actor.x;y=actor.y;angle=actor.angle;
    }
    function finish(actor){
      if(owner!==actor || (actor.x-x)**2+(actor.y-y)**2>4){
        owner=null;return;
      }
      endX=actor.x;endY=actor.y;endAngle=actor.angle;
    }
    function sample(actor,remainder){
      if(owner!==actor || actor.x!==endX || actor.y!==endY || actor.angle!==endAngle)return actor;
      const t=clamp(remainder*120,0,1),delta=endAngle-angle;
      pose.x=x+(endX-x)*t;pose.y=y+(endY-y)*t;
      pose.angle=angle+Math.atan2(Math.sin(delta),Math.cos(delta))*t;
      return pose;
    }
    return {begin,finish,sample,reset(){owner=null;}};
  }
  function streetZoom(base,tilt,mode,w,h,foot) {
    const focal=Math.max(h*.91,w*.38);
    const close=focal/clamp((foot?6.6:11.2)*Math.pow(1.34,(foot?4:3)-mode),foot?2.45:5,48);
    return base+(close-base)*ramp(38,80,tilt);
  }
  function profile(p,w,h) {
    const span=Math.max(w,h)/p.zoom;
    const tilt=clamp(p.tilt,0,85)*(1-ramp(80,1760,span));
    const a=tilt*Math.PI/180;
    const focal=Math.max(h*.91,w*.38);
    // Move the eye away while reducing the field of view. At the handover
    // the centre scale and the corners agree with the north-up map plane.
    const d=focal/p.zoom/(1-.999*ramp(135,1840,span));
    return {span,tilt,d,st:Math.sin(a),ct:Math.cos(a),focal};
  }
  function limitEye(target,dir,length,terrain,buildings,ray,trees=[]) {
    const {x,y,z}=target;
    const [dx,dy,dz]=dir,planar=Math.hypot(dx,dy);
    if(planar<1e-5)return length;
    const u=dx/planar,v=dy/planar;
    let limit=length;
    // Probe the camera centre and near-plane edges. Real rings keep alleys
    // and enclosed courtyards open, and allow sight over a low wall.
    for(const house of buildings){
      for(const side of [0,.28,-.28]){
        const hit=ray(house.rings,x+side*v,y-side*u,u,v,planar*limit);
        if(hit==null)continue;
        const t=hit/planar;
        if(z+t*dz<=house.top+.24)limit=Math.min(limit,Math.max(.35,t-.48));
      }
    }
    // A trunk and a crown occupy different height intervals. A camera
    // under the canopy can still follow the player without zooming in.
    function cylinder(tree,r,bottom,top) {
      const px=tree.x-x,py=tree.y-y;
      const along=px*u+py*v,side=px*v-py*u;
      if(Math.abs(side)>r)return;
      const half=Math.sqrt(r*r-side*side);
      const start=Math.max(0,(along-half)/planar);
      const end=Math.min(limit,(along+half)/planar);
      if(end<start || z+end*dz<bottom || z+start*dz>top)return;
      const hit=z<bottom?(bottom-z)/dz:start;
      limit=Math.min(limit,Math.max(.35,Math.max(start,hit)-.32));
    }
    for(const tree of trees){
      const base=terrain(tree.x,tree.y),r=tree.size,h=1.7+r*2.6;
      cylinder(tree,r*.09+.18,base,base+h*.73);
      cylinder(tree,r+.18,base+(tree.variant%3===0?h*.25:h-1.4*r),base+h+r*.7);
    }
    const step=Math.max(.24,limit/120);
    for(let i=step;i<=limit+step;i+=step){
      const t=Math.min(limit,i);
      if(terrain(x+t*dx,y+t*dy)+.36>z+t*dz) {
        limit=Math.max(.35,t-step-.25);break;
      }
    }
    return limit;
  }
  function frame(p,w,h,terrain,options={}) {
    const {x,y,yaw}=p,c=Math.cos(yaw),s=Math.sin(yaw);
    const {span,d,tilt,st,ct}=profile(p,w,h);
    const close=1-ramp(45,180,span);
    const z=terrain(x,y)+(p.lift||0);
    const pivot=h*(.5+.116*close*st*clamp(p.lift||0,0,1));
    // Offset the eye along camera-right, retaining the player's world
    // origin for lighting, physics and shadows. The same boom is tested
    // against obstacles. Retraction reduces the offset proportionally.
    const side=clamp(options.shoulder||0,0,1)*ramp(40,74,tilt)*close*
      Math.min(.95/d,.19*w/(d*p.zoom));
    const dir=[s*st+c*side,c*st-s*side,ct];
    let length=d;
    if(options.limit && d<140) {
      const safe=options.limit({x,y,z},dir,d);
      // Preserve the fraction of the boom that was unobstructed when
      // zoom changes. Retract immediately. Ease out in log space so the
      // first frame leaving a wall cannot shrink everything to a dot.
      const goal=Math.min(d,safe);
      const old=(options.previous||d)*d/(options.previousTarget||d);
      const dt=clamp(options.dt??.016,0,.08);
      const release=1-Math.exp(-(options.calm?3.5:5)*dt);
      length=old>=goal-.001 ? goal : Math.min(old*1.35,old*Math.pow(goal/old,release));
    }
    const zoom=p.zoom*d/length;
    const eye=dir.map(a=>a*length);
    const shift=side*length;
    const radius=Math.max(360,span*.86+Math.min(190,span*.53));
    const near=length>210?Math.max(.3,length-radius-300):.09;
    const far=length+radius+300;
    const a=(far+near)/(far-near);
    const lens=[2*zoom/w,2*zoom/h,1/length,1-2*pivot/h];
    const clip=[a-2*near*far/((far-near)*length),a/length,shift,0];
    const screen=(point,lift=0)=>{
      const dx=point.x-x,dy=point.y-y,dz=(point.z??terrain(point.x,point.y))+lift-z;
      const u=c*dx-s*dy,v=s*dx+c*dy;
      const k=1-(v*st+dz*ct)/length;
      return {x:w/2+(u-shift)*zoom/k,y:pivot+(v*ct-dz*st)*zoom/k,visible:k*length>=near,scale:zoom/k};
    };
    function world(px,py,lift=0){
      const u=(px-w/2)/zoom,v=(py-pivot)/zoom;
      // Direction from the eye through the pixel. Intersect the actual
      // height field, including slopes and a bounded sky-ray fallback.
      const ax=u*c+v*ct*s-s*st*length,ay=-u*s+v*ct*c-c*st*length,az=-v*st-eye[2];
      const at=t=>({x:x+eye[0]+t*ax,y:y+eye[1]+t*ay});
      const step=Math.max(1,Math.hypot(ax,ay)),end=1+radius/step;
      const origin=lift-(p.lift||0)-eye[2];
      if(az>=step*.6)return at(end);
      // On a descent the boom can be above ground but BELOW the plane
      // through nearby torsos. Start at the pivot depth, not the flat
      // ground intersection, and allow either sign for a forward crossing.
      let t=lift>0?1:az<0?clamp(origin/az,0,end):1+12/step;
      let previous=0,error=lift>0||az>=0?terrain(x+eye[0],y+eye[1])+lift-z-eye[2]:NaN;
      for(let i=0;i<8;i++){
        const point=at(t);
        const delta=terrain(point.x,point.y)+lift-z-eye[2]-az*t;
        if(Math.abs(delta)<.00001)break;
        const slope=(delta-error)/(t-previous);
        const rate=Number.isFinite(slope)&&Math.abs(slope)>.00001?slope:-az;
        if(Math.abs(rate)<.00001)return at(end);
        const root=t-delta/rate;
        if(root<0 && (lift>0 || az>=0))return at(end);
        const next=clamp(root,0,end);
        if(Math.abs(next-t)<1e-7)break;
        previous=t;error=delta;t=next;
      }
      return at(t);
    }
    function sees(dx,dy,r) {
      const u=c*dx-s*dy-shift,v=s*dx+c*dy;
      if(Math.hypot(dx,dy)>radius+r)return false;
      const depth=length-v*st;
      if(depth+r<near)return false;
      const width=w/(2*zoom*length);
      if(Math.abs(u)>width*depth+r*(1+width))return false;
      const height=Math.max(pivot,h-pivot)/(zoom*length);
      return Math.abs(v*ct)<=height*depth+r*(1+height)+75;
    }
    // Bound a static block in the same basis as the vertex shader. Use
    // the nearest and furthest possible depth, including roofs on hills.
    const halfWidth=w/(2*zoom*length),above=pivot/(zoom*length),below=(h-pivot)/(zoom*length);
    const ac=Math.abs(c),as=Math.abs(s);
    // Project the box onto each frustum plane normal. Using a different
    // corner for width and depth overestimates visibility on diagonal views.
    const rightX=Math.abs(c+halfWidth*st*s),rightY=Math.abs(-s+halfWidth*st*c);
    const leftX=Math.abs(-c+halfWidth*st*s),leftY=Math.abs(s+halfWidth*st*c);
    const topV=Math.abs(above*st-ct),topZ=st+above*ct;
    const bottomV=below*st+ct,bottomZ=Math.abs(below*ct-st);
    function seesBlock(b,clipFog=false){
      const dx=b.x-x,dy=b.y-y,dz=b.z-z;
      const u=c*dx-s*dy-shift,v=s*dx+c*dy,rv=as*b.rx+ac*b.ry;
      const depth=length-v*st-dz*ct,rd=rv*st+b.rz*ct;
      if(depth+rd<near || depth-rd>far)return false;
      const q=depth*halfWidth+ct*halfWidth*b.rz;
      if(u>q+rightX*b.rx+rightY*b.ry || -u>q+leftX*b.rx+leftY*b.ry)return false;
      const up=dz*st-v*ct;
      if(up>depth*above+rv*topV+b.rz*topZ || -up>depth*below+rv*bottomV+b.rz*bottomZ)return false;
      if(!clipFog)return true;
      const ex=Math.max(0,Math.abs(dx-eye[0])-b.rx),ey=Math.max(0,Math.abs(dy-eye[1])-b.ry);
      return ex*ex+ey*ey<=fogEnd*fogEnd;
    }
    const fogScale=1-.5*clamp(options.fog||0,0,1);
    // Do not fog out the entire city when transitioning to a map.
    const fogEnd=Math.max(length+40,length+radius*.55,Math.hypot(length,radius)*fogScale+Math.min(length,radius)*.32);
    return {x,y,z,eye,span,radius,length,targetLength:d,zoom,tilt,screen,world,sees,seesBlock,clip,lens,basis:[c,-s,st,ct],
      fogStart:Math.max(length+10,fogEnd*.29),fogEnd,
      box:{left:x-radius,right:x+radius,top:y-radius,bottom:y+radius}};
  }
  function offset(p,w,h,dx,dy){
    const {d,st,ct}=profile(p,w,h);
    const q=dy/p.zoom,v=q/Math.max(.035,ct+q*st/d);
    const u=dx/p.zoom*(1-v*st/d),c=Math.cos(p.yaw),s=Math.sin(p.yaw);
    return {x:c*u+s*v,y:c*v-s*u};
  }
  return {ramp,resolutionControl,poseTrack,streetZoom,profile,frame,offset,limitEye};
});
