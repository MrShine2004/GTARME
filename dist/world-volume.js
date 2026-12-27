// Orthographic models. Local +X is forward, +Y is the right side, Z is metres above ground.
(() => {
  'use strict';
  // The scene transform already applies the vertical foreshortening of the ground.
  // Local Z contributes tan(cameraTilt) in ground coordinates. A nadir camera
  // has zero lift, regardless of the model height.
  function cameraProjection(degrees, gradeY = 0) {
    const angle = Math.max(0, Math.min(35, Number(degrees) || 0)) * Math.PI / 180;
    const rise = Math.sin(angle);
    const scaleY = Math.cos(angle) - rise * Math.max(-0.2, Math.min(0.2, gradeY));
    return { scaleY, lift: rise / scaleY, rise };
  }
  // Use the terrain near the wheel contacts for the pose. Driving forces still
  // use the stable regional grade, which is smoothed over hundreds of metres.
  function wheelTilt(height, x, y, angle, model, metresPerUnit, fallback) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const halfAxle = (model.wheelbaseM || model.lengthM*0.6)*0.5;
    const halfTrack = (model.trackM || model.widthM*0.8)*0.5;
    function slope(dx,dy,r) {
      const u = dx*r/metresPerUnit, v = dy*r/metresPerUnit;
      const a=height(x-u,y-v), b=height(x+u,y+v);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      return (b-a)/(2*r);
    }
    // A missing DEM neighbour or a tile seam must not flip the chassis.
    const pitch = slope(c,s,halfAxle), roll = slope(-s,c,halfTrack);
    const tilt = (value, previous) => value==null || Math.abs(value)>0.52 ? previous : Math.atan(value);
    return { pitch:tilt(pitch,fallback.pitch), roll:tilt(roll,fallback.roll) };
  }

  function projection(angle, pitch = 0, roll = 0, lift = 0) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    return (x, y, z) => {
      const along = x * cp - (z * cr + y * sr) * sp;
      const across = y * cr - z * sr;
      const height = x * sp + (z * cr + y * sr) * cp;
      return [c * along - s * across, s * along + c * across - lift * height];
    };
  }

  function face(ctx, vertices, color, outline) {
    ctx.beginPath();
    ctx.moveTo(...vertices[0]);
    for (let i = 1; i < vertices.length; i++) ctx.lineTo(...vertices[i]);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    if (outline) {
      ctx.strokeStyle = outline;
      ctx.stroke();
    }
  }

  // Clockwise rings in screen coordinates. Only the near walls face the camera.
  function walls(ctx, base, top, color, trim) {
    for (let i = 0; i < base.length; i++) {
      const j = (i + 1) % base.length;
      const a = base[i], b = base[j], d = top[i];
      if ((b[0]-a[0])*(d[1]-a[1]) <= (b[1]-a[1])*(d[0]-a[0])) continue;
      const quad = [a,b,top[j],d];
      face(ctx,quad,color);
      if (trim) face(ctx,quad,trim);
    }
  }

  function car(ctx, model, angle, options) {
    const { pitch = 0, roll = 0 } = options.tilt || {};
    const lift = options.lift || 0;
    const project = projection(angle, pitch, roll, lift);
    const l = model.lengthM / 2, w = model.widthM / 2;
    const style = model.bodyStyle;
    const high = /suv/i.test(style), short = high || /hatch|samara/i.test(style);
    const square = /classic|upright|shortSuv/.test(style), sleek = /sport|liftback/.test(style);
    const sill = high ? 1.03 : 0.88, roof = high ? 1.7 : sleek ? 1.4 : 1.46;
    const detailed = options.detail;
    // Reflections use the projected body axes and weather. No screen-space
    // filter or shadow blur is applied to the scene.
    function lacquer(z) {
      const strip=ctx.createLinearGradient(...project(-0.2,-w,z),...project(0.2,w,z));
      strip.addColorStop(0,'#06152455');
      strip.addColorStop(0.12,'#d7f0ff95');
      strip.addColorStop(0.24,'#c4deed40');
      strip.addColorStop(0.62,'#d8e6e807');
      strip.addColorStop(0.87,options.wet?'#ffebc061':'#ffe6c425');
      strip.addColorStop(1,'#111a2980');
      return strip;
    }
    const paint = options.color || '#b44232';
    const ring = (rear, nose, width, z, bevel) => [
      project(rear+bevel,-width,z), project(nose-bevel,-width,z), project(nose,-width+bevel,z),
      project(nose,width-bevel,z), project(nose-bevel,width,z), project(rear+bevel,width,z),
      project(rear,width-bevel,z), project(rear,-width+bevel,z)
    ];
    ctx.lineWidth = 0.045;
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#09121a85';
    ctx.beginPath();
    ctx.ellipse(0.1,0.22,l*1.12,w*1.28,angle,0,Math.PI*2);
    ctx.fill();
    if (options.nitro) {
      for (const side of [-1,1]) face(ctx,[project(-l,side*w*0.52,0.24),project(-l-0.8,side*w*0.4,0.26),
        project(-l,side*w*0.29,0.24)],'#68e3ff');
    }
    const axle = model.wheelbaseM / 2 || l * 0.61;
    for (const x of [-axle,axle]) {
      const steer = x > 0 ? options.steering : 0;
      for (const side of [-1,1]) {
        const [u,v] = project(x,side*w*0.92,0.06);
        ctx.save();
        ctx.translate(u,v);
        ctx.rotate(angle+(steer || 0));
        ctx.fillStyle = '#0c1116';
        ctx.fillRect(-0.33,-0.15,0.66,0.3);
        ctx.restore();
      }
    }
    const bevel=square?0.105:sleek?0.30:0.21;
    const base = ring(-l,l,w*0.96,high?0.23:0.16,bevel);
    const belt = ring(-l,l,w,sill,bevel);
    walls(ctx,base,belt,paint,'#06122252');
    if(detailed && lift>0.08) {
      walls(ctx,base,ring(-l,l,w*0.99,0.34,bevel),'#0c1826ae');
      for(const end of [-1,1]) if(end*Math.sin(angle)>0) {
        const panel=(width,z,h,color)=>face(ctx,[project(end*l,-width,z),project(end*l,width,z),
          project(end*l,width,z+h),project(end*l,-width,z+h)],color);
        panel(w*0.52,0.36,0.23,'#0d1923');
        panel(0.23,0.41,0.12,'#c3cfd2');
        if(end>0) panel(w*0.43,sill-0.21,0.16,'#111b24');
      }
    }
    face(ctx,belt,paint,'#101d27');
    if (detailed) {
      face(ctx,belt,lacquer(sill));
      for(const side of [-1,1]) {
        face(ctx,[project(l*0.44,side*w*0.70,sill),project(l-0.17,side*w*0.48,sill),
          project(l-0.21,side*w*0.43,sill),project(l*0.44,side*w*0.63,sill)],'#dcefff66');
      }
    }
    // The projected sill overlaps the wheels. Show the hub on the near side.
    const near = Math.cos(angle) >= 0 ? 1 : -1;
    const visibility = Math.abs(Math.cos(angle))*Math.min(1,lift*1.6);
    if (visibility > 0.1) {
      for (const x of [-axle,axle]) {
        const [u,v] = project(x,near*w,0.22);
        for (const [radius,fill] of [[0.29,'#10151d'],[0.17,'#94a3ab'],[0.07,'#303943']]) {
          ctx.fillStyle=fill;
          ctx.beginPath();
          ctx.ellipse(u,v,radius,radius*visibility*0.72,angle,0,Math.PI*2);
          ctx.fill();
        }
      }
    }
    // Paint the lamps across the bevels, including the fascia facing the camera.
    for (const side of [-1,1]) {
      for (const end of [-1,1]) {
        const light = end > 0 ? (options.headlights ? '#fffbd0' : '#bed1d7') :
          options.braking ? '#ff503c' : options.reversing ? '#fff8d8' : '#be3028';
        face(ctx,[project(end*l,side*w*0.48,sill),project(end*(l-0.02),side*w*0.86,sill),
          project(end*(l-0.19),side*w*0.9,sill),project(end*(l-0.14),side*w*0.48,sill)],light);
        if (end*Math.sin(angle)>0) face(ctx,[project(end*l,side*w*0.47,sill),project(end*l,side*w*0.8,sill),
          project(end*l,side*w*0.8,sill-0.18),project(end*l,side*w*0.47,sill-0.18)],light);
      }
    }
    if (options.detail && visibility > 0.12) {
      // Door seam, chrome trim and recessed handles on the visible flank.
      const side = near*w;
      face(ctx,[project(-l*0.86,side,sill-0.09),project(l*0.82,side,sill-0.09),
        project(l*0.82,side,sill-0.055),project(-l*0.86,side,sill-0.055)],'#c4e7f299');
      for(const x of [-l*0.46,-0.13]) {
        face(ctx,[project(x,side,sill-0.19),project(x+0.18,side,sill-0.19),
          project(x+0.18,side,sill-0.13),project(x,side,sill-0.13)],'#ddded7');
      }
      face(ctx,[project(-0.15,side,sill),project(-0.12,side,sill),
        project(-0.12,side,0.23),project(-0.15,side,0.23)],'#111d2988');
    }
    const bottom = ring(short?-l*0.93:-l*0.73,l*0.5,w*0.95,sill,0.1);
    const top = ring(short?-l*0.79:sleek?-l*0.44:-l*0.54,l*(square?0.28:sleek?0.12:0.19),w*0.78,roof,square?0.05:0.13);
    face(ctx,bottom,'#182736');
    walls(ctx,bottom,top,'#24394a','#10182333');
    // With a nearly vertical camera both slanted panes are visible.
    for (const i of [2,6]) {
      const a=bottom[i], b=bottom[i+1], d=top[i];
      if ((b[0]-a[0])*(d[1]-a[1]) > (b[1]-a[1])*(d[0]-a[0]))
        face(ctx,[a,b,top[i+1],d],i===2?'#517183':'#354c59','#111d28');
    }
    for (const side of [-1,1]) {
      if (side*Math.cos(angle)<0 && lift>0.42) continue;
      face(ctx,[project(-0.22,side*w*0.95,sill),project(-0.09,side*w*0.95,sill),
        project(-0.09,side*w*0.78,roof),project(-0.22,side*w*0.78,roof)],'#171c22');
      face(ctx,[project(l*0.4,side*w,sill),project(l*0.32,side*w*1.22,sill),
        project(l*0.25,side*w*1.2,sill),project(l*0.26,side*w,sill)],paint,'#121f2b');
    }
    face(ctx,top,paint,'#0e1e29');
    face(ctx,top,detailed?lacquer(roof):'#ffffff25');
    if (options.detail) {
      // Interpolate on the glass itself. Different roof shapes must not
      // leave a detached glint hovering in front of the windscreen.
      const a=bottom[2], b=bottom[3], d=top[2], e=top[3];
      const blend=(v,u,t)=>[v[0]+(u[0]-v[0])*t,v[1]+(u[1]-v[1])*t];
      if ((b[0]-a[0])*(d[1]-a[1]) > (b[1]-a[1])*(d[0]-a[0])) {
        const glass=ctx.createLinearGradient(...d,...a);
        glass.addColorStop(0,'#182a3ada');
        glass.addColorStop(0.32,'#aed4e8bc');
        glass.addColorStop(0.52,'#6281948c');
        glass.addColorStop(1,'#102132ea');
        face(ctx,[a,b,e,d],glass);
        face(ctx,[blend(d,e,0.15),blend(d,e,0.27),blend(a,b,0.5),blend(a,b,0.35)],'#e5fcff57');
      }
      for(const side of [-1,1]){
        const i=side<0?0:4,j=side<0?1:5;
        face(ctx,[top[i],top[j],blend(top[j],top[side<0?4:1],0.06),
          blend(top[i],top[side<0?5:0],0.06)],'#dfedfa70');
      }
      if (high) for (const side of [-1,1]) face(ctx,[
        project(-l*0.7,side*0.61,roof+0.07),project(l*0.1,side*0.61,roof+0.07),
        project(l*0.1,side*0.69,roof+0.07),project(-l*0.7,side*0.69,roof+0.07)],'#20313b');
    }
  }

  function human(ctx, person, color, gait, variant, item, lift = 0) {
    const crouch = person.gait === 'crouch';
    const shoulder = (crouch ? 0.85 : 1.32) + Math.abs(gait)*0.16;
    const project = projection(person.angle,0,0,lift);
    const coat = person.outerwear === 'raincoat' ? '#9a984f' : person.zombie ?
      ['#767052','#904e41','#5b695d'][variant%3] : color;
    const skin = person.zombie ? '#a4af81' : ['#e7c29b','#c3956d','#bc8761'][variant%3];
    ctx.fillStyle='#06101780';
    ctx.beginPath();
    ctx.ellipse(0.04,0.09,0.42,0.26,person.angle,0,2*Math.PI);
    ctx.fill();
    ctx.lineCap='round';
    function limb(start,end,width,fill) {
      ctx.beginPath(); ctx.moveTo(...start); ctx.lineTo(...end);
      ctx.lineWidth=width; ctx.strokeStyle=fill; ctx.stroke();
    }
    for(const side of [-1,1]) {
      const foot = project(side*gait,side*0.15,0);
      limb(foot,project(0,side*0.13,shoulder*0.58),0.19,'#28303f');
      limb(foot,project(side*gait+0.15,side*0.15,0.03),0.17,'#151921');
    }
    const ring = (x,r,w,h) => [project(x-r,-w,h),project(x+r,-w,h),project(x+r,w,h),project(x-r,w,h)];
    const hips=ring(0,0.14,0.19,shoulder*0.53), chest=ring(0.04,0.18,0.255,shoulder);
    walls(ctx,hips,chest,coat,'#09162555');
    face(ctx,chest,coat);
    if(person.pack) face(ctx,ring(-0.23,0.12,0.21,shoulder-0.08),'#566044');
    for(const side of [-1,1]) {
      const hand = project(person.held ? 0.5 : person.zombie ? 0.48 : 0.14-side*gait,side*0.31,
        shoulder-(person.held || person.zombie ? 0.08 : 0.45));
      limb(project(0,side*0.25,shoulder),hand,0.16,coat);
      limb(hand,hand,0.13,skin);
    }
    if(Array.isArray(item) && !person.zombie) {
      ctx.save();
      ctx.translate(...project(0,0,shoulder-0.08));
      ctx.rotate(person.angle);
      for(const [fill,x,y,w,h] of item) {
        ctx.fillStyle=fill;ctx.fillRect(x,y,w,h);
      }
      ctx.restore();
    }
    const head=ring(0.12,0.15,0.15,shoulder+0.14), crown=ring(0.08,0.13,0.14,shoulder+0.39);
    walls(ctx,head,crown,skin);
    const hat = {police:'#243961',security:'#323744',worker:'#eab844'}[person.role];
    ctx.lineWidth=0.035;
    face(ctx,crown,hat || (person.zombie ? '#626750' : ['#47332f','#926246','#2b2626','#b1976d'][variant%4]),'#141d27');
    if(hat) face(ctx,ring(0.25,0.09,0.12,shoulder+0.35),hat);
  }
  // Single still rendered at menu open, with the same model and paint as the scene.
  function landscape(canvas, model, color) {
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(2,2);
    const sky=ctx.createLinearGradient(0,0,0,94);
    sky.addColorStop(0,'#36697a');
    sky.addColorStop(0.52,'#ea9071');
    sky.addColorStop(0.75,'#ffd392');
    sky.addColorStop(1,'#476774');
    ctx.fillStyle=sky;ctx.fillRect(0,0,560,116);
    ctx.fillStyle='#ffdd98';ctx.beginPath();ctx.arc(362,51,31,0,Math.PI*2);ctx.fill();
    for(let i=0;i<3;i++) {
      const ridge=[[0,116]];
      for(let x=0;x<=560;x+=8) ridge.push([x,47+11*i+Math.sin(x/47+i*3)*11+Math.cos(x/23+i)*5+Math.sin(x)*2]);
      ridge.push([560,116]);
      face(ctx,ridge,['#785866','#414959','#203947'][i]);
    }
    ctx.fillStyle='#537582';ctx.fillRect(0,73,560,43);
    for(let i=0;i<26;i++){
      ctx.fillStyle=i%3?'#e8947066':'#fbd99d99';
      ctx.fillRect(326+Math.sin(i*81)*30,74+i*1.6,20+Math.sin(i*34)*16,1);
    }
    for(let x=0;x<560;x+=6) {
      const h=7+Math.abs(Math.sin(x*5))*13+Math.cos(x/46)*10+(x>430?25:0);
      if(x>231 && x<420)continue;
      face(ctx,[[x-7,84],[x,83-h],[x+7,84]],'#112936');
    }
    face(ctx,[[0,84],[560,82],[560,116],[0,116]],'#142530');
    const road=[[0,81],[560,86],[560,116],[0,98]];
    face(ctx,road,'#334451');
    for(let i=0;i<560;i+=50){
      ctx.fillStyle='#d2bd9788';ctx.fillRect(i,88+i*0.026,32,1.3);
    }
    ctx.save(); ctx.translate(381,89);ctx.scale(22,22);
    car(ctx,model,0.07,{color,lift:0.72,tilt:{pitch:0,roll:0},detail:true,headlights:1,steering:0});
    ctx.restore();
    const shade=ctx.createLinearGradient(0,0,355,0);
    shade.addColorStop(0,'#081921');shade.addColorStop(0.46,'#081921e6');shade.addColorStop(1,'#08192100');
    ctx.fillStyle=shade;ctx.fillRect(0,0,560,116);
    ctx.restore();
  }
  window.WorldVolume = { car, human, landscape, cameraProjection, projection, wheelTilt };
})();
