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
  const life=new Life({civilians,fleet,wall:()=>null,police:{report(...args){calls.push(args);}},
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
