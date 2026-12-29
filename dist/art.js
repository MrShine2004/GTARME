(() => {
  const roofColors = [
    ['#a96d52', '#ca8b68', '#784838'],
    ['#8c724d', '#ad9160', '#5e4d38'],
    ['#59767a', '#779394', '#42585d'],
    ['#a0a084', '#b4b299', '#6a705c'],
    ['#74727b', '#918e94', '#504e58'],
    ['#8b554e', '#ac6b60', '#593930'],
  ];

  const treeColors = [
    ['#223a35', '#31554a', '#47735b'],
    ['#2d4735', '#456448', '#638058'],
    ['#36483a', '#4b664b', '#72815a'],
    ['#213d38', '#31584f', '#426e5b'],
    ['#394936', '#586a44', '#71845a'],
  ];
  const foliage = [
    [-0.55, -0.12, 0.14], [-0.32, 0.38, 0.12], [-0.08, -0.54, 0.13],
    [0.20, -0.30, 0.11], [0.45, 0.40, 0.13], [0.62, -0.08, 0.10],
    [-0.42, -0.48, 0.09], [0.10, 0.48, 0.10],
  ];

  function polygon(ctx, coords, color) {
    ctx.beginPath();
    ctx.moveTo(coords[0], coords[1]);
    for (let i = 2; i < coords.length; i += 2) {
      ctx.lineTo(coords[i], coords[i + 1]);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function oval(ctx, x, y, width, height, color, rotation = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, width, height, rotation, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function chapelDome(ctx, x, y, radius) {
    oval(ctx, x + radius * 0.22, y + radius * 0.31, radius * 1.16, radius * 1.13, 'rgba(20, 34, 37, .45)');
    oval(ctx, x, y, radius * 1.04, radius * 1.04, '#768a76');
    oval(ctx, x, y, radius * .88, radius * .88, '#345d54');
    oval(ctx, x - radius * .13, y - radius * .16, radius * .60, radius * .62, '#598477');
    oval(ctx, x - radius * .19, y - radius * .22, radius * .26, radius * .26, '#8aaa8b');
    ctx.fillStyle = '#e6bd67';
    ctx.fillRect(x - radius * .10, y - radius * .43, radius * .20, radius * .84);
    ctx.fillRect(x - radius * .39, y - radius * .10, radius * .78, radius * .20);
  }

  function drawChapel(ctx, x, y, width, height, rotation) {
    const nave = [
      -width * .27, -height * .34, -width * .10, -height * .34, -width * .10, -height * .5,
      width * .15, -height * .5, width * .15, -height * .34, width * .36, -height * .34,
      width * .36, height * .34, width * .15, height * .34, width * .15, height * .5,
      -width * .10, height * .5, -width * .10, height * .34, -width * .27, height * .34,
      -width * .27, height * .24, -width * .5, height * .24, -width * .5, -height * .24,
      -width * .27, -height * .24,
    ];
    ctx.save();
    ctx.translate(x + 3.5, y + 5.5);
    ctx.rotate(rotation);
    polygon(ctx, nave, 'rgba(11, 24, 32, .43)');
    oval(ctx, width * .35, 0, width * .15, height * .25, 'rgba(11, 24, 32, .43)');
    ctx.restore();

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    oval(ctx, width * .35, 0, width * .15, height * .25, '#c9b797');
    oval(ctx, width * .35, 0, width * .115, height * .18, '#708c7d');
    polygon(ctx, nave, '#c2b296');
    ctx.scale(.90, .89);
    polygon(ctx, nave, '#e6dac0');
    ctx.fillStyle = '#9ca291';
    ctx.fillRect(-width * .22, -height * .20, width * .56, height * .40);
    ctx.fillStyle = '#738779';
    ctx.fillRect(-width * .20, 0, width * .53, height * .18);
    const domeSize = Math.min(width * .15, height * .24);
    chapelDome(ctx, width * .04, 0, domeSize);
    chapelDome(ctx, -width * .36, 0, domeSize * .65);
    ctx.restore();
  }

  function drawBuilding(ctx, x, y, width, height, rotation = 0, variant = 0) {
    const style = Math.abs(Math.trunc(variant));
    if (style === 8) {
      drawChapel(ctx, x, y, width, height, rotation);
      return;
    }
    const [roof, light, trim] = roofColors[style % roofColors.length];
    const halfWidth = width / 2;
    const halfHeight = height / 2;
    const inset = Math.min(2.4, width * 0.09, height * 0.09);
    const shadow = Math.min(7, 2.1 + Math.min(width, height) * 0.13);

    ctx.save();
    ctx.translate(x + shadow * 0.68, y + shadow);
    ctx.rotate(rotation);
    ctx.fillStyle = 'rgba(11, 24, 32, .40)';
    ctx.fillRect(-halfWidth, -halfHeight, width, height);
    ctx.restore();

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.fillStyle = trim;
    ctx.fillRect(-halfWidth, -halfHeight, width, height + 1);
    ctx.fillStyle = roof;
    ctx.fillRect(-halfWidth + inset, -halfHeight + inset, width - inset * 2, height - inset * 2);

    if (style % 4 !== 3) {
      if (width >= height) {
        const ridge = Math.min(halfWidth * 0.5, halfHeight * 0.63);
        polygon(ctx, [
          -halfWidth + inset, -halfHeight + inset, halfWidth - inset, -halfHeight + inset,
          halfWidth - inset - ridge, 0, -halfWidth + inset + ridge, 0,
        ], light);
        polygon(ctx, [
          halfWidth - inset, -halfHeight + inset, halfWidth - inset, halfHeight - inset,
          halfWidth - inset - ridge, 0,
        ], 'rgba(31, 34, 38, .12)');
        ctx.fillStyle = 'rgba(42, 39, 35, .36)';
        ctx.fillRect(-halfWidth + inset + ridge, 0, width - (inset + ridge) * 2, Math.min(0.75, inset));
      } else {
        const ridge = Math.min(halfHeight * 0.5, halfWidth * 0.63);
        polygon(ctx, [
          -halfWidth + inset, -halfHeight + inset, 0, -halfHeight + inset + ridge,
          0, halfHeight - inset - ridge, -halfWidth + inset, halfHeight - inset,
        ], light);
        polygon(ctx, [
          -halfWidth + inset, halfHeight - inset, halfWidth - inset, halfHeight - inset,
          0, halfHeight - inset - ridge,
        ], 'rgba(31, 34, 38, .12)');
        ctx.fillStyle = 'rgba(42, 39, 35, .36)';
        ctx.fillRect(0, -halfHeight + inset + ridge, Math.min(0.75, inset), height - (inset + ridge) * 2);
      }
    } else {
      ctx.fillStyle = light;
      ctx.fillRect(-halfWidth + inset, -halfHeight + inset, width - inset * 2, inset * 0.62);
    }

    if (width > 19 && height > 13) {
      const chimneyX = width * ((style % 5) * 0.08 - 0.21);
      const chimneyY = -height * 0.18;
      ctx.fillStyle = 'rgba(27, 25, 25, .36)';
      ctx.fillRect(chimneyX + 0.5, chimneyY + 0.7, inset * 1.8, inset * 1.45);
      ctx.fillStyle = trim;
      ctx.fillRect(chimneyX, chimneyY, inset * 1.35, inset * 1.1);
    }

    ctx.restore();
  }

  const springLeaves = ['#3c6149', '#66844c', '#a3bb67'];
  const springBlossom = ['#3c6149', '#66844c', '#e0bdc3'];
  const autumnLeaves = ['#4d3a29', '#845635', '#c89545'];
  const crowns = new Map();
  const crownPixels = 112;
  const crownMargin = 1.24;

  function drawTreeSprite(ctx, x, y, size, variant, season, snow, detail, opacity, pixelScale, festival, lower=false) {
    const trim = Math.trunc(variant)%3===0 && festival?.firColors;
    const snowLevel = snow <= 0.12 ? 0 : Math.min(0.8, Math.max(0.125, Math.round(snow * 20) / 20));
    const broad = size > 6;
    const bare = snow > 0.38;
    const key = `${Math.abs(Math.trunc(variant))%30}:${season}:${snowLevel}:${bare}:${broad}:${detail}`+
      (trim ? ':'+festival.firTheme+':'+Number(lower) : '');
    let sprite = crowns.get(key);
    if (!sprite) {
      sprite = document.createElement('canvas');
      sprite.width = sprite.height = crownPixels;
      const art = sprite.getContext('2d');
      const radius = broad ? 8 : 6;
      const scale = crownPixels / (radius * 2 * crownMargin);
      art.setTransform(scale, 0, 0, scale, crownPixels / 2, crownPixels / 2);
      // Retain the threshold for bare deciduous crowns independently of snow colour.
      let light;
      if(trim){
        sprite.lights=document.createElement('canvas');
        sprite.lights.width=sprite.lights.height=crownPixels;
        light=sprite.lights.getContext('2d');
        light.setTransform(scale*radius,0,0,scale*radius,crownPixels/2,crownPixels/2);
      }
      drawTree(art, 0, 0, radius, variant, season, snowLevel, detail, 1, bare, trim, lower, light);
      if (crowns.size >= 96) crowns.delete(crowns.keys().next().value);
      crowns.set(key, sprite);
    }
    const radius = size * crownMargin;
    if (opacity < 0.999) {
      ctx.save();
      ctx.globalAlpha *= opacity;
    }
    ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
    if (opacity < 0.999) ctx.restore();
    return sprite.lights;
  }

  // A pair of irregular crown masks replaces per-tree geometry in dense
  // groves. Stretch along the sun ray only. The foot stays at the trunk.
  const shadeSprites = [];
  function crownShade(conifer) {
    const index = Number(conifer);
    if (shadeSprites[index]) return shadeSprites[index];
    const sprite = document.createElement('canvas');
    sprite.width = 128;
    sprite.height = 96;
    const pen = sprite.getContext('2d');
    pen.translate(64,48);
    for (const [radius,color] of [[1,'#12243629'],[0.87,'#10233425']]) {
      pen.beginPath();
      for (let i=0; i<44; i++) {
        const a = Math.PI*i/22;
        const r = radius*(0.91 + 0.055*Math.sin(9*a) + 0.038*Math.cos(13*a));
        const x = r*Math.cos(a), y = r*Math.sin(a);
        const w = conifer ? 0.8 - 0.45*x : 1;
        if (!i) pen.moveTo(62*x,45*y*w);
        else pen.lineTo(62*x,45*y*w);
      }
      pen.closePath();
      pen.fillStyle=color;
      pen.fill();
    }
    return shadeSprites[index]=sprite;
  }

  function drawTreeShadow(ctx, x, y, size, light, height, variant = 0) {
    if (!light) return oval(ctx,x,y,size*0.69,size*0.58,'rgba(12,28,35,.17)');
    const conifer = Math.abs(variant)%3 === 0;
    const length = light.length*height;
    const reach = length*(conifer ? 0.52 : 0.69);
    const radius = size + length-reach;
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(light.azimuth);
    ctx.globalAlpha *= light.strength;
    ctx.fillStyle='#1422354a';
    ctx.fillRect(0,-size*0.065,reach,size*0.13);
    ctx.drawImage(crownShade(conifer),reach-radius,-size,2*radius,2*size);
    ctx.restore();
  }

  // Draw only when baking a crown. Each string follows actual branch tips,
  // and higher boughs can obscure ornaments on the tier below.
  function dressTier(ctx, tips, colors, phase, detail, lights) {
    ctx.strokeStyle='#ffda82b0';
    ctx.lineWidth=.016;
    ctx.beginPath();
    let [x,y]=tips.at(-1);
    ctx.moveTo(x,y);
    for(const [u,v] of tips) {
      ctx.quadraticCurveTo((x+u)*.46,(y+v)*.46+.085,u,v);
      x=u;y=v;
    }
    ctx.stroke();
    for(let i=0;i<tips.length;i++){
      const [u,v]=tips[i], color=colors[(phase+i)%colors.length];
      const ball=(i+phase)%3===0;
      const r=ball ? .073 : .049;
      const mask=lights.createRadialGradient(u,v,.07,u,v,.24);
      mask.addColorStop(0,ball?'#0009':'#000');
      mask.addColorStop(1,'#0000');
      oval(lights,u,v,.24,.24,mask);
      if(!ball){
        const halo=ctx.createRadialGradient(u,v,0,u,v,.19);
        halo.addColorStop(0,'#fffada');
        halo.addColorStop(.28,color+'ba');
        halo.addColorStop(1,color+'00');
        oval(ctx,u,v,.19,.19,halo);
      } else {
        oval(ctx,u,v+.014,r+.016,r+.016,'#102520ae');
      }
      oval(ctx,u,v,r,r,color);
      if(detail || !ball)oval(ctx,u-r*.24,v-r*.29,r*.48,r*.48,'#fffbe6');
    }
  }

  function drawTree(ctx, x, y, size, variant = 0, season = 'green', snow = 0, detail = 1, opacity = 1, heavySnow = snow > 0.38, trim, lower, lights) {
    const style = Math.abs(Math.trunc(variant));
    const evergreen = style % 3 === 0;
    const bare = !evergreen && (season === 'winter' || heavySnow);
    const seasonal = !evergreen && (season === 'spring' ? (style % 5 === 0 ? springBlossom : springLeaves) :
      season === 'autumn' ? autumnLeaves : null);
    const colors = seasonal || treeColors[style % treeColors.length];
    const [dark, middle, light] = colors;
    const offset = style % 2 === 0 ? 1 : -1;

    ctx.save();
    ctx.globalAlpha *= opacity;
    if (evergreen && size > 0) {
      // Five progressively smaller whorls. Use the existing crown cache, so
      // individual branches are only tessellated when a sprite is created.
      ctx.translate(x,y);
      ctx.scale(size,size);
      function tuft(points,fill){
        ctx.beginPath();
        ctx.moveTo(...points[0]);
        for (let i=1;i<points.length;i++)ctx.lineTo(...points[i]);
        ctx.closePath();
        ctx.fillStyle=fill;
        ctx.fill();
      }
      for (let tier=0;tier<5;tier++) {
        const radius = 0.96 - 0.159*tier;
        const cy = 0.12-tier*0.105;
        const count = detail===2 ? 15 : 10;
        const tips = trim && (tier===0 || (tier===2 && !lower)) ? [] : null;
        for (let branch=0;branch<count;branch++) {
          const direction = branch*Math.PI*2/count + style + tier*0.53;
          const dx=Math.cos(direction), dy=Math.sin(direction);
          const spread=radius*3.95/count;
          const length=radius*(0.93+0.10*Math.sin(style+branch*49+tier*18));
          const tipX=dx*length, tipY=cy+dy*length;
          const pixel = (t,side) => [tipX*t-dy*spread*side,cy+dy*length*t+dx*spread*side];
          if(tips && (tier===0 || branch%2===0)) tips.push(pixel(.91,0));
          const lit = (dx+dy<0 ? light : middle);
          tuft([[0,cy],pixel(0.62,1),[tipX,tipY],pixel(0.61,-1)],dark);
          tuft([[0,cy],pixel(0.65,-0.85),pixel(0.96,0),pixel(0.62,0.21)],lit);
          if (snow>0.12) {
            ctx.save();
            ctx.globalAlpha*=Math.min(0.94,snow*1.35);
            tuft([pixel(0.17,0),pixel(0.53,-0.65),pixel(0.83,0),pixel(0.55,0.48)],
              dx+dy<0?'#f0f6f5':'#aec4cd');
            ctx.restore();
          }
        }
        if(tips) dressTier(ctx,tips,trim,Math.floor(style/3)+tier+Number(lower),detail,lights);
      }
      if(trim && !lower) {
        // A single metallic star on the top shoot, including in the tilted view.
        ctx.translate(0,-.36);
        oval(lights,0,-.36,.18,.18,'#000c');
        const point=i=>{
          const a=i*Math.PI/5, r=i%2 ? .077 : .174;
          return [Math.sin(a)*r,-Math.cos(a)*r];
        };
        for(let i=0;i<10;i++)tuft([[0,0],point(i),point(i+1)],i%2?'#ffb33f':'#fff4af');
      }
      ctx.restore();
      return;
    }
    if (bare) {
      // Different branch lengths and forks break up the regular radial silhouette.
      ctx.lineCap='round';
      for (let j=0;j<9;j++) {
        const theta=style+j*2.4;
        const len=size*(0.69+0.29*Math.abs(Math.cos(j*29+style)));
        const px=x+Math.cos(theta)*len*0.54, py=y+Math.sin(theta)*len*0.54;
        ctx.strokeStyle='#43382f';
        ctx.lineWidth=Math.max(0.11,size*0.087);
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(px,py);ctx.stroke();
        for(const side of [-1,1]){
          const turn=theta+side*(j%2?0.51:0.36);
          ctx.lineWidth=Math.max(0.09,size*0.049);
          ctx.beginPath();ctx.moveTo(px,py);
          ctx.lineTo(px+Math.cos(turn)*len*0.44,py+Math.sin(turn)*len*0.44);
          ctx.stroke();
          if (snow>0.12) {
            ctx.strokeStyle='#ccdfebbb';
            ctx.lineWidth=size*0.033;
            ctx.stroke();
            ctx.strokeStyle='#43382f';
          }
        }
      }
      oval(ctx,x,y,size*0.13,size*0.13,'#362e29');
      ctx.restore();
      return;
    }
    // Interlocked clusters with decreasing radius toward the sunlit crown.
    for(let layer=0;layer<3;layer++) {
      const n=layer===0?10:6;
      for(let j=0;j<n;j++){
        const angle=style*0.72+j*Math.PI*2/n+layer*1.33;
        const radius=size*(0.64-layer*0.22);
        const cx=x+Math.cos(angle)*radius-size*0.09*layer;
        const cy=y+Math.sin(angle)*radius-size*0.11*layer;
        const r=size*(0.32+Math.sin(j*16+style)*0.065);
        oval(ctx,cx,cy,r*1.12,r,layer===0?dark:middle);
        oval(ctx,cx-r*0.14,cy-r*0.24,r*0.90,r*0.78,layer===0?middle:light);
      }
    }
    if (detail) {
      for (const [i, [dx, dy, radius]] of foliage.entries()) {
        oval(ctx, x + dx * size * offset, y + dy * size, size * radius, size * radius * 0.82, i%3===0 ? middle : light);
      }
    }
    if (size > 6) {
      oval(ctx, x - size * 0.36 * offset, y + size * 0.25, size * 0.32, size * 0.29, middle);
    }
    ctx.restore();
  }

  const carPalettes = new Map();
  const carBodies = {
    classic:      { tail: 0.8, nose: 0.7, rearGlass: -9.3, frontGlass: 6.5, roofRear: -6.7, roofFront: 2.5 },
    classicSedan: { tail: 1.9, nose: 2.1, rearGlass: -10.8, frontGlass: 7.7, roofRear: -6.9, roofFront: 2.7 },
    compactSedan: { tail: 2.2, nose: 2.5, rearGlass: -10.9, frontGlass: 8.0, roofRear: -7.2, roofFront: 2.8 },
    sportSedan:   { tail: 2.4, nose: 3.0, rearGlass: -12.0, frontGlass: 8.5, roofRear: -7.2, roofFront: 2.3 },
    uprightSedan: { tail: 1.4, nose: 1.6, rearGlass: -9.9, frontGlass: 7.6, roofRear: -7.9, roofFront: 3.4 },
    longSedan:    { tail: 2.0, nose: 2.7, rearGlass: -11.3, frontGlass: 7.5, roofRear: -6.5, roofFront: 1.9 },
    liftback:     { tail: 1.9, nose: 2.4, rearGlass: -12.8, frontGlass: 7.7, roofRear: -8.8, roofFront: 3.3 },
    hatch:        { tail: 2.0, nose: 2.5, rearGlass: -13.4, frontGlass: 8.7, roofRear: -10.5, roofFront: 4.1 },
    uprightHatch: { tail: 1.1, nose: 1.8, rearGlass: -13.8, frontGlass: 7.8, roofRear: -11.1, roofFront: 4.2 },
    classicHatch: { tail: 0.9, nose: 1.0, rearGlass: -13.5, frontGlass: 7.9, roofRear: -11.8, roofFront: 3.5 },
    samara:       { tail: 1.5, nose: 1.8, rearGlass: -12.5, frontGlass: 7.4, roofRear: -10, roofFront: 3.4 },
    shortSuv:     { tail: 0.65, nose: 0.75, rearGlass: -13.2, frontGlass: 6.5, roofRear: -11.7, roofFront: 3.5 },
    suv:          { tail: 1.2, nose: 1.8, rearGlass: -13.4, frontGlass: 7.4, roofRear: -11.1, roofFront: 4.1 },
  };

  function carPalette(color) {
    const key = /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#25282b';
    if (carPalettes.has(key)) return carPalettes.get(key);
    const rgb = [1, 3, 5].map((index) => parseInt(key.slice(index, index + 2), 16));
    const shade = (amount) => {
      const target = amount > 0 ? [219, 228, 234] : [8, 12, 16];
      const mix = rgb.map((value, index) => Math.round(value + (target[index] - value) * Math.abs(amount)));
      return `rgb(${mix.join(',')})`;
    };
    const palette = { gleam: shade(0.39), light: shade(0.22), body: shade(0.03), shadow: shade(-0.51), seam: shade(-0.63) };
    carPalettes.set(key, palette);
    if (carPalettes.size > 28) carPalettes.delete(carPalettes.keys().next().value);
    return palette;
  }

  function drawCar(ctx, x, y, angle, options = {}) {
    ctx.save();
    ctx.translate(x, y);
    const model = options.model || 'vaz';
    const spec = window.DriveCars?.models[model];
    const body = carBodies[spec?.bodyStyle] || carBodies.samara;
    const axle = spec ? 15.45 * spec.wheelbaseM / spec.lengthM : 9.2;
    const offroad = spec?.drive === 'awd' || model === 'suv';
    oval(ctx, 0, 0, 16, 8.6, 'rgba(8, 13, 19, .48)', angle);
    ctx.rotate(angle);

    if (options.nitro) {
      const flame = ctx.createLinearGradient(-16, 0, -28, 0);
      flame.addColorStop(0, 'rgba(124, 244, 255, .92)');
      flame.addColorStop(1, 'rgba(42, 155, 255, 0)');
      polygon(ctx, [-14, -3.8, -27, -2.5, -22, 0, -27, 2.5, -14, 3.8], flame);
    }

    const pitch = Math.max(-0.42, Math.min(0.42, (options.tilt?.pitch || 0) * 3.2));
    const roll = Math.max(-0.42, Math.min(0.42, (options.tilt?.roll || 0) * 3.2));
    if (Math.abs(pitch) + Math.abs(roll) > 0.024) {
      // Expose the downhill side between the tyre plane and the projected roof.
      polygon(ctx, [-15, -6.9, 15, -6.9, 15, 6.9, -15, 6.9], carPalette(options.color).shadow);
    }
    ctx.fillStyle = '#171c23';
    const tireLength = offroad ? 6.1 : 5.4;
    for (const wheel of [-axle, axle]) {
      if(wheel>0 && Math.abs(options.steering)>0.025){
        for(const y of [-6.7,6.7]){
          ctx.save();ctx.translate(wheel,y);ctx.rotate(options.steering);
          ctx.fillRect(-tireLength/2,-1.33,tireLength,2.66);ctx.restore();
        }
        continue;
      }
      ctx.fillRect(wheel - tireLength / 2, -8, tireLength, 2.65);
      ctx.fillRect(wheel - tireLength / 2, 5.35, tireLength, 2.65);
    }
    ctx.transform(Math.cos(pitch), 0, -Math.sin(pitch) * Math.sin(roll), Math.cos(roll),
      -pitch * 14, -roll * 12);

    const paint = ctx.createLinearGradient(0, -7, 0, 7);
    const colors = carPalette(options.color);
    paint.addColorStop(0, colors.gleam);
    paint.addColorStop(0.17, colors.light);
    paint.addColorStop(0.7, colors.body);
    paint.addColorStop(1, colors.shadow);
    polygon(ctx, [
      -15.45, -7.2 + body.tail, -15.05 + body.tail, -6.85, -10, -7.2,
      10, -7.2, 15.2 - body.nose, -6.8, 15.45, -7.2 + body.nose,
      15.45, 7.2 - body.nose, 15.2 - body.nose, 6.8, 10, 7.2, -10, 7.2,
      -15.05 + body.tail, 6.85, -15.45, 7.2 - body.tail,
    ], paint);
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = colors.seam;
    ctx.stroke();
    if (Math.abs(pitch) + Math.abs(roll) > 0.025) {
      ctx.save();
      ctx.clip();
      const shade = ctx.createLinearGradient(-pitch * 45, -roll * 33, pitch * 45, roll * 33);
      const depth = Math.min(0.29, Math.hypot(pitch, roll) * 1.25);
      shade.addColorStop(0, `rgba(242,225,197,${depth * 0.76})`);
      shade.addColorStop(1, `rgba(10,20,32,${depth})`);
      ctx.fillStyle = shade;
      ctx.fillRect(-16, -8, 32, 16);
      ctx.restore();
    }

    polygon(ctx, [-15.1, -4.3, -13.6, -5.3, -13.8, 5.3, -15.1, 4.3], '#25242b');
    polygon(ctx, [13.55, -5.1, 15.1, -4.15, 15.35, 4.05, 13.6, 5.1], '#272630');

    if (model === 'sport') {
      ctx.fillStyle = '#d8e4e8';
      ctx.fillRect(-15.1, -3.1, 2.1, 0.85);
      ctx.fillRect(-15.1, 2.25, 2.1, 0.85);
      ctx.fillRect(10.7, -5.7, 3.4, 0.55);
      ctx.fillRect(10.7, 5.15, 3.4, 0.55);
    }

    const glass = ctx.createLinearGradient(-9.6, -5, 6.8, 6);
    glass.addColorStop(0, '#687b83');
    glass.addColorStop(0.34, '#2d4654');
    glass.addColorStop(1, '#152432');
    const { rearGlass, frontGlass, roofRear, roofFront } = body;
    polygon(ctx, [
      rearGlass, -4.05, roofRear - 0.6, -5.7, roofFront + 0.3, -5.65, frontGlass, -4.35,
      frontGlass, 4.35, roofFront + 0.3, 5.65, roofRear - 0.6, 5.7, rearGlass, 4.05,
    ], glass);

    polygon(ctx, [
      roofRear, -3.8, roofRear + 1.4, -4.45, roofFront - 0.55, -4.38, roofFront + 0.6, -3.48,
      roofFront + 0.6, 3.48, roofFront - 0.55, 4.38, roofRear + 1.4, 4.45, roofRear, 3.8,
    ], colors.body);
    polygon(ctx, [roofRear + 0.5, -3.45, roofFront - 0.6, -3.9, roofFront + 0.3, -3.24, roofRear + 1, -3.08], colors.light);
    polygon(ctx, [roofRear + 0.5, 3.28, roofFront + 0.3, 3.08, roofFront - 0.55, 4.15, roofRear + 1, 4.15], colors.shadow);
    polygon(ctx, [roofFront + 0.9, -4.2, frontGlass - 0.4, -4, frontGlass - 0.4, -3.05, roofFront + 1.2, -2.5], 'rgba(204, 228, 220, .44)');
    polygon(ctx, [rearGlass + 0.25, -3.7, roofRear - 0.45, -4.55, roofRear - 0.8, -2.95, rearGlass + 0.25, -2.35], 'rgba(204, 228, 220, .37)');

    if (model === 'taxi') {
      ctx.fillStyle = '#f2cb50';
      ctx.fillRect(-1.9, -2.7, 4.1, 5.4);
      ctx.fillStyle = '#242527';
      for (let i = 0; i < 4; i++) ctx.fillRect(-1.9 + i * 1.03, i % 2 ? 0.2 : -2.7, 1.03, 2.5);
      ctx.fillStyle = '#f2cb50';
      ctx.fillRect(2.2, -2.7, .65, 2.5);
      ctx.fillRect(-1.9, .2, 1.03, 2.5);
    }

    if (offroad) {
      ctx.fillStyle = '#1a2225';
      ctx.fillRect(-7.2, -6.45, 11.4, .62);
      ctx.fillRect(-7.2, 5.83, 11.4, .62);
    }

    ctx.fillStyle = colors.seam;
    const pillar = (roofRear + roofFront) / 2;
    ctx.fillRect(pillar, -5.7, 0.65, 1.5);
    ctx.fillRect(pillar, 4.1, 0.65, 1.5);
    ctx.fillRect(frontGlass + 0.6, -4.4, 0.55, 8.8);
    ctx.fillStyle = colors.light;
    ctx.fillRect(8.75, -5.5, 4.1, 0.65);
    ctx.fillRect(-13.35, -5.6, 1.58, 0.55);
    ctx.fillStyle = colors.shadow;
    ctx.fillRect(-5.1, -6.58, 1.55, 0.46);
    ctx.fillRect(-5.1, 6.02, 1.55, 0.46);

    ctx.fillStyle = colors.body;
    ctx.fillRect(3.9, -8.25, 2.3, 1.65);
    ctx.fillRect(3.9, 6.6, 2.3, 1.65);
    ctx.fillStyle = '#28313a';
    ctx.fillRect(3.7, -8.1, 0.62, 1.3);
    ctx.fillRect(3.7, 6.8, 0.62, 1.3);

    if(options.detail){
      // Door cuts, handles, side glass reflections and a bonnet seam.
      for(const side of [-1,1]){
        ctx.fillStyle=colors.seam;
        ctx.fillRect(pillar,side*6.28-0.72,0.26,1.44);
        ctx.fillRect(5.4,side*6.18-0.7,0.23,1.4);
        ctx.fillStyle='#e3eef0aa';
        ctx.fillRect(pillar+0.65,side*6.18-0.15,1.39,0.3);
        ctx.fillRect(roofRear+0.8,side*5.12-0.13,pillar-roofRear-1.1,0.26);
        ctx.fillStyle=colors.shadow;
        ctx.fillRect(frontGlass+0.85,side*3.79,Math.max(1,12.7-frontGlass),0.23);
      }
      if(options.wet){
        ctx.fillStyle='#efffff59';
        for(let i=0;i<16;i++)ctx.fillRect(-11+(i*17)%24,-3+(i*11%13)*0.46,0.57,0.25);
      }
    }
    if (options.braking) {
      oval(ctx, -14.1, -4.8, 2.2, 2.2, 'rgba(255, 45, 47, .34)');
      oval(ctx, -14.1, 4.8, 2.2, 2.2, 'rgba(255, 45, 47, .34)');
    }
    ctx.fillStyle = options.braking ? '#ff5c52' : '#d54a42';
    ctx.fillRect(-14.7, -5.22, 1.65, 2.05);
    ctx.fillRect(-14.7, 3.17, 1.65, 2.05);
    ctx.fillStyle = '#ee9e66';
    ctx.fillRect(-14.42, -5.07, 0.90, 0.55);
    ctx.fillRect(-14.42, 4.52, 0.90, 0.55);
    if (options.reversing) {
      ctx.fillStyle = '#e6f4ff';
      ctx.fillRect(-14.7, -3.65, 1.42, 0.55);
      ctx.fillRect(-14.7, 3.1, 1.42, 0.55);
    }
    ctx.fillStyle = '#fff1ba';
    for (const side of [-1, 1]) {
      polygon(ctx, [15.1 - body.nose, side * 5.8, 14.9, side * 4.9, 14.9, side * 2.9, 13.6, side * 3.7], '#fff1ba');
    }
    ctx.fillStyle = '#cdd0ca';
    ctx.fillRect(-15.15, -1.28, 0.66, 2.56);
    ctx.fillRect(14.8, -1.23, 0.55, 2.46);

    ctx.restore();
  }

  window.CityArt = { drawBuilding, drawTreeShadow, drawTree: drawTreeSprite, crownMargin, drawCar };
})();
