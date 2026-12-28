// Project a textured elevation mesh only when the whole scene belongs to the game.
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
    return (canvas, offsets) => {
      if (gl.isContextLost()) return false;
      if(output.width!==canvas.width || output.height!==canvas.height) {
        output.width=canvas.width; output.height=canvas.height;
      }
      gl.viewport(0,0,output.width,output.height);
      gl.bufferData(gl.ARRAY_BUFFER,offsets,gl.DYNAMIC_DRAW);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,canvas);
      gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
      return true;
    };
  }

  function create(canvas,height,metres) {
    let output, draw, active=false, failed=false;
    const offsets = new Float32Array(stride*(rows+1));
    function show(on) {
      if (active===on) return;
      active=on;
      canvas.style.opacity=on?'0':'';
      output.hidden=!on;
    }
    function render(enabled,box,camera,rise = 1.35,bearing = 0) {
      if (!enabled || failed) return show(false);
      const center=height(camera.x,camera.y);
      if (center==null) return show(false);
      const width=box.right-box.left, depth=box.bottom-box.top;
      // Anchor the focal point. Taper at the viewport edges to avoid untextured borders.
      const scale=rise/(depth*metres);
      const c=Math.cos(bearing),s=Math.sin(bearing);
      let maximum=0;
      for(let j=1;j<rows;j++) {
        const y=box.top+j*depth/rows;
        const taper=Math.min(1,j/6,(rows-j)/6);
        for(let i=0;i<=columns;i++) {
          const dx=box.left+i*width/columns-camera.x, dy=y-camera.y;
          const h=height(camera.x+c*dx+s*dy,camera.y+c*dy-s*dx);
          const dz=h===null?0:(h-center)*scale;
          maximum=Math.max(maximum,Math.abs(dz));
          offsets[j*stride+i]=0.11*taper*Math.tanh(dz/0.11);
        }
      }
      if(maximum*canvas.height<0.25) return show(false);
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
        show(Boolean(draw && draw(canvas,offsets)));
      } catch(error) {
        failed=true;
        show(false);
        console.warn('Переход к плоскому рельефу',error);
      }
    }

    // Same diagonal as the index buffer. Invert the projected row for pointer aiming.
    function unproject(x,y) {
      if(!active || x<0 || x>1 || y<0 || y>1) return y;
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
    return {render,unproject};
  }
  window.TerrainMesh={create};
})();
