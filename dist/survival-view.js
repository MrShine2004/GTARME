(() => {
  'use strict';

  function marker(ctx, point, label, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 1.55px system-ui';
    ctx.textAlign = 'center';
    ctx.strokeStyle = '#172321';
    ctx.lineWidth = 0.42;
    ctx.strokeText(label, point.x, point.y - 1.2);
    ctx.fillText(label, point.x, point.y - 1.2);
  }

  function actors(ctx, world, paintPedestrian, renderActor) {
    const project = (actor, localAngle) => {
      if (!actor.inside) return actor;
      const room = world.buildings.find((building) => building.id === actor.inside);
      return { ...actor, ...window.RoomGeometry.toWorld(room, actor.x, actor.y),
        angle: actor.angle + (localAngle ? window.RoomGeometry.rotation(room) : 0) };
    };
    for (const actor of world.team) {
      if (actor.vehicle) continue;
      const pose = project(renderActor(actor));
      const ally = !world.battle || world.battle.participants.some(({ id, team }) => id === actor.id && team === world.battle.yourTeam);
      const color = actor.id === world.self.id ? '#52add1' : ally ? '#b4cf78' : '#df9a73';
      if (actor.health > 0) paintPedestrian(pose, color);
      else if (!world.battle) marker(ctx, pose, world.phase === 'lost' ? 'Погиб' : 'Нужна аптечка', '#ffd092');
    }
    for (const actor of world.zombies) {
      paintPedestrian({ ...project(renderActor(actor), true), zombie: true }, '#8d5439');
    }
    for (const shot of world.shots) {
      if (shot.inside !== world.self.inside) continue;
      const point = project(shot, true);
      const length = shot.length * (shot.inside ? world.buildings.find(({ id }) => id === shot.inside).scale : 1);
      if (shot.projectile === 'bolt') {
        paintBolt(ctx, point, length);
        continue;
      }
      ctx.strokeStyle = shot.melee ? '#a0cbce' : '#ffdb93';
      ctx.lineWidth = shot.melee ? 0.13 : 0.095;
      ctx.beginPath();
      if (shot.melee) ctx.arc(point.x, point.y, length, point.angle - 0.28, point.angle + 0.28);
      else {
        ctx.moveTo(point.x, point.y);
        ctx.lineTo(point.x + Math.cos(point.angle) * length, point.y + Math.sin(point.angle) * length);
      }
      ctx.stroke();
    }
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

  function exterior(ctx, world, paintPedestrian, paintVehicle, bounds, renderActor) {
    ctx.strokeStyle = '#ad8c5cc0';
    ctx.lineWidth = 0.32;
    const { left, right, top, bottom } = world.bounds;
    if (!world.openWorld) ctx.strokeRect(left, top, right - left, bottom - top);
    for (const building of world.buildings) {
      if (building.door.x < bounds.left - 16 || building.door.x > bounds.right + 16 ||
          building.door.y < bounds.top - 16 || building.door.y > bounds.bottom + 16) continue;
      if (world.revealed.includes(building.id)) interior(ctx, world, building);
      else {
        marker(ctx, building.door, building.name, world.closed.includes(building.id) ? '#e3b486' : '#a9dfc1');
        ctx.save();
        useRoomTransform(ctx, building);
        paintShutters(ctx, world, building);
        ctx.restore();
      }
    }
    for (const item of world.ground) {
      const building = world.buildings.find(({ id }) => id === item.inside);
      const point = building ? window.RoomGeometry.toWorld(building, item.x, item.y) : item;
      marker(ctx, point, `${window.SurvivalItems[item.item].label} ×${item.count}`, '#f3cc88');
    }
    for (const vehicle of world.vehicles) paintVehicle(vehicle);
    actors(ctx, world, paintPedestrian, renderActor);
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
        ctx.font = '700 1.35px system-ui';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fff1c8';
        ctx.fillText('G', shutter.x, building.height + 1.25);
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

  window.SurvivalView = { exterior, paintModifications, paintStoreSurface };
})();
