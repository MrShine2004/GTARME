// Orthographic terrain mesh shared by the WebGL and browser-composited scenes.
(() => {
  'use strict';
  const columns = 32, rows = 24;
  const stride = columns + 1;
  const vertex = `
    attribute vec2 uv;
    attribute float rise;
    varying vec2 world;
    void main() {
      world = uv;
      gl_Position = vec4(uv.x*2.-1., 1.-2.*(uv.y-rise), 0., 1.);
    }`;
  const fragment = `
    precision mediump float;
    uniform sampler2D scene;
    varying vec2 world;
    void main() { gl_FragColor = texture2D(scene,world); }`;

  function pipeline(output) {
    const gl = output.getContext('webgl', { alpha:false, depth:false, antialias:false });
    if (!gl) return null;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader,source);
      gl.compileShader(shader);
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    const coords = [], indices = [];
    for (let j=0;j<=rows;j++) for (let i=0;i<=columns;i++) {
      coords.push(i/columns,j/rows);
      const n = j*stride+i;
      if (i<columns && j<rows) indices.push(n,n+1,n+stride,n+1,n+stride+1,n+stride);
    }
    function attribute(name,size) {
      gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
      const location=gl.getAttribLocation(program,name);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location,size,gl.FLOAT,false,0,0);
    }
    attribute('uv',2);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(coords),gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices),gl.STATIC_DRAW);
    attribute('rise',1);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    let uploaded;
    return (canvas, offsets, revision) => {
      if (gl.isContextLost()) return false;
      if(output.width!==canvas.width || output.height!==canvas.height) {
        output.width=canvas.width; output.height=canvas.height;
      }
      gl.viewport(0,0,output.width,output.height);
      if(uploaded !== revision) {
        gl.bufferData(gl.ARRAY_BUFFER,offsets,gl.DYNAMIC_DRAW);
        uploaded=revision;
      }
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,canvas);
      gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
      return true;
    };
  }

  // Rasterise the inverse of the same orthographic DEM triangles used in WebGL.
  // Only elevation offsets enter this texture. SDK imagery stays in its own
  // renderer. One compositor pass projects the map and the transparent game.
  function satelliteProjection(stage, field, shift) {
    if(!stage || !field || !shift || !window.CSS?.supports?.('filter','url(#reliefProjection)'))return null;
    let map, ctx, pixels, factor=0, previous, enabled=false;
    let until=-Infinity, last, failed=false, lastHeight;
    const texture=document.createElement('canvas');
    function clear(){
      if(enabled)stage.style.filter='';
      enabled=false;last=null;
    }
    function disable(){clear();failed=true;}
    field.addEventListener('error',disable);
    function due(box, camera, rise, frame) {
      if(failed)return false;
      const {now,width,height,economy}=frame;
      const depth=box.bottom-box.top, span=box.right-box.left;
      if(last && height===last.h && width===last.w && economy===last.economy && rise===last.rise &&
         Math.abs(depth/last.depth-1)<0.0001 && Math.abs(span/last.span-1)<0.0001) {
        const change=Math.hypot(camera.x-last.x,camera.y-last.y);
        if(change<Math.min(1.2,depth*(economy?0.004:0.001)) || (now<until && change<depth*0.08))return false;
      }
      until=now+(economy?80:30);
      last={x:camera.x,y:camera.y,depth,span,h:height,w:width,rise,economy};
      return true;
    }
    function apply(offsets,frame) {
      const {height,economy}=frame;
      const w=economy?33:65, h=economy?25:49;
      if(texture.width!==w || texture.height!==h){
        texture.width=w;texture.height=h;
        ctx=texture.getContext('2d');
        pixels=ctx.createImageData(w,h);
        map=new Float32Array(w*h);
        previous=new Float32Array(w*h);
        factor=0;
      }
      // Sample at texture pixel centres. Fade to an identity transform around
      // provider credits and controls so their positions stay in screen space.
      let peak=0,change=0;
      const guard=Math.ceil(42*h/height)+1;
      // Walk each column once, instead of searching all 24 rows for
      // every texel. Split each cell along the same diagonal as WebGL.
      for(let i=0;i<w;i++) {
        const x=(i+0.5)/w*columns,col=Math.floor(x),t=x-col;
        let j=0;
        for(let row=0;row<rows && j<h;row++) {
          const k=row*stride+col;
          const a=row/rows-offsets[k], b=row/rows-offsets[k+1];
          const c=(row+1)/rows-offsets[k+stride],d=(row+1)/rows-offsets[k+stride+1];
          const bottom=c+(d-c)*t, split=c+(b-c)*t, top=a+(b-a)*t;
          while(j<h && (j+0.5)/h<=bottom){
            const v=(j+0.5)/h;
            const f=v<=split?(v-top)/(c-a):1+(v-bottom)/(d-b);
            const fade=Math.max(0,Math.min(1,j/2,(h-j-guard)/3));
            const index=j*w+i;
            const delta=fade*((row+f)/rows-v);
            j++;
            map[index]=delta;
            peak=Math.max(peak,Math.abs(delta));
            change=Math.max(change,Math.abs(delta-previous[index]));
          }
        }
      }
      if(peak*height<0.45) {
        if(enabled)stage.style.filter='';
        enabled=false;
        return;
      }
      if(enabled && factor && change*height<(economy?0.48:0.23) && lastHeight===height)return;
      // Keep a stable quantisation step even when a ridge enters the frame.
      if(peak>factor*0.49 || peak<factor*0.19)factor=2**Math.ceil(Math.log2(peak*2.05));
      const data=pixels.data;
      for(let i=0;i<map.length;i++){
        data[i*4]=128;data[i*4+1]=Math.round(127.5+map[i]*255/factor);
        data[i*4+2]=0;data[i*4+3]=255;
      }
      previous.set(map);
      lastHeight=height;
      ctx.putImageData(pixels,0,0);
      field.setAttribute('href',texture.toDataURL());
      shift.setAttribute('scale',String(factor*height));
      if(!enabled)stage.style.filter='url(#reliefProjection)';
      enabled=true;
    }
    // Use the same centre samples, quantisation and interpolation for picking.
    function unproject(x,y) {
      if(!enabled||x<0||x>1||y<0||y>1)return y;
      const w=texture.width,h=texture.height;
      const u=Math.min(w-1,Math.max(0,x*w-0.5)),v=Math.min(h-1,Math.max(0,y*h-0.5));
      const i=Math.min(w-2,Math.floor(u)),j=Math.min(h-2,Math.floor(v));
      const row=k=>pixels.data[4*(k*w+i)+1]*(1-u+i)+pixels.data[4*(k*w+i+1)+1]*(u-i);
      return y+factor*((row(j)*(1-v+j)+row(j+1)*(v-j))/255-0.5);
    }
    return {due,apply,clear,disable,unproject,get supported(){return !failed;}};
  }

  function create(canvas,height,metres,dom) {
    const satellite=dom && satelliteProjection(dom.stage,dom.field,dom.shift);
    let output, draw, active=false, failed=false;
    const offsets = new Float32Array(stride*(rows+1));
    function show(on) {
      if (active===on) return;
      active=on;
      canvas.style.opacity=on?'0':'';
      output.hidden=!on;
    }
    let cached, revision=0;
    function sample(box,camera,rise,bearing,economy) {
      const center=height(camera.x,camera.y);
      if (center==null) return null;
      const width=box.right-box.left, depth=box.bottom-box.top;
      // Anchor the focal point. Taper at the viewport edges to avoid untextured borders.
      const scale=rise/(depth*metres);
      const c=Math.cos(bearing),s=Math.sin(bearing);
      let maximum=0;
      // At street scale the DEM spacing exceeds several screen cells.
      // Sample alternate vertices on phones, preserving all grid triangles.
      const step=economy && Math.max(width,depth)*metres<650 ? 2 : 1;
      for(let j=step;j<rows;j+=step) {
        const y=box.top+j*depth/rows;
        const taper=Math.min(1,j/6,(rows-j)/6);
        for(let i=0;i<=columns;i+=step) {
          const dx=box.left+i*width/columns-camera.x, dy=y-camera.y;
          const h=height(camera.x+c*dx+s*dy,camera.y+c*dy-s*dx);
          const dz=h===null?0:(h-center)*scale;
          maximum=Math.max(maximum,Math.abs(dz));
          offsets[j*stride+i]=0.11*taper*Math.tanh(dz/0.11);
        }
      }
      if(step===2) {
        for(let j=2;j<rows;j+=2)for(let i=1;i<columns;i+=2) {
          const k=j*stride+i;
          offsets[k]=(offsets[k-1]+offsets[k+1])*0.5;
        }
        for(let j=1;j<rows;j+=2)for(let i=0;i<=columns;i++) {
          const k=j*stride+i;
          offsets[k]=(offsets[k-stride]+offsets[k+stride])*0.5;
        }
      }
      // Enforce a positive Jacobian even on cliffs or a DEM boundary.
      for(let i=0;i<=columns;i++) {
        for(let j=1;j<rows;j++) {
          const k=j*stride+i;
          offsets[k]=Math.min(offsets[k],offsets[k-stride]+0.55/rows);
        }
        for(let j=rows-1;j>0;j--) {
          const k=j*stride+i;
          offsets[k]=Math.max(offsets[k],offsets[k+stride]-0.55/rows);
        }
      }
      return maximum;
    }
    function render(enabled,box,camera,rise = 1.35,bearing = 0,frame = null, economy = false) {
      if(!enabled || !frame)satellite?.clear();
      if(!enabled || (!frame && failed))return show(false);
      if(frame) {
        show(false);
        if(!satellite?.due(box,camera,rise,frame))return;
      }
      // DEM data is immutable. Reuse the mesh for a parked car or a stationary
      // survey, but upload the changing texture (actors, weather) every frame.
      const changed=!!frame || !cached || cached.x!==camera.x || cached.y!==camera.y ||
        cached.left!==box.left || cached.top!==box.top || cached.right!==box.right || cached.bottom!==box.bottom ||
        cached.rise!==rise || cached.bearing!==bearing || cached.economy!==economy;
      if(changed) {
        cached=null;
        const maximum=sample(box,camera,rise,bearing,frame?.economy ?? economy);
        if(maximum == null) { satellite?.clear();return show(false); }
        revision++;
        if(!frame) cached={...box,x:camera.x,y:camera.y,rise,bearing,economy,maximum};
      }
      if(!frame && cached.maximum*canvas.height<0.25)return show(false);
      if(frame) {
        try { satellite.apply(offsets,frame); }
        catch(error){ satellite.disable();console.warn('Рельеф спутника недоступен',error); }
        return;
      }
      try {
        if(!output) {
          output=document.createElement('canvas');
          output.className='game-canvas terrain-output';
          output.hidden=true;
          output.setAttribute('aria-hidden','true');
          canvas.after(output);
          output.addEventListener('webglcontextlost',event=>{ event.preventDefault(); show(false); });
          output.addEventListener('webglcontextrestored',()=>{ draw=pipeline(output); });
          draw=pipeline(output);
        }
        if(!draw) failed=true;
        show(Boolean(draw && draw(canvas,offsets,revision)));
      } catch(error) {
        failed=true;
        show(false);
        console.warn('Переход к плоскому рельефу',error);
      }
    }

    // Same diagonal as the index buffer. Invert the projected row for pointer aiming.
    function invertMesh(x,y) {
      const col=Math.min(columns-1,Math.floor(x*columns)), t=x*columns-col;
      for(let j=0;j<rows;j++) {
        const k=j*stride+col;
        const a=j/rows-offsets[k], b=j/rows-offsets[k+1];
        const c=(j+1)/rows-offsets[k+stride], d=(j+1)/rows-offsets[k+stride+1];
        if(y>c+(d-c)*t) continue;
        const split=c+(b-c)*t;
        const fraction=y<=split?(y-a-(b-a)*t)/(c-a):1+(y-c-(d-c)*t)/(d-b);
        return (j+fraction)/rows;
      }
      return y;
    }
    function unproject(x,y) {
      if(!active)return satellite?.unproject(x,y) ?? y;
      return (x<0 || x>1 || y<0 || y>1) ? y : invertMesh(x,y);
    }
    return {render,unproject,get satellite(){return !!satellite?.supported;}};
  }
  window.TerrainMesh={create};
})();
