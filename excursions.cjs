'use strict';
const regions = require('./dist/landmark-activities.js');
const tours = new Map(regions.flatMap(region => region.tours.map(tour => [tour.id,tour])));
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const { district, isWater } = require('./world-geography.cjs');
const { buildingAt } = require('./building-geometry.cjs');
const { roadIndex } = require('./world-road-index.cjs');
const festivals = require('./dist/festivals.js');

// Walk a single connected component, never send a group across a river by proximity.
function circuit(player, region) {
  const net = roadIndex(), {x,y} = player;
  const usable = s => !s.road.tunnel && !s.road.bridge && !/motorway|trunk/.test(s.road.kind);
  const nearest = net.nearby({left:x-160,top:y-160,right:x+160,bottom:y+160})
    .filter(usable).sort((a,b)=>distance(a,player)-distance(b,player))[0];
  if (!nearest || distance(nearest,player)>180) return [];
  const queue=[nearest.a], seen=new Set(queue), points=[];
  for(let i=0;i<queue.length && i<1200;i++) {
    for(const {to,segment} of net.links(queue[i])) {
      if (seen.has(to) || !usable(segment)) continue;
      seen.add(to);
      const point=net.coordinate(to);
      if (distance(point,player)>550 || district.locations.locate(point.x,point.y)!==region) continue;
      queue.push(to);
      if (distance(point,player)<45 || points.some(other=>distance(point,other)<130) ||
          isWater(point.x,point.y) || buildingAt(point.x,point.y)) continue;
      points.push({...point, name:segment.road.name || 'Огонёк '+(points.length+1),lit:false});
      if (points.length===4) return points;
    }
  }
  return points;
}

function onRoute(player,path) {
  for(let i=1;i<path.length;i++){
    const a=path[i-1], b=path[i], dx=b.x-a.x, dy=b.y-a.y;
    const t=Math.max(0,Math.min(1,((player.x-a.x)*dx+(player.y-a.y)*dy)/(dx*dx+dy*dy||1)));
    if(Math.hypot(player.x-a.x-dx*t,player.y-a.y-dy*t)<=19) return true;
  }
  return false;
}

const StreetGames=require('./street-games.cjs');
class Excursions {
  constructor(directions) {
    this.games=new StreetGames(p=>circuit(p,district.locations.locate(p.x,p.y)));
    this.members = new Map();
    this.squares = new Set();
    this.directions=directions;
    this.guideSerial=0;
  }
  guide(member,player,game,ack,now) {
    const gate=game?.kind==='lap' && !game.end && game.marks[0];
    if (!gate || !this.directions) {
      delete member.leg;
      return;
    }
    let leg=member.leg;
    // The path is advisory. Gate validation never depends on the client or its route.
    if (!leg || leg.round!==game.serial || leg.label!==gate.label ||
        (now>=leg.check && distance(leg.from,player)>12 && !onRoute(player,leg.path))) {
      const path=this.directions(player,gate);
      const safe=path?.length>=2 && path.length<=192 && path.every(p=>distance(p,game.center)<835);
      leg=member.leg={round:game.serial,label:gate.label,id:++this.guideSerial,
        path:safe ? path : [],from:{x:player.x,y:player.y},check:now+1600};
    }
    if(now>=leg.check) leg.check=now+800;
    game.guide=leg.id;
    if(ack!==leg.id) game.path=leg.path;
  }
  forget(id) { this.games.leave(id); this.members.delete(id); }
  illumination(member, player, action, now, live) {
    if (!live || !Number.isFinite(player.x) || !Number.isFinite(player.y)) {
      delete member.square;
      return;
    }
    const region=district.locations.locate(player.x,player.y);
    const theme=festivals.at(now,region);
    const valid=s=>s && s.until>now && theme?.key===s.key && member.exploring===s.exploring && distance(player,s)<950;
    if (!valid(member.square)) {
      delete member.square;
      member.touch=null;
      member.joined=false;
    }
    if (!theme) return;
    if (action==='leave-lights') { member.joined=false; member.touch=null; }
    if (action==='lights' || !member.square && now >= (member.lookup || 0)) {
      member.lookup=now+1000;
      for(const s of this.squares) {
        if(s.until<=now) this.squares.delete(s);
        else if(valid(s)) member.square=s;
      }
    }
    if (action==='lights' && now >= (member.nextStart || 0)) {
      member.nextStart=now+1500;
      if (!member.square && this.squares.size<96) {
        const points=circuit(player,region);
        if(points.length>=3) {
          member.square={x:player.x,y:player.y,key:theme.key,exploring:member.exploring,
            points,until:now+1800000,total:0};
          this.squares.add(member.square);
          for (const other of this.members.values()) other.lookup=0;
        }
      }
      member.joined=!!member.square;
    }
    const square=member.square;
    if (!square) return;
    const point=member.joined && player.health>0 && !(player.altitude>1) &&
      square.points.find(p=>!p.lit && distance(p,player)<12);
    if (!point) member.touch=null;
    else if (member.touch!==point || now-member.lastTouch>650) {
      member.touch=point;
      member.since=now;
    } else if (now-member.since>=1000) {
      point.lit=true;
      square.total++;
      member.touch=null;
    }
    member.lastTouch=now;
    return {points:square.points,total:square.total,joined:member.joined,holding:!!member.touch,key:square.key};
  }
  sync(id, player, command, fleet, peers, now, live=true) {
    let member = this.members.get(id);
    if (!member || member.exploring !== !!player.exploring) {
      member = {exploring:!!player.exploring};
      this.members.set(id,member);
    }
    const route = tours.get(command?.tour);
    let action;
    if (command && typeof command.id === 'string' && command.id.length <= 64 && command.id !== member.ack) {
      member.ack = command.id;
      action=command.action;
      if (command.action === 'cancel') delete member.run;
      if (command.action === 'start' && route && distance(player,route.points[0])<8000) {
        member.run = {tour:route.id,next:0};
        delete member.invitation;
      }
      if (command.action === 'invite' && member.run && now >= (member.canInvite || 0)) {
        const to = this.members.get(command.to), peer = peers.get(command.to);
        if(to && peer && command.to !== id && to.exploring===member.exploring && distance(player,peer)<8000){
          to.invitation={tour:member.run.tour,from:player.name || 'Игрок',until:now+60000};
          member.canInvite=now+2000;
        }
      }
    }
    if(member.invitation && member.invitation.until<now) delete member.invitation;
    const run=member.run, tour=tours.get(run?.tour);
    if(tour && run.next<tour.points.length){
      const ride = fleet.drivenBy(id) || fleet.byPassenger.get(id)?.vehicle;
      if (ride && tour.types.includes(ride.type) && distance(ride, tour.points[run.next]) < 18) {
        run.started ??= now;
        run.next++;
        if (run.next === tour.points.length) run.elapsed = now - run.started;
      }
    }
    const game=this.games.sync(id,player,action,now,member);
    this.guide(member,player,game,command?.guide,now);
    const lights=this.illumination(member,player,action,now,live);
    return {game,offers:this.games.offers(id,player,now,member),lights,run:member.run,invitation:member.invitation,ack:member.ack};
  }
}
module.exports=Excursions;
module.exports.destinations=p=>circuit(p,district.locations.locate(p.x,p.y));
