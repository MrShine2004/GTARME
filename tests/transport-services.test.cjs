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
