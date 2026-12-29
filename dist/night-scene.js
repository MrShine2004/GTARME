((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NightScene = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';

  const tau = Math.PI * 2;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const hash = (x, y) => ((Math.imul(x | 0, 1597334677) ^ Math.imul(y | 0, 3812015801)) >>> 0) / 2 ** 32;
  const expand = (box, n) => ({ left: box.left - n, top: box.top - n, right: box.right + n, bottom: box.bottom + n });
  const contains = (box, x, y) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  const footprint = (shape) => Math.max(0, shape.width * shape.height);
  const smooth = (value) => { const t = clamp(value, 0, 1); return t * t * (3 - 2 * t); };

  function lightFalloff(fraction, dispersion) {
    const fade = 1 - smooth((fraction - 0.72) / 0.28);
    return fade / (1 + (fraction / dispersion) ** 2) ** 1.25;
  }

  function* streetLampOffsets(start, length, spacing) {
    const first = Math.ceil(start / spacing - 0.5);
    for (let index = first; (index + 0.5) * spacing < start + length; index++) {
      yield { index, offset: (index + 0.5) * spacing - start };
    }
  }

  function beamPath({ x, y, angle, range, half }, edges, rays = 22) {
    // Reject a segment only if both ends lie outside the same side of
    // the cone. Long walls can cross the beam with neither end inside it.
    if(edges.length>12 && half<Math.PI/2){
      const u=Math.cos(angle),v=Math.sin(angle),width=Math.tan(half);
      edges=edges.filter(([ax,ay,dx,dy])=>{
        const px=ax-x,py=ay-y;
        const a=px*u+py*v,b=a+dx*u+dy*v;
        if(Math.max(a,b)<0 || Math.min(a,b)>range)return false;
        const c=py*u-px*v,d=c+dy*u-dx*v;
        return !(c>a*width && d>b*width || -c>a*width && -d>b*width);
      });
    }
    const points = [[x, y]];
    const offsets = Array.from({ length: rays + 1 }, (_, i) => -half + 2 * half * i / rays);
    const rangeSquared = range * range;
    function addCorner(px, py) {
      if (px * px + py * py > rangeSquared) return;
      const difference = Math.atan2(py, px) - angle;
      const offset = Math.atan2(Math.sin(difference), Math.cos(difference));
      if (Math.abs(offset) < half - 0.0003) offsets.push(offset - 0.0002, offset + 0.0002);
    }
    for (const [ax, ay, dx, dy] of edges) {
      addCorner(ax - x, ay - y);
      addCorner(ax + dx - x, ay + dy - y);
    }
    offsets.sort((a, b) => a - b);
    for (const offset of offsets) {
      const heading = angle + offset;
      const dx = Math.cos(heading), dy = Math.sin(heading);
      let reach = range;
      for (const [ax, ay, ex, ey] of edges) {
        const cross = dx * ey - dy * ex;
        if (Math.abs(cross) < 1e-8) continue;
        const rx = ax - x, ry = ay - y;
        const t = (rx * ey - ry * ex) / cross;
        const along = (rx * dy - ry * dx) / cross;
        if (t > 0.015 && t < reach && along >= 0 && along <= 1) reach = t;
      }
      points.push([x + dx * reach, y + dy * reach]);
    }
    return points;
  }

  function facadeWindows(building, rings, inside) {
    if (footprint(building) < 22 || ['shed', 'garage', 'roof', 'ruins', 'barn', 'church'].includes(building.kind)) return [];
    const points = rings[0];
    const result = [];
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [x, y] = points[j], dx = points[i][0] - x, dy = points[i][1] - y;
      const length = Math.hypot(dx, dy);
      if (length < 3.8) continue;
      const tx = dx / length, ty = dy / length;
      const nx = -ty, ny = tx;
      const middleX = x + dx / 2, middleY = y + dy / 2;
      const side = inside(rings, middleX + nx * 0.5, middleY + ny * 0.5) ? -1 : 1;
      const count = Math.min(7, Math.max(1, Math.floor(length / 4.8)));
      for (let index = 1; index <= count; index++) {
        const px = x + dx * index / (count + 1), py = y + dy * index / (count + 1);
        result.push({ x: px + nx * side * 0.36, y: py + ny * side * 0.36,
          tx, ty, angle: Math.atan2(ny * side, nx * side), range: 8.5, half: 1.05, dispersion: 0.28,
          seed: hash(Math.round(px * 31), Math.round(py * 31)) });
      }
    }
    return result;
  }

  function create({ layout, walls, ambient, canvas = () => document.createElement('canvas') }) {
    const layer = canvas();
    const mask = layer.getContext('2d');
    const lightTextures = new Map();
    const clipPaths = typeof Path2D === 'function' ? new WeakMap() : null;

    function texture(color, half, dispersion) {
      const key = `${color}|${half}|${dispersion}`;
      if (lightTextures.has(key)) return lightTextures.get(key);
      const size = 112;
      const image = canvas();
      image.width = image.height = size;
      const context = image.getContext('2d');
      const pixels = context.createImageData(size, size);
      const [red, green, blue] = color.split(',').map(Number);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const dx = (x + 0.5) * 2 / size - 1, dy = (y + 0.5) * 2 / size - 1;
        const radius = Math.hypot(dx, dy);
        if (radius >= 1) continue;
        const edge = half ? clamp((1 - Math.abs(Math.atan2(dy, dx)) / half) / 0.62, 0, 1) : 1;
        const power = lightFalloff(radius, dispersion) * edge * edge * (3 - 2 * edge);
        pixels.data.set([red, green, blue, 255 * power], (y * size + x) * 4);
      }
      context.putImageData(pixels, 0, 0);
      lightTextures.set(key, image);
      return image;
    }

    function shadeLight(ctx, light, opacity, color, polygon) {
      if (opacity <= 0.015) return;
      const { x, y, range, half = 0, dispersion = 0.5 } = light;
      ctx.save();
      if (polygon) {
        let path = clipPaths?.get(polygon);
        if (!path) {
          path = clipPaths ? new Path2D() : ctx;
          if (!clipPaths) ctx.beginPath();
          path.moveTo(...polygon[0]);
          for (let i = 1; i < polygon.length; i++) path.lineTo(...polygon[i]);
          path.closePath();
          clipPaths?.set(polygon, path);
        }
        if (clipPaths) ctx.clip(path);
        else ctx.clip();
      }
      ctx.globalAlpha = opacity;
      ctx.translate(x, y);
      if (half) ctx.rotate(light.angle);
      ctx.drawImage(texture(color, half, dispersion), -range, -range, range * 2, range * 2);
      ctx.restore();
    }

    // The street shader samples a small, north-up pool of light on the
    // ground. Keep its origin fixed in world coordinates between uploads.
    let road,beamCanvas,revision=0;
    function roadBeams(camera,lamps,now,fast,geometry,fog=0) {
      if(!lamps.length || camera.span>325) {road=null;return null;}
      const {x,y}=camera;
      const distance2=p=>(x-p.x)**2+(y-p.y)**2;
      const nearest=lamps.filter(p=>distance2(p)<105**2)
        .sort((a,b)=>distance2(a)-distance2(b)).slice(0,fast?3:6);
      if(!nearest.length) {road=null;return null;}
      const size=fast?160:256,span=192;
      // React immediately to a switch, a changed source or a new district.
      // Throttle motion only. A parked convoy needs no repeated raster work.
      const stable=road && road.geometry===geometry && road.image.width===size &&
        Math.abs(road.x-x)<12 && Math.abs(road.y-y)<12 &&
        nearest.length===road.lights.length && nearest.every((p,i)=>
          p.owner===road.lights[i].owner && p.half===road.lights[i].half);
      if(stable && (now-road.time<(fast?65:32) || (Math.abs(fog-road.fog)<.02 && nearest.every((p,i)=>{
        const q=road.lights[i];
        return Math.abs(p.x-q.x)+Math.abs(p.y-q.y)<.04 &&
          Math.abs(p.angle-q.angle)<.002 && Math.abs(p.power-q.power)<.015;
      }))))return road;
      const image=beamCanvas??=canvas();
      if(image.width!==size || image.height!==size)image.width=image.height=size;
      const pen=image.getContext('2d'),scale=size/span;
      pen.setTransform(1,0,0,1,0,0);
      pen.clearRect(0,0,size,size);
      pen.setTransform(scale,0,0,scale,size/2-x*scale,size/2-y*scale);
      for(const p of nearest){
        const light={...p,range:p.range*(1-.52*fog),dispersion:.58};
        const edges=walls(light.x,light.y,light.range);
        const polygon=edges.length?beamPath(light,edges,fast?16:22):null;
        shadeLight(pen,light,p.power,'255,255,255',polygon);
      }
      road={image,revision:++revision,x,y,span,time:now,lights:nearest,geometry,fog};
      return road;
    }

    let cached;
    function paint(ctx, frame, darkness, fixtureStrength, conditions, headlamps, lateNight, skyStrength = 0) {
      const { box, width, height, revision, lightLimit = 1050 } = frame;
      const camera=frame.cameraView;
      const yaw=frame.yaw||0, liftX=Math.sin(yaw),liftY=Math.cos(yaw);
      const economical = lightLimit <= 560;
      const factor = Math.min(0.88, lightLimit / Math.max(width, height));
      const w = Math.max(1, Math.round(width * factor)), h = Math.max(1, Math.round(height * factor));
      if (layer.width !== w || layer.height !== h) { layer.width = w; layer.height = h; }
      const scale = w / (box.right - box.left);
      const verticalScale = h / (box.bottom - box.top);
      const close = (camera ? frame.zoom : scale / factor) > 1.15 && fixtureStrength > 0.015;
      const nearby = expand(box, 43);
      let lights = [];
      if (close) {
        if (!cached || cached.revision !== revision || !contains(cached.box, nearby.left, nearby.top) ||
            !contains(cached.box, nearby.right, nearby.bottom)) {
          const region = expand(nearby, 40);
          cached = { box: region, revision, lights: layout(region) };
        }
        const center = (box.left + box.right) / 2, middle = (box.top + box.bottom) / 2;
        const order = (a, b) => (a.x - center) ** 2 + (a.y - middle) ** 2 - (b.x - center) ** 2 - (b.y - middle) ** 2;
        const lamps = cached.lights.lamps.filter(({ x, y }) => contains(nearby, x, y)).sort(order).slice(0, economical ? 12 : 36);
        const windows = cached.lights.windows.filter(({ x, y, seed, occupancy }) => contains(nearby, x, y) &&
          seed < occupancy * (lateNight ? 0.3 : 1)).sort(order).slice(0, economical ? 18 : 50);
        lights = [...lamps.map((lamp) => ({ light: lamp, color: lamp.color || '255,192,109', power: lamp.power ?? 0.85, point: 'lamp' })),
          ...windows.map((window) => ({ light: window, color: window.color || '255,189,115', power: 0.58, point: 'window' }))];
      }
      const supply=frame.generator;
      if(supply && contains(nearby,supply.x,supply.y)) {
        lights.push({light:{x:supply.x,y:supply.y,range:19,dispersion:0.48},color:'255,198,107',power:0.94});
      }
      const fog = clamp(conditions.fogVisual || 0, 0, 1), snow = clamp(conditions.snow || 0, 0, 1);
      for (const lamp of headlamps.slice(0, economical ? 3 : 5)) {
        if (lamp.lenses) {
          const {length, spacing, lift, braking, reverse} = lamp.lenses;
          const c=Math.cos(lamp.angle), s=Math.sin(lamp.angle);
          // Lift only the luminous lenses. The beam and its occlusion rays
          // remain on the pavement. Reuse the existing radial textures.
          for (const end of [1,-1]) {
            const rear=end<0;
            const x=lamp.x+(end-1)*length*c-lift*liftX, y=lamp.y+(end-1)*length*s-lift*liftY;
            const range=spacing*(rear ? braking ? 2.4 : 1.35 : 2.1);
            for (const side of [-1,1]) {
              const light={x:x-side*spacing*s,y:y+side*spacing*c,range};
              lights.push({light, color:rear && !reverse?'255,49,26':'255,239,191',
                power:lamp.power*(rear ? braking ? 1 : 0.66 : 0.94), lens:true});
            }
          }
        }
        const beam = { ...lamp, range: lamp.range * (1 - fog * 0.52), dispersion: 0.58 };
        const edges = lamp.edges || walls(beam.x, beam.y, beam.range);
        const polygon = edges.length ? beamPath(beam, edges, economical ? 16 : 22) : null;
        lights.push({ light: beam, color: '255,228,167', power: beam.power * 0.65, polygon });
        const core = { ...beam, half: beam.half * 0.62, range: beam.range * 0.94, dispersion: 0.62 };
        lights.push({ light: core, color: '255,235,193', power: beam.power * 0.9,
          polygon: economical ? polygon : edges.length ? beamPath(core, edges, 18) : null });
      }
      // Reflected skylight on snow keeps the edges of unlit streets legible.
      const shade='rgba('+[6+Math.round(4*snow),11+Math.round(7*snow),22+Math.round(9*snow),
        darkness*(0.955-0.058*snow)].join(',')+')';
      const festive=fixtureStrength>0.015 && frame.firLights?.length;
      if (!lights.length && !festive && !(ambient && skyStrength > 0.015)) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = shade;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
        return;
      }
      mask.setTransform(1, 0, 0, 1, 0, 0);
      mask.clearRect(0, 0, w, h);
      mask.fillStyle = shade;
      mask.fillRect(0, 0, w, h);
      // Project directly into the screen-sized mask. Rotating its world bounds
      // must not resize the backing canvas on every turn.
      if(camera) camera.transform(mask,w/frame.cssWidth,h/frame.cssHeight);
      else mask.setTransform(scale, 0, 0, verticalScale, -box.left * scale, -box.top * verticalScale);
      mask.globalCompositeOperation = 'destination-out';
      if (skyStrength > 0.015) ambient?.(mask, box, skyStrength);
      // Reuse the crown's light mask, not a separate dynamic light per bulb.
      if(festive)for(const {mask:image,x,y,r,opacity,sy} of frame.firLights){
        mask.save();
        mask.translate(x,y);
        if(sy){mask.rotate(-yaw);mask.scale(1,1/sy);}
        mask.globalAlpha=opacity*fixtureStrength;
        mask.drawImage(image,-r,-r,2*r,2*r);
        mask.restore();
      }
      for (const entry of lights) {
        const { light, point, power } = entry;
        // The fixed emitters keep their wall-clipped polygons until streamed world geometry changes.
        if (point && light.polygon === undefined) {
          const edges = walls(light.x, light.y, light.range);
          light.polygon = edges.length ? beamPath({ ...light, angle: light.angle || 0,
            half: light.half || Math.PI }, edges, point === 'window' ? 10 : 28) : null;
        }
        const strength = point ? fixtureStrength : 1;
        shadeLight(mask, light, clamp(power * strength * (1 + snow * 0.13), 0, 1), '0,0,0', entry.polygon || light.polygon);
      }
      mask.globalCompositeOperation = 'source-over';
      ctx.save();
      if (frame.worldSpace) {
        // The survey already applied the world transform (including yaw and tilt).
        ctx.drawImage(layer, box.left, box.top, box.right - box.left, box.bottom - box.top);
      } else {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(layer, 0, 0, width, height);
        if(camera) camera.transform(ctx,width/frame.cssWidth,height/frame.cssHeight);
        else ctx.setTransform(width / (box.right - box.left), 0, 0, height / (box.bottom - box.top),
          -box.left * width / (box.right - box.left), -box.top * height / (box.bottom - box.top));
      }
      for (const { light, point, color, power, polygon, lens } of lights) {
        const strength = point ? fixtureStrength : 1;
        if (lens) {
          shadeLight(ctx, light, power * (conditions.wet > 0.25 ? 0.46 : 0.32), color);
        } else if (!economical || !point) {
          shadeLight(ctx, light, clamp(power * strength * (0.13 + fog * 0.11 + (conditions.wet || 0) * 0.043), 0, 0.28),
            color, polygon || light.polygon);
        }
        if (!point) continue;
        ctx.fillStyle = `rgba(${color},${clamp(strength * 1.13, 0, 1)})`;
        ctx.strokeStyle = ctx.fillStyle;
        ctx.beginPath();
        if (point === 'window') {
          if(frame.worldSpace)continue; // Survey paints individual panes on rotating facades.
          // Keep the pool of light on the pavement. Only the source moves up
          // the visible wall. Cull the side facing away from the camera.
          const lift = frame.facadeLift * light.facadeHeight;
          if(lift && Math.sin(light.angle+yaw)<0.08) continue;
          const rise = lift ? Math.min(lift*0.52,frame.facadeLift*1.65) : 0;
          const dx=rise*liftX,dy=rise*liftY;
          ctx.lineWidth=0.36;
          ctx.moveTo(light.x-light.tx*0.52-dx,light.y-light.ty*0.52-dy);
          ctx.lineTo(light.x+light.tx*0.52-dx,light.y+light.ty*0.52-dy);
          ctx.stroke();
        } else {
          ctx.arc(light.x, light.y, 0.32, 0, tau);
          ctx.fill();
        }
      }
      ctx.restore();
    }
    return { paint,roadBeams };
  }

  return { create, beamPath, facadeWindows, hash, lightFalloff, streetLampOffsets };
});
