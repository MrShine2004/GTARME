'use strict';

const { coordinates } = require('./survival-population.cjs');

function emit(room, actor, kind, now, range = 8) {
  room.effects ||= [];
  room.soundSerial = (room.soundSerial || 0) + 1;
  room.effects.push({ id: room.soundSerial, kind, ...coordinates(room.area, actor), inside: actor.inside || null,
    range, actor: actor.id, until: now + 700 });
}

function audible(room, listener, yaw = 0) {
  const c=Math.cos(yaw), s=Math.sin(yaw);
  const at = coordinates(room.area, listener);
  const inside = listener.inside || null;
  return room.effects.flatMap((sound) => {
    if (sound.actor === listener.id) return [{ id: sound.id, kind: sound.kind, level: 1 }];
    const distance = Math.hypot(sound.x - at.x, sound.y - at.y);
    if (distance >= sound.range) return [];
    let damp = 1;
    if (inside !== sound.inside) {
      const building = room.area.byBuilding.get(inside || sound.inside);
      const aperture = building && (!room.closed.has(building.id) ||
        building.windows?.some(({ id }) => room.openWindows.has(id)));
      damp = aperture ? 0.57 : 0.27;
    } else if (!inside && room.area.wall(at.x, at.y, Math.atan2(sound.y - at.y, sound.x - at.x), distance) !== null) damp = 0.39;
    // Screen-relative direction only, without disclosing source coordinates.
    const right=(sound.x-at.x)*c-(sound.y-at.y)*s;
    const pan=Math.round(8*right/Math.max(2,distance))/10;
    return [{ id: sound.id, kind: sound.kind, pan, level: damp * (1 - distance / sound.range) ** 2 }];
  });
}

module.exports = { emit, audible };
