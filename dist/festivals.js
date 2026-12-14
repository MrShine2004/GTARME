((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Festivals = factory();
})(typeof window === 'object' ? window : globalThis, () => {
  'use strict';
  const formats = new Map(), cache = new Map();
  function monthDay(now, timeZone, calendar = 'gregory') {
    const key = timeZone + calendar;
    if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat('en-US', { calendar, timeZone, month:'numeric', day:'numeric' }));
    const date = formats.get(key).formatToParts(now);
    return 100 * Number(date.find(p => p.type === 'month').value) + Number(date.find(p => p.type === 'day').value);
  }
  const styles = {
    fir: ['Новогодние огни', 'tree', '#ff5757','#ffdc78','#83ecff','#7cffa9'],
    gold: ['Рождественские звёзды', 'star', '#ffe597','#fff7dc','#ffc061'],
    lantern: ['Зимние фонари', 'lantern', '#ff6753','#fff1b7','#ffd771'],
    summer: ['Летний Новый год', 'sun', '#7eeaff','#fff7d6','#ffc95a'],
    hearts: ['День влюблённых','heart','#ff6893','#fff0e8','#fd9ce4'],
    bloom: ['Праздник весны','flower','#ff9ebf','#fff7dd','#ce96ff'],
    sakura: ['Цветение сакуры','flower','#fff2ef','#ffa3ce','#ffcedb'],
    pumpkin: ['Хэллоуин','pumpkin','#ff912e','#cb97ff','#f9c14b'],
    navy: ['Праздничные флаги','flag','#6397ff','#ffffff','#ff5959'],
    ramadan: ['Фонари Рамадана','lantern','#ffc961','#73f0cf','#fff1a7'],
    lunar: ['Лунный Новый год','lantern','#ff5243','#ffa238','#ffe678'],
    carnival: ['Карнавал','sun','#ffcd37','#56f2bc','#f980ff'],
    navruz: ['Навруз','flower','#69f391','#ff8693','#ffe8a3'],
    lights: ['Фестиваль огней','star','#71ebff','#ffbf48','#ff8adc'],
  };
  function choose(id, d, now, zone) {
    if (id === 'singapore') {
      const lunar = monthDay(now,zone,'chinese');
      if (lunar >= 101 && lunar <= 115) return 'lunar';
    }
    if (id === 'giza' && Math.floor(monthDay(now,zone,'islamic-civil') / 100) === 9) return 'ramadan';
    if (d >= 1210 || d <= (id === 'volga' ? 114 : 107)) {
      if (['sydney','rio','cape-town'].includes(id)) return 'summer';
      if (id === 'kyoto' || id === 'giza') return 'lantern';
      if (['paris','rome','singapore'].includes(id)) return 'gold';
      return 'fir';
    }
    if (id === 'kyoto' && d >= 325 && d <= 410) return 'sakura';
    if (id === 'samarkand' && d >= 318 && d <= 324) return 'navruz';
    if (id === 'rio' && d >= 201 && d <= 310) {
      // Carnival weekend through Shrove Tuesday, relative to Gregorian Easter.
      const year = new Date(now).getUTCFullYear(), a = year%19, b = Math.floor(year/100), c = year%100;
      const h = (19*a+b-Math.floor(b/4)-Math.floor((b-Math.floor((b+8)/25)+1)/3)+15)%30;
      const l = (32+2*(b%4)+2*Math.floor(c/4)-h-c%4)%7;
      const easter = h+l-7*Math.floor((a+11*h+22*l)/451)+114;
      const days = (Date.UTC(year,Math.floor(easter/31)-1,easter%31+1)-Date.UTC(year,Math.floor(d/100)-1,d%100))/86400000;
      if (days >= 47 && days <= 51) return 'carnival';
    }
    if (d >= 213 && d <= 215) return 'hearts';
    if (d >= 306 && d <= 309 && ['volga','samarkand','rome'].includes(id)) return 'bloom';
    if (d >= 1026 && d <= 1031 && ['yosemite','new-york','paris','sydney','rome','kyoto'].includes(id)) return 'pumpkin';
    if (id === 'paris' && d === 714 || ['new-york','yosemite'].includes(id) && d === 704 ||
        id === 'volga' && d === 612) return 'navy';
    if (id === 'singapore' && d === 809 || id === 'giza' && d === 723 || id === 'cape-town' && d === 924 ||
        id === 'rome' && d === 602 || id === 'sydney' && d === 126 || id === 'rio' && d === 907) return 'lights';
  }
  function at(now, region, live = true) {
    if (!live || !region) return null;
    const {id,timeZone} = region, minute = Math.floor(now/60000);
    const key = id + timeZone;
    if (cache.get(key)?.minute === minute) return cache.get(key).theme;
    const day = monthDay(now,timeZone);
    const kind = choose(id,day,now,timeZone);
    const [label, shape, ...colors] = styles[kind] || [];
    const theme = kind ? {kind,label,shape,colors,day, key:id+'-'+kind+'-'+day} : null;
    cache.set(key,{minute,theme});
    return theme;
  }

  function emblem(ctx, shape, x, y, size, color) {
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(size,size);
    ctx.strokeStyle = '#182834';
    ctx.lineWidth = 0.13;
    ctx.fillStyle = color;
    ctx.beginPath();
    if (shape === 'tree') {
      ctx.fillStyle = '#18765a';
      for (let i=0; i<3; i++) {
        const w = 1-i*0.19, h = 0.94-i*0.61;
        ctx.moveTo(-w,h); ctx.lineTo(0,h-1.28); ctx.lineTo(w,h); ctx.closePath();
      }
      ctx.fill(); ctx.stroke();
      for (const [px,py,tint] of [[0,-1.46,'#ffe466'],[-0.36,0,'#ff6161'],[0.43,0.65,'#82edff'],[-0.3,0.7,'#fff4be']]) {
        ctx.fillStyle=tint;ctx.beginPath();ctx.arc(px,py,0.17,0,Math.PI*2);ctx.fill();
      }
      ctx.restore(); return;
    } else if (shape === 'lantern' || shape === 'pumpkin') {
      ctx.fillRect(-0.3,-1.1,0.6,2.2);
      ctx.ellipse(0,0,shape==='lantern'?0.73:1,0.86,0,0,Math.PI*2);
    } else if (shape === 'flag') {
      ctx.moveTo(-1,-0.8);ctx.lineTo(1,-0.8);ctx.lineTo(0,1);ctx.closePath();
    } else if (shape === 'heart') {
      ctx.moveTo(0,0.95); ctx.bezierCurveTo(-2,-0.35,-0.62,-1.55,0,-0.6);ctx.bezierCurveTo(0.62,-1.55,2,-0.35,0,0.95);
    } else {
      const count = shape==='sun'?24:10;
      for(let i=0;i<count;i++) {
        const t=i*Math.PI*2/count-Math.PI/2, r=i%2 ? (shape==='sun'?0.65:0.43) : 1.1;
        ctx.lineTo(Math.cos(t)*r,Math.sin(t)*r);
      }
      ctx.closePath();
    }
    ctx.fill();ctx.stroke();
    if (shape==='lantern') {
      ctx.fillStyle='#ffed9a';ctx.fillRect(-0.45,-0.11,0.9,0.22);
    } else if (shape==='pumpkin') {
      ctx.fillStyle='#271930';ctx.fillRect(-0.6,-0.33,0.36,0.32);ctx.fillRect(0.24,-0.33,0.36,0.32);ctx.fillRect(-0.42,0.26,0.84,0.14);
    } else if (shape==='flower') {
      ctx.fillStyle='#ffeb99';ctx.beginPath();ctx.arc(0,0,0.34,0,Math.PI*2);ctx.fill();
    }
    ctx.restore();
  }

  // Hang a string on the longest facade. Never introduce a physical obstacle.
  const sides = new WeakMap();
  function decorate(ctx, buildings, theme, box, zoom, bright) {
    const {colors,shape} = theme;
    let budget = 36;
    ctx.save();
    for (const house of buildings) {
      if (!house.points || house.width*house.height < 30 || /garage|shed|barn|roof/.test(house.kind)) continue;
      let edge = sides.get(house);
      if (!edge) {
        const ring=house.points;
        edge = {length:0};
        for (let i=0;i<ring.length;i++) {
          const [x,y]=ring[i], [u,v]=ring[(i+1)%ring.length], length=Math.hypot(u-x,v-y);
          if(length>edge.length) edge={x,y,dx:u-x,dy:v-y,length};
        }
        sides.set(house,edge);
      }
      const {x,y,dx,dy,length}=edge;
      if (length<5 || x+dx/2<box.left-16 || x+dx/2>box.right+16 || y+dy/2<box.top-16 || y+dy/2>box.bottom+16) continue;
      const count=Math.min(22,Math.ceil(length/1.45)), seed=Math.abs(Math.floor(x+y));
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+dx,y+dy);
      ctx.strokeStyle='#203535';ctx.lineWidth=0.2;ctx.stroke();
      for(let i=0;i<=count;i++) {
        const px=x+dx*i/count,py=y+dy*i/count;
        ctx.fillStyle=colors[(seed+i)%colors.length];
        if (bright) {
          ctx.globalAlpha=0.25;ctx.beginPath();ctx.arc(px,py,0.72,0,Math.PI*2);ctx.fill();ctx.globalAlpha=1;
        }
        ctx.beginPath();ctx.arc(px,py,Math.max(0.23,1.15/zoom),0,Math.PI*2);ctx.fill();
      }
      if(length>7) emblem(ctx,shape,x+dx/2,y+dy/2,1.25,colors[seed%colors.length]);
      if (--budget===0) break;
    }
    ctx.restore();
  }
  return { at, emblem, decorate };
});
