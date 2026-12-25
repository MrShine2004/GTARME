'use strict';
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
    this.vendors=civilians.sites.filter(s=>s.type==='vendor');
  }
  account(id){
    if(!this.accounts.has(id)) this.accounts.set(id,{cash:300,recent:new Set()});
    return this.accounts.get(id);
  }
  forget(id){
    const a=this.accounts.get(id);
    if(!a) return;
    this.cancel(a);
    this.accounts.delete(id);
  }
  cancel(a){
    const job=a.job;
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
  finish(p){
    const candidates=this.destinations(p).filter(q=>distance(q,p)>120).sort((a,b)=>distance(b,p)-distance(a,p));
    for(const goal of candidates.slice(0,3)){
      const path=this.routes.path(p,goal,{type:'car',maxDistance:1400});
      if(path?.length>1) return point(goal,'Высадка');
    }
  }
  update(id,p,now){
    const a=this.account(id), j=a.job;
    if(!j) return;
    const end=(msg,reward=0)=>{
      this.cancel(a);a.cash+=reward;a.notice=msg;a.until=now+5000;
    };
    if(!p.health) return end('Дело прервано');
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
  snapshot(id,p,now,open){
    const a=this.account(id),j=a.job;
    const state={cash:a.cash,goal:j?.goal,notice:a.until>now?a.notice:undefined};
    if(open){
      const vendor=closest(this.vendors,p,30000);
      if(vendor) state.market=point(vendor,vendor.name);
    }
    return state;
  }
}
module.exports=StreetLife;
