'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Fleet = require('../fleet.cjs');
const NpcTransport = require('../npc-transport.cjs');
const TransportServices = require('../transport-services.cjs');
const { isWater } = require('../world-geography.cjs');
const { shotBlocked } = require('../building-geometry.cjs');
const { exitPositions } = require('../dist/vehicle-seats.js');

test('shuttles board at mapped stops and drive both ways; delivery checks vehicle, parking and destination', () => {
  const clear = ({ x, y }) => !isWater(x, y) && shotBlocked(x, y, 0, 0) === null;
  const fleet = new Fleet({ exitClear: clear });
  const services = new TransportServices(new NpcTransport(fleet));
  assert.equal(services.lines.length, 2);
  const initial=services.snapshot('viewer',null);
  assert.equal(initial.lines.length,2);
  const repeat=services.snapshot('viewer',null,100,false,initial.lineVersion);
  assert.equal(repeat.lines,undefined);
  assert.deepEqual(services.snapshot('viewer',null,200,false,'stale').lines,initial.lines);
  assert(JSON.stringify(initial).length-JSON.stringify(repeat).length>300);
  const line = services.lines[0], start = line.stops[0];
  const foot = { x: start.x + 3.2, y: start.y, angle: 0, mode: 'foot', health: 3 };
  services.update([foot], [], 100, 0.1);
  const { vehicle } = services.active.get(line.id);
  let serial = 0;
  const request = (id, action, actor, options) => fleet.sync(id, { ...actor }, {
    vehicleCommand: { id: String(++serial), vehicleId: vehicle.id, action, ...options },
  }, actor, 200);
  request('a', 'board', foot, { seat: 1 });
  request('b', 'board', foot, { seat: 2 });
  assert.equal(fleet.snapshot('b', foot).vehicles.find((v) => v.id === vehicle.id).seats[2], 'b');
  const seen = new Set();
  let checkedMoving = false, released = false;
  for (let now = 200; now < 370000; now += 100) {
    services.update([foot], [], now, 0.1);
    if (vehicle.speed > 3 && !checkedMoving) {
      checkedMoving = true;
      assert.equal(fleet.present('a', foot).x, fleet.present('b', foot).x);
      request('a', 'release', foot, { exit: exitPositions(vehicle)[0] });
      assert.equal(fleet.replies.get('a').status, 'unavailable');
    }
    if (vehicle.service.atStop) {
      seen.add(vehicle.service.atStop + services.active.get(line.id).direction);
      const exit = exitPositions(vehicle).find(clear);
      if (checkedMoving && !released && exit) {
        request('a', 'release', foot, { exit });
        assert.equal(fleet.replies.get('a').status, 'released');
        released = true;
      }
    }
  }
  assert(checkedMoving && released);
  for (const stop of line.stops) assert(seen.has(stop.name + 1));
  assert(seen.has(start.name + -1));

  assert(services.cargo.length >= 1);
  const order = services.cargo[0];
  const driver = { ...order.pickup, health: 3, mode: 'foot' };
  fleet.spawn(order.pickup, 100);
  const van = [...fleet.vehicles.values()].find((v) => v.siteId === order.pickup.id);
  fleet.sync('courier', { ...driver }, { vehicleCommand: { id: 'claim', action: 'claim', vehicleId: van.id } }, driver, 200);
  function cargo(action, id = action) {
    services.sync('courier', { serviceCommand: { id, action, order: order.id } }, 300, false);
    return services.snapshot('courier', driver).serviceAck.status;
  }
  assert.equal(cargo('pickup'), 'loaded');
  assert.equal(cargo('deliver'), 'unavailable');
  Object.assign(van, { x: order.drop.x, y: order.drop.y, speed: 5 });
  assert.equal(cargo('deliver', 'fast'), 'unavailable');
  van.speed = 0;
  assert.equal(cargo('deliver', 'stopped'), 'delivered');
  cargo('deliver', 'stopped');
  assert.equal(services.snapshot('courier', driver).delivered, 1);
});

test('two riders share a navigable Sydney harbour outing, join by invitation and finish on board', () => {
  const regions=require('../dist/landmark-activities.js');
  const Excursions=require('../excursions.cjs');
  const tours=new Excursions(), fleet=new Fleet();
  for(const r of regions) {
    assert(r.drop && r.sites.length>=4 && r.tours.length);
    assert(r.sites.filter(s=>s.type!=='motorboat').every(s=>!isWater(s.x,s.y)));
  }
  const route=regions.find(r=>r.id==='sydney').tours.find(t=>t.id==='sydney-water');
  const site=fleet.sites.find(s=>s.type==='motorboat' && s.x===route.points[0].x && s.y===route.points[0].y);
  const boat=fleet.spawn(site,0);
  const p={x:site.shoreX,y:site.shoreY,angle:0,mode:'foot',health:3,name:'Вера'};
  const players=new Map([['a',p],['b',{...p,name:'Лев'}]]);
  let now = 100;
  const sync=(id,cmd)=>tours.sync(id,players.get(id),cmd,fleet,players,now);
  sync('b');
  assert.equal(sync('a',{id:'1',action:'start',tour:route.id}).run.next,0);
  sync('a',{id:'2',action:'invite',to:'b'});
  assert.equal(sync('b').invitation.from,'Вера');
  sync('b',{id:'3',action:'start',tour:route.id});
  for(const [id,action] of [['a','claim'],['b','board']]){
    fleet.sync(id,{...p},{vehicleCommand:{id:action,action,vehicleId:boat.id,seat:id==='a'?0:1}},p,200);
  }
  assert.equal(boat.driver,'a');
  assert.equal(fleet.byPassenger.get('b').vehicle.id,boat.id);
  for (const [i,point] of route.points.entries()) {
    now += 1000;
    assert(isWater(point.x,point.y));
    Object.assign(boat,point);
    for(const id of players.keys())assert.equal(sync(id).run.next,i+1);
  }
  assert.equal(sync('a').run.elapsed, (route.points.length - 1) * 1000);
  assert.equal(sync('b').run.elapsed, sync('a').run.elapsed);
});

test('dispatch and delivery can pass a directed junction without reversing onto its ramps', () => {
  const {createRoadRoutes}=require('../road-routes.cjs');
  const nodes=[{x:0,y:0},{x:120,y:0},{x:240,y:0},{x:360,y:0}];
  const edges=nodes.slice(1).map((_,i)=>({id:i,a:i,b:i+1,x:i*120,y:0,dx:120,dy:0,length:120,road:{kind:i===1?'primary_link':'primary',width:7,oneway:true}}));
  const index={edgeCount:3,nearby:()=>edges,coordinate:i=>nodes[i],links:n=>edges.filter(s=>s.a===n||s.b===n).map(segment=>({segment,forward:segment.a===n,to:segment.a===n?segment.b:segment.a}))};
  const routes=createRoadRoutes(()=>true,index);
  const station={x:35,y:0}, incident={x:328,y:0};
  for(const type of ['police','van']) {
    assert(routes.path(station,incident,{type}));
    assert.equal(routes.path(incident,station,{type}),null);
    assert.equal(routes.path({x:82,y:0},station,{type}),null);
  }
});

test('two players can light a connected holiday circuit together, isolated by clock and mode', () => {
  const Excursions = require('../excursions.cjs');
  const tours = new Excursions();
  const home = require('../dist/edge-client.js').settlements.find(s=>s.name==='Ульяновск');
  let now = Date.UTC(2026,11,20);
  const sync = (id,point,cmd,live=true) => tours.sync(id,{...point,health:3},cmd,{},new Map(),now,live).lights;
  const start = {id:'1',action:'lights'};
  assert.equal(sync('manual',home,start,false),undefined);
  const a = sync('a',home,start), b = sync('b',home,start);
  assert.ok(a?.joined && b?.joined && a.points.length>=3);
  assert.deepEqual(a.points,b.points);
  assert.equal(sync('c',{...home,exploring:true}),undefined);
  for (const [i,p] of a.points.entries()) {
    assert.ok(!isWater(p.x,p.y));
    const who = i%2?'a':'b';
    assert.equal(sync(who,p).holding,true);
    now+=500; assert.equal(sync(who,p).total,i);
    now+=500; assert.equal(sync(who,p).total,i+1);
    assert.equal(sync(i%2?'b':'a',home).total,i+1);
  }
  assert.equal(sync('b',home,{id:'2',action:'leave-lights'}).joined,false);
  now+=1800001;
  assert.equal(sync('a',home),undefined);
});
const StreetGames=require('../street-games.cjs');
function playground(kind){
  const games=new StreetGames(()=>[60,120,180].map(x=>({x,y:0})));
  const members={a:{},b:{}};
  let time=100;
  const sync=(id,x,action,dt=0,mode='car')=>games.sync(id,{x,y:0,health:3,mode,name:id},action,time+=dt,members[id]);
  sync('a',0,'play-'+kind);
  return {games,sync,room:games.players.get('a')};
}
test('lap follows gates in order, ignores approach time and supports retry',()=>{
  const {sync}=playground('lap');
  assert.match(sync('a',0).hint,/К старту/);
  assert.equal(sync('a',60,null,5000).marks[0].x,120);
  assert.equal(sync('a',60,null,1000).marks[0].x,120);
  assert.equal(sync('a',140,null,1000).marks[0].x,180);
  assert.equal(sync('a',180,null,1000).marks[0].x,60);
  const win=sync('a',60,null,2000);
  assert.equal(win.time,5000);
  assert.equal(sync('a',60).time,5000);
  const replay=sync('a',60,'retry');
  assert.equal(replay.course,win.course);
  assert.equal(replay.time,undefined);
  assert.match(sync('a',500).end,/вне игры/);
  assert.equal(sync('a',500,'quit'),undefined);
});
test('lap prefers a nearby gate ahead and retains the same course on retry',()=>{
  const games=new StreetGames(()=>[-80,150,310,480].map(x=>({x,y:0})));
  const p={x:0,y:0,angle:0,health:3,mode:'car'};
  const game=games.sync('a',p,'play-lap',100,{});
  assert.equal(game.marks[0].x,150);
  const other=games.sync('b',{...p,angle:Math.PI},'play-lap',100,{});
  assert.equal(other.marks[0].x,-80);
});
test('the default spawn has a complete guided lap over the packaged road graph',()=>{
  const {district}=require('../world-geography.cjs');
  const {createRoadRoutes}=require('../road-routes.cjs');
  const roads=createRoadRoutes(p=>!isWater(p.x,p.y) && shotBlocked(p.x,p.y,0,0)===null);
  const Excursions=require('../excursions.cjs');
  const rounds=new Excursions((a,b)=>roads.path(a,b,{type:'car',maxDistance:1700}));
  const player={...district.spawn,mode:'car',health:3};
  let now=1000;
  const sync=command=>rounds.sync('driver',player,command,{},new Map(),now,false).game;
  let game=sync({id:'lap',action:'play-lap'});
  for(const label of ['С','2','3','Ф']){
    assert.equal(game.marks[0].label,label);
    const {path,guide}=game;
    assert(path?.length>1,'road guidance to '+label);
    for(const next of path.slice(1)){
      const dx=next.x-player.x,dy=next.y-player.y;
      const steps=Math.ceil(Math.hypot(dx,dy)/5);
      for(let j=0;j<steps;j++){
        player.x+=dx/steps;
        player.y+=dy/steps;
        now+=400;
        game=sync({guide});
        if(game.end || game.guide!==guide) break;
        assert.equal(game.path,undefined,'acknowledged guidance is not retransmitted');
      }
      if(game.end || game.guide!==guide) break;
    }
  }
  assert.match(game.end,/Финиш/);
  assert(game.time>0);
});
test('lap guidance follows streets, retries a lost reply and recalculates only off route',()=>{
  const Excursions=require('../excursions.cjs');
  const player={x:0,y:0};
  const member={};
  let queries=0;
  const tours=new Excursions((from,to)=>{
    queries++;
    return [from,{x:from.x,y:to.y},to];
  });
  const state=(where,at,ack,label='С')=>{
    const game={serial:1,kind:'lap',center:player,marks:[{x:100,y:100,label}]};
    tours.guide(member,where,game,ack,at);
    return game;
  };
  const initial=state(player,0);
  assert.equal(initial.path.length,3);
  assert.deepEqual(state(player,50).path,initial.path);
  assert.equal(state({x:0,y:48},1700,initial.guide).path,undefined);
  assert.equal(queries,1);
  const updated=state({x:60,y:40},3000,initial.guide);
  assert.notEqual(updated.guide,initial.guide);
  assert.equal(queries,2);
  assert(state({x:70,y:50},3040,updated.guide,'2').path);
  assert.equal(queries,3);
  tours.guide(member,player,undefined,null,4000);
  assert.equal(member.leg,undefined);
});
test('hidden caches require searching on foot and scans cost time',()=>{
  const {sync,room}=playground('signal');
  const first=sync('a',0,'scan');
  assert.equal(first.marks.length,0);
  assert.match(first.hint,/15 с/);
  let result;
  for(const p of room.points){
    assert.equal(sync('a',p.x,null,2000).marks[0].x,p.x);
    result=sync('a',p.x,null,250,'foot');
  }
  assert.ok(result.result>0);
});
test('cargo can bank after a stop or lose the shipment to excess speed',()=>{
  for(const risk of [true,false]){
    const {sync,room}=playground('cargo');
    const [a,b]=room.points;
    sync('a',a.x,null,3000);
    sync('a',a.x,null,300);
    for(let i=1;i<=12;i++) sync('a',a.x+(b.x-a.x)*i/12,null,1000);
    sync('a',b.x,null,300);
    assert.equal(room.step,1);
    if(!risk) assert.ok(sync('a',b.x,'cash').result>0);
    else {
      for(let i=1;i<=8;i++) sync('a',b.x+25*i,null,250);
      assert.match(room.end,/потерян/);
    }
  }
});
test('nearby rooms respect mode, distance, exact choice, expiry and occupied seats',()=>{
  const games=new StreetGames(()=>[60,120,180].map(x=>({x,y:0})));
  const p={x:0,y:0,health:3,mode:'car'};
  const a=games.sync('a',p,'open-crown',100,{});
  const b=games.sync('b',p,'open-crown',101,{});
  const list=(patch={},at=102)=>games.offers('c',{...p,...patch},at,{});
  assert.equal(list({x:651}),undefined);
  assert.equal(list({exploring:true}),undefined);
  assert.equal(list({},121000),undefined);
  assert.deepEqual(list().map(o=>o.serial),[a.serial,b.serial]);
  const join='join-'+b.serial;
  assert(games.sync('c',{...p,x:690},join,103,{}).end);
  assert.equal(games.sync('c',p,join,104,{}).serial,b.serial);
  assert(games.sync('d',p,join,104,{}).end);
  assert.equal(games.players.has('d'),false);
  assert.equal(list(),undefined); // C has already joined.
  assert.equal(games.offers('d',p,105,{}).length,1);
  games.leave('a');
  assert.equal(games.offers('d',p,106,{}),undefined);
  games.leave('b');
  assert.match(games.sync('c',p,null,105,{}).end,/отменён/);
});
test('grid supports simultaneous charging and a common win',()=>{
  const {sync,room}=playground('grid');
  sync('b',0,'play-grid');
  sync('a',60,null,4100);
  sync('b',180);
  const win=sync('a',120,null,1500);
  assert.ok(win.result);
  assert.equal(sync('b',180).result,win.result);
});
test('crown transfers once in contact then shields the new holder',()=>{
  const {sync,room,games}=playground('crown');
  sync('b',0,'play-crown');
  const initial=room.king;
  sync('a',0,null,8100);
  sync('b',0);
  assert.notEqual(initial,room.king);
  sync('a',0,null,300);
  assert.notEqual(initial,room.king);
  games.leave('a');
  assert.match(sync('b',0).end,/отменён/);
  games.leave('b');
  assert.equal(games.rooms.size,0);
});
test('contested blocks stop scoring and moving across the map ends play',()=>{
  const {sync,room}=playground('blocks');
  sync('b',0,'play-blocks');
  sync('a',60,null,4100);
  for(let i=0;i<15;i++) sync('a',60,null,250);
  const me=room.team.get('a');
  assert.ok(me.score>0);
  const before=me.score;
  sync('b',60);
  sync('a',60,null,200);
  assert.equal(me.score,before);
  assert.ok(sync('a',500).end);
});
