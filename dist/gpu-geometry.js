// Local metres, X east, Y south, Z up. Positions are relative to a tile
// origin so that a GPU float still resolves a wheel at the edge of the atlas.
((root,make)=>{
  if(typeof module==='object' && module.exports)module.exports=make();
  else root.GpuGeometry=make();
})(typeof window==='object'?window:globalThis,()=>{
  'use strict';
  const tau=Math.PI*2;
  const stride=12;
  const colors=new Map();
  function rgb(hex) {
    if(Array.isArray(hex))return hex;
    if(colors.has(hex))return colors.get(hex);
    const n=/^#[a-f0-9]{6}$/i.test(hex)?parseInt(hex.slice(1),16):0x838c89;
    const c=[(n>>16)/255,((n>>8)&255)/255,(n&255)/255];
    if(colors.size<512)colors.set(hex,c);
    return c;
  }
  // Even-odd horizontal strips triangulate concave footprints and courtyards
  // without bridges between rings. Ignore horizontal and duplicate edges.
  function roof(rings,emit) {
    const ys=new Set(),lines=[];
    for(const ring of rings)for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const [x,y]=ring[j],[u,v]=ring[i];
      if(y===v)continue;
      ys.add(y);ys.add(v);
      lines.push({x,y,low:Math.min(y,v),high:Math.max(y,v),slope:(u-x)/(v-y)});
    }
    const levels=[...ys].sort((a,b)=>a-b);
    const at=(e,y)=>e.x+(y-e.y)*e.slope;
    for(let i=1;i<levels.length;i++){
      const a=levels[i-1],b=levels[i],m=(a+b)/2;
      const hits=lines.filter(e=>e.low<m && e.high>m).sort((p,q)=>at(p,m)-at(q,m));
      for(let k=1;k<hits.length;k+=2){
        const l=hits[k-1],r=hits[k],x=at(l,a),u=at(r,a),y=at(l,b),v=at(r,b);
        if(u-x>1e-6)emit(x,a,u,a,v,b);
        if(v-y>1e-6)emit(x,a,v,b,y,b);
      }
    }
  }

  class Mesh {
    constructor(x,y) {this.x=x;this.y=y;this.data=[];this.emitters=[];}
    vertex(p,n,color,kind,u=0,v=0) {
      const c=rgb(color);
      this.data.push(p[0]-this.x,p[1]-this.y,p[2],n[0],n[1],n[2],c[0],c[1],c[2],kind,u,v);
    }
    face(a,b,c,d,color,kind=0,w=1,h=1) {
      const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
      const i=c[0]-a[0],j=c[1]-a[1],k=c[2]-a[2];
      const nx=y*k-z*j,ny=z*i-x*k,nz=x*j-y*i;
      const f=1/(Math.hypot(nx,ny,nz)||1);
      const n=[nx*f,ny*f,nz*f];
      this.vertex(a,n,color,kind);this.vertex(b,n,color,kind,w);this.vertex(c,n,color,kind,w,h);
      if(d){
        this.vertex(a,n,color,kind);this.vertex(c,n,color,kind,w,h);this.vertex(d,n,color,kind,0,h);
      }
    }
    // A tapered prism in object-local axes. Reuse it for bodies and trim.
    body(p,length,width,z,h,color,kind=0,shape=[1,1,0]) {
      const [sx,sy,shift]=shape;
      const base=[],top=[];
      for(const [u,v] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
        base.push(p(u*length/2,v*width/2,z));
        top.push(p(shift+u*sx*length/2,v*sy*width/2,z+h));
      }
      for(let i=0;i<4;i++){
        const j=(i+1)%4;
        this.face(base[i],base[j],top[j],top[i],color,kind);
      }
      this.face(...top,color,kind);
    }
    ground(size,n,height) {
      const grid=[];
      for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
        const x=this.x+i*size/n,y=this.y+j*size/n;
        grid.push([x,y,height(x,y)]);
      }
      const step=n+1;
      for(let j=0;j<n;j++)for(let i=0;i<n;i++){
        const a=i+j*step;
        for(const k of [a,a+1,a+step,a+step,a+1,a+step+1]){
          const p=grid[k];
          this.vertex(p,[0,0,1],'#ffffff',1,(p[0]-this.x)/size,(p[1]-this.y)/size);
        }
      }
    }
    building(rings,edges,height,terrain,color,variant,detail) {
      if(!edges.length)return;
      let low=Infinity,high=-Infinity;
      for(const e of edges){
        const h=terrain(e.x,e.y);
        low=Math.min(low,h);high=Math.max(high,h);
      }
      const z=high+height,foot=low-0.65;
      const wall=['#dec9ac','#c2c5bc','#c99175','#e0d9bf','#c6b096','#e9d4ae'][Math.abs(variant|0)%6];
      // Tile whole storeys between the foundation and the eaves, so the
      // roofline never cuts the top windows in half on a sloping street.
      const floors=Math.max(1,Math.round(height/3.15));
      for(const {x,y,u,v,length} of edges){
        const bays=length<2.2?0:Math.max(1,Math.round(length/3.45));
        // Vary window patterns across buildings without a new attribute.
        // An integer offset leaves the bay edges aligned to each corner.
        const first=this.data.length;
        this.face([x,y,foot],[u,v,foot],[u,v,z],[x,y,z],wall,detail?2:0,bays,floors);
        const offset=Math.abs(Math.round(x*13+y*7))%79;
        if(detail)for(let i=first+10;i<this.data.length;i+=stride)this.data[i]+=offset;
      }
      const n=[0,0,1];
      roof(rings,(x,y,u,v,r,s)=>{
        for(const p of [[x,y,z],[u,v,z],[r,s,z]])this.vertex(p,n,color,detail?3:0,p[0]-this.x,p[1]-this.y);
      });
    }
    lamp(x,y,z,simple=false) {
      const p=(u,v,h)=>[x+u,y+v,z+h];
      this.body(p,.19,.19,-.32,6.86,'#495357',0,[.52,.52,0]);
      if(!simple)this.body(p,.30,.30,-.15,.78,'#566263');
      this.body(p,.47,.47,6.48,.32,'#ffdda0',5,[1.32,1.32,0]);
      if(!simple)this.body(p,.68,.68,6.8,.18,'#41515a',0,[.42,.42,0]);
      this.emitters.push([x,y,z+6.66]);
    }
    // One depth-tested quad per bulb. The shader faces it toward the eye.
    appendHalos() {
      for(const p of this.emitters){
        for(const [u,v] of [[-1,-1],[1,-1],[-1,1],[-1,1],[1,-1],[1,1]])
          this.vertex(p,[0,0,1],'#ffd688',6,u,v);
      }
    }
    tree(x,y,z,r,seed) {
      const conifer=seed%3===0,h=1.7+r*2.6;
      const crown=['#387258','#8a9a48','#508050','#305e49','#839a47','#64854d'][Math.abs(seed)%6];
      const count=6;
      const ring=(radius,up)=>Array.from({length:count},(_,i)=>{
        const a=tau*i/count+seed;
        const scale=radius*(1+.095*Math.sin(a*7+up));
        return [x+Math.cos(a)*scale,y+Math.sin(a)*scale,z+up+.09*radius*Math.cos(a*2+up)];
      });
      const band=(a,b,color,tier=-1)=>{
        for(let i=0;i<count;i++){
          const j=(i+1)%count;
          const first=this.data.length;
          this.face(a[i],a[j],b[j],b[i],color,tier<0?0:9);
          if(tier>=0){
            // Taper the texture coordinates with the crown. Each face
            // carries its own colour phase, with no extra vertices.
            const phase=(i+tier+Math.abs(seed))%4;
            for(let u=first+10;u<this.data.length;u+=stride)
              this.data[u]=phase+(this.data[u+1] ? .5 : this.data[u]);
          }
        }
      };
      band(ring(r*0.09,-0.25),ring(r*0.052,h*0.73),'#634e39');
      if(conifer){
        for(let i=0;i<3;i++)band(ring(r*(1-i*0.19),h*(0.25+0.21*i)),ring(0.04,h*(0.72+0.2*i)),crown,i);
      }else{
        const a=ring(0.12*r,h-1.4*r),b=ring(r,h-r*0.65),c=ring(r*0.83,h+0.15*r);
        band(a,b,crown);band(b,c,crown);band(c,ring(0.08*r,h+r*0.66),crown);
      }
    }
    actor(obj,terrain,far=false) {
      const {x,y,angle=0,color='#547892'}=obj;
      const pedestrian=obj.type==='foot',h=terrain(x,y)+(obj.altitude||0);
      const c=Math.cos(angle),s=Math.sin(angle);
      const pitch=pedestrian?0:(terrain(x+c,y+s)-terrain(x-c,y-s))/2;
      const roll=pedestrian?0:(terrain(x-s,y+c)-terrain(x+s,y-c))/2;
      const local=(dx=0,dy=0)=>(u,v,z)=>[x+(u+dx)*c-(v+dy)*s,y+(u+dx)*s+(v+dy)*c,h+z+(u+dx)*pitch+(v+dy)*roll];
      const body=local();
      if(obj.type==='crate') {
        this.body(body,1.28,.8,0,.53,'#565f3a');
        this.body(body,1.31,.84,.53,.08,'#85915a');
        for(const side of [-.45,.45])this.body(local(side),.1,.86,.06,.57,'#b8aa78');
        return;
      }
      if(['kayak','jetski','motorboat'].includes(obj.type)) {
        const kayak=obj.type==='kayak',l=obj.type==='motorboat'?3.9:kayak?3.5:2.6,w=kayak ? .72 : l*.42;
        this.body(body,l*.82,w*.67,-.16,.52,color,0,[1.22,1.46,0]);
        this.body(local(-.2),l*.64,w*.76,.36,.08,'#303a3d');
        if(!kayak)this.body(local(.48),.75,w*.79,.42,.48,'#d7e1d9',0,[.72,.92,-.1]);
        return;
      }
      if(['bicycle','mountainbike','scooter','motorcycle'].includes(obj.type)) {
        this.body(body,1.24,.19,.34,.23,color);
        this.body(local(-.15),.47,.22,.71,.12,'#233038');
        this.body(local(-.15),.075,.075,.52,.2,color);
        this.body(local(.55),.085,.085,.38,.6,color);
        this.body(local(.55),.08,.67,.95,.07,'#364552');
        for(const end of [-.68,.68]){
          const wheel=local(end);
          const point=(a,v)=>wheel(.32*Math.sin(a),v,.322+.32*Math.cos(a));
          for(let i=0;i<10;i++){
            const a=tau*i/10,b=tau*(i+1)/10;
            this.face(point(a,-.07),point(b,-.07),point(b,.07),point(a,.07),'#21252b');
            for(const v of [-.07,.07])this.face(point(a,v),point(b,v),wheel(0,v,.32),null,'#485259');
          }
        }
        return;
      }
      if(obj.type==='plane' || obj.type==='helicopter') {
        this.body(body,6.6,1.44,.32,1.58,color,0,[.67,.82,.39]);
        this.body(local(1.86),1.8,1.51,.94,.83,'#37556a',0,[.67,.75,-.42]);
        this.body(local(-2.87),1.42,.24,1.31,1.78,color,0,[.44,.85,-.37]);
        if(obj.type==='plane')this.body(body,1.68,10.5,.87,.19,color);
        else {
          this.body(body,.16,.16,1.9,1.15,'#343c42');
          this.body(body,.19,9.3,3,.12,'#343c42');
        }
        return;
      }
      if(obj.type==='van' || obj.type==='tractor') {
        this.body(body,4.35,1.95,.36,.8,color);
        this.body(local(.78),1.91,1.81,1.16,1.25,'#385166',0,[.85,.9,-.08]);
        this.body(local(.71),1.72,1.78,2.4,.15,color);
        if(obj.type==='van')this.body(local(-1.04),2.22,1.99,1.16,1.4,color);
        for(const side of [-1,1])for(const end of [-1,1])
          this.body(local(end*1.35,side*.93),.78,.32,0,.78,'#25272a');
        return;
      }
      if(pedestrian) {
        if(far){this.body(body,0.42,0.48,0,1.7,color);return;}
        const stride=obj.stride||0;
        this.body(body,0.31,0.46,0.81,0.66,color,0,[1,1.08,0]);
        this.body(body,0.23,0.23,1.44,0.27,'#d3a27b');
        this.body(local(-0.02),0.25,0.25,1.64,0.12,'#3e302a');
        for(const side of [-1,1]) {
          const step=side*stride,lift=Math.max(0,step)*0.36;
          this.body(local(step,side*0.12),0.19,0.19,0.09+lift,0.74-lift,'#334354',0,[1.14,1.06,-step]);
          this.body(local(step+0.045,side*0.12),0.29,0.18,lift,0.12,'#222831');
          this.body(local(-step,side*0.29),0.16,0.15,0.76,0.64,color,0,[1,1,step]);
          this.body(local(-step,side*0.29),0.13,0.13,0.65,0.14,'#d3a27b');
        }
        return;
      }
      const l=obj.length||4.45,w=obj.width||1.82,tall=obj.tall?1.32:1;
      if(far){this.body(body,l,w,0.1,1.28*tall,color,0,[0.83,0.89,0]);return;}
      // Taper the sills and bevel the corners. The belt line catches
      // light separately from the vertical panels when the car turns.
      const hull=(a,b,z)=>{
        const X=l*a*.5,Y=w*b*.5;
        return [[-X,-Y*.84],[-X+.14,-Y],[X-.19,-Y],[X,-Y*.8],
          [X,Y*.8],[X-.19,Y],[-X+.14,Y],[-X,Y*.84]].map(([u,v])=>body(u,v,z));
      };
      const panels=(low,high,paint,kind)=>{
        for(let i=0;i<8;i++){
          const j=(i+1)%8;
          this.face(low[i],low[j],high[j],high[i],paint,kind);
        }
      };
      const sill=hull(.97,.96,.2),bumper=hull(1,1,.41),
        flank=hull(.987,1,.39+.39*tall),belt=hull(.931,.942,.39+.53*tall);
      panels(sill,bumper,'#303a3f',0);panels(bumper,flank,color,7);panels(flank,belt,color,7);
      this.face(belt[1],belt[2],belt[5],belt[6],color,7);
      this.face(belt[0],belt[1],belt[6],belt[7],color,7);
      this.face(belt[2],belt[3],belt[4],belt[5],color,7);
      this.body(local(-0.19),l*0.66,w*0.94,0.39+0.53*tall,0.51*tall,'#294051',8,[0.64,0.83,-0.07]);
      this.body(local(-0.26),l*0.44,w*0.804,0.39+1.03*tall,0.075,color,7,[.94,.945,0]);
      // Rear pillars follow the sloping hatch.
      for(const sign of [-1,1]){
        const glass=(u,z)=>body(-.19-.33*l+(.33*l*.36-.07)*z-.006,
          sign*w*.47*(1-.17*z)*u,.39+(.53+.51*z)*tall);
        this.face(glass(.879,0),glass(1,0),glass(1,1),glass(.879,1),color,7);
      }
      this.body(local(-l*.496),.10,w*.965,.29,.115,'#414b51',7);
      this.body(local(-l*.493),.06,w*.843,.753,.037,'#858887',7);
      this.body(local(-l*.49),.09,w*.39,.48,.24,'#161c24');
      this.body(local(-l*.499),.058,.46,.514,.143,'#d8e0df');
      this.body(local(-l*.504),.024,.32,.558,.046,'#626c75');
      for(const side of [-1,1]){
        this.body(local(-0.18,side*w*0.418),0.105,0.16,0.4+0.53*tall,0.53*tall,color);
        this.body(local(l*0.18,side*w*0.525),0.2,0.22,0.98,0.12,color);
        this.body(local(l*0.493,side*w*0.324),0.085,w*0.217,0.57,0.156,'#fff3c7',obj.lights?4:0);
        this.body(local(-l*.493,side*w*.318),.089,w*.25,.508,.19,obj.brake?'#ff5140':'#bf3328',obj.brake||obj.lights?4:0);
        this.body(local(-l*.505,side*w*.235),.038,w*.055,.535,.101,'#dfbaa5');
        this.body(local(-.83,side*w*.399),.105,.14,.4+.53*tall,.5*tall,color,7,[1,.86,.13]);
        for(const end of [-1,1]){
          const wheel=local(end*l*0.32,side*w*0.478);
          const point=(a,r,d)=>wheel(r*Math.sin(a),side*d,0.342+r*Math.cos(a));
          for(let i=0;i<10;i++){
            const a=i*tau/10,b=(i+1)*tau/10;
            this.face(point(a,0.34,-0.19),point(b,0.34,-0.19),point(b,0.34,0.093),point(a,0.34,0.093),'#192127');
            this.face(point(a,0.34,0.093),point(b,0.34,0.093),point(b,0.19,0.094),point(a,0.19,0.094),'#1e2328');
            this.face(point(a,0.19,0.094),point(b,0.19,0.094),point(0,0,0.098),null,'#acb6bc');
          }
        }
      }

    }
  }
  return {Mesh,stride,roof,rgb};
});
