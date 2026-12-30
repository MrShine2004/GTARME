// Local metres, X east, Y south, Z up. Positions are relative to a tile
// origin so that a GPU float still resolves a wheel at the edge of the atlas.
((root,make)=>{
  if(typeof module==='object' && module.exports)module.exports=make();
  else root.GpuGeometry=make();
})(typeof window==='object'?window:globalThis,()=>{
  'use strict';
  const tau=Math.PI*2;
  const stride=12;
  const colors=new Map(),shells=new Map(),outfits=new Map();
  const faces=['#d3a27b','#daaa84','#c68e66','#aa7255','#e3b699','#bd8867'];
  const hairTones=['#372d2b','#875739','#57433b','#29272c','#c09a67','#837b70'];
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

  // Cosmetic suspension only. No changes to the camera, contact points
  // or vehicle physics. Slopes are vertical displacement per local metre.
  function suspension(state,car,dt,metres,calm){
    const ease=1-Math.exp(-Math.max(0,dt)*9);
    const pitch=calm?0:Math.min(.022,Math.max(-.026,(car.accel||0)*.0038));
    const roll=calm?0:Math.min(.044,Math.max(-.044,(car.yawRate||0)*(car.speed||0)*metres*.005));
    state.pitch+=(pitch-state.pitch)*ease;
    state.roll+=(roll-state.roll)*ease;
  }

  // Use presented positions, including network interpolation. Motion across
  // the axle (skidding) does not roll the wheel. UVs move against travel.
  const wheelTracks=new WeakMap();
  function wheelPhase(track,pose,now) {
    let state=wheelTracks.get(track);
    if(!state) {
      state={x:pose.x,y:pose.y,time:now,phase:0};
      wheelTracks.set(track,state);
    }
    const elapsed=now-state.time,dx=pose.x-state.x,dy=pose.y-state.y;
    if(elapsed>0 && elapsed<350 && dx*dx+dy*dy<(1+elapsed*.1)**2){
      const heading=pose.angle||0;
      state.phase=(state.phase-(dx*Math.cos(heading)+dy*Math.sin(heading))/.34)%tau;
    }
    state.x=pose.x;state.y=pose.y;state.time=now;
    return state.phase;
  }

  function gableEnds(edges){
    let shortest=0;
    for(let i=0;i<4;i++){
      const a=edges[i],b=edges[(i+1)%4];
      if(a.length<4 || a.length>38 || Math.abs(a.dx*b.dx+a.dy*b.dy)>.12*a.length*b.length)return null;
      if(a.length<edges[shortest].length)shortest=i;
    }
    return edges[shortest].length<=17 ? [edges[shortest],edges[(shortest+2)%4]] : null;
  }

  // Append complete vertices directly into upload memory. Tile builders
  // can also edit attributes of the most recently appended faces.
  class ActorVertices {
    constructor(capacity=4096){this.buffer=new Float32Array(capacity);this.length=0;}
    push(x,y,z,nx,ny,nz,r,g,b,material,u,v){
      let a=this.buffer,i=this.length;
      if(i+stride>a.length){
        this.buffer=new Float32Array(a.length*2);
        this.buffer.set(a);
        a=this.buffer;
      }
      a[i++]=x;a[i++]=y;a[i++]=z;a[i++]=nx;a[i++]=ny;a[i++]=nz;
      a[i++]=r;a[i++]=g;a[i++]=b;a[i++]=material;a[i++]=u;a[i++]=v;
      this.length=i;
    }
  }
  class Mesh {
    constructor(x,y,vertices=0) {
      this.x=x;this.y=y;this.data=vertices?new ActorVertices(vertices*stride):[];this.emitters=[];
    }
    // Growth replaces the backing array. Only hold this reference between pushes.
    get values(){return this.data.buffer??this.data;}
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
      this.grid={size,n,points:grid};
      const step=n+1;
      for(let j=0;j<n;j++)for(let i=0;i<n;i++){
        const a=i+j*step;
        for(const k of [a,a+1,a+step,a+step,a+1,a+step+1]){
          const p=grid[k];
          this.vertex(p,[0,0,1],'#ffffff',1,(p[0]-this.x)/size,(p[1]-this.y)/size);
        }
      }
    }
    roadMarkings(segments) {
      // Interpolate on the same pair of triangles as ground(). Sampling
      // the DEM again could bury the markings at an intermediate height.
      const {size,n,points}=this.grid,step=n+1;
      const paint=(x,y)=>{
        const u=(x-this.x)/size,v=(y-this.y)/size;
        const i=Math.max(0,Math.min(n-1,Math.floor(u*n)));
        const j=Math.max(0,Math.min(n-1,Math.floor(v*n)));
        const a=i+j*step,s=u*n-i,t=v*n-j;
        const b=points[a+1][2],c=points[a+step][2];
        const z=s+t<=1 ? points[a][2]*(1-s-t)+b*s+c*t :
          points[a+step+1][2]*(s+t-1)+b*(1-t)+c*(1-s);
        this.vertex([x,y,z+.024],[0,0,1],'#ede8d1',11,u,v);
      };
      for(const {road,x,y,dx,dy,length,startAt} of segments){
        const twoWay=road.width>=6 && /^(primary|secondary|tertiary|residential|unclassified)$/.test(road.kind);
        if(road.paving!=='asphalt' || (!twoWay && road.width<6.5) || !length ||
           /^(yes|true|1|-1)$/.test(road.oneway))continue;
        const ux=dx/length,uy=dy/length;
        const crossX=-uy*.078,crossY=ux*.078;
        // Bound very long roads to this tile. Use chainage for a continuous
        // pattern across feature vertices and the dash midpoint for ownership.
        const centre=(this.x+size/2-x)*ux+(this.y+size/2-y)*uy;
        const radius=size*.71+3,period=6;
        const start=Math.max(0,centre-radius),end=Math.min(length,centre+radius);
        for(let d=start-(start+startAt)%period;d<end;d+=period){
          const a=Math.max(0,d),b=Math.min(length,d+2.55);
          if(b<=a)continue;
          const cx=x+(a+b)*.5*ux,cy=y+(a+b)*.5*uy;
          if(cx<this.x||cx>=this.x+size||cy<this.y||cy>=this.y+size)continue;
          const ax=x+a*ux,ay=y+a*uy,bx=x+b*ux,by=y+b*uy;
          paint(ax-crossX,ay-crossY);paint(bx-crossX,by-crossY);paint(bx+crossX,by+crossY);
          paint(ax-crossX,ay-crossY);paint(bx+crossX,by+crossY);paint(ax+crossX,ay+crossY);
        }
      }
      this.shadowStart=this.data.length/stride;
    }
    building(rings,edges,height,terrain,color,variant,detail,kind) {
      if(!edges.length)return;
      let low=Infinity,high=-Infinity;
      for(const e of edges){
        const h=terrain(e.x,e.y);
        low=Math.min(low,h);high=Math.max(high,h);
      }
      // Preserve the collision envelope. Fit a ridge only inside simple,
      // nearly rectangular low-rise footprints with no inner courtyards.
      const peak=high+height,foot=low-.65;
      const ends=detail && rings.length===1 && edges.length===4 && height>=3.55 && height<=9 &&
        high-low<1.6 && !['industrial','church','garage'].includes(kind) && gableEnds(edges);
      const rise=ends ? Math.min(height*.245,ends[0].length*.19,2) : 0;
      const z=peak-rise;
      const wall=['#e6c6a5','#b6c4be','#c98461','#ebdec0','#a4bbcd','#e0b07e','#d1b3ac','#b6b495'][Math.abs(variant|0)%8];
      // Tile whole storeys between the foundation and the eaves, so the
      // roofline never cuts the top windows in half on a sloping street.
      const floors=Math.max(1,Math.round((height-rise)/3.15));
      for(const {x,y,u,v,length} of edges){
        const bays=length<2.2?0:Math.max(1,Math.round(length/3.45));
        // Vary window patterns across buildings without a new attribute.
        // An integer offset leaves the bay edges aligned to each corner.
        const first=this.data.length;
        this.face([x,y,foot],[u,v,foot],[u,v,z],[x,y,z],wall,detail?2:0,bays,floors);
        const offset=Math.abs(Math.round(x*13+y*7))%79;
        if(detail){
          const data=this.values;
          for(let i=first+10;i<this.data.length;i+=stride)data[i]+=offset;
        }
      }
      if(ends){
        const end=e=>{
          const a=[e.x,e.y,z],b=[e.u,e.v,z],c=[(e.x+e.u)*.5,(e.y+e.v)*.5,peak];
          this.face(a,b,c,null,wall);
          return [a,b,c];
        };
        const [a,b,p]=end(ends[0]),[c,d,q]=end(ends[1]);
        this.face(b,c,q,p,color,3,Math.hypot(b[0]-c[0],b[1]-c[1]));
        this.face(d,a,p,q,color,3,Math.hypot(d[0]-a[0],d[1]-a[1]));
        return;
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
      const crown=['#387258','#839d49','#508555','#305e49','#95a54c','#698d49'][Math.abs(seed)%6];
      const spin=seed+x*.17+y*.093;
      const ring=(radius,up,n=6,angle=spin,dx=0,dy=0)=>Array.from({length:n},(_,i)=>{
        const a=tau*i/n+angle;
        const scale=radius*(1+.095*Math.sin(a*7+up));
        return [x+dx+Math.cos(a)*scale,y+dy+Math.sin(a)*scale,z+up+.09*radius*Math.cos(a*2+up)];
      });
      const base=ring(r*.093,-.25),stem=ring(r*.049,h*.75);
      for(let i=0;i<6;i++){
        const j=(i+1)%6;
        this.face(base[i],base[j],stem[j],stem[i],'#614c39');
      }
      const first=this.data.length/stride;
      if(conifer){
        for(let tier=0;tier<3;tier++){
          const low=ring(r*(1-tier*.19),h*(.25+.21*tier));
          const height=h*(.72+.2*tier);
          const tips=ring(r*.17,height-r*.136);
          for(let i=0;i<6;i+=2)tips[i]=[x,y,z+height];
          for(let i=0;i<6;i++){
            const start=this.data.length,j=(i+1)%6;
            this.face(low[i],low[j],tips[j],tips[i],crown,9);
            const phase=(i+tier+Math.abs(seed))%4;
            const data=this.values;
            for(let u=start+10;u<this.data.length;u+=stride)
              data[u]=phase+(data[u+1] ? .5 : data[u]);
          }
        }
      }else{
        // Split the original 36 crown triangles into a rounded centre
        // (20) and two lower clumps (8 each). The trunk stays at x,y.
        const leaf=(a,b,c)=>this.face(a,b,c,null,crown,10);
        const width=r*(.87+.09*Math.sin(spin));
        const low=ring(width,h-.94*r,5),high=ring(width*.9,h+.02*r,5,spin+tau/10);
        const root=[x,y,z+h-1.6*r],peak=[x+.14*r*Math.cos(spin),y+.14*r*Math.sin(spin),z+h+.68*r];
        for(let i=0;i<5;i++){
          const j=(i+1)%5;
          leaf(root,low[j],low[i]);leaf(low[i],low[j],high[i]);
          leaf(low[j],high[j],high[i]);leaf(high[i],high[j],peak);
        }
        for(const side of [-1,1]){
          const a=spin+.27*side,dx=side*.62*r*Math.cos(a),dy=side*.62*r*Math.sin(a);
          const mid=h-r*(1.06+side*.19);
          const rim=ring(.56*r,mid,4,a,dx,dy);
          const bottom=[x+dx*.7,y+dy*.7,z+mid-.59*r],top=[x+dx,y+dy,z+mid+.89*r];
          for(let i=0;i<4;i++){
            const j=(i+1)%4;
            leaf(bottom,rim[j],rim[i]);leaf(rim[i],rim[j],top);
          }
        }
      }
      // Cool lower foliage and brighten the sun-facing tips.
      const data=this.values;
      for(let u=first*stride;u<this.data.length;u+=stride){
        const level=Math.min(1,Math.max(0,(data[u+2]-z)/h));
        const value=.55+.49*level+.078*data[u+5];
        data[u+6]*=value*(.73+.35*level);
        data[u+7]*=value;
        data[u+8]*=value*(1.45-.51*level);
        if(!conifer){
          data[u+10]=(data[u]+data[u+1]*.45)/28;
          data[u+11]=(data[u+2]+data[u+1]*.65)/28;
        }
      }
      (this.crowns??=[]).push({first,end:this.data.length/stride,z,h,phase:x*.135+y*.213+seed*.97});
    }
    // Build the rigid shell in local coordinates. Lights are small separate
    // faces on the body, while steering and wheel spin remain independent.
    shell(l,w,style,color,lights,brake) {
      const suv=/suv/i.test(style),classic=/classic|upright|samara/i.test(style);
      const hatch=/hatch|samara/i.test(style),lift=style==='liftback';
      const rear=suv?-.464:hatch?-.433:lift?-.41:classic?-.31:-.345;
      const rearTop=rear+(suv ? .048:hatch ? .092:classic ? .074:lift ? .19:.142);
      const front=classic ? .232:.264,frontTop=classic ? .121:.078;
      const waist=suv?1.07:classic ? .891:.928,top=waist+(suv ? .613:classic ? .497:.478);
      const local=(dx=0,dy=0)=>(u,v,z)=>[u+dx,v+dy,z];
      // A printed lens, trim or plate needs just its exterior face.
      const rearPanel=(x,y,width,z,height,paint,kind=0)=>{
        const a=y-width*.5,b=y+width*.5;
        this.face([x,b,z],[x,a,z],[x,a,z+height],[x,b,z+height],paint,kind);
      };
      const hull=(a,b,z)=>{
        const X=l*a*.5,Y=w*b*.5;
        return [[-X,-Y*.84],[-X+.14,-Y],[X-.19,-Y],[X,-Y*.8],
          [X,Y*.8],[X-.19,Y],[-X+.14,Y],[-X,Y*.84]].map(([u,v])=>[u,v,z]);
      };
      const panels=(low,high,paint,kind)=>{
        for(let i=0;i<8;i++){
          const j=(i+1)%8;
          this.face(low[i],low[j],high[j],high[i],paint,kind);
        }
      };
      const sill=hull(.949,.935,suv ? .258:.195),bumper=hull(1,1,suv ? .475:.395);
      const flank=hull(.99,1,waist-.131),belt=hull(.94,.948,waist);
      panels(sill,bumper,'#212b33',0);panels(bumper,flank,color,7);panels(flank,belt,color,7);
      this.face(belt[1],belt[2],belt[5],belt[6],color,7);
      this.face(belt[0],belt[1],belt[6],belt[7],color,7);
      this.face(belt[2],belt[3],belt[4],belt[5],color,7);
      const roofLength=(frontTop-rearTop)*l,mid=(frontTop+rearTop)*l/2;
      const glass=(u,v,t)=>[
        l*((rear+(rearTop-rear)*t)*(1-u)+(front+(frontTop-front)*t)*u),
        v*w*(.466-t*(classic ? .047:.072)),waist+(top-waist)*t
      ];
      // Adjacent faces share exact edges. Pillars never fight a coplanar window.
      for(const side of [-1,1]){
        const splits=[0,.117,.491,.55,.932,1];
        for(let i=0;i<5;i++){
          let a=splits[i],b=splits[i+1];
          if(side>0)[a,b]=[b,a];
          const pane=i%2===1;
          this.face(glass(a,side,0),glass(b,side,0),glass(b,side,1),glass(a,side,1),
            pane?'#273c4d':i===2?'#18232b':color,pane?8:i===2?0:7);
        }
        const u=side<0?0:1;
        for(const [a,b] of [[-1,-.9],[-.9,.9],[.9,1]]){
          const pane=a===-.9;
          this.face(glass(u,a*side,0),glass(u,b*side,0),glass(u,b*side,1),glass(u,a*side,1),
            pane?'#253848':color,pane?8:7);
        }
        this.body(local(l*front*.74,side*w*.516),.188,.192,waist+.052,.093,'#202e39',0,[.84,.93,0]);
        for(const u of [.38,.64]){
          if(style==='shortSuv' && u<.5)continue;
          this.body(local(l*(rear+(front-rear)*u),side*w*.49),.158,.032,waist-.117,.029,'#343c42');
        }
        if(suv)this.body(local(mid,side*w*.333),roofLength*.9,.061,top+.033,.056,'#263039');
        this.body(local(l*.493,side*w*.317),.087,w*.219,waist-.307,.142,'#fff3c7',lights?4:0);
        const z=waist-.316;
        this.body(local(-l*.493,side*w*.319),.084,w*.246,z,.17,'#661f24');
        const lens=-l*.493-.046;
        rearPanel(lens,side*w*.314,w*.207,z+.058,.085,brake?'#ff6146':'#b72124',brake||lights?4:0);
        rearPanel(lens,side*w*.263,w*.106,z+.017,.032,'#d7c6ae');
        rearPanel(lens,side*w*.395,w*.045,z+.017,.032,'#eb8736');
      }
      this.body(local(mid),roofLength+.044,w*(classic ? .85:.804),top-.01,.071,color,7,[.94,.945,0]);
      this.body(local(rear*l),.062,w*.877,waist+.002,.038,'#253139');
      this.body(local(rearTop*l-.036),.077,.46,top-.036,.034,brake?'#ff4426':'#651c19',brake?4:0);
      if(hatch||lift)this.body(local(rearTop*l-.04),.16,w*.817,top+.027,.042,color,7);
      this.body(local(-l*.495),.108,w*.91,bumper[0][2]-.064,.095,'#283139');
      rearPanel(-l*.501,0,w*.376,waist-.37,.205,'#18212b');
      rearPanel(-l*.502,0,.49,waist-.337,.136,'#e4e6df');
      rearPanel(-l*.503,0,.318,waist-.292,.041,'#505869');
      rearPanel(-l*.501,0,.115,waist-.115,.047,'#acb8bb');
      this.body(local(l*.495),.047,w*.41,waist-.344,.166,'#1c2630');
    }
    // Skin and jacket are rigid in torso space. Only the limb pose and
    // the transform of this small reusable mesh change during a stride.
    torso(role,color,skin,look,winter){
      const local=(x=0,y=0)=>(u,v,z)=>[x+u,y+v,z];
      const uniform=role==='police'||role==='security',worker=role==='worker';
      const fabric=rgb(color),trim=fabric.map(n=>.056+n*.51);
      const hair=hairTones[look%hairTones.length];
      const ring=(x,z,rx,ry)=>Array.from({length:8},(_,i)=>
        [x+rx*Math.cos(i*tau/8),ry*Math.sin(i*tau/8),z]);
      const band=(a,b,tint)=>{
        for(let i=0;i<8;i++){
          const j=(i+1)%8;
          this.face(a[i],a[j],b[j],b[i],tint);
        }
      };
      const waist=ring(0,.91,.142,.197),chest=ring(.018,1.31,.164,.251);
      const neck=ring(.035,1.435,.109,.128);
      band(ring(0,.77,.15,.21),waist,'#334354');
      band(waist,chest,color);
      band(chest,neck,color);
      band(ring(.035,1.427,.095,.105),ring(.04,1.55,.085,.094),skin);
      // Hem, placket and a folded hood with a contrasting inner lining.
      band(ring(0,.868,.156,.211),ring(0,.952,.155,.216),trim);
      this.body(local(.15),.015,.022,.94,.384,'#34414a',0,[1,1,.033]);
      if(uniform||worker){
        const cap=worker?'#e4ad43':role==='police'?'#243552':'#333f42';
        band(ring(.028,1.681,.151,.137),ring(.021,1.786,.14,.132),cap);
        band(ring(.021,1.786,.14,.132),ring(.03,1.812,0,0),cap);
        this.body(local(.17),.16,.228,1.69,.026,cap);
        this.body(local(.01),.31,.45,.96,.065,worker?'#fbd375':'#192737');
        if(uniform)this.body(local(.166,-.089),.034,.074,1.27,.086,'#d7bc71');
        if(worker)band(ring(.013,1.15,.168,.24),ring(.014,1.193,.17,.242),'#d0deae');
      }else{
        const hood=ring(-.084,1.394,.138,.222);
        band(ring(-.127,1.188,.064,.072),hood,trim);
        band(hood,ring(-.014,1.435,.128,.145),fabric.map(n=>Math.min(1,.08+n*1.1)));
        band(ring(.029,1.415,.129,.15),ring(.026,1.485,.115,.134),trim);
      }
      const temple=ring(.044,1.649,.13,.116),crown=ring(.02,1.712,.136,.12);
      band(ring(.068,1.501,.084,.085),temple,skin);
      band(temple,crown,hair);
      band(crown,ring(.03,1.778,0,0),hair);
      this.body(local(-.045),.129,.178,1.554,.121,hair,0,[1.12,1.14,.005]);
      for(const side of [-1,1]){
        this.body(local(.156,side*.046),.014,.033,1.607,.019,'#392c2a');
        this.body(local(.022,side*.105),.047,.031,1.56,.061,skin);
      }
      this.body(local(.165),.04,.034,1.567,.047,skin,0,[.48,.89,-.007]);
      if(!uniform && !worker && (winter || look%4===2)){
        const cap=look%2?'#435269':'#35434b';
        const rim=ring(.023,1.697,.155,.145);
        band(ring(.023,1.642,.154,.147),rim,cap);
        band(rim,ring(.014,1.761,.125,.116),trim);
        band(ring(.014,1.761,.125,.116),ring(.011,1.802,0,0),trim);
      }
    }
    place(shape,x,y,h,c,s,bodyPitch=0,bodyRoll=0){
      const dx=x-this.x,dy=y-this.y;
      for(let i=0;i<shape.length;i+=stride){
        const u=shape[i],v=shape[i+1],nz=shape[i+5];
        const nx=shape[i+3]-bodyPitch*nz,ny=shape[i+4]-bodyRoll*nz;
        const inv=1/Math.sqrt(nx*nx+ny*ny+nz*nz||1);
        this.data.push(dx+u*c-v*s,dy+u*s+v*c,h+shape[i+2]+u*bodyPitch+v*bodyRoll,
          (nx*c-ny*s)*inv,(ny*c+nx*s)*inv,nz*inv,
          shape[i+6],shape[i+7],shape[i+8],shape[i+9],shape[i+10],shape[i+11]);
      }
    }
    actor(obj,terrain,far=false,medium=false) {
      const {x,y,angle=0,color='#547892'}=obj;
      const pedestrian=obj.type==='foot',h=terrain(x,y)+(obj.altitude||0);
      const c=Math.cos(angle),s=Math.sin(angle);
      if(obj.type==='trace'){
        const l=obj.length;
        if(!(l>0))return;
        const rise=terrain(x+l*c,y+l*s)-h;
        const p=(u,v,z)=>[x+u*c-v*s,y+u*s+v*c,h+1.31+z+rise*(u/l)];
        this.body((u,v,z)=>p(u+l/2,v,z),l,.042,-.021,.042,'#ffd382',4);
        const tip=Math.min(l,.27);
        this.body((u,v,z)=>p(u+l-tip/2,v,z),tip,.061,-.03,.06,'#fff2c6',4);
        return;
      }
      const pitch=pedestrian&&!obj.down?0:(terrain(x+c,y+s)-terrain(x-c,y-s))/2;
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
        if(obj.down){
          this.body(local(.29),.72,.47,.02,.28,color,0,[.92,.88,0]);
          this.body(local(.77),.28,.25,.02,.24,'#aa8064');
          for(const side of [-1,1])this.body(local(-.46,side*.146),.83,.173,.01,.16,'#334354');
          return;
        }
        if(far){this.body(body,0.42,0.48,0,1.7,color);return;}
        const stride=obj.stride||0;
        const look=(obj.look>>>0)%12,skin=faces[look%faces.length];
        const bob=.035*Math.abs(stride)/.29;
        const weapon=obj.held==='pistol'||obj.held==='bat'?obj.held:null;
        const progress=obj.attack?.weapon===(weapon||'fists')?obj.attack.progress:null;
        const punch=!weapon && progress!=null;
        const gun=weapon==='pistol',swing=progress==null?0:Math.sin(progress*Math.PI);
        const kick=gun && progress!=null?(1-progress)**3:0;
        const hx=gun ? .518-kick*.08 : .29+.37*swing;
        const hz=(gun?1.217+kick*.08:1.021+.17*swing)+bob;
        const hy=gun ? .046 : .179;
        let bat;
        if(weapon==='bat'){
          const a=.32+1.54*swing,sin=Math.sin(a),cos=Math.cos(a);
          bat=(u,v,z)=>body(hx+sin*z+cos*u,hy+v,hz+cos*z-sin*u);
        }
        if(medium){
          this.body(body,.31,.52,.78+bob,.636,color,0,[1,1.12,.025]);
          this.body(local(.046),.234,.229,1.42+bob,.254,skin);
          this.body(local(.011),.264,.235,1.64+bob,.127,hairTones[look%6],0,[.74,.81,0]);
          for(const side of [-1,1])this.body(local(side*stride,side*.105),.145,.147,0,.81+bob,'#344052',0,[1.16,1.08,-side*stride]);
          // Keep the near model's reach and timing with one box per arm
          // and weapon, so a change of detail cannot hide an attack.
          if(weapon||punch){
            this.body(local(hx*.5,hy),hx,.132,hz-.062,.124,color);
            if(gun)this.body(local(hx+.06,hy),.237,.084,hz+.04,.105,'#29323d');
            else if(weapon==='bat')this.body(bat,.067,.067,-.13,.83,'#cd995d');
            if(kick>.39)this.body(local(hx+.238,hy),.113,.104,hz+.04,.105,'#ffb44d',4);
          }
          if(obj.flashlightOn){
            const arm=weapon||punch?-.258:.258;
            this.body(local(.32,arm),.64,.116,1.111+bob,.129,color);
            this.body(local(.635,arm),.058,.084,1.175+bob,.08,'#fff2c8',4);
          }
          return;
        }
        const key=[look,obj.role,color,!!obj.winter].join('/');
        let outfit=outfits.get(key);
        if(!outfit){
          const torso=new Mesh(0,0);
          torso.torso(obj.role,color,skin,look,obj.winter);
          outfit=new Float32Array(torso.data);
          if(outfits.size>=32)outfits.delete(outfits.keys().next().value);
          outfits.set(key,outfit);
        }
        this.place(outfit,x,y,h+bob,c,s);
        for(const side of [-1,1]) {
          const step=side*stride,lift=Math.max(0,step)*.33;
          const knee=step*.5+lift+.023,elbow=.015-step*.48,hand=.076-step*.86;
          const leg=side*.108,arm=side*.258;
          this.body(local(step,leg),.126,.119,.08+lift,.36-lift*.58,'#314055',0,[1.32,1.2,knee-step]);
          this.body(local(knee,leg),.166,.149,.44+lift*.42,.4+bob-lift*.42,'#39495b',0,[1.22,1.18,-knee]);
          this.body(local(step+.055,leg),.271,.145,lift,.113,'#222831',0,[.84,.85,-.02]);
          if(side===1 && (weapon||punch)){
            // Shift the forearm across the chest so the barrel is on the
            // gameplay centre line, even with a torch in the other hand.
            const elbow=gun ? .256 : .11+.17*swing;
            this.body(local(elbow,arm),.144,.136,1.037+bob,.34,color,0,[1.15,1.08,.015-elbow]);
            const forearm=(u,v,z)=>{
              const t=u+.5;
              return body(elbow+t*(hx-elbow),arm+t*(hy-arm)+v,1.091+bob+t*(hz-1.091-bob)+z);
            };
            this.body(forearm,1,.115,-.056,.112,color);
            this.body(local(hx,hy),.127,.11,hz-.062,.124,skin);
            if(gun){
              this.body(local(hx,hy),.073,.063,hz-.088,.19,'#19252c',0,[1,1,.024]);
              this.body(local(hx+.06,hy),.237,.072,hz+.052,.078,'#29323d');
              this.body(local(hx+.058,hy),.219,.068,hz+.125,.019,'#77838b');
              if(kick>.39)this.body(local(hx+.238,hy),.113,.104,hz+.04,.105,'#ffb44d',4);
            }else if(weapon==='bat'){
              this.body(bat,.044,.044,-.13,.32,'#553c2c');
              this.body(bat,.047,.047,.19,.51,'#cd995d',0,[1.63,1.63,0]);
            }
            continue;
          }
          if(side===(weapon||punch?-1:1) && obj.flashlightOn){
            this.body(local(.19,arm),.143,.136,1.076+bob,.308,color,0,[1.15,1.13,-.17]);
            this.body(local(.35,arm),.32,.119,1.078+bob,.126,color,0,[.94,1.02,.022]);
            this.body(local(.524,arm),.11,.101,1.102+bob,.113,skin);
            this.body(local(.542,arm),.214,.073,1.177+bob,.073,'#212c39');
            this.body(local(.624,arm),.073,.099,1.164+bob,.099,'#394859');
            this.body(local(.664,arm),.012,.079,1.174+bob,.079,'#fff2c8',4);
            continue;
          }
          this.body(local(elbow,arm),.141,.135,1.045+bob,.343,color,0,[1.19,1.1,.015-elbow]);
          this.body(local(hand,arm),.103,.108,.778+bob,.269,color,0,[1.36,1.25,elbow-hand]);
          this.body(local(hand,arm),.101,.088,.668+bob,.113,skin);
        }
        return;
      }
      const l=obj.length||4.45,w=obj.width||1.82;
      const style=obj.bodyStyle||(obj.tall?'suv':'hatch');
      if(far){
        this.body(body,l,w,.16,obj.tall?1.34:1.13,color,0,[.83,.89,0]);
        return;
      }
      const key=[style,l,w,color,+!!obj.lights,+!!obj.brake].join('/');
      let shape=shells.get(key);
      if(!shape){
        const mesh=new Mesh(0,0);
        mesh.shell(l,w,style,color,obj.lights,obj.brake);
        shape=new Float32Array(mesh.data);
        if(shells.size>=32)shells.delete(shells.keys().next().value);
        shells.set(key,shape);
      }
      this.place(shape,x,y,h,c,s,pitch+(obj.dive||0),roll+(obj.lean||0));
      const axle=(obj.wheelbase||l*.63)/2;
      for(const side of [-1,1]){
        for(const end of [-1,1]){
          const wheel=local(end*axle,side*w*.47);
          const turn=end>0 ? obj.steering||0 : 0,cs=Math.cos(turn),sn=Math.sin(turn);
          const point=(a,r,d)=>{
            const u=r*Math.sin(a),v=side*d;
            return wheel(u*cs-v*sn,u*sn+v*cs,.342+r*Math.cos(a));
          };
          // Share the tyre perimeter between tread and sidewall. Rotate
          // only the face UVs, keeping the rolling radius and contact fixed.
          const phase=obj.rollAngle||0;
          const normal=[-side*(s*cs+c*sn),side*(c*cs-s*sn),0];
          const hub=point(0,0,.093),rubber='#192127';
          let outer=point(0,.34,.093),inner=point(0,.34,-.19);
          let u=Math.sin(phase),v=Math.cos(phase);
          for(let i=1;i<=10;i++){
            const a=side*i*tau/10;
            const nextOut=point(a,.34,.093),nextIn=point(a,.34,-.19);
            const nextU=Math.sin(a+phase),nextV=Math.cos(a+phase);
            this.face(inner,nextIn,nextOut,outer,rubber);
            this.vertex(outer,normal,rubber,12,u,v);
            this.vertex(nextOut,normal,rubber,12,nextU,nextV);
            this.vertex(hub,normal,rubber,12);
            outer=nextOut;inner=nextIn;u=nextU;v=nextV;
          }
        }
      }

    }
  }
  // Sort triangles once during tile construction. A long wall crossing a
  // block edge stays whole: bounds include the three vertices, not only
  // their centroid. Ground and casters stay in separate contiguous ranges.
  function* packTileSteps(mesh,groundEnd,opaque,size,grid=4) {
    const data=mesh.values,count=mesh.data.length/stride;
    const buffer=new ArrayBuffer(count*32);
    const floats=new Float32Array(buffer),normal=new Int8Array(buffer),rgb=new Uint8ClampedArray(buffer);
    // Store two phase components in the unused bytes of the packed
    // normal and colour. Identical heights bend together across seams.
    const sway=mesh.crowns && new Int8Array(count*2);
    let leaves=0;
    if(sway)for(const {first,end,z,h,phase} of mesh.crowns){
      if(++leaves%48===0)yield;
      const c=Math.cos(phase),s=Math.sin(phase);
      for(let i=first;i<end;i++){
        const w=127*Math.min(1,Math.max(0,(data[i*stride+2]-z)/h))**2;
        sway[2*i]=Math.round(w*c);
        sway[2*i+1]=Math.round(w*s);
      }
    }
    const blocks=[];
    let write=0;
    function pack(from) {
      for(let k=0;k<3;k++,from+=stride,write++){
        const f=write*8,b=write*32;
        if(sway){
          const k=2*from/stride;
          normal[b+15]=sway[k];rgb[b+19]=128+sway[k+1];
        }
        for(let j=0;j<3;j++){
          floats[f+j]=data[from+j];
          normal[b+12+j]=Math.round(data[from+3+j]*127);
          rgb[b+16+j]=data[from+6+j]*255;
          floats[f+5+j]=data[from+9+j];
        }
      }
    }
    function* partition(first,end) {
      const n=end-first>600 ? grid : 1;
      const bins=new Array(n*n);
      const cell=sum=>Math.max(0,Math.min(n-1,Math.floor(sum*n/(size*3))));
      for(let i=first*stride;i<end*stride;i+=stride*3){
        if(i>first*stride && (i-first*stride)%(stride*3*3072)===0)yield;
        const j=i+stride,k=j+stride;
        const id=n===1?0:cell(data[i]+data[j]+data[k])+n*cell(data[i+1]+data[j+1]+data[k+1]);
        (bins[id]??=[]).push(i);
      }
      for(const bin of bins){
        if(!bin)continue;
        let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
        const start=write;
        for(const i of bin){
          for(let k=i;k<i+stride*3;k+=stride){
            x0=Math.min(x0,data[k]);x1=Math.max(x1,data[k]);
            y0=Math.min(y0,data[k+1]);y1=Math.max(y1,data[k+1]);
            z0=Math.min(z0,data[k+2]);z1=Math.max(z1,data[k+2]);
          }
          pack(i);
          if(write%3072===0)yield;
        }
        blocks.push({start,end:write,x:mesh.x+(x0+x1)/2,y:mesh.y+(y0+y1)/2,z:(z0+z1)/2,
          rx:(x1-x0)/2+.32,ry:(y1-y0)/2+.32,rz:(z1-z0)/2+.05});
      }
    }
    yield* partition(0,groundEnd);
    yield* partition(groundEnd,opaque);
    // Lamp halos have a separate additive pass. Keep them at the end.
    for(let i=opaque;i<count;i+=3)pack(i*stride);
    return {buffer,blocks};
  }
  function packTile(...args){
    const steps=packTileSteps(...args);
    let result;
    do {result=steps.next();} while(!result.done);
    return result.value;
  }

  // Test the light's orthographic volume independently of camera visibility.
  function casts(b,x,y,z,m) {
    const dx=b.x-x,dy=b.y-y,dz=b.z-z;
    for(let i=0;i<3;i++){
      const centre=dx*m[i]+dy*m[i+3]+dz*m[i+6];
      if(Math.abs(centre)>1+b.rx*Math.abs(m[i])+b.ry*Math.abs(m[i+3])+b.rz*Math.abs(m[i+6]))return false;
    }
    return true;
  }
  return {Mesh,ActorVertices,stride,roof,rgb,packTile,packTileSteps,casts,suspension,wheelPhase};
});
