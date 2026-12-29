// Persistent local meshes in WebGL 2. The 2D game canvas stays above this
// layer for input, weather and HUD, and is also the independent fallback.
(() => {
  'use strict';
  const {Mesh,stride}=window.GpuGeometry;
  const vertex=`#version 300 es
    precision highp float;
    layout(location=0) in vec3 point;
    layout(location=1) in vec3 normal;
    layout(location=2) in vec3 color;
    layout(location=3) in vec3 material;
    uniform vec3 origin;
    uniform vec4 basis, lens, clipPlane;
    uniform mat3 lightSpace;
    out vec3 position, N, albedo, mat, shadow;
    void main(){
      position=point+origin;
      vec2 xy=vec2(dot(position.xy,basis.xy),dot(position.xy,vec2(-basis.y,basis.x)));
      float z=-xy.y*basis.z-position.z*basis.w;
      float up=-xy.y*basis.w+position.z*basis.z;
      float w=1.0+z*lens.z;
      float depth=clipPlane.x+z*clipPlane.y;
      gl_Position=vec4(xy.x*lens.x,up*lens.y+lens.w*w,depth,w);
      N=normal;albedo=color;mat=material;
      shadow=0.5+0.5*(lightSpace*position);
    }`;
  const depthVertex=`#version 300 es
    layout(location=0) in vec3 point;
    uniform vec3 origin;
    uniform mat3 lightSpace;
    void main(){gl_Position=vec4(lightSpace*(point+origin),1.0);}`;
  const lighting=`
    uniform vec3 sun;
    uniform vec4 climate;
    vec3 horizon(){
      return mix(vec3(.78,.852,.89)+vec3(.19,-.05,-.20)*climate.z,
                 vec3(.086,.137,.224),climate.x);
    }`;
  const skyVertex=`#version 300 es
    out vec2 plane;
    void main(){
      plane=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;
      gl_Position=vec4(plane,1.,1.);
    }`;
  const skyFragment=`#version 300 es
    precision highp float;
    in vec2 plane;
    out vec4 result;
    uniform vec4 basis, lens;
    ${lighting}
    void main(){
      float x=plane.x*lens.z/lens.x;
      float y=(plane.y-lens.w)*lens.z/lens.y;
      vec3 ray=normalize(vec3(basis.xy*x+vec2(-basis.y,basis.x)*(-basis.z-y*basis.w),y*basis.z-basis.w));
      vec3 sky=mix(horizon(),mix(vec3(.16,.46,.755),vec3(.021,.039,.103),climate.x),
                   pow(smoothstep(-.02,.56,ray.z),.52));
      float v=max(dot(sun,ray),0.);
      sky+=vec3(1.,.83,.48)*(pow(v,95.)*.34+smoothstep(.99974,.99992,v))*(1.-climate.x);
      result=vec4(sky,1.);
    }`;
  const fragment=`#version 300 es
    precision highp float;
    precision highp sampler2DShadow;
    in vec3 position,N,albedo,mat,shadow;
    uniform sampler2D base;
    uniform sampler2DShadow occlusion;
    uniform vec4 haze, lamp;
    uniform vec3 eye;
    out vec4 result;
    ${lighting}
    float hash(vec2 p){return fract(sin(dot(p,vec2(37.3,81.71)))*13752.53);}
    void main() {
      float dist=length(position-eye);
      float mist=smoothstep(haze.x,haze.y,dist);
      vec3 surface=albedo;
      float glow=0.;
      vec2 uv=mat.yz;
      vec3 normal=N;
      if(mat.x>.5 && mat.x<1.5){
        surface=texture(base,uv).rgb;
        normal=normalize(cross(dFdx(position),dFdy(position)));
        if(normal.z<0.)normal=-normal;
        if(dist<130.) surface*=.97+.06*hash(floor(uv*3072.));
      }else if(mat.x>1.5 && mat.x<2.5 && dist<460.){
        vec2 cell=vec2(uv.x/3.36,uv.y/3.16);
        vec2 pane=fract(cell);
        float detail=1.-smoothstep(160.,460.,dist);
        vec3 wall=surface;
        if(uv.y<1.1)wall*=.67;
        if(pane.y<.045)wall*=.89;
        if(pane.x>.21 && pane.x<.79 && pane.y>.31 && pane.y<.88 && uv.y>1.25){
          wall*=1.16;
          if(pane.x>.245 && pane.x<.755 && pane.y>.348 && pane.y<.85){
            bool lit=hash(floor(cell)+floor(albedo.xy*33.))>.61 && climate.x>.36;
            wall=lit?vec3(1.,.73,.346):mix(vec3(.118,.18,.23),vec3(.39,.53,.61),pane.y);
            if(abs(pane.x-.52)<.014 || abs(pane.y-.697)<.015)wall*=.51;
            if(lit)glow=.92*detail;
          }
          if(pane.y<.34)wall*=.51;
        }
        surface=mix(surface,wall,detail);
      }else if(mat.x>2.5 && mat.x<3.5){
        surface*=1.-.15*(1.-smoothstep(.0,.065,fract(uv.x*.75)))*(1.-smoothstep(32.,84.,dist));
      }else if(mat.x>3.5)glow=1.;
      float visible=1.;
      if(haze.z>0. && max(max(abs(shadow.x-.5),abs(shadow.y-.5)),abs(shadow.z-.5))<.499){
        float bias=.00045+.0011*(1.-max(0.,dot(normal,sun)));
        visible=texture(occlusion,vec3(shadow.xy*haze.z,shadow.z-bias));
      }
      vec3 ambient=mix(vec3(.66,.71,.79),vec3(.175,.24,.375),climate.x)*(.86+.14*normal.z);
      vec3 direct=vec3(.605,.529,.411)*max(dot(normal,sun),0.)*climate.y*visible;
      vec2 d=position.xy-lamp.xy;
      float reach=dot(d,lamp.zw);
      float beam=0.;
      if(reach>0. && reach<60. && haze.w>0.){
        float across=abs(d.x*lamp.w-d.y*lamp.z);
        beam=(1.-smoothstep(.08,.33,across/(reach+4.)))*(1.-smoothstep(9.,60.,reach))
          *(1.-smoothstep(1.,4.,position.z))*haze.w;
      }
      vec3 shaded=surface*(ambient+direct+vec3(1.1,1.,.76)*beam);
      shaded=mix(shaded,surface*1.25,glow);
      result=vec4(mix(shaded,horizon(),mist),1.);
    }`;

  function program(gl,vs,fs) {
    const p=gl.createProgram();
    for(const [type,src] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]) {
      const sh=gl.createShader(type);
      gl.shaderSource(sh,src);gl.compileShader(sh);
      if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(sh));
      gl.attachShader(p,sh);gl.deleteShader(sh);
    }
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
    const locations={};
    for(const name of ['basis','lens','clipPlane','origin','sun','climate','eye','lightSpace','lamp','haze','base','occlusion'])
      locations[name]=gl.getUniformLocation(p,name);
    return {p,...locations};
  }
  function pipeline(gl,source) {
    const main=program(gl,vertex,fragment);
    const sky=program(gl,skyVertex,skyFragment);
    const caster=program(gl,depthVertex,'#version 300 es\nprecision highp float;void main(){}');
    const depth=gl.createTexture(),fb=gl.createFramebuffer(),resolution=source.mobile?384:source.detail?1024:768;
    const tex=gl.TEXTURE_2D;
    gl.bindTexture(tex,depth);
    gl.texStorage2D(tex,1,gl.DEPTH_COMPONENT24,resolution,resolution);
    gl.texParameteri(tex,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(tex,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(tex,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(tex,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(tex,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,tex,depth,0);
    gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Shadow framebuffer incomplete');
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    function upload(mesh,reuse) {
      const vbo=reuse?.vbo||gl.createBuffer(),vao=reuse?.vao||gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,vbo);
      const data=new Float32Array(mesh.data);
      gl.bufferData(gl.ARRAY_BUFFER,data,reuse?gl.DYNAMIC_DRAW:gl.STATIC_DRAW);
      if(!reuse)for(let k=0;k<4;k++){
        gl.enableVertexAttribArray(k);
        gl.vertexAttribPointer(k,3,gl.FLOAT,false,stride*4,k*12);
      }
      return {vao,vbo,x:mesh.x,y:mesh.y,count:data.length/stride,bytes:data.byteLength};
    }
    function destroy(tile) {
      gl.deleteBuffer(tile.vbo);gl.deleteVertexArray(tile.vao);
      if(tile.texture)gl.deleteTexture(tile.texture);
    }
    const cache=new Map();
    let bytes=0,dynamic=null,serial=0;
    const limit=(source.mobile?46:100)*1024*1024;
    function discard(key,tile) {
      cache.delete(key);bytes-=tile.bytes;destroy(tile);
    }
    function build(cell,frame,preview=false) {
      const {x,y,size}=cell;
      const mesh=new Mesh(x,y);
      mesh.ground(size,preview?8:size>256?16:24,source.height);
      const start=mesh.data.length/stride;
      const image=source.tile(mesh,cell,frame,preview);
      const tile=upload(mesh);
      tile.start=start;
      tile.dirty=preview;
      tile.size=size;
      tile.texture=gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(tex,tile.texture);
      gl.texImage2D(tex,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
      gl.generateMipmap(tex);
      gl.texParameteri(tex,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(tex,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      tile.bytes+=image.width*image.height*5.34;
      return tile;
    }
    function draw(f,actors) {
      const {camera:cam,width,height,daylight:day,span,lighting}=f;
      const {x,y,z}=cam;
      const size=span<520?256:span<1250?512:1024;
      const cells=[],visible=[];
      const radius=cam.radius;
      const left=Math.floor((x-radius)/size)*size,top=Math.floor((y-radius)/size)*size;
      const lastX=x+radius,lastY=y+radius;
      for(let i=left;i<lastX;i+=size)for(let j=top;j<lastY;j+=size) {
        const dx=i+size/2-x,dy=j+size/2-y;
        const distance=Math.hypot(dx,dy);
        if(distance>radius+size*.71)continue;
        if(!cam.sees(dx,dy,size*.73+32))continue;
        cells.push({x:i,y:j,size,distance});
      }
      cells.sort((a,b)=>a.distance-b.distance);
      const start=performance.now();
      let prepared=0,waiting=0;
      serial++;
      for(const cell of cells){
        const key=[cell.x,cell.y,size,f.style].join('/');
        let t=cache.get(key);
        if(!t || t.dirty) {
          // A fast zoom can change every tile in the view. Provide terrain
          // immediately while budgeting full texture and building uploads.
          const detailed=!prepared || prepared<3 && performance.now()-start<4;
          if(detailed || !t){
            const fresh=build(cell,f,!detailed);
            if(t)discard(key,t);
            t=fresh;
            cache.set(key,t);bytes+=t.bytes;
          }
          if(detailed)prepared++;
          else waiting++;
        }
        if(t){
          t.used=serial;
          cache.delete(key);cache.set(key,t);
          visible.push(t);
        }
      }
      for(const [key,tile] of cache) {
        if(bytes<=limit && cache.size<=80)break;
        if(tile.used!==serial)discard(key,tile);
      }
      const moving=new Mesh(x,y);
      for(const obj of actors) {
        const dx=obj.x-x,dy=obj.y-y;
        if(!cam.sees(dx,dy,6))continue;
        moving.actor(obj,source.height,Math.hypot(dx,dy)>58||span>360);
      }
      dynamic=upload(moving,dynamic);
      if(dynamic.count)visible.push(dynamic);
      const alt=day.altitude*Math.PI/180,azX=day.east,azY=-day.north;
      const sun=[azX*Math.cos(alt),azY*Math.cos(alt),Math.sin(alt)];
      const range=Math.min(250,Math.max(48,span*.9));
      const shadow=day.altitude>3 && lighting.direct>.02 && span<(f.fast || f.scale<.8?160:440);
      const lightMatrix=[
        azY/range, -azX*sun[2]/range, -sun[0]/(range*2),
        -azX/range,-azY*sun[2]/range, -sun[1]/(range*2),
        0,Math.cos(alt)/range,-sun[2]/(range*2)];
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      if(shadow) {
        gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
        const side=f.scale<.8?resolution/2:resolution;
        gl.viewport(0,0,side,side);
        gl.clear(gl.DEPTH_BUFFER_BIT);gl.useProgram(caster.p);
        gl.uniformMatrix3fv(caster.lightSpace,false,lightMatrix);
        for(const t of visible){
          if(t.count===t.start || t.size && (Math.abs(t.x+t.size/2-x)>range*2+t.size/2 || Math.abs(t.y+t.size/2-y)>range*2+t.size/2))continue;
          gl.bindVertexArray(t.vao);
          gl.uniform3f(caster.origin,t.x-x,t.y-y,-z);
          gl.drawArrays(gl.TRIANGLES,t.start||0,t.count-(t.start||0));
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      }
      gl.viewport(0,0,width,height);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      function configure(program){
        gl.useProgram(program.p);
        gl.uniform4fv(program.basis,cam.basis);
        gl.uniform4fv(program.lens,cam.lens);
        gl.uniform3fv(program.sun,sun);
        gl.uniform4f(program.climate,day.night,lighting.direct,day.twilight,0);
      }
      gl.disable(gl.DEPTH_TEST);
      configure(sky);gl.bindVertexArray(null);gl.drawArrays(gl.TRIANGLES,0,3);
      gl.enable(gl.DEPTH_TEST);
      configure(main);
      gl.uniformMatrix3fv(main.lightSpace,false,lightMatrix);
      gl.uniform4fv(main.clipPlane,cam.clip);
      gl.uniform3fv(main.eye,cam.eye);
      const beam=f.lamp;
      gl.uniform4f(main.lamp,beam?beam.x-x:0,beam?beam.y-y:0,Math.cos(beam?.angle||0),Math.sin(beam?.angle||0));
      gl.uniform4f(main.haze,cam.fogStart,cam.fogEnd,shadow?(f.scale<.8 ? .5 : 1):0,beam?day.night:0);
      gl.uniform1i(main.base,0);gl.uniform1i(main.occlusion,1);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(tex,depth);gl.activeTexture(gl.TEXTURE0);
      for(const t of visible){
        gl.bindVertexArray(t.vao);
        gl.uniform3f(main.origin,t.x-x,t.y-y,-z);
        if(t.texture)gl.bindTexture(tex,t.texture);
        gl.drawArrays(gl.TRIANGLES,0,t.count);
      }
      gl.bindVertexArray(null);
      return {waiting,prepared,scale:f.scale,cached:cache.size,mb:Math.round(bytes/1048576),triangles:visible.reduce((n,t)=>n+t.count/3,0)};
    }
    function invalidate(box){
      for(const t of cache.values())if(!box || t.x+t.size>=box.left && t.y+t.size>=box.top &&
        t.x<=box.right && t.y<=box.bottom)t.dirty=true;
    }
    function dispose(){
      for(const tile of cache.values())destroy(tile);
      cache.clear();if(dynamic)destroy(dynamic);
      for(const program of [caster,sky,main])gl.deleteProgram(program.p);
      gl.deleteTexture(depth);gl.deleteFramebuffer(fb);
    }
    return {draw,invalidate,dispose};
  }

  function create(canvas,source) {
    let element,gl,renderer,failed=false,lost=false,stats;
    function disable(reason) {
      hide();failed=true;
      console.warn('WebGL 2: включён запасной вид',reason);
      source.failure();
    }
    function hide() {
      if(element)element.hidden=true;
    }
    function available() {
      if(lost || failed)return false;
      if(renderer)return true;
      try{
        if(!element){
          element=document.createElement('canvas');
          element.id='gpuWorld';element.className='game-canvas';element.hidden=true;
          element.setAttribute('aria-hidden','true');canvas.before(element);
          element.addEventListener('webglcontextlost',e=>{
            e.preventDefault();lost=true;renderer=null;hide();source.failure();
          });
          element.addEventListener('webglcontextrestored',()=>{lost=false;failed=false;});
          gl=element.getContext('webgl2',{alpha:false,antialias:source.detail && !source.mobile,depth:true,powerPreference:'high-performance'});
        }
        if(!gl)throw Error('WebGL 2 unavailable');
        renderer=pipeline(gl,source);
        return true;
      }catch(e){disable(e);return false;}
    }
    function render(frame,actors) {
      try{
        if(!available())return false;
        if(element.width!==frame.width)element.width=frame.width;
        if(element.height!==frame.height)element.height=frame.height;
        stats=renderer.draw(frame,actors);
        element.hidden=false;
        return true;
      }catch(e){disable(e);return false;}
    }
    function release(){hide();renderer?.dispose();renderer=null;stats=null;}
    return {render,hide,available,release,invalidate:b=>renderer?.invalidate(b),get stats(){return stats;}};
  }
  window.GpuWorld={create};
})();
