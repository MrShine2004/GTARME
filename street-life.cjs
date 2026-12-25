'use strict';
const {advance,trip}=require('./route-motion.cjs');
const { distance }=require('./road-routes.cjs');
const { capacity,exitPositions }=require('./dist/vehicle-seats.js');
const point=(p,name)=>({x:p.x,y:p.y,name});
const closest=(list,p,max,ok=()=>true)=>{
  let found;
  for(const v of list){
    const d=distance(v,p);
    if(d<=max && ok(v)){max=d;found=v;}
  }
  return found;
};

// Free-roam state lives as long as the connected character. Vehicles stay in Fleet.
class StreetLife {
  constructor({fleet,civilians,police,players,routes,destinations,wall}){
    Object.assign(this,{fleet,civilians,police,players,routes,destinations,wall});
    this.accounts=new Map();
    this.cooldowns=new Map();
    this.duels=new Set();
    this.properties=new Map();
    this.nextBreak=0;
    this.nextCheck=0;
    this.vendors=civilians.sites.filter(s=>s.type==='vendor');
  }
  // Turn an existing traffic car into a physical obstruction, without adding another vehicle.
  breakdown(v,now){
    if(!v?.traffic || !v.npcDriver || v.service || Object.keys(v.passengers).length ||
        this.fleet.npc.attempts.has(v.id)) return;
    delete v.npcDriver;
    this.fleet.npc.road.remove(v);
    for(const key of ['traffic','segment','progress','style','forward','npcHealth']) delete v[key];
    Object.assign(v,{speed:0,driver:null,locked:true,broken:true,parkedAt:now,siteName:'Авария · нужен ремонт'});
  }
  roadside(now,viewers,obstacles=[],dt=0){
    for(const job of this.duels){
      if(now>=job.start && !job.arrived){
        advance(job.rival,job.run,now,dt,obstacles);
        if(distance(job.rival,job.goal)<12) job.arrived=now;
      }
    }
    if(now<this.nextCheck || !viewers.length) return;
    this.nextCheck=now+3000;
    const all=[...this.fleet.vehicles.values()];
    if(all.filter(v=>v.broken).length>=3) return;
    const driver=viewers[0];
    if(now>=this.nextBreak){
      const v=all.find(v=>v.traffic && distance(driver,v)>70 && distance(driver,v)<220 && v.speed<18);
      if(v){
        this.breakdown(v,now);
        this.nextBreak=now+240000;
      }
    }
    // A single derelict replaces an unused parked car. Never change a used or occupied vehicle.
    if(!all.some(v=>v.derelict)){
      const parked=all.filter(v=>v.type==='car' && !v.driver && !v.drivenAt && !v.locked && v.siteId &&
        !Object.keys(v.passengers).length && distance(driver,v)<1600 && viewers.every(p=>distance(p,v)>70));
      if(parked.length>=3) Object.assign(parked.at(-1),{derelict:true,locked:true,broken:true,emptyTank:true,
        model:'camry',color:'#ba7641',siteName:'Заброшенная Camry'});
    }
  }
  account(id){
    if(!this.accounts.has(id)) this.accounts.set(id,{cash:300,recent:new Set()});
    return this.accounts.get(id);
  }
  forget(id){
    const a=this.accounts.get(id);
    if(!a) return;
    this.cancel(a);
    if(a.home) this.properties.delete(a.home.key);
    if(a.garage){delete a.garage.storedBy;a.garage.locked=false;}
    this.accounts.delete(id);
  }
  cancel(a){
    const job=a.job;
    if(job?.rival){
      this.duels.delete(job);
      const v=job.rival;
      if(v.service?.kind==='duel'){
        delete v.npcDriver;delete v.service;
        Object.assign(v,{driver:null,locked:false,speed:0,parkedAt:job.last});
      }
    }
    if(job?.tow) delete job.tow.towed;
    if(job?.rider){
      const {vehicle,seat,rider}=job;
      if(vehicle.passengers[seat]===rider.id) delete vehicle.passengers[seat];
      const exit=exitPositions(vehicle).find(p=>this.fleet.exitClear(p));
      if(exit) {
        Object.assign(rider,exit);
        rider.plan={...rider.plan,from:exit,to:exit,start:exit};
      }
      rider.ride=null;
      rider.lastNear=job.last;
      this.civilians.patrol(rider,job.last,2500);
    }
    delete a.job;
  }
  nearby(p,range,filter){
    return closest(this.civilians.actors.values(),p,range,n=>n.health>0 && !n.ride && !n.threat && filter(n) &&
      this.wall(p.x,p.y,Math.atan2(n.y-p.y,n.x-p.x),distance(n,p))===null);
  }
  action(id,p,action,now,locked){
    const a=this.account(id), v=this.fleet.drivenBy(id), foot=p.mode==='foot';
    if(locked || !p.health) return 'Действие сейчас недоступно.';
    if(action==='stop'){this.cancel(a);return 'Дело отменено.';}
    if(action==='fare'){
      const ride=this.fleet.byPassenger.get(id), driver=ride?.vehicle.driver;
      if(!driver || !this.accounts.has(driver) || driver===id || a.cash<100) return 'Нужен водитель-игрок и 100 ₽.';
      a.cash-=100;this.account(driver).cash+=100;
      return 'Водителю передано 100 ₽.';
    }
    if(a.job) return 'Сначала завершите текущее дело.';
    const atHome=a.home && foot && distance(a.home,p)<14;
    if(action==='rent'){
      if(!foot || a.home || a.cash<500) return 'Нужно 500 ₽ и свободный дом рядом. Одна аренда на игрока.';
      const {buildingsIn}=require('./building-geometry.cjs');
      const shapes=buildingsIn({left:p.x-12,right:p.x+12,top:p.y-12,bottom:p.y+12});
      for(const shape of shapes){
        if(this.properties.has(shape.key) || /church|hospital|school|retail|industrial|commercial|warehouse/.test(shape.kind)) continue;
        const edges=shape.rings[0];
        let gap=Infinity;
        for(let i=0;i<edges.length;i++){
          const [x,y]=edges[i],b=edges[(i+1)%edges.length],dx=b[0]-x,dy=b[1]-y;
          const t=Math.max(0,Math.min(1,((p.x-x)*dx+(p.y-y)*dy)/(dx*dx+dy*dy||1)));
          gap=Math.min(gap,Math.hypot(p.x-x-t*dx,p.y-y-t*dy));
        }
        if(gap>9) continue;
        a.home={...point(p,'Дом и гараж'),key:shape.key,ammo:0};
        this.properties.set(shape.key,id);a.cash-=500;
        return 'Дом арендован до выхода. Возвращайтесь к метке пешком.';
      }
      return 'Подойдите к свободному жилому зданию ближе 9 м.';
    }
    if(action==='store' || action==='take'){
      if(!atHome) return 'Подойдите к дому.';
      const out=action==='take',max=require('./street-supplies.cjs').reserveLimit;
      const n=Math.min(8,out?a.home.ammo:p.combat.ammo,out?max-p.combat.ammo:80-a.home.ammo);
      if(!(n>0)) return 'Нет патронов для переноса или места.';
      a.home.ammo+=out?-n:n;p.combat.ammo+=out?n:-n;
      return 'В доме '+a.home.ammo+' патронов.';
    }
    if(action==='park'){
      if(!a.home || !v || v.owner || v.type!=='car' || v.speed>1 || distance(a.home,v)>20 || a.garage ||
        v.service || Object.keys(v.passengers).length) return 'Остановите общий автомобиль без пассажиров у дома.';
      v.storedBy=id;a.garage=v;return 'Выйдите из машины. Место в гараже закреплено за вами.';
    }
    if(action==='unlock' && a.garage && atHome){
      delete a.garage.storedBy;a.garage.locked=false;delete a.garage;return 'Машина снова доступна всем.';
    }
    if(action==='duty'){
      if(a.duty){a.duty=false;delete a.grab;return 'Дежурство завершено.';}
      if(!foot || this.police.wantedFor(id,now) || !closest(this.police.stations,p,55))
        return 'Для дежурства подойдите пешком к полицейскому участку без розыска.';
      a.duty=true;return 'Дежурство начато. Задержание пешком до 3 м, удерживайте дистанцию 2 секунды.';
    }
    if(action==='detain' && a.duty && foot){
      for(const [key] of this.police.wanted){
        const other=this.players.get(key);
        if(key!==id && other && other.mode==='foot' && distance(p,other)<=3 && this.police.wantedFor(key,now)?.level){
          a.grab={key,since:now};
          return 'Оставайтесь рядом 2 секунды.';
        }
      }
      return 'Рядом нет разыскиваемого пешехода.';
    }
    if(action==='beacon'){
      if(a.beacon>now){a.beacon=0;return 'Сбор завершён.';}
      a.beacon=now+600000;
      return 'Попутчики видят вашу метку 10 минут. Соберитесь и садитесь через «Места».';
    }
    if(action==='camp'){
      if(!foot || a.cash<100 || !this.fleet.exitClear(p)) return 'Выйдите на сушу, нужен запас 100 ₽.';
      a.camp={...point(p,'Лагерь'),until:now+900000};
      a.cash-=100;return 'Стоянка открыта на 15 минут. Отдых доступен всем.';
    }
    if(action==='rest'){
      const camp=this.camps(p,now,7)[0];
      if(!foot || (!atHome && !camp) || a.rest>now || this.police.wantedFor(id,now)) return 'Отдых у дома или лагеря доступен раз в минуту вне погони.';
      p.health=3;a.rest=now+60000;return 'Здоровье восстановлено.';
    }
    if(action==='fix' || action==='fuel' || action==='tow'){
      const wreck=closest(this.fleet.vehicles.values(),p,foot?6:10,w=>
        !w.driver && !w.towed && (w.broken||w.emptyTank) && !Object.keys(w.passengers).length &&
        this.wall(p.x,p.y,Math.atan2(w.y-p.y,w.x-p.x),distance(p,w))===null);
      if(!wreck) return 'Подойдите к неисправному авто.';
      if(action==='tow'){
        if(!v || !['car','van','tractor'].includes(v.type) || v.speed>1 || distance(v,wreck)<4.5)
          return 'Остановитесь в 5–10 м от машины.';
        wreck.towed=true;
        a.job={kind:'tow',tow:wreck,vehicle:v,until:now+180000};
        return 'Трос закреплён. Двигайтесь медленно до 30 км/ч.';
      }
      if(!foot) return 'Выйдите из транспорта.';
      if(action==='fix' && wreck.broken){
        if(wreck.derelict && a.cash<200) return 'Нужно 200 ₽ на ремонт.';
        a.cash+=wreck.derelict?-200:150;
        delete wreck.broken;wreck.parkedAt=now;
      }else if(action==='fuel' && wreck.emptyTank && a.cash>=80){
        a.cash-=80;delete wreck.emptyTank;
      }else return 'Проверьте баланс и состояние автомобиля.';
      if(wreck.emptyTank || wreck.broken) return wreck.emptyTank?'Осталось заправить.':'Осталось отремонтировать.';
      wreck.locked=false;wreck.siteName=wreck.derelict?'Восстановленная Camry':'После ремонта';
      return 'Можно садиться за руль.';
    }
    if(action==='rob'){
      const shop=foot && this.nearby(p,6,n=>n.siteType==='vendor');
      if(!shop) return 'Подойдите пешком к продавцу на расстояние до 6 м.';
      if(p.combat?.weapon!=='pistol' || !p.combat.gear.pistol.rounds) return 'Нужен заряженный пистолет в руках.';
      for(const [key,until] of this.cooldowns) if(now>=until) this.cooldowns.delete(key);
      if(this.cooldowns.get(shop.id)>now) return 'Касса уже пуста.';
      this.cooldowns.set(shop.id,now+180000);
      this.police.report('shop:'+shop.id+':'+now,shop,now,id);
      this.civilians.react(shop,id,p,now,true);
      a.job={kind:'rob',goal:point(shop,'Касса'),until:now+5000};
      return 'Не отходите от кассы 5 секунд. Вызвана полиция.';
    }
    if(action==='help'){
      const n=foot && this.nearby(p,6,n=>!n.siteType && !(n.helped>now));
      if(!n) return 'Подойдите к прохожему.';
      n.helped=now+120000;
      if(n.role!=='security' && n.plan.salt%7===0){
        const lost=Math.min(a.cash,80);
        a.cash-=lost;n.held='bat';this.civilians.react(n,id,p,now);
        return 'Засада! Прохожий забрал '+lost+' ₽.';
      }
      if(n.health<n.maxHealth){n.health=n.maxHealth;a.cash+=120;return 'Вы помогли раненому. Награда 120 ₽.';}
      p.health=Math.min(3,p.health+1);
      return 'Прохожий оказал первую помощь. Если нужна работа, подвезите его.';
    }
    if(action==='signal' || action==='duel'){
      if(v?.type!=='car' || v.speed>4) return 'Для вызова сбавьте скорость до 14 км/ч.';
      if(a.horn>now) return 'Подождите перед следующим вызовом.';
      a.horn=now+4000;
      const goal=this.finish(v);
      if(!goal) return 'Нет связанного маршрута поблизости.';
      if(action==='signal'){
        let peer, reach=34;
        for(const [key,other] of this.players){
          if(key===id || other.exploring || !other.health || other.mode!=='car') continue;
          if(distance(p,other)<reach){reach=distance(p,other);peer=key;}
        }
        if(!peer) return 'Подъедьте к автомобилю другого игрока ближе 34 м.';
        a.challenge={peer,points:[point(v,'Старт'),point(goal,'Финиш')]};
        return 'Приглашение на гонку отправлено.';
      }
      const rival=closest(this.fleet.vehicles.values(),v,40,w=>w.traffic && w.npcDriver && !w.service &&
        !this.fleet.npc.attempts.has(w.id) && !Object.keys(w.passengers).length);
      if(!rival || this.duels.size>=6) return 'Нет свободного соперника из потока в 40 м.';
      const route=this.routes.path(rival,goal,{type:'car',maxDistance:1200});
      if(!route?.length || route.length<2) return 'Соперник едет в другую сторону.';
      this.fleet.npc.road.remove(rival,true);
      for(const key of ['traffic','segment','progress','style','forward']) delete rival[key];
      rival.service={kind:'duel'};rival.speed=0;
      a.job={kind:'duel',vehicle:v,rival,run:trip(route,{speed:19}),goal:point(goal,'Финиш'),
        start:now+3500,from:point(v),last:now,until:now+120000};
      this.duels.add(a.job);
      return 'Старт через 3,5 с. Не трогайтесь!';
    }
    if(action==='taxi'){
      if(!v || !['car','van'].includes(v.type) || v.speed>1.1 || v.locked) return 'Остановитесь у прохожего и откройте двери.';
      const rider=this.nearby(v,13,n=>!n.siteType && !(n.nextRide>now));
      let seat=1;
      while(seat<capacity(v) && v.passengers[seat]) seat++;
      if(!rider || seat>=capacity(v)) return 'Нужен прохожий в 13 м и свободное место.';
      const goal=this.finish(v);
      if(!goal) return 'Здесь нет подходящего маршрута.';
      v.passengers[seat]=rider.id;rider.ride=v.id;rider.nextRide=now+180000;
      a.job={kind:'taxi',rider,vehicle:v,seat,goal,from:point(v),last:now,until:now+300000};
      return 'Пассажир сел. Остановитесь у метки.';
    }
    return 'Действие недоступно.';
  }
  assist(key,suspect,players,now){
    for(const [id,a] of this.accounts){
      if(!a.duty || a.grab?.key!==key) continue;
      const officer=players.get(id);
      if(!officer?.health || !suspect.health || id===key || officer.mode!=='foot' || suspect.mode!=='foot' ||
        this.police.wantedFor(id,now) || now-a.grab.since>3000 || distance(officer,suspect)>3 ||
        this.wall(officer.x,officer.y,Math.atan2(suspect.y-officer.y,suspect.x-officer.x),distance(officer,suspect))!==null){
        delete a.grab;continue;
      }
      if(now-a.grab.since>=2000){
        delete a.grab;a.cash+=450;a.notice='Задержание · +450 ₽';a.until=now+4500;
        return officer;
      }
    }
  }
  finish(p){
    const candidates=this.destinations(p).filter(q=>distance(q,p)>120).sort((a,b)=>distance(b,p)-distance(a,p));
    for(const goal of candidates.slice(0,3)){
      const path=this.routes.path(p,goal,{type:'car',maxDistance:1400});
      if(path?.length>1) return point(goal,'Высадка');
    }
  }
  update(id,p,now){
    const a=this.account(id), j=a.job;
    if(a.duty && (!p.health || this.police.wantedFor(id,now))){a.duty=false;delete a.grab;}
    if(!j) return;
    const end=(msg,reward=0)=>{
      this.cancel(a);a.cash+=reward;a.notice=msg;a.until=now+5000;
    };
    if(!p.health) return end('Дело прервано');
    if(j.kind==='duel'){
      const v=this.fleet.drivenBy(id);
      if(j.vehicle!==v || now>j.until || distance(j.from,v)>12+Math.min(now-j.last,2000)*0.09) return end('Заезд прерван');
      if(now<j.start && distance(j.from,v)>4) return end('Фальстарт');
      if(now>=j.start){
        j.last=now;j.from=point(v);
        if(j.arrived) return end('Соперник финишировал первым');
        if(distance(v,j.goal)<12) return end('Победа в заезде · +350 ₽',350);
      }
      return;
    }
    if(j.kind==='tow'){
      const v=this.fleet.drivenBy(id),w=j.tow;
      if(v!==j.vehicle || v.speed>9 || now>j.until || distance(w,v)>13) return end('Трос отсоединён');
      const gap=distance(w,v);
      if(gap<=6 || now<j.next) return;
      j.next=now+80;
      const angle=Math.atan2(v.y-w.y,v.x-w.x);
      const x=w.x+Math.cos(angle)*(gap-6),y=w.y+Math.sin(angle)*(gap-6);
      if(!this.fleet.exitClear({x,y}) || this.wall(w.x,w.y,angle,gap-6)!==null ||
        closest(this.fleet.vehicles.values(),{x,y},4,other=>other!==v && other!==w) ||
        closest(this.players.values(),{x,y},2,other=>other!==p)) return end('Трос отсоединён у препятствия');
      Object.assign(w,{x,y,angle,parkedAt:now});
      return;
    }
    if(j.kind==='rob'){
      if(p.mode!=='foot'||distance(p,j.goal)>8) return end('Вы ушли без добычи');
      if(now>=j.until) end('Добыча 900 ₽ · уходите от погони',900);
      return;
    }
    if(j.kind==='taxi'){
      const v=this.fleet.drivenBy(id);
      if(j.vehicle!==v || now>j.until || distance(j.from,v)>12+Math.min(now-j.last,2000)*0.09) return end('Поездка сорвана');
      j.last=now;j.from=point(v);
      if(distance(j.goal,v)<12 && v.speed<1.1) end('Пассажир вышел · +250 ₽',250);
    }
  }
  camps(p,now,radius){
    const camps=[];
    for(const {camp} of this.accounts.values()) if(camp?.until>now && distance(p,camp)<radius){
      camps.push(camp);if(camps.length>=6) break;
    }
    return camps;
  }
  snapshot(id,p,now,open){
    const a=this.account(id),j=a.job;
    const state={cash:a.cash,goal:j?.goal,notice:a.until>now?a.notice:undefined};
    if(j?.tow) state.towing=true;
    if(j?.rival){
      state.rival=j.rival.id;
      if(now<j.start) state.notice='Старт через '+Math.ceil((j.start-now)/1000);
    }
    if(a.home) state.home=a.home;
    if(a.garage) state.garage=a.garage.id;
    if(now>=(a.refresh||0)){
      a.refresh=now+850;
      a.camps=this.camps(p,now,1200);
    }
    if(a.camps?.length) state.camps=a.camps;
    if(a.beacon>now) state.beacon=true;
    if(now>=(a.nextGroup||0)){
      a.nextGroup=now+1000;
      a.group=[];
      for(const [peer,other] of this.accounts){
        if(peer===id || !(other.beacon>now)) continue;
        const host=this.players.get(peer);
        if(host && !host.exploring && distance(host,p)<50000) a.group.push(point(host,host.name||'Попутчик'));
        if(a.group.length>=4) break;
      }
    }
    if(a.group.length) state.group=a.group;
    if(a.duty) state.duty=true;
    if(open && now>=(a.nextLocal||0)){
      a.nextLocal=now+900;
      a.local={};
      const station=closest(this.police.stations||[],p,50000);
      if(station) a.local.station=point(station,station.name||'Полиция');
      const wreck=closest(this.fleet.vehicles.values(),p,3000,w=>w.broken||w.emptyTank);
      if(wreck) a.local.wreck=point(wreck,wreck.siteName);
      const vendor=closest(this.vendors,p,30000);
      if(vendor) a.local.market=point(vendor,vendor.name);
    }
    if(open) Object.assign(state,a.local);
    return state;
  }
}
module.exports=StreetLife;
