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
    const scene = world.self.inside;
    for (const actor of world.team) {
      if (actor.inside !== scene) continue;
      if (actor.health > 0) paintPedestrian(actor, actor.id === world.self.id ? '#52add1' : '#b4cf78');
      else marker(ctx, actor, 'Нужна помощь', '#ffd092');
    }
    for (const actor of world.zombies) {
      if (actor.inside === scene && actor.health > 0) paintPedestrian(actor, '#8d5439');
    }
    ctx.strokeStyle = '#ffdb93';
    ctx.lineWidth = 0.095;
    for (const shot of world.shots) {
      if (shot.inside !== scene) continue;
      ctx.beginPath();
      ctx.moveTo(shot.x, shot.y);
      ctx.lineTo(shot.x + Math.cos(shot.angle) * shot.length, shot.y + Math.sin(shot.angle) * shot.length);
      ctx.stroke();
    }
  }

  function exterior(ctx, world, paintPedestrian) {
    ctx.strokeStyle = '#ad8c5cc0';
    ctx.lineWidth = 0.32;
    ctx.strokeRect(world.origin.x - 230, world.origin.y - 230, 460, 460);
    for (const building of world.buildings) marker(ctx, building.door, building.name, '#a9dfc1');
    actors(ctx, world, paintPedestrian);
  }

  function layout(world, width, height) {
    const building = world.buildings.find((site) => site.id === world.self.inside);
    const scale = Math.min(width / (building.width + 5), height / (building.height + 5));
    return { building, scale, left: (width - building.width * scale) / 2, top: (height - building.height * scale) / 2 };
  }

  function interior(ctx, world, paintPedestrian, width, height, ratio) {
    const { building, scale, left, top } = layout(world, width, height);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#152322';
    ctx.fillRect(0, 0, width, height);
    ctx.setTransform(scale * ratio, 0, 0, scale * ratio, left * ratio, top * ratio);
    ctx.fillStyle = '#6e6656';
    ctx.fillRect(0, 0, building.width, building.height);
    ctx.strokeStyle = '#aa9876';
    ctx.lineWidth = 0.22;
    ctx.strokeRect(0, 0, building.width, building.height);
    ctx.fillStyle = '#4c5146';
    for (let x = 0.18; x < building.width; x += 0.54) ctx.fillRect(x, 0, 0.028, building.height);
    const barricade = world.fortifications[building.id] || 0;
    ctx.font = '650 0.31px system-ui';
    ctx.textAlign = 'center';
    for (const [index, item] of building.stores.entries()) {
      const empty = world.searched.includes(building.id + ':' + index);
      ctx.fillStyle = empty ? '#574d42' : '#ac8247';
      ctx.fillRect(item.x - 0.8, item.y - 0.53, 1.6, 1.06);
      ctx.fillStyle = '#f2e8d0';
      ctx.fillText(item.label + (empty ? ' · пусто' : ' · E'), item.x, item.y - 0.67);
    }
    ctx.fillStyle = barricade ? '#e1bc7c' : '#8ed1ae';
    ctx.fillRect(building.width / 2 - 0.7, building.height - 0.15, 1.4, 0.24);
    ctx.fillText(barricade ? 'Выход · доски ' + barricade : 'Выход · E', building.width / 2, building.height + 0.56);
    actors(ctx, world, paintPedestrian);
  }

  window.SurvivalView = { exterior, interior, layout };
})();
