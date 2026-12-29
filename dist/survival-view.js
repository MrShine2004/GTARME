(() => {
  'use strict';
  const flights = new Map();
  const alwaysVisible = () => true;
  const tracerDuration = 160;

  function tracerSegment(length, progress) {
    if (!(length > 0) || progress < 0 || progress > 1) return;
    const muzzle = Math.min(0.65, length * 0.45);
    const head = muzzle + (length - muzzle) * progress;
    const tail = Math.max(muzzle, head - 3.2);
    return {tail,head};
  }
  function paintTracer(ctx, point, length, progress) {
    const segment=tracerSegment(length,progress);
    if(!segment)return;
    const {head,tail}=segment;
    const cos = Math.cos(point.angle), sin = Math.sin(point.angle);
    ctx.beginPath();
    ctx.moveTo(point.x + cos * tail, point.y + sin * tail);
    ctx.lineTo(point.x + cos * head, point.y + sin * head);
    ctx.strokeStyle = `rgba(255,225,171,${0.92 - progress * 0.43})`;
    ctx.lineWidth = 0.085;
    ctx.stroke();
  }

  function marker(ctx, point, label, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    window.SurveyCamera.upright(ctx,point.x,point.y);
    ctx.font = '700 1.55px system-ui';
    ctx.textAlign = 'center';
    ctx.strokeStyle = '#172321';
    ctx.lineWidth = 0.42;
    ctx.strokeText(label, point.x, point.y - 1.2);
    ctx.fillText(label, point.x, point.y - 1.2);
    ctx.restore();
  }

  function actors(ctx, world, paintPedestrian, renderActor, inSight) {
    const project = (actor, localAngle) => {
      if (!actor.inside) return actor;
      const room = world.buildings.find((building) => building.id === actor.inside);
      return { ...actor, ...window.RoomGeometry.toWorld(room, actor.x, actor.y),
        angle: actor.angle + (localAngle ? window.RoomGeometry.rotation(room) : 0) };
    };
    for (const actor of world.team) {
      if (actor.vehicle || actor.airborne === 'plane') continue;
      const pose = project(renderActor(actor));
      if (actor.id !== world.self.id && !actor.airborne && !inSight(pose)) continue;
      const ally = !world.battle || world.battle.participants.some(({ id, team }) => id === actor.id && team === world.battle.yourTeam);
      const color = actor.id === world.self.id ? '#52add1' : ally ? '#b4cf78' : '#df9a73';
      if (actor.health > 0) {
        paintPedestrian(pose, color);
        if (ally && actor.id !== world.self.id && actor.name) {
          ctx.save();
          marker(ctx, pose, actor.name, color);
          ctx.restore();
        }
      }
      else if (!world.battle) marker(ctx, pose, world.phase === 'lost' ? 'Погиб' : 'Нужна аптечка', '#ffd092');
    }
    for (const actor of world.zombies) {
      const pose = project(renderActor(actor), true);
      if (!inSight(pose)) continue;
      paintPedestrian({ ...pose, zombie: true }, '#8d5439');
      if (actor.windup) {
        ctx.save();
        ctx.strokeStyle = '#efaf74';
        ctx.lineWidth = 0.12;
        ctx.beginPath();
        ctx.arc(pose.x, pose.y, 0.66, pose.angle - 0.72, pose.angle + 0.72);
        ctx.stroke();
        ctx.restore();
      }
    }
    const now = performance.now();
    for (const [key, start] of flights) if (now - start >= 350) flights.delete(key);
    for (const shot of world.shots) {
      if (shot.inside !== world.self.inside) continue;
      const point = project(shot, true);
      if (!inSight(point)) continue;
      const length = shot.length * (shot.inside ? world.buildings.find(({ id }) => id === shot.inside).scale : 1);
      const key = `${shot.id}:${shot.started}`;
      const started = shot.started ?? world.simulationTime ?? 0;
      if (!flights.has(key)) flights.set(key, now - Math.max(0, (world.simulationTime || started) - started));
      const progress = (now - flights.get(key)) / tracerDuration;
      if (shot.projectile === 'thrown') {
        if (progress < 1) paintThrown(ctx, point, length, shot.item, progress);
        continue;
      }
      if (shot.projectile === 'bolt') {
        if (progress <= 1) paintBolt(ctx, point, length * progress);
        continue;
      }
      if (shot.melee) {
        ctx.strokeStyle = '#a0cbce';
        ctx.lineWidth = 0.13;
        ctx.beginPath();
        ctx.arc(point.x, point.y, length, point.angle - 0.28, point.angle + 0.28);
        ctx.stroke();
      } else {
        paintTracer(ctx, point, length, progress);
      }
    }
  }

  function paintThrown(ctx, point, length, item, progress) {
    const dx = Math.cos(point.angle), dy = Math.sin(point.angle);
    const x = point.x + dx * length * progress, y = point.y + dy * length * progress;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(point.angle + progress * Math.PI * 3.8);
    const long = item === 'bat' || item === 'spear';
    ctx.fillStyle = '#804d36';
    ctx.fillRect(long ? -0.48 : -0.30, -0.07, long ? 0.76 : 0.44, 0.14);
    ctx.fillStyle = item === 'bat' ? '#bf8a55' : '#c7d2d0';
    ctx.fillRect(0.10, -0.085, item === 'spear' ? 0.33 : 0.26, item === 'hatchet' ? 0.27 : 0.18);
    ctx.restore();
  }

  function paintBolt(ctx, point, length) {
    const dx = Math.cos(point.angle), dy = Math.sin(point.angle);
    const shaftStart = Math.max(0, length - 0.66);
    const endX = point.x + dx * length, endY = point.y + dy * length;
    ctx.save();
    ctx.strokeStyle = '#b6d9cd88';
    ctx.lineWidth = 0.075;
    ctx.setLineDash([0.36, 0.28]);
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
    ctx.lineTo(point.x + dx * shaftStart, point.y + dy * shaftStart);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#dcf1d2';
    ctx.lineWidth = 0.13;
    ctx.beginPath();
    ctx.moveTo(point.x + dx * shaftStart, point.y + dy * shaftStart);
    ctx.lineTo(endX, endY);
    ctx.stroke();
    ctx.restore();
  }

  function exterior(ctx, world, paintPedestrian, paintVehicle, bounds, renderActor, inSight = alwaysVisible) {
    ctx.strokeStyle = '#ad8c5cc0';
    ctx.lineWidth = 0.32;
    const { left, right, top, bottom } = world.bounds;
    if (!world.openWorld) ctx.strokeRect(left, top, right - left, bottom - top);
    for (const building of world.buildings) {
      if (building.door.x < bounds.left - 16 || building.door.x > bounds.right + 16 ||
          building.door.y < bounds.top - 16 || building.door.y > bounds.bottom + 16) continue;
      if (world.revealed.includes(building.id)) interior(ctx, world, building);
      else {
        ctx.save();
        useRoomTransform(ctx, building);
        paintShutters(ctx, world, building);
        ctx.restore();
      }
      if (world.self.inside !== building.id) {
        const label = building.door.source === 'osm' ? 'Вход по OSM' : 'Вход';
        marker(ctx, building.door, label, world.closed.includes(building.id) ? '#e3b486' : '#a9dfc1');
      }
    }
    for (const item of world.ground) {
      const building = world.buildings.find(({ id }) => id === item.inside);
      const point = building ? window.RoomGeometry.toWorld(building, item.x, item.y) : item;
      if (inSight(point)) marker(ctx, point, `${window.SurvivalItems[item.item].label} ×${item.count}`, '#f3cc88');
    }
    for (const cache of world.caches || []) {
      const building = world.buildings.find(({ id }) => id === cache.inside);
      const point = building ? window.RoomGeometry.toWorld(building, cache.x, cache.y) : cache;
      if (inSight(point)) marker(ctx, point, cache.label, '#f3cc88');
    }
    for (const vehicle of world.vehicles) if (vehicle.id === world.self.vehicle || inSight(vehicle)) paintVehicle(vehicle);
    actors(ctx, world, paintPedestrian, renderActor, inSight);
  }

  function useRoomTransform(ctx, building) {
    const corner = window.RoomGeometry.toWorld(building, 0, 0);
    ctx.translate(corner.x, corner.y);
    ctx.rotate(window.RoomGeometry.rotation(building));
    ctx.scale(building.scale, building.scale);
  }

  function paintShutters(ctx, world, building) {
    for (const shutter of building.windows || []) {
      const open = world.openWindows.includes(shutter.id);
      const prompt = world.nearbyWindow === shutter.id;
      ctx.fillStyle = open ? '#abdfed' : '#835a3c';
      ctx.fillRect(shutter.x - shutter.width / 2, building.height - 0.13, shutter.width, 0.32);
      if (prompt) {
        ctx.save();
        window.SurveyCamera.upright(ctx,shutter.x,building.height);
        ctx.font = '700 1.35px system-ui';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fff1c8';
        ctx.fillText('G', shutter.x, building.height + 1.25);
        ctx.restore();
      }
    }
  }

  function shadeInterior(ctx, world, building) {
    if (world.self.inside === building.id) return;
    const { width, height } = building;
    const shade = ctx.createLinearGradient(0, height, 0, 0);
    shade.addColorStop(0, '#171e2430');
    shade.addColorStop(0.5, '#171e2480');
    shade.addColorStop(1, '#171e24d6');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);
  }

  function paintModifications(ctx, pose) {
    if (!pose.ramp && !pose.cage) return;
    const model = window.DriveCars.models[pose.model];
    const length = (model?.lengthM || 5.4) / 2;
    const width = (model?.widthM || 2) / 2;
    ctx.save();
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.angle);
    ctx.fillStyle = '#6a7c7d';
    if (pose.ramp) ctx.fillRect(length - 0.14, -width, 0.27, width * 2);
    if (pose.cage) {
      for (const side of [-1, 1]) {
        const y = side * width * 0.75;
        ctx.fillRect(-0.23, y - 0.04, 1.04, 0.08);
        for (let x = -0.15; x < 0.8; x += 0.24) ctx.fillRect(x, y - 0.19, 0.08, 0.38);
      }
    }
    ctx.restore();
  }

  function paintStore(ctx, item, empty) {
    const cooler = item.label.includes('Холодильник');
    const shelves = /Полк|Стеллаж/.test(item.label);
    ctx.fillStyle = cooler ? '#bac8c6' : shelves ? '#8e785a' : empty ? '#806e58' : '#ac8247';
    ctx.fillRect(item.x - 0.8, item.y - 0.53, 1.6, 1.06);
    ctx.strokeStyle = '#494136';
    ctx.lineWidth = 0.1;
    ctx.strokeRect(item.x - 0.8, item.y - 0.53, 1.6, 1.06);
    ctx.fillStyle = '#3a3d38';
    if (cooler || shelves) {
      ctx.fillRect(item.x - 0.73, item.y - 0.02, 1.46, 0.06);
      if (cooler) ctx.fillRect(item.x + 0.4, item.y + 0.12, 0.10, 0.3);
    } else if (/Шкаф|Шкафчик/.test(item.label)) {
      ctx.fillRect(item.x - 0.03, item.y - 0.46, 0.06, 0.92);
      ctx.fillRect(item.x - 0.21, item.y - 0.13, 0.10, 0.26);
      ctx.fillRect(item.x + 0.11, item.y - 0.13, 0.10, 0.26);
    }
  }

  function paintStoreSurface(ctx, world, building, item, index, label = false) {
    const empty = world.searched.includes(building.id + ':' + index);
    ctx.save();
    useRoomTransform(ctx, building);
    if (label) {
      window.SurveyCamera.upright(ctx,item.x,item.y);
      const text = item.label + (empty ? ' · пусто' : ' · E');
      ctx.font = '650 1.05px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 0.18;
      ctx.strokeStyle = '#272019';
      ctx.strokeText(text, item.x, item.y - 0.67);
      ctx.fillStyle = '#f2e8d0';
      ctx.fillText(text, item.x, item.y - 0.67);
    } else paintStore(ctx, item, empty);
    ctx.restore();
  }

  function interior(ctx, world, building) {
    ctx.save();
    ctx.beginPath();
    for (const ring of building.rings) {
      ctx.moveTo(...ring[0]);
      for (const point of ring.slice(1)) ctx.lineTo(...point);
      ctx.closePath();
    }
    ctx.fillStyle = '#49483e';
    ctx.fill('evenodd');
    ctx.clip('evenodd');
    useRoomTransform(ctx, building);
    ctx.fillStyle = '#6e6656';
    ctx.fillRect(0, 0, building.width, building.height);
    ctx.strokeStyle = '#aa9876';
    ctx.lineWidth = 0.22;
    ctx.strokeRect(0, 0, building.width, building.height);
    ctx.fillStyle = '#4c5146';
    for (let x = 0.18; x < building.width; x += 0.54) ctx.fillRect(x, 0, 0.028, building.height);
    const barricade = world.fortifications[building.id] || 0;
    for (const [index, item] of building.stores.entries()) {
      const empty = world.searched.includes(building.id + ':' + index);
      paintStore(ctx, item, empty);
    }
    shadeInterior(ctx, world, building);
    ctx.fillStyle = barricade || world.closed.includes(building.id) ? '#e1bc7c' : '#8ed1ae';
    ctx.fillRect(building.width / 2 - 0.7, building.height - 0.15, 1.4, 0.24);
    ctx.restore();
    ctx.save();
    useRoomTransform(ctx, building);
    paintShutters(ctx, world, building);
    ctx.restore();
  }

  window.SurvivalView = { exterior, paintModifications, paintStoreSurface, paintTracer, tracerSegment };
})();
