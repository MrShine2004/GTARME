'use strict';
const regions = require('./dist/landmark-activities.js');
const tours = new Map(regions.flatMap(region => region.tours.map(tour => [tour.id,tour])));
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
class Excursions {
  constructor() { this.members = new Map(); }
  forget(id) { this.members.delete(id); }
  sync(id, player, command, fleet, peers, now) {
    let member = this.members.get(id);
    if (!member || member.exploring !== !!player.exploring) {
      member = {exploring:!!player.exploring};
      this.members.set(id,member);
    }
    const route = tours.get(command?.tour);
    if (command && typeof command.id === 'string' && command.id.length <= 64 && command.id !== member.ack) {
      member.ack = command.id;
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
    return {run:member.run,invitation:member.invitation,ack:member.ack};
  }
}
module.exports=Excursions;
