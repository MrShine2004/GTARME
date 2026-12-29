// Coordinates stay in the local game's projection. A scale is CSS pixels per world unit.
((root,factory)=>{
  if(typeof module==='object' && module.exports) module.exports=factory();
  else root.SurveyCamera=factory();
})(typeof window==="object"?window:globalThis,()=>{
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const ease=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
  const mix=(a,b,t)=>a+(b-a)*t;
  const scale=(a,b,t)=>Math.exp(mix(Math.log(a),Math.log(b),t));
  // A positive yaw turns the world clockwise. Work on the shortest arc even
  // when the vehicle heading wraps or the player makes multiple revolutions.
  const wrap = a => Math.atan2(Math.sin(a),Math.cos(a));
  function followYaw(yaw,heading,dt,calm=false) {
    const gap=wrap(-Math.PI/2-heading-yaw);
    // A long frame or releasing free look behind the car must not spin
    // the whole scene in a single frame. Manual orbit stays one-to-one.
    const elapsed=clamp(dt,0,.1);
    const cap=(calm?70:120)*Math.PI/180*elapsed;
    const turn=gap*(1-Math.exp(-(calm?3:5)*elapsed));
    return wrap(yaw+clamp(turn,-cap,cap));
  }

  // Screen Y is compressed after rotation. Preserve analogue stick magnitude
  // while keeping the projected walking direction aligned with the stick.
  function movement(x,y,yaw,scaleY) {
    const strength=Math.min(1,Math.hypot(x,y));
    if(!strength) return {x:0,y:0};
    y/=scaleY;
    const c=Math.cos(yaw),s=Math.sin(yaw),k=strength/Math.hypot(x,y);
    return {x:(x*c+y*s)*k,y:(y*c-x*s)*k};
  }

  // The pivot is slightly below centre on desktop. The terrain sampler
  // expects an unrotated plane, while streaming needs the world-space AABB.
  function driveFrame({x,y,zoom,yaw},width,height,scaleY,anchorY) {
    const c=Math.cos(yaw),s=Math.sin(yaw),cx=width/2,cy=anchorY*height;
    const zy=zoom*scaleY;
    const a=c*zoom,b=s*zy,d=c*zy,g=-s*zoom;
    function transform(ctx,rx,ry=rx) {
      ctx.setTransform(rx*a,ry*b,rx*g,ry*d,rx*(cx-a*x-g*y),ry*(cy-b*x-d*y));
    }
    function screen(point) {
      const dx=point.x-x,dy=point.y-y;
      return {x:cx+a*dx+g*dy,y:cy+b*dx+d*dy};
    }
    function world(u,v) {
      const dx=(u-cx)/zoom,dy=(v-cy)/zy;
      return {x:x+c*dx+s*dy,y:y+c*dy-s*dx};
    }
    const plane={left:x-cx/zoom,right:x+cx/zoom,top:y-cy/zy,bottom:y+(height-cy)/zy};
    const center=world(cx,height/2);
    const w=width/(2*zoom),h=height/(2*zy);
    const ex=w*Math.abs(c)+h*Math.abs(s),ey=h*Math.abs(c)+w*Math.abs(s);
    const box={left:center.x-ex,right:center.x+ex,top:center.y-ey,bottom:center.y+ey};
    return {c,s,plane,box,transform,screen,world,center:{...center,yaw,zoom},halfWidth:w,halfHeight:h};
  }

  // Cast from the actor towards the camera, ending at the roof height.
  // Two flanking rays cover the sides of a vehicle or the player's shoulders.
  function obscures(rings,actor,radius,c,s,rise,rayBuilding) {
    for(const side of [0,-radius,radius]){
      const x=actor.x+side*c-radius*s,y=actor.y-side*s-radius*c;
      if(rayBuilding(rings,x,y,s,c,rise+2*radius)!==null)return true;
    }
    return false;
  }

  // Labels are anchored in world or room coordinates. Remove both the
  // in-plane rotation and the vertical squash, retaining the local scale.
  // The caller owns save/restore.
  function upright(ctx,x,y) {
    const m=ctx.getTransform?.();
    if(!m)return;
    const scale=Math.hypot(m.a,m.c);
    ctx.setTransform(scale,0,0,scale,m.a*x+m.c*y+m.e-scale*x,m.b*x+m.d*y+m.f-scale*y);
  }

  function offset(state,dx,dy) {
    const c=Math.cos(state.yaw),s=Math.sin(state.yaw);
    dy/=Math.cos(state.tilt*Math.PI/180);
    return {x:(c*dx+s*dy)/state.zoom,y:(c*dy-s*dx)/state.zoom};
  }
  function bounds(state,w,h) {
    const a=offset(state,w/2,h/2), b=offset(state,-w/2,h/2);
    const x=Math.max(Math.abs(a.x),Math.abs(b.x)),y=Math.max(Math.abs(a.y),Math.abs(b.y));
    return {left:state.x-x,right:state.x+x,top:state.y-y,bottom:state.y+y};
  }
  function limit(p,area) {
    p.x=clamp(p.x,area.left,area.right);
    p.y=clamp(p.y,area.top,area.bottom);
    return p;
  }
  function zoomAt(state,zoom,dx,dy) {
    const a=offset(state,dx,dy);
    state.zoom=zoom;
    const b=offset(state,dx,dy);
    state.x+=a.x-b.x;
    state.y+=a.y-b.y;
  }
  // The trip has three phases. Never interpolate over the empty gaps
  // between the independent world projections in the atlas.
  function flight(from,to,elapsed,w,h,sameRegion) {
    const gap=Math.hypot(to.x-from.x,to.y-from.y);
    const high=Math.min(from.zoom,to.zoom,Math.min(w,h)/Math.max(1800,sameRegion?gap*1.25:4800));
    const up=ease(elapsed/1400), down=ease((elapsed-2000)/1200);
    const t=sameRegion?ease((elapsed-1200)/950):Number(elapsed>=1700);
    return {x:mix(from.x,to.x,t),y:mix(from.y,to.y,t),
      zoom:scale(scale(from.zoom,high,up),to.zoom,down),
      tilt:from.tilt*(1-up)+to.tilt*down,yaw:wrap(from.yaw+wrap(to.yaw-from.yaw)*ease((elapsed-300)/2400)),
      cloud:ease((elapsed-850)/660)*(1-ease((elapsed-1860)/770))*(sameRegion?0.65:1)};
  }
  return {driveFrame,obscures,upright,movement,followYaw,wrap,offset,bounds,limit,zoomAt,flight,scale,ease};
});
