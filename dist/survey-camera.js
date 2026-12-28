// Coordinates stay in the local game's projection. A scale is CSS pixels per world unit.
((root,factory)=>{
  if(typeof module==='object' && module.exports) module.exports=factory();
  else root.SurveyCamera=factory();
})(typeof window==="object"?window:globalThis,()=>{
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const ease=t=>{t=clamp(t,0,1);return t*t*(3-2*t);};
  const mix=(a,b,t)=>a+(b-a)*t;
  const scale=(a,b,t)=>Math.exp(mix(Math.log(a),Math.log(b),t));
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
      tilt:from.tilt*(1-up)+to.tilt*down,yaw:from.yaw*(1-up)+to.yaw*down,
      cloud:ease((elapsed-850)/660)*(1-ease((elapsed-1860)/770))*(sameRegion?0.65:1)};
  }
  return {offset,bounds,limit,zoomAt,flight,scale,ease};
});
