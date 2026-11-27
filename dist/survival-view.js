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
      if (actor.health > 0) paintPedestrian(pose, actor.id === world.self.id ? '#52add1' : '#b4cf78');
      else marker(ctx, pose, world.phase === 'lost' ? 'Погиб' : 'Нужна аптечка', '#ffd092');
    }
    for (const actor of world.zombies) {
      paintPedestrian({ ...project(renderActor(actor), true), zombie: true }, '#8d5439');
    }
    for (const shot of world.shots) {
      if (shot.inside !== world.self.inside) continue;
      const point = project(shot, true);
      const length = shot.length * (shot.inside ? world.buildings.find(({ id }) => id === shot.inside).scale : 1);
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
    const { width, height, stores } = building;
    const self = world.self;
    if (self.inside !== building.id) {
      const shade = ctx.createLinearGradient(0, height, 0, 0);
      shade.addColorStop(0, '#171e2430');
      shade.addColorStop(0.5, '#171e2480');
      shade.addColorStop(1, '#171e24d6');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, width, height);
      return;
    }
    const heading = self.angle - window.RoomGeometry.rotation(building);
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    for (let ray = 0; ray < 52; ray++) {
      const angle = ray * Math.PI / 26;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      const reach = Math.cos(angle - heading) >= -0.28 ? 18 : 3 / building.scale;
      let x = self.x, y = self.y;
      for (let d = 0.2; d <= reach; d += 0.22) {
        const px = self.x + dx * d, py = self.y + dy * d;
        if (px < 0 || px > width || py < 0 || py > height) {
          x = Math.max(0, Math.min(width, px));
          y = Math.max(0, Math.min(height, py));
          break;
        }
        x = px;
        y = py;
        if (stores.some((store) => Math.abs(store.x - px) < 0.85 && Math.abs(store.y - py) < 0.57)) break;
      }
      if (ray) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = '#171e2495';
    ctx.fill('evenodd');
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
    ctx.font = '650 1.05px system-ui';
    ctx.textAlign = 'center';
    for (const [index, item] of building.stores.entries()) {
      const empty = world.searched.includes(building.id + ':' + index);
      const cooler = item.label.includes('Холодильник');
      const shelves = /Полк|Стеллаж/.test(item.label);
      ctx.fillStyle = cooler ? '#bac8c6' : shelves ? '#8e785a' : empty ? '#574d42' : '#ac8247';
      ctx.fillRect(item.x - 0.8, item.y - 0.53, 1.6, 1.06);
      if (cooler || shelves) {
        ctx.fillStyle = '#3a3d38';
        ctx.fillRect(item.x - 0.73, item.y - 0.02, 1.46, 0.06);
        if (cooler) ctx.fillRect(item.x + 0.4, item.y + 0.12, 0.10, 0.3);
      }
      ctx.fillStyle = '#f2e8d0';
      ctx.fillText(item.label + (empty ? ' · пусто' : ' · E'), item.x, item.y - 0.67);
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

  window.SurvivalView = { exterior, paintModifications };
})();
