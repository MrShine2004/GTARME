'use strict';

function nearestActor(origin, dx, dy, reach, actors, radius, eligible, allowOrigin = false) {
  let target = null;
  for (const actor of actors) {
    if (!eligible(actor)) continue;
    const x = actor.x - origin.x, y = actor.y - origin.y;
    const along = x * dx + y * dy;
    if (!Number.isFinite(along) || along < 0 || !allowOrigin && along === 0 || along >= reach ||
        !(Math.abs(x * dy - y * dx) < radius)) continue;
    reach = along;
    target = actor;
  }
  return { target, reach };
}

module.exports = { nearestActor };
