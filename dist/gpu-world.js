// Persistent local meshes in WebGL 2. The 2D game canvas stays above this
// layer for input, weather and HUD, and is also the independent fallback.
(() => {
  'use strict';
  const {Mesh,stride,packTileSteps,casts}=window.GpuGeometry;
  // Both passes must move the same branches, including their shadows.
  const geometry=`
    layout(location=0) in vec3 point;
    layout(location=1) in vec4 normal;
    layout(location=2) in vec4 color;
    layout(location=3) in vec3 material;
    uniform vec3 origin;
    uniform vec4 wind;
    uniform vec2 shadowOffset;
    vec3 displaced(){
      vec3 p=point+origin;
      if(material.x>8.5 && material.x<10.5){
        vec2 phase=vec2(normal.w,(color.w*255.-128.)/127.);
        p.xy+=wind.xy*dot(phase,wind.zw);
      }
      return p;
    }`;
  const vertex=`#version 300 es
    precision highp float;
    ${geometry}
    uniform float season;
    uniform vec4 basis, lens, clipPlane;
    uniform mat3 lightSpace;
    uniform vec4 bulbs[6];
    uniform highp int bulbCount;
    out vec3 position, N, albedo, mat, shadow;
    out float spill;
    void main(){
      position=displaced();
      vec2 xy=vec2(dot(position.xy,basis.xy),dot(position.xy,vec2(-basis.y,basis.x)));
      float z=-xy.y*basis.z-position.z*basis.w;
      float up=-xy.y*basis.w+position.z*basis.z;
      float w=1.0+z*lens.z;
      float depth=clipPlane.x+z*clipPlane.y;
      gl_Position=vec4((xy.x-clipPlane.z)*lens.x,up*lens.y+lens.w*w,depth,w);
      if(material.x>5.5 && material.x<6.5)gl_Position.xy+=material.yz*lens.xy*1.74;
      N=normal.xyz;albedo=color.rgb;mat=material;
      // Only moving geometry needs this pass. Pavement is lit by the
      // same lamps baked into the static surface, even across tile edges.
      spill=0.;
      for(int i=0;i<bulbCount;i++){
        vec3 ray=bulbs[i].xyz-position;
        float d2=max(1.,dot(ray,ray));
        float falloff=(1.-smoothstep(42.,525.,d2))/(1.+.008*d2);
        float facing=max(0.,dot(N,ray)*inversesqrt(d2));
        spill+=bulbs[i].w*falloff*(.29+.82*facing);
      }
      if(material.x==10. && season>0.){
        float tint=clamp((color.r/color.g-.53)*2.9,0.,1.);
        if(season<1.5)albedo*=vec3(1.13,1.22,.96);
        else if(season<2.5)albedo=color.g*mix(vec3(1.54,.56,.25),vec3(1.51,1.18,.32),tint);
        else albedo=color.g*mix(vec3(.81,.8,.76),vec3(1.1,1.02,.92),tint);
      }
      shadow=0.5+0.5*(lightSpace*position+vec3(shadowOffset,0.));
    }`;
  const depthVertex=`#version 300 es
    ${geometry}
    uniform mat3 lightSpace;
    void main(){gl_Position=vec4(lightSpace*displaced()+vec3(shadowOffset,0.),1.);}`;
  const lighting=`
    uniform vec3 sun;
    uniform vec4 climate;
    vec3 horizon(){
      return mix(vec3(.83,.882,.911)+vec3(.16,-.13,-.32)*climate.z,
                 vec3(.145,.208,.295),climate.x);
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
    uniform sampler2D skyNoise;
    uniform float clouds;
    ${lighting}
    void main(){
      float x=plane.x*lens.z/lens.x;
      float y=(plane.y-lens.w)*lens.z/lens.y;
      vec3 ray=normalize(vec3(basis.xy*x+vec2(-basis.y,basis.x)*(-basis.z-y*basis.w),y*basis.z-basis.w));
      vec3 zenith=mix(vec3(.205,.497,.755),vec3(.27,.32,.55),climate.z);
      zenith=mix(zenith,vec3(.39,.46,.53),clouds*clouds);
      vec3 sky=mix(horizon(),mix(zenith,vec3(.027,.056,.128),climate.x),
                   pow(smoothstep(-.05,.62,ray.z),.46));
      // Sample directional coordinates so the sky stays put when orbiting.
      vec2 uv=ray.xy/(.12+max(0.,ray.z))*.034;
      #ifdef MOBILE
      float n=texture(skyNoise,uv).r*.62+texture(skyNoise,uv*2.13).r*.38;
      #else
      float n=texture(skyNoise,uv).r*.53+texture(skyNoise,uv*2.13).r*.27+
              texture(skyNoise,uv*4.1).r*.14+texture(skyNoise,uv*8.2).r*.06;
      #endif
      float veil=smoothstep(.59-clouds*.44,.81-clouds*.32,n)*smoothstep(.015,.2,ray.z);
      vec3 cloudTint=mix(vec3(.98,.977,.923),vec3(.98,.66,.45),climate.z);
      cloudTint=mix(cloudTint,vec3(.52,.58,.64),clouds*clouds*.87);
      sky=mix(sky,mix(cloudTint,vec3(.085,.124,.203),climate.x),veil*(.56+.29*clouds));
      float v=max(dot(sun,ray),0.);
      sky+=vec3(1.,.78,.42)*(pow(v,12.)*.13+pow(v,125.)*.39+smoothstep(.99974,.99992,v))*
           (1.-climate.x)*(1.-veil*.8)*(1.-clouds*.8);
      result=vec4(sky,1.);
    }`;
  const fragment=`#version 300 es
    precision highp float;
    precision highp sampler2DShadow;
    in vec3 position,N,albedo,mat,shadow;
    in float spill;
    uniform highp int bulbCount;
    uniform sampler2D base;
    uniform sampler2DShadow occlusion;
    uniform vec4 haze, lamp, contact, weather;
    uniform vec2 vehicleLight;
    uniform float season;
    uniform bool grass;
    uniform sampler2D surfaceMap, skyNoise, roadLights;
    uniform vec3 lightArea;
    uniform vec3 fir[4];
    uniform vec3 eye;
    out vec4 result;
    ${lighting}
    float hash(vec2 p){return fract(sin(dot(p,vec2(37.3,81.71)))*13752.53);}
    void main() {
      float dist=length(position-eye);
      float mist=smoothstep(haze.x,haze.y,dist);
      vec3 surface=albedo;
      float glow=0.,pavement=0.,occluded=0.,sheen=0.,water=0.,rear=0.,incoming=0.;
      vec2 uv=mat.yz;
      vec3 normal=N;
      if(mat.x>11.5){
        // Five alloy spokes and a machined lip. Blend to a plain disc
        // once the spokes are smaller than a pixel.
        float r=length(uv);
        float px=clamp(fwidth(r),.014,.23);
        float c=uv.y/max(r,.001),c2=c*c;
        float lobes=c*(16.*c2*c2-20.*c2+5.);
        float spoke=smoothstep(.35,.8,lobes);
        float hub=1.-smoothstep(.12,.18+px,r);
        float lip=smoothstep(.45-px,.5,r);
        float metal=mix(max(max(spoke,lip),hub),.51,smoothstep(.07,.22,px));
        vec3 rim=mix(vec3(.145,.172,.201),vec3(.785,.818,.84),metal);
        surface=mix(rim,surface,smoothstep(.57-px,.57+px,r));
      }else if((mat.x>.5 && mat.x<1.5) || mat.x>10.5){
        vec4 terrain=texture(base,uv);
        surface=terrain.rgb;
        vec3 zone=texture(surfaceMap,uv).rgb;
        water=zone.b;
        float road=smoothstep(.42,.59,zone.r);
        float wheel=smoothstep(.55,.78,zone.r)*(1.-smoothstep(.84,1.,zone.r));
        // Detail stays in tile space and fades out before it aliases.
        float closeRoad=1.-smoothstep(24.,68.,dist);
        float aa=clamp(.65*fwidth(zone.r),.016,.26);
        if(zone.g>.08 && closeRoad>0.){
          float verge=zone.r;
          float grit=texture(skyNoise,uv*32.).r-.5;
          float patches=texture(skyNoise,uv*4.).r-.5;
          vec3 asphalt=vec3(.332,.351,.367)+.073*grit+.048*patches-.025*wheel;
          // Warm concrete, light top, dark gutter, faded edge paint.
          vec3 path=vec3(.608,.591,.534)+.092*grit+.065*patches;
          float lip=1.-smoothstep(.014,.019+aa,abs(verge-.454));
          float drain=1.-smoothstep(.019,.028+aa,abs(verge-.51));
          float paint=1.-smoothstep(.008,.015+aa,abs(verge-.592));
          vec3 lane=mix(path,asphalt,smoothstep(.48-aa,.48+aa,verge));
          lane+=.131*lip-.128*drain;
          lane=mix(lane,vec3(.84,.818,.742),paint*(.52+.28*grit)*(1.-smoothstep(.023,.08,aa)));
          surface=mix(surface,lane,closeRoad*smoothstep(.08,.30,verge)*smoothstep(.08,.8,zone.g));
        }
        // Only enhance green land on the local vector map. Integer UV
        // frequencies make adjacent 256 m tiles share the same pattern.
        if(grass && dist<112. && surface.g>surface.b+.045 && surface.g>surface.r+.012){
          float meadow=texture(skyNoise,uv).r;
          float fleck=texture(skyNoise,uv*13.).r;
          float green=smoothstep(.012,.065,surface.g-surface.r)*smoothstep(.045,.1,surface.g-surface.b);
          float cover=green*(1.-smoothstep(54.,112.,dist))*(1.-max(road,water));
          vec3 blades=mix(vec3(.185,.326,.208),vec3(.592,.63,.286),.64*meadow+.36*fleck);
          if(season>2.5)blades=mix(blades,vec3(.475,.434,.332),.66);
          else if(season>1.5)blades*=vec3(1.25,1.02,.92);
          surface=mix(surface,blades,.55*cover);
        }
        if(mat.x>10.5)surface=mix(surface,albedo,.80*(1.-smoothstep(42.,110.,dist)));
        // Repeat an integer number of noise periods per tile so that
        // patches stay in place as the camera moves across tile edges.
        if(any(greaterThan(weather,vec4(0.)))){
          float grain=texture(skyNoise,uv).r;
          float snow=clamp(weather.y*1.35+.32*weather.y*(grain-.5),0.,1.);
          float tracks=clamp(1.-.33*road-.52*wheel,0.,1.);
          float cover=snow*tracks*(1.-water);
          float wet=weather.x*(.72+.28*grain);
          sheen=road*max(wet,weather.z*.84)*(1.-cover);
          surface*=1.-wet*(.08+.24*road);
          surface=mix(surface,vec3(.78,.844,.9)*(.93+.1*grain),cover);
          surface=mix(surface,vec3(.56,.71,.79),weather.w*water);
        }
        pavement=(1.-terrain.a)*climate.w;
        if(contact.z>0. && dot(position.xy,position.xy)<36.){
          vec2 local=vec2(dot(position.xy,contact.xy),dot(position.xy,vec2(-contact.y,contact.x)));
          occluded=1.-smoothstep(.26,1.24,length(local/contact.zw));
          if(vehicleLight.y>0. && local.x< -1.6){
            float trail=max(0.,-local.x-2.04);
            float across=(abs(local.y)-.655)/(1.+.27*trail);
            float falloff=1.+trail*(1.9-.94*sheen)+across*across*9.;
            rear=vehicleLight.y*smoothstep(1.6,2.1,-local.x)*(1.-smoothstep(1.28,3.8,trail))/falloff;
            rear*=1.+sheen*(texture(skyNoise,uv*vec2(12.,16.)).r-.5)*.8;
          }
        }
        normal=normalize(cross(dFdx(position),dFdy(position)));
        if(normal.z<0.)normal=-normal;

      }else if(mat.x>1.5 && mat.x<2.5 && dist<460.){
        vec2 cell=uv;
        vec2 pane=fract(cell);
        float detail=1.-smoothstep(160.,460.,dist);
        vec3 wall=surface;
        float seed=hash(floor(cell)+floor(albedo.xy*33.));
        wall*=.97+.06*seed;
        // Filter fine masonry and the belt course before they can flicker.
        float closeUp=1.-smoothstep(.018,.075,fwidth(cell.y));
        #ifndef MOBILE
        if(albedo.r-albedo.b>.32 && closeUp>0.){
          float course=cell.y*27.;
          vec2 joint=fract(vec2(cell.x*12.+.5*mod(floor(course),2.),course));
          wall+=vec3(.11,.134,.125)*closeUp*(1.-smoothstep(.02,.15,min(joint.x,joint.y)));
        }
        #endif
        if(uv.y<.305)wall*=.61+.16*smoothstep(.15,.295,uv.y);
        if(uv.y>.3 && uv.y<.345)wall*=1.14;
        if(pane.y>.844)wall*=1.-.16*smoothstep(.84,.988,pane.y);
        if(pane.y<.042)wall*=.84;
        wall*=1.-.19*smoothstep(.93,1.,pane.y);
        float side=abs(pane.x-.5);
        if(uv.y<.81 && mod(floor(cell.x),6.)==2. && side<.244){
          // Recessed entrance, transom and threshold.
          wall*=.53;
          if(side<.19 && pane.y<.765){
            wall=vec3(.18,.212,.22);
            if(side<.155 && pane.y>.52 && pane.y<.73)wall=vec3(.35,.47,.56);
            if(pane.y<.225)wall=vec3(.51,.49,.46);
            if(abs(pane.x-.62)<.014 && abs(pane.y-.47)<.04)wall=vec3(.85,.81,.65);
          }
        }else if(side<.295 && pane.y>.356 && pane.y<.84){
          wall*=1.16;
          if(side<.252 && pane.y>.392 && pane.y<.811){
            float lit=smoothstep(.54,.75,seed)*smoothstep(.25,.76,climate.w);
            vec3 glass=mix(vec3(.102,.179,.219),vec3(.44,.57,.64),pane.y);
            glass*=.85+.36*seed;
            wall=mix(glass,mix(vec3(1.,.719,.41),vec3(.91,.843,.672),fract(seed*37.)),lit);
            if(side>.125+.11*fract(seed*17.))wall=mix(wall,vec3(.72,.67,.59),.34);
            if(abs(pane.x-.52)<.014 || abs(pane.y-.697)<.015)wall*=.51;
            glow=.85*detail*lit;
          }
          if(pane.y<.378)wall*=.54;
          if(pane.y>.812)wall=mix(wall,vec3(.84,.83,.76),.56);
          if(uv.y>1. && mod(floor(cell.x),4.)<1. && pane.y<.501){
            float rail=step(.453,pane.y)+1.-smoothstep(.08,.2,fract(cell.x*14.));
            wall=mix(wall,vec3(.17,.214,.23),min(1.,rail)*closeUp);
          }
        }
        surface=mix(surface,wall,detail);
      }else if(mat.x>2.5 && mat.x<3.5){
        surface=mix(surface,vec3(.81,.858,.9),min(1.,weather.y*1.4));
        surface*=1.-.15*(1.-smoothstep(.0,.065,fract(uv.x*.75)))*(1.-smoothstep(32.,84.,dist));
      }else if(mat.x>3.5 && mat.x<4.5)glow=1.;
      else if(mat.x>4.5 && mat.x<5.5)glow=climate.w;
      else if(mat.x>5.5 && mat.x<6.5){
        float r=dot(uv,uv);
        float alpha=(.24*exp(-4.5*r)+.47*exp(-26.*r))*climate.w*(1.-mist);
        result=vec4(surface,alpha);return;
      }
      if(mat.x>8.5 && mat.x<10.5){
        #ifndef MOBILE
        if(mat.x>9.5 && dist<95.){
          float leaf=texture(skyNoise,uv).r;
          surface*=1.+.36*(leaf-.5)*(1.-smoothstep(32.,95.,dist));
        }
        #endif
        float top=smoothstep(.04,.74,normal.z);
        surface=mix(surface,vec3(.82,.86,.92),min(1.,weather.y*1.9)*top);
      }
      float visible=1.;
      float edge=max(max(abs(shadow.x-.5),abs(shadow.y-.5)),abs(shadow.z-.5));
      if(haze.z>0. && edge<.499){
        float bias=.00045+.0011*(1.-max(0.,dot(normal,sun)));
        float lit=texture(occlusion,vec3(shadow.xy*haze.z,shadow.z-bias));
        visible=mix(lit,1.,smoothstep(.39,.498,edge));
      }
      vec3 ambient=mix(vec3(.69,.734,.795),vec3(.218,.284,.407),climate.x)*(.86+.14*normal.z);
      bool moving=bulbCount>=0;
      if(moving){
        float rim=1.-abs(dot(normal,normalize(eye-position)));
        ambient+=vec3(.99,.756,.467)*min(.93,spill);
        ambient+=climate.x*vec3(.127,.157,.189)*(.52+rim*rim+.42*weather.y);
      }
      if(lightArea.z>0. && (moving || (mat.x>.5 && mat.x<1.5) || (mat.x>10.5 && mat.x<11.5))){
        vec2 coords=(position.xy+lightArea.xy)*lightArea.z;
        float border=max(abs(coords.x),abs(coords.y));
        if(border<.5)incoming=texture(roadLights,coords+.5).a*(1.-smoothstep(.42,.5,border));
        if(moving)incoming*=.58;
      }
      vec3 sunlight=mix(vec3(.605,.529,.411),vec3(.85,.455,.213),climate.z);
      vec3 direct=sunlight*max(dot(normal,sun),0.)*climate.y*visible;
      vec2 d=position.xy-lamp.xy;
      float reach=dot(d,lamp.zw);
      float beam=0.;
      if(reach>0. && reach<60. && haze.w>0.){
        // Start beyond the bonnet. Light from a headlamp should not
        // brighten its own windscreen and roof.
        float start=contact.z>1. ? 2.35 : .18;
        float across=abs(d.x*lamp.w-d.y*lamp.z);
        float offset=contact.z>1. ? .64 : 0.;
        float cone=1.-smoothstep(.055,.285,abs(across-offset)/(reach+1.6));
        beam=smoothstep(start,start+1.2,reach)*cone*(1.-smoothstep(10.,59.,reach))
          *(1.-smoothstep(.25,2.5,position.z-reach*vehicleLight.x))*haze.w;
      }
      beam+=incoming*(1.-.45*beam);
      // The falloff of stationary street lights is baked per tile. Only
      // their intensity varies during twilight, so daytime needs no rebuild.
      vec3 pools=pavement*vec3(1.42,1.025,.58);
      vec3 shaded=surface*(ambient+direct+vec3(1.12,1.035,.86)*beam+pools);
      if(sheen+water>.01){
        float grazing=1.-clamp(dot(normal,normalize(eye-position)),0.,1.);
        shaded=mix(shaded,horizon(),(.045+.39*grazing*grazing)*max(sheen,water));
        shaded+=sheen*(pools*.165+vec3(.11,.105,.085)*beam);
      }
      shaded+=vec3(.47,.032,.014)*rear*(.4+sheen);
      shaded*=1.-.53*occluded;
      if(mat.x>8.5 && mat.x<9.5 && fir[0].r>0.){
        // A hanging wire follows each crown tier. Filter subpixel bulbs
        // into a dim strand rather than sparkling at a distance.
        float u=(fract(uv.x)-.5)/max(.1,1.-uv.y);
        float v=(uv.y-.115-.42*u*u)*1.6;
        float px=clamp(fwidth(uv.x)+fwidth(uv.y),.008,.3);
        float wire=1.-smoothstep(.007,.019+px,abs(v));
        float fade=1.-smoothstep(.09,.30,px);
        shaded=mix(shaded,vec3(.91,.70,.32),wire*(.07+.45*fade));
        vec3 tint=fir[int(mod(floor(uv.x)+step(0.,u),4.))];
        float d=length(vec2(abs(u)-.205,v));
        float core=(1.-smoothstep(.048,.078+px*.6,d))*fade;
        shaded=mix(shaded,tint+vec3(.12),core);
        shaded+=tint*(.16+.63*climate.w)*max(.12,fade)*max(0.,1.-d*4.2);
      }else if(mat.x>6.5 && mat.x<8.5){
        vec3 look=normalize(eye-position);
        float rim=1.-abs(dot(normal,look));
        float reflection=clamp(reflect(-look,normal).z*.65+.35,.0,1.);
        float specular=pow(max(0.,dot(normal,normalize(sun+look))),24.)*visible*climate.y;
        if(mat.x>7.5){
          float band=smoothstep(.32,.68,uv.y+.23*(uv.x-.5)+.22*look.x);
          vec3 sky=mix(horizon(),vec3(.31,.53,.74)*(1.-climate.x*.84),reflection);
          shaded=mix(shaded,sky,(.11+.32*rim+.31*band)*reflection);
          shaded*=.71+.29*smoothstep(.0,.32,uv.y);
          float border=min(min(uv.y,1.-uv.y),min(uv.x,1.-uv.x)*2.4);
          shaded*=.41+.59*smoothstep(.018,.075,border);
        }else{
          float bevel=1.-smoothstep(.0,.13,min(uv.y,1.-uv.y));
          shaded*=.92+.08*uv.y;
          shaded+=horizon()*(.044+.17*rim*rim+.10*bevel)*reflection;
        }
        shaded+=vec3(.29,.26,.22)*specular;
      }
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
    for(const name of ['basis','lens','clipPlane','origin','sun','climate','eye','lightSpace','lamp','haze','base','occlusion','skyNoise','clouds','contact','fir','weather','surfaceMap','wind','season','vehicleLight','shadowOffset','grass','roadLights','lightArea'])
      locations[name]=gl.getUniformLocation(p,name);
    return {p,...locations};
  }
  function pipeline(gl,source) {
    const shader=src=>source.mobile ? src.replace('#version 300 es','#version 300 es\n#define MOBILE') : src;
    const main=program(gl,vertex,shader(fragment));
    const bulbs=gl.getUniformLocation(main.p,'bulbs[0]'),bulbCount=gl.getUniformLocation(main.p,'bulbCount');
    const bulbData=new Float32Array(24),distances=new Float32Array(6);
    const multi=gl.getExtension('WEBGL_multi_draw');
    // Subdivide dense street tiles more finely when visible ranges can
    // still be submitted together. Ground and casters have separate grids.
    const grid=multi?8:4,capacity=grid*grid*2;
    const offsets=new Int32Array(capacity),counts=new Int32Array(capacity);
    const still=[0,0,0,0];
    let lastFir;
    const firPalette=new Float32Array(12);
    const sky=program(gl,skyVertex,shader(skyFragment));
    const caster=program(gl,depthVertex,'#version 300 es\nprecision highp float;void main(){}');
    const depth=gl.createTexture(),fb=gl.createFramebuffer(),resolution=source.mobile?384:source.detail?1024:768;
    const tex=gl.TEXTURE_2D;
    const filter=gl.getExtension('EXT_texture_filter_anisotropic');
    const anisotropy=filter?Math.min(source.mobile?2:4,gl.getParameter(filter.MAX_TEXTURE_MAX_ANISOTROPY_EXT)):1;
    const empty=gl.createTexture();
    let beams,beamRevision=-1,beamSize=0;
    gl.bindTexture(tex,empty);
    gl.texImage2D(tex,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
    const noise=gl.createTexture(),field=new Uint8Array(128*128);
    let state=12345;
    for(let i=0;i<field.length;i++){
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      field[i]=state>>>24;
    }
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(tex,noise);
    gl.texImage2D(tex,0,gl.R8,128,128,0,gl.RED,gl.UNSIGNED_BYTE,field);
    gl.generateMipmap(tex);
    gl.texParameteri(tex,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.activeTexture(gl.TEXTURE0);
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
    const moving=new Mesh(0,0);
    moving.data=new window.GpuGeometry.ActorVertices();
    let allocatedBytes=0;
    function upload(mesh,reuse,packed) {
      const vbo=reuse?.vbo||gl.createBuffer(),vao=reuse?.vao||gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,vbo);
      if(packed)gl.bufferData(gl.ARRAY_BUFFER,packed.buffer,gl.STATIC_DRAW);
      else if(mesh.data.length){
        const actorBuffer=mesh.data.buffer;
        if(allocatedBytes<actorBuffer.byteLength){
          allocatedBytes=actorBuffer.byteLength;
          gl.bufferData(gl.ARRAY_BUFFER,allocatedBytes,gl.DYNAMIC_DRAW);
        }
        gl.bufferSubData(gl.ARRAY_BUFFER,0,actorBuffer,0,mesh.data.length);
      }
      if(!reuse){
        for(let k=0;k<4;k++)gl.enableVertexAttribArray(k);
        if(packed){
          gl.vertexAttribPointer(0,3,gl.FLOAT,false,32,0);
          gl.vertexAttribPointer(1,4,gl.BYTE,true,32,12);
          gl.vertexAttribPointer(2,4,gl.UNSIGNED_BYTE,true,32,16);
          gl.vertexAttribPointer(3,3,gl.FLOAT,false,32,20);
        }else for(let k=0;k<4;k++)gl.vertexAttribPointer(k,3,gl.FLOAT,false,stride*4,k*12);
      }
      return {vao,vbo,x:mesh.x,y:mesh.y,count:mesh.data.length/stride,bytes:packed?.buffer.byteLength??allocatedBytes,blocks:packed?.blocks};
    }
    function destroy(tile) {
      gl.deleteBuffer(tile.vbo);gl.deleteVertexArray(tile.vao);
      if(tile.texture)gl.deleteTexture(tile.texture);
      if(tile.mask)gl.deleteTexture(tile.mask);
    }
    const cache=new Map();
    let bytes=0,dynamic=null,serial=0;
    const limit=(source.mobile?46:100)*1024*1024;
    function discard(key,tile) {
      cache.delete(key);bytes-=tile.bytes;destroy(tile);
    }
    function* paint(mesh,cell,frame,preview){
      const image=source.tile(mesh,cell,frame,preview,cell.coarse);
      return image?.next ? yield* image : image;
    }
    function* build(cell,frame,preview=false,reuse=null) {
      if(reuse){
        const surface={surfaceOnly:true};
        const image=yield* paint(surface,cell,frame,false);
        yield;
        updateSurface(reuse,image,surface.surfaceMask);
        reuse.coarse=false;
        return reuse;
      }
      const {x,y,size}=cell;
      const resolution=preview?8:size>256?16:24;
      const mesh=new Mesh(x,y,6*resolution*resolution);
      mesh.ground(size,resolution,source.height);
      const start=mesh.data.length/stride;
      const image=yield* paint(mesh,cell,frame,preview);
      const opaque=mesh.data.length/stride;
      mesh.appendHalos();
      if(!preview)yield;
      const packed=yield* packTileSteps(mesh,mesh.shadowStart??start,opaque,size,size===256?grid:4);
      // Do not allocate any GL objects until the last step. Abandoning a
      // job on a teleport, style change or invalidation needs no GL cleanup.
      if(!preview)yield;
      const tile=upload(mesh,null,packed);
      tile.bulbs=mesh.emitters;
      tile.coarse=cell.coarse;
      tile.halos=tile.count-opaque;
      tile.count=opaque;
      tile.start=mesh.shadowStart??start;
      tile.preview=tile.dirty=preview;
      tile.size=size;
      tile.texture=gl.createTexture();
      tile.geometryBytes=tile.bytes;
      updateSurface(tile,image,mesh.surfaceMask);
      return tile;
    }
    function advance(job,deadline) {
      let result;
      do { result=job.next(); } while(!result.done && performance.now()<deadline);
      return result.done?result.value:null;
    }
    function updateSurface(tile,image,mask) {
      tile.bytes=tile.geometryBytes;
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(tex,tile.texture);
      gl.texImage2D(tex,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
      gl.generateMipmap(tex);
      gl.texParameteri(tex,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(tex,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(tex,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      tile.bytes+=image.width*image.height*5.34;
      if(mask){
        if(filter)gl.texParameterf(tex,filter.TEXTURE_MAX_ANISOTROPY_EXT,anisotropy);
        tile.mask??=gl.createTexture();gl.bindTexture(tex,tile.mask);
        gl.texImage2D(tex,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,mask);
        gl.generateMipmap(tex);
        gl.texParameteri(tex,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
        gl.texParameteri(tex,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.texParameteri(tex,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
        if(filter)gl.texParameterf(tex,filter.TEXTURE_MAX_ANISOTROPY_EXT,2);
        tile.bytes+=mask.width*mask.height*5.34;
      }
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
        // Measure the nearest edge, not the tile centre. A driver next
        // to a boundary needs sharp asphalt on both sides. A promoted
        // texture stays sharp until normal cache eviction.
        const edge=Math.hypot(Math.max(0,Math.abs(dx)-size/2),Math.max(0,Math.abs(dy)-size/2));
        cells.push({x:i,y:j,size,distance,edge,coarse:size===256 && edge>96});
      }
      cells.sort((a,b)=>a.distance-b.distance);
      const deadline=performance.now()+(f.fast?3:4);
      let prepared=0,waiting=0,started=false,nearPreview=false;
      serial++;
      for(const cell of cells){
        const key=[cell.x,cell.y,size,f.style].join('/');
        let t=cache.get(key);
        if(t?.job && t.jobCoarse!==cell.coarse)t.job=null;
        if(!t || t.dirty || (t.coarse && !cell.coarse)) {
          // Give priority to the closest tile at spawn. For other tiles
          // retain the previous surface (or a preview) between time slices.
          const urgent=!t && cell===cells[0] && size===256;
          const schedule=!started || (prepared<3 && performance.now()<deadline);
          let fresh,job;
          if(schedule){
            started=true;
            const old=t?.bytes||0;
            job=t?.job||build(cell,f,false,t&&!t.dirty?t:null);
            fresh=advance(job,urgent?Infinity:deadline);
            if(fresh){
              if(fresh===t)bytes+=fresh.bytes-old;
              else{
                if(t)discard(key,t);
                bytes+=fresh.bytes;
              }
              t=fresh;t.job=null;
              prepared++;
            }
          }
          if(!fresh){
            if(!t){
              t=advance(build(cell,f,true),Infinity);
              bytes+=t.bytes;
            }
            if(job){t.job=job;t.jobCoarse=cell.coarse;}
            waiting++;
          }
        }
        if(t){
          if(t.preview && cell.edge<48)nearPreview=true;
          t.used=serial;
          cache.delete(key);cache.set(key,t);
          visible.push(t);
        }
      }
      for(const [key,tile] of cache){
        if(tile.used===serial)continue;
        tile.job=null;
        if(bytes>limit || cache.size>80)discard(key,tile);
      }
      moving.x=x;moving.y=y;moving.data.length=0;
      for(const obj of actors) {
        const dx=obj.x-x,dy=obj.y-y;
        if(!cam.sees(dx,dy,6))continue;
        const range2=dx*dx+dy*dy;
        const far=range2>58**2||span>360;
        if(obj.type==='foot')obj.winter=f.season===3;
        const medium=obj.type==='foot' && (range2>(f.fast?16:24)**2 || span>90);
        moving.actor(obj,source.height,far,medium);
      }
      dynamic=upload(moving,dynamic);
      // A close vehicle can cover a large part of a phone screen. Its
      // depth rejects fragments of the road and buildings behind it.
      if(dynamic.count)visible.unshift(dynamic);
      const alt=day.altitude*Math.PI/180,azX=day.east,azY=-day.north;
      const sun=[azX*Math.cos(alt),azY*Math.cos(alt),Math.sin(alt)];
      const range=Math.min(250,Math.max(48,span*.9));
      const shadow=day.altitude>3 && lighting.direct>.02 && span<(f.fast || f.scale<.8?160:440);
      const lightMatrix=[
        azY/range, -azX*sun[2]/range, -sun[0]/(range*2),
        -azX/range,-azY*sun[2]/range, -sun[1]/(range*2),
        0,Math.cos(alt)/range,-sun[2]/(range*2)];
      // Keep the sun's texel grid fixed in world coordinates as the
      // camera moves. Compute the offset in double precision on the CPU.
      const side=f.scale<.8?resolution/2:resolution;
      function snap(i){
        const t=(lightMatrix[i]*x+lightMatrix[i+3]*y+lightMatrix[i+6]*z)*side*.5;
        return (t-Math.round(t))*2/side;
      }
      const sx=shadow?snap(0):0,sy=shadow?snap(1):0;
      let triangles=0,shadowTriangles=0;
      // Coalesce neighbouring visible blocks into a single draw. The
      // moving actors are already filtered individually before upload.
      function drawBlocks(tile,depth){
        const first=depth?tile.start||0:0;
        if(!tile.blocks){
          gl.drawArrays(gl.TRIANGLES,first,tile.count-first);
          return (tile.count-first)/3;
        }
        let groups=0,end=-1,total=0;
        for(const b of tile.blocks){
          if(b.start<first || !(depth?casts(b,x,y,z,lightMatrix):cam.seesBlock(b,true)))continue;
          if(b.start!==end)offsets[groups++]=b.start;
          end=b.end;
          counts[groups-1]=end-offsets[groups-1];
          total+=end-b.start;
        }
        if(groups>1 && multi)multi.multiDrawArraysWEBGL(gl.TRIANGLES,offsets,0,counts,0,groups);
        else for(let i=0;i<groups;i++)gl.drawArrays(gl.TRIANGLES,offsets[i],counts[i]);
        return total/3;
      }
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      if(shadow) {
        gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
        gl.viewport(0,0,side,side);
        gl.clear(gl.DEPTH_BUFFER_BIT);gl.useProgram(caster.p);
        // Slope bias prevents moving stripes on shallow roofs as the
        // sun drops or the shadow map switches to half resolution.
        gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(1.15,1);
        gl.uniform2f(caster.shadowOffset,sx,sy);
        gl.uniform4fv(caster.wind,f.wind||still);
        gl.uniformMatrix3fv(caster.lightSpace,false,lightMatrix);
        for(const t of visible){
          if(t.count===t.start || t.size && (Math.abs(t.x+t.size/2-x)>range*2+t.size/2 || Math.abs(t.y+t.size/2-y)>range*2+t.size/2))continue;
          gl.bindVertexArray(t.vao);
          gl.uniform3f(caster.origin,t.x-x,t.y-y,-z);
          shadowTriangles+=drawBlocks(t,true);
        }
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      }
      gl.viewport(0,0,width,height);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      function configure(program){
        gl.useProgram(program.p);
        gl.uniform4fv(program.basis,cam.basis);
        gl.uniform4fv(program.lens,cam.lens);
        gl.uniform3fv(program.sun,sun);
        gl.uniform4f(program.climate,day.night,lighting.direct,Math.max(day.twilight,1.-Math.min(1,Math.abs(day.altitude)/16)),lighting.fixtures);
      }
      configure(main);
      gl.uniform2f(main.shadowOffset,sx,sy);
      gl.uniform2f(main.vehicleLight,f.grade||0,f.braking ? .18+.82*day.night : 0);
      gl.uniform4fv(main.wind,f.wind||still);
      gl.uniform1f(main.season,f.season||0);
      gl.uniform1i(main.grass,f.photos?.length || size!==256 ? 0 : 1);
      if(lastFir!==f.firColors){
        lastFir=f.firColors;
        firPalette.fill(0);
        if(lastFir)for(let i=0;i<4;i++)
          firPalette.set(window.GpuGeometry.rgb(lastFir[i%lastFir.length]),3*i);
        gl.uniform3fv(main.fir,firPalette);
      }
      gl.uniformMatrix3fv(main.lightSpace,false,lightMatrix);
      gl.uniform4fv(main.clipPlane,cam.clip);
      gl.uniform3fv(main.eye,cam.eye);
      const contact=f.contact;
      gl.uniform4f(main.contact,Math.cos(contact?.angle||0),Math.sin(contact?.angle||0),
        contact?(contact.foot ? .52 : 2.6):0,contact?.foot ? .38 : 1.19);
      const beam=f.lamp;
      gl.uniform4f(main.lamp,beam?beam.x-x:0,beam?beam.y-y:0,Math.cos(beam?.angle||0),Math.sin(beam?.angle||0));
      gl.uniform4f(main.haze,cam.fogStart,cam.fogEnd,shadow?(f.scale<.8 ? .5 : 1):0,beam?day.night:0);
      const weather=f.weather||{},cover=f.cover??1;
      gl.uniform4f(main.weather,(weather.wet||0)*cover,(weather.snow||0)*cover,
        (weather.ice||0)*cover,(weather.waterFreeze||0)*cover);
      gl.uniform1i(main.skyNoise,2);gl.uniform1i(main.surfaceMap,3);
      const pool=f.roadLights;
      gl.uniform1i(main.roadLights,4);
      gl.activeTexture(gl.TEXTURE4);
      if(pool){
        if(!beams){
          beams=gl.createTexture();
          gl.bindTexture(tex,beams);
          gl.texParameteri(tex,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
          gl.texParameteri(tex,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
          gl.texParameteri(tex,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
          gl.texParameteri(tex,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        }else gl.bindTexture(tex,beams);
        if(beamRevision!==pool.revision){
          if(beamSize!==pool.image.width){
            gl.texImage2D(tex,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,pool.image);
            beamSize=pool.image.width;
          }else gl.texSubImage2D(tex,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,pool.image);
          beamRevision=pool.revision;
        }
        gl.uniform3f(main.lightArea,x-pool.x,y-pool.y,1/pool.span);
      }else{
        gl.bindTexture(tex,empty);
        gl.uniform3f(main.lightArea,0,0,0);
      }
      gl.uniform1i(main.base,0);gl.uniform1i(main.occlusion,1);
      gl.activeTexture(gl.TEXTURE1);gl.bindTexture(tex,depth);gl.activeTexture(gl.TEXTURE0);
      // Keep just the nearest fixtures without sorting or allocating in a
      // crowd. The list is shared across the single dynamic draw call.
      let n=0;
      if(dynamic.count && lighting.fixtures>.01 && span<180){
        const limit=f.fast?3:6;
        for(const t of visible){
          if(!t.bulbs?.length || x<t.x-40 || x>t.x+t.size+40 || y<t.y-40 || y>t.y+t.size+40)continue;
          for(const lamp of t.bulbs){
            const dx=lamp[0]-x,dy=lamp[1]-y,d=dx*dx+dy*dy;
            if(d>=1600 || (n===limit && d>=distances[n-1]))continue;
            let i=Math.min(n,limit-1);
            while(i>0 && d<distances[i-1]){
              distances[i]=distances[i-1];
              bulbData.copyWithin(i*4,i*4-4,i*4);
              i--;
            }
            distances[i]=d;
            bulbData[i*4]=dx;bulbData[i*4+1]=dy;bulbData[i*4+2]=lamp[2]-z;
            bulbData[i*4+3]=lighting.fixtures*Math.min(1,(1600-d)/800);
            n=Math.min(n+1,limit);
          }
        }
        if(n)gl.uniform4fv(bulbs,bulbData);
      }
      gl.uniform1i(bulbCount,dynamic.count?n:-1);
      for(const t of visible){
        gl.bindVertexArray(t.vao);
        gl.uniform3f(main.origin,t.x-x,t.y-y,-z);
        if(t.texture){
          gl.activeTexture(gl.TEXTURE3);gl.bindTexture(tex,t.mask||empty);
          gl.activeTexture(gl.TEXTURE0);gl.bindTexture(tex,t.texture);
        }
        triangles+=drawBlocks(t,false);
        if(t===dynamic)gl.uniform1i(bulbCount,-1);
      }
      // Sky vertices lie exactly on the clear depth plane. Drawing them
      // last lets early depth rejection skip cloud samples behind the city.
      gl.depthMask(false);gl.depthFunc(gl.EQUAL);
      configure(sky);
      gl.uniform1i(sky.skyNoise,2);gl.uniform1f(sky.clouds,f.clouds||0);
      gl.bindVertexArray(null);gl.drawArrays(gl.TRIANGLES,0,3);
      gl.depthFunc(gl.LESS);
      if(lighting.fixtures>.01 && span<520){
        gl.useProgram(main.p);
        gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE);
        for(const t of visible){
          if(!t.halos)continue;
          gl.bindVertexArray(t.vao);
          gl.uniform3f(main.origin,t.x-x,t.y-y,-z);
          gl.drawArrays(gl.TRIANGLES,t.count,t.halos);
        }
        gl.disable(gl.BLEND);
      }
      gl.depthMask(true);gl.bindVertexArray(null);
      return {waiting,prepared,nearPreview,scale:f.scale,cached:cache.size,mb:Math.round(bytes/1048576),triangles,shadowTriangles,bulbs:n};
    }
    function invalidate(box){
      for(const t of cache.values())if(!box || t.x+t.size>=box.left && t.y+t.size>=box.top &&
        t.x<=box.right && t.y<=box.bottom){
        t.dirty=true;
        t.job=null;
      }
    }
    function dispose(){
      for(const tile of cache.values())destroy(tile);
      cache.clear();if(dynamic)destroy(dynamic);
      for(const program of [caster,sky,main])gl.deleteProgram(program.p);
      if(beams)gl.deleteTexture(beams);
      gl.deleteTexture(empty);gl.deleteTexture(depth);gl.deleteTexture(noise);gl.deleteFramebuffer(fb);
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
