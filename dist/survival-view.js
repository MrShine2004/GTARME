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

  function actors(ctx, world, paintPedestrian) {
    const project = (actor, localAngle) => {
      if (!actor.inside) return actor;
      const room = world.buildings.find((building) => building.id === actor.inside);
      return { ...actor, ...window.RoomGeometry.toWorld(room, actor.x, actor.y),
        angle: actor.angle + (localAngle ? window.RoomGeometry.rotation(room) : 0) };
    };
    for (const actor of world.team) {
      if (actor.vehicle) continue;
      if (actor.health > 0) paintPedestrian(project(actor), actor.id === world.self.id ? '#52add1' : '#b4cf78');
      else marker(ctx, project(actor), 'Нужна помощь', '#ffd092');
    }
    for (const actor of world.zombies) {
      paintPedestrian(project(actor, true), '#8d5439');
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

  function exterior(ctx, world, paintPedestrian, paintVehicle) {
    ctx.strokeStyle = '#ad8c5cc0';
    ctx.lineWidth = 0.32;
    const { left, right, top, bottom } = world.bounds;
    ctx.strokeRect(left, top, right - left, bottom - top);
    for (const building of world.buildings) {
      if (world.revealed.includes(building.id)) interior(ctx, world, building);
      else marker(ctx, building.door, building.name, world.closed.includes(building.id) ? '#e3b486' : '#a9dfc1');
    }
    for (const item of world.ground) {
      const building = world.buildings.find(({ id }) => id === item.inside);
      const point = building ? window.RoomGeometry.toWorld(building, item.x, item.y) : item;
      marker(ctx, point, `${window.SurvivalItems[item.item].label} ×${item.count}`, '#f3cc88');
    }
    for (const vehicle of world.vehicles) paintVehicle(vehicle);
    actors(ctx, world, paintPedestrian);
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
    const corner = window.RoomGeometry.toWorld(building, 0, 0);
    ctx.translate(corner.x, corner.y);
    ctx.rotate(window.RoomGeometry.rotation(building));
    ctx.scale(building.scale, building.scale);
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
      ctx.fillStyle = empty ? '#574d42' : '#ac8247';
      ctx.fillRect(item.x - 0.8, item.y - 0.53, 1.6, 1.06);
      ctx.fillStyle = '#f2e8d0';
      ctx.fillText(item.label + (empty ? ' · пусто' : ' · E'), item.x, item.y - 0.67);
    }
    ctx.fillStyle = barricade || world.closed.includes(building.id) ? '#e1bc7c' : '#8ed1ae';
    ctx.fillRect(building.width / 2 - 0.7, building.height - 0.15, 1.4, 0.24);
    ctx.restore();
  }

  window.SurvivalView = { exterior, paintModifications };
})();
