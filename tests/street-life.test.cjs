'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const Life=require('../street-life.cjs');
const Services=require('../transport-services.cjs');
function setup(){
  const vendor={x:1,y:0,siteType:'vendor',id:'v',health:2};
  const rider={x:2,y:0,health:2,id:'n',plan:{salt:2}};
  const civilians={actors:new Map([['n',rider],['v',vendor]]),sites:[vendor],patrol(){},react(n){n.fled=true;}};
  const car={x:0,y:0,id:'vehicle',type:'car',speed:0,driver:'a',angle:0,passengers:{}};
  const calls=[];
  const fleet={vehicles:new Map(),drivenBy:id=>car.driver===id?car:null,byPassenger:new Map(),exitClear:()=>true};
  const life=new Life({players:new Map(),civilians,fleet,wall:()=>null,police:{report(...args){calls.push(args);}},
    routes:{path:(a,b)=>[a,b]},destinations:()=>[{x:240,y:0}]});
  const p={x:0,y:0,mode:'foot',health:3,combat:{weapon:'pistol',gear:{pistol:{rounds:1}}}};
  return {life,p,car,rider,vendor,calls,fleet};
}
test('one till, two robbers, alarm, escape and interrupted payout',()=>{
  const {life,p,calls,vendor}=setup();
  life.action('a',p,'rob',100);
  life.action('b',p,'rob',110);
  assert.equal(calls.length,1);
  assert(vendor.fled);
  assert(!life.account('b').job);
  life.update('a',p,5200);
  life.update('a',p,5300);
  assert.equal(life.account('a').cash,1200);
  life.action('b',p,'rob',190000);
  life.update('b',{...p,x:40},191000);
  life.update('b',p,198000);
  assert.equal(life.account('b').cash,300);
});
test('taxi reserves one actual seat, pays at destination and releases on disconnect',()=>{
  const {life,p,car,rider}=setup();
  life.action('a',p,'taxi',0);
  assert.equal(car.passengers[1],rider.id);
  for(let i=1;i<=24;i++){car.x=i*10;car.speed=10;life.update('a',p,i*1000);}
  car.speed=0;life.update('a',p,25000);
  assert.equal(life.account('a').cash,550);
  assert(!rider.ride && !car.passengers[1]);
  life.action('a',p,'taxi',300000);
  life.forget('a');
  assert(!car.passengers[1]);
});
test('passenger payment cannot be repeated by a retried request',()=>{
  const {life,p,car,fleet}=setup();
  const svc=Object.assign(Object.create(Services.prototype),{life,replies:new Map(),jobs:new Map(),fleet});
  life.account('a');
  fleet.byPassenger.set('b',{vehicle:car});
  const data={serviceCommand:{id:'tip',action:'life',order:'fare'}};
  svc.sync('b',data,10,false,p);
  svc.sync('b',data,1010,false,p);
  assert.equal(life.account('b').cash,200);
  assert.equal(life.account('a').cash,400);
});
test('shared camp, rendezvous, home storage and reserved parking',()=>{
  const {life,p,car}=setup();
  life.police.wantedFor=()=>null;
  life.players.set('a',p);
  life.action('a',p,'camp',10);
  life.action('a',p,'beacon',20);
  const b={...p,health:1};
  life.action('b',b,'rest',30);
  assert.equal(b.health,3);
  const view=life.snapshot('b',b,40,true);
  assert.equal(view.camps.length,1);assert.equal(view.group.length,1);
  const {district}=require('../world-geography.cjs');
  const {buildingsIn}=require('../building-geometry.cjs');
  const {x,y}=district.spawn;
  const shape=[...buildingsIn({left:x-120,right:x+120,top:y-120,bottom:y+120})].find(s=>! /retail|commercial|school|hospital|industrial|warehouse|church/.test(s.kind));
  [p.x,p.y]=shape.rings[0][0];
  life.account('a').cash=600;
  life.action('a',p,'rent',100);
  assert(life.account('a').home);
  p.combat.ammo=12;
  life.action('a',p,'store',120);
  assert.equal(p.combat.ammo,4);
  life.action('a',p,'take',130);
  assert.equal(p.combat.ammo,12);
  car.x=p.x;car.y=p.y;
  life.action('a',p,'park',150);
  assert.equal(car.storedBy,'a');
  life.forget('a');
  assert(!car.storedBy && !life.properties.size);
  assert(!life.snapshot('b',b,2000,true).group);
});
