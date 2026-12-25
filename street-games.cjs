'use strict';
const kinds = ['lap','signal','cargo','grid','crown','blocks'];
const gap = (a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const seconds = ms=>Math.max(0,Math.ceil(ms/1000));
const pos = p=>({x:p.x,y:p.y});
const solo = kind=>kind==='lap'||kind==='signal'||kind==='cargo';

class StreetGames {
  constructor(route) {
    this.route=route;
    this.players=new Map();
    this.rooms=new Set();
    this.waiting=new Map();
    this.revision=0;
    this.serial=0;
  }
  eligible(room,p,now) {
    return room && !room.start && !room.end && room.mode===!!p.exploring && now<room.expires &&
      p.health>0 && !(p.altitude>2) && p.mode!=='passenger' && gap(room,p)<650;
  }
  offers(id,p,now,member) {
    if (!this.waiting.size || this.players.has(id)) return;
    // Cache discovery only. Joining always checks the live room and position.
    if (member.revision===this.revision && member.refresh>now) return member.offers;
    member.revision=this.revision;
    member.refresh=now+800;
    const offers=[];
    for (const room of this.waiting.values()) {
      if (!this.eligible(room,p,now)) continue;
      const host=room.team.values().next().value;
      offers.push({serial:room.serial,kind:room.kind,host:host.name,distance:Math.round(gap(room,p)/10)*10});
    }
    offers.sort((a,b)=>a.distance-b.distance || a.serial-b.serial);
    return member.offers=offers.length ? offers.slice(0,3) : undefined;
  }
  leave(id) {
    const room=this.players.get(id);
    if (!room) return;
    this.players.delete(id);
    if (this.waiting.delete(room.serial)) this.revision++;
    const seat=room.team.get(id);
    room.team.delete(id);
    if (!room.team.size) this.rooms.delete(room);
    else if (room.start && !room.end) room.end=seat.name+' вышел · раунд отменён';
  }
  sync(id,p,action,now,member) {
    let r=this.players.get(id);
    if (r && (action==='quit' || r.mode!==!!p.exploring || now>r.expires)) {
      this.leave(id);
      r=null;
    }
    if (r?.end && action==='retry' && r.kind==='lap' && gap(p,r)<850) {
      r.end=null;
      r.step=0;
      r.clock=null;
      r.expires=now+660000;
      Object.assign(r.team.get(id),pos(p),{stamp:now});
    }
    const join=typeof action==='string' && action.startsWith('join-');
    const open=typeof action==='string' && action.startsWith('open-');
    const target=join && this.waiting.get(Number(action.slice(5)));
    if (!r && join && !this.eligible(target,p,now)) {
      member.refresh=0;
      return {end:'Раунд уже занят, закрыт или слишком далеко. Выберите другой в меню.'};
    }
    const kind=join ? target?.kind : (open || action?.startsWith?.('play-')) && action.slice(5);
    if (!r && kinds.includes(kind)) {
      if(now<(member.cooldown||0)) return {end:'Подождите секунду и повторите выбор.'};
      member.cooldown=now+1200;
      if (join) r=target;
      else if (!open && !solo(kind)) {
        for(const candidate of this.waiting.values()){
          if(candidate.kind===kind && this.eligible(candidate,p,now)){r=candidate;break;}
        }
      }
      if (!r) {
        const points=this.route(p).map(pos);
        if(points.length<3) return {end:'Нужны связанные улицы. Попробуйте ближе к центру.'};
        if (kind==='lap') {
          // Prefer an approach ahead of the driver, without sending them far out of town.
          const dx=Math.cos(p.angle||0), dy=Math.sin(p.angle||0);
          const approach=q=>gap(q,p)+((q.x-p.x)*dx+(q.y-p.y)*dy < 0 ? 240 : 0);
          points.sort((a,b)=>approach(a)-approach(b));
          const start=points.shift();
          points.sort((a,b)=>gap(a,start)-gap(b,start));
          points.length=2;
          points.unshift(start);
        } else for(let i=points.length-1;i>0;i--){
          const j=Math.floor(Math.random()*(i+1));
          [points[i],points[j]]=[points[j],points[i]];
        }
        r={...pos(p),mode:!!p.exploring,kind,points,team:new Map(),expires:now+120000,
          serial:++this.serial,step:0,last:now,lock:0};
        this.rooms.add(r);
        if (!solo(kind)) {
          this.waiting.set(r.serial,r);
          this.revision++;
        }
      }
      const number=r.team.size+1;
      r.team.set(id,{...pos(p),name:(p.name||'Игрок')+' №'+number,score:0,stamp:now});
      this.players.set(id,r);
      if (solo(kind)||number===2) {
        if(this.waiting.delete(r.serial)) this.revision++;
        r.start=now+(solo(kind)?0:4000);
        r.last=r.start;
        r.expires=r.start+660000;
        r.king=[...r.team.values()][Math.floor(Math.random()*number)];
        r.lock=r.start+4000;
      }
    }
    if (!r) return;
    const me=r.team.get(id), team=[...r.team.values()], other=team.find(s=>s!==me);
    const {points,kind:k}=r;
    const state={kind:k,serial:r.serial,center:pos(r),marks:[]};
    if(k==='lap') {
      state.course=points.map(m=>Math.round(m.x)+','+Math.round(m.y)).join('/');
      if(r.step===4) state.time=r.time;
    }
    const elapsed=now-r.start;
    const finish=(message,score)=>{if(this.waiting.delete(r.serial)) this.revision++;r.end=message;r.result=score;r.expires=now+45000;};
    if (!r.end && (gap(p,r)>850 || p.health<=0 || p.altitude>2 ||
      gap(me,p)>12+Math.min(3,(now-me.stamp)/1000)*100)) finish(me.name+' вне игры · граница 850 м, без полётов и ТП');
    const previousX=me.x, previousY=me.y;
    Object.assign(me,pos(p),{stamp:now});
    if (r.end) return {...state,end:r.end,result:r.result};
    if (!r.start) return {...state,waiting:true,hint:'Ждём напарника · рядом в радиусе 650 м Карта → Игры и маршруты → Войти · '+seconds(r.expires-now)+' с'};
    if (elapsed<0) return {...state,hint:'Пара собрана · старт через '+seconds(-elapsed)};
    const dt=Math.max(0,Math.min(300,now-r.last));
    r.last=now;
    me.sample??={...pos(p),time:now};
    if(now-me.sample.time>=220){
      me.velocity=gap(me.sample,p)*1000/(now-me.sample.time);
      me.sample={...pos(p),time:now};
    }
    const speed=me.velocity||0;
    if(k==='lap'){
      if (p.mode!=='car') finish('Заезд прерван · нужен автомобиль');
      else {
        const gate=points[r.step%3];
        const dx=p.x-previousX, dy=p.y-previousY;
        const t=Math.max(0,Math.min(1,((gate.x-previousX)*dx+(gate.y-previousY)*dy)/(dx*dx+dy*dy||1)));
        if(Math.hypot(previousX+t*dx-gate.x,previousY+t*dy-gate.y)<=12){
          if(!r.step) r.clock=now;
          if(++r.step===4){
            state.time=r.time=now-r.clock;
            finish('Финиш · '+(r.time/1000).toFixed(1)+' с');
          }
        }
        if(!r.end){
          const next=points[r.step%3];
          state.marks=[{...next,label:['С','2','3','Ф'][r.step]}];
          state.hint=(r.step ? (r.step===3?'Финиш':'Точка '+(r.step+1)+'/3')+' · '+Math.floor((now-r.clock)/1000)+' с' : 'К старту · время ещё не идёт')+
            ' · '+Math.round(gap(p,next))+' м';
        }
      }
    } else if(k==='signal'){
      const point=points[r.step], d=gap(point,p);
      if(action==='scan' && now>=(r.scan||0)){
        r.scan=now+8000;
        r.penalty=(r.penalty||0)+15000;
        r.bearing=['В','ЮВ','Ю','ЮЗ','З','СЗ','С','СВ'][(Math.round(Math.atan2(point.y-p.y,point.x-p.x)*4/Math.PI)+8)%8];
      }
      if(d<22) state.marks=[{...point,label:'◆'}];
      if(d<6 && p.mode==='foot'){
        r.step++;
        r.bearing=null;r.scan=0;
        if(r.step===3) finish('Все три тайника найдены',Math.max(10,3000-Math.floor((elapsed+(r.penalty||0))/100)));
      }
      state.hint='Тайники '+r.step+'/3 · '+(d<22?'к ромбу пешком':Math.round(d/5)*5+' м')+
        (r.bearing?' · последний пеленг '+r.bearing:'')+' · '+Math.floor((elapsed+(r.penalty||0))/1000)+' с';
    } else if(k==='cargo'){
      r.integrity??=100;
      if (r.loaded && p.mode!=='foot') {
        r.integrity-=dt*Math.max(0,speed-17)/1000;
        if (me.speed>speed+9) r.integrity-=2*(me.speed-speed);
        me.speed=speed;
      } else me.speed=0;
      if (r.integrity<=0 || elapsed>=180000) finish('Груз потерян');
      else {
        const depot=points[0], drop=points[r.step+1];
        if(!r.loaded && gap(p,depot)<12 && speed<2 && p.mode!=='foot') r.loaded=true;
        if(r.loaded && r.step && (action==='cash'||gap(p,depot)<12 && speed<2))
          finish('Доставка завершена',Math.ceil(r.integrity)*r.step*r.step+seconds(180000-elapsed));
        else if(r.loaded && drop && gap(p,drop)<12 && speed<2 && p.mode!=='foot'){
          r.step++;
          if(r.step===points.length-1) finish('Вся партия доставлена',Math.ceil(r.integrity)*r.step*r.step+seconds(180000-elapsed));
        }
        state.marks=[{...(r.loaded?points[r.step+1]:depot),label:r.loaded?'↓':'↑'}];
        if(r.step) state.marks.push({...depot,label:'★'});
        state.hint=(r.loaded?'Разгрузка '+r.step+'/'+(points.length-1):'Погрузка на транспорте')+' · '+Math.ceil(r.integrity)+'% · '+seconds(180000-elapsed)+' с';
      }
    } else if(k==='grid'){
      for(const point of points){
        if(gap(point,p)<12) point.until=now+21000;
        const left=seconds((point.until||0)-now);
        state.marks.push({...pos(point),label:left?String(left):'⚡',own:!!left});
      }
      const n=state.marks.filter(m=>m.own).length;
      state.hint='Под напряжением '+n+'/'+points.length+' · '+seconds(120000-elapsed)+' с';
      if(n===points.length) finish('Сеть запущена вдвоём',seconds(120000-elapsed)*10+100);
      else if(elapsed>=120000) finish('Время вышло');
    } else {
      if(k==='crown'){
        if(now>=r.lock && gap(me,other)<9 && now-other.stamp<600){
          r.king=r.king===me?other:me;
          r.lock=now+5000;
        }
        if(now-r.king.stamp<600) r.king.score+=dt;
        state.marks=[{...pos(r.king),label:'♛',own:r.king===me}];
        state.hint=(r.king===me?'Уходите от погони':'Перехватите корону')+(now<r.lock?' · защита '+seconds(r.lock-now)+' с':'');
      } else {
        for(const [i,point] of points.slice(0,3).entries()){
          const here=team.filter(s=>now-s.stamp<600 && gap(s,point)<16);
          if(here.length===1 && here[0]!==point.owner){
            if(point.by!==here[0]) {point.by=here[0];point.progress=0;}
            point.progress+=dt;
            if(point.progress>=2500){point.owner=point.by;point.by=null;}
          } else point.by=null;
          if(point.owner && here.length<2) point.owner.score+=dt;
          state.marks.push({...pos(point),label:point.by?seconds(2500-point.progress)+'с':'ABC'[i],own:point.owner===me,enemy:point.owner===other});
        }
        state.hint='Кварталы';
      }
      const goal=k==='blocks'?90:30;
      state.hint+=' · вы '+Math.floor(me.score/1000)+' — '+Math.floor(other.score/1000)+' · до '+goal;
      if(Math.max(me.score,other.score)>=goal*1000 || elapsed>=150000)
        finish(me.score===other.score?'Ничья':'Победил '+(me.score>other.score?me:other).name);
    }
    if (gap(p,r)>700) state.hint='К центру! До границы '+Math.round(850-gap(p,r))+' м · '+state.hint;
    if(state.marks.length && k!=='lap' && k!=='crown' && k!=='signal')
      state.hint+=' · '+Math.round(gap(p,state.marks[0]))+' м до '+state.marks[0].label;
    return {...state,end:r.end,result:r.result};
  }
}
module.exports=StreetGames;
