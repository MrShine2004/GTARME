(() => {
  'use strict';

  const types = {
    car: { name: 'Общий автомобиль', icon: 'А', color: '#f2bd78' },
    bicycle: { name: 'Велосипед', icon: 'В', color: '#94dc88', speed: 10, reverse: 1.35, accel: 3.4, turn: 2.55,
      controls: 'W педали · S тормоз/толкать назад · A/D руль' },
    mountainbike: { name: 'Горный велосипед', icon: 'МТ', color: '#8bdcbe', speed: 9.2, reverse: 1.5, accel: 3.2, turn: 2.8,
      controls: 'W педали · S тормоз/толкать назад · A/D руль' },
    scooter: { name: 'Городской скутер', icon: 'Ск', color: '#ffcb7c', speed: 13.9, reverse: 1.2, accel: 2.9, turn: 2.25,
      radius: 0.58, paving: [1, 1, 0.63, 0.67], controls: 'W газ · S тормоз/толкать назад · A/D руль' },
    motorcycle: { name: 'Мотоцикл эндуро', icon: 'Эн', color: '#f28f71', speed: 25, reverse: 1.2, accel: 4.5, turn: 1.85,
      radius: 0.68, paving: [1, 0.95, 0.8, 0.9], controls: 'W газ · S тормоз/толкать назад · A/D руль' },
    van: { name: 'Грузовой фургон', icon: 'Ф', color: '#90bce7', speed: 30, reverse: 4.2, accel: 2.25, turn: 1.18,
      axle: 1.47, radius: 1.04, braking: 6.3, gearCount: 5, paving: [1, 0.93, 0.51, 0.65],
      controls: 'W газ · S тормоз/задний ход · A/D руль · пробел тормоз' },
    tractor: { name: 'Колёсный трактор', icon: 'Тр', color: '#f0ab62', speed: 9.2, reverse: 3, accel: 1.55, turn: 1.35,
      axle: 1.29, radius: 1.14, braking: 4.6, gearCount: 5, paving: [1, 0.9, 0.89, 1.08],
      controls: 'W газ · S тормоз/задний ход · A/D руль · пробел тормоз' },
    plane: { name: 'Самолёт', icon: 'С', color: '#a5d3fb', controls: 'W разгон и взлёт · S снижение/толкать назад на земле · A/D курс' },
    helicopter: { name: 'Вертолёт', icon: 'ВТ', color: '#97e1e2',
      controls: 'Shift подъём · пробел снижение · W/S полёт · S толкать назад на земле · A/D курс' },
    skis: { name: 'Лыжи', icon: 'Л', color: '#e0eef4', speed: 6.5, accel: 2.5, turn: 2.35, controls: 'W вперёд · S назад · A/D поворот · пробел тормоз · T восстановиться' },
    ...window.WinterTransport?.types,
    jetski: { name: 'Гидроцикл', icon: 'Гц', color: '#70cbdf', speed: 15.5, accel: 4.7, turn: 1.85,
      water: { width: 0.62, reverse: 3.1, brake: 8, coast: 2.2, boost: true },
      controls: 'W вперёд · S задний ход · A/D руль · пробел тормоз' },
    motorboat: { name: 'Моторная лодка', icon: 'Лд', color: '#7cbde3', speed: 12, accel: 2.7, turn: 1.02,
      water: { length: 1.55, width: 0.86, reverse: 2.45, brake: 4.8, coast: 1.15 },
      controls: 'W газ · S задний ход · A/D руль · пробел тормоз' },
    kayak: { name: 'Байдарка', icon: 'Бд', color: '#ffab63', speed: 4.8, accel: 1.65, turn: 2.05,
      water: { length: 1.5, width: 0.37, reverse: 1.7, brake: 3.25, coast: 0.95, paddle: true },
      controls: 'W грести · S грести назад · A/D поворот · пробел тормоз' },
    guide: { name: 'Экскурсовод', icon: 'i', color: '#d5a7f1' },
    vendor: { name: 'Продавец', icon: 'i', color: '#f0be91' },
  };
  const airborne = (type) => type === 'plane' || type === 'helicopter';
  const isNpc = (type) => type === 'guide' || type === 'vendor';
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const approach = (value, target, step) => value + clamp(target - value, -step, step);
  const within = (item, view, padding = 0) => item.x >= view.left - padding && item.x <= view.right + padding &&
    item.y >= view.top - padding && item.y <= view.bottom + padding;

  function polygon(ctx, points, color) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.stroke();
  }

  function oval(ctx, x, y, rx, ry, color) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function line(ctx, x1, y1, x2, y2, width, color) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function drawTransport(ctx, state, ridden, atHeight, gradeAt) {
    const type = state.type || state.transport;
    if (!types[type] || isNpc(type)) return;
    const altitude = Math.max(0, state.altitude || 0);
    const shadow = 0.18 + Math.min(altitude / 8, 15);
    const utility = Boolean(types[type].axle);
    const hull = types[type].water;
    ctx.save();
    oval(ctx, state.x + shadow * 0.7, state.y + shadow, airborne(type) ? 3.7 : utility ? 2.85 : hull?.length ? hull.length + 0.75 : 1.05,
      airborne(type) ? 1.5 : utility ? 1.18 : hull?.length ? hull.width : 0.36, '#18272878');
    ctx.restore();
    if (atHeight && altitude > 0) atHeight(altitude, () => drawTransportBody(ctx, state, type, altitude, ridden));
    else {
      const slope = !airborne(type) && !hull && gradeAt?.(state.x, state.y);
      const tilt = slope && window.EnvironmentView?.vehicleTilt(slope, state.angle || 0);
      drawTransportBody(ctx, state, type, altitude, ridden, tilt);
    }
  }

  function drawTransportBody(ctx, state, type, altitude, ridden, tilt) {
    const color = types[type].color;
    const utility = Boolean(types[type].axle);
    ctx.save();
    ctx.translate(state.x, state.y - Math.min(altitude / 23, 6));
    ctx.rotate(state.angle || 0);
    if (tilt) {
      const pitch = Math.max(-0.4, Math.min(0.4, tilt.pitch * 3));
      const roll = Math.max(-0.4, Math.min(0.4, tilt.roll * 3));
      ctx.transform(Math.cos(pitch), 0, -Math.sin(pitch) * Math.sin(roll), Math.cos(roll),
        -pitch * 0.8, -roll * 0.75);
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#183035';
    ctx.lineWidth = 0.17;
    if (type === 'plane') {
      polygon(ctx, [[1.3, 0], [0.3, -4.1], [-0.7, -4.1], [-1.15, 0], [-0.7, 4.1], [0.3, 4.1]], color);
      polygon(ctx, [[-2.75, 0], [-2.95, -1.6], [-3.55, -1.65], [-3.75, 0], [-3.55, 1.65], [-2.95, 1.6]], color);
      polygon(ctx, [[3.65, 0], [2.55, -0.72], [0.1, -0.62], [-3.7, -0.28], [-3.95, 0], [-3.7, 0.28], [0.1, 0.62], [2.55, 0.72]], '#eaf0e4');
      oval(ctx, 1.35, 0, 0.76, 0.48, '#36637b');
      line(ctx, 3.55, -1.03, 3.55, 1.03, 0.17, '#223f44');
      oval(ctx, -0.15, -3.98, 0.2, 0.23, '#db584e');
      oval(ctx, -0.15, 3.98, 0.2, 0.23, '#5cab72');
    } else if (type === 'helicopter') {
      polygon(ctx, [[-0.4, -0.57], [-4.4, -0.26], [-4.6, 0.2], [-0.45, 0.56]], color);
      polygon(ctx, [[2.1, 0], [1.45, -0.9], [0.3, -1.01], [-0.8, -0.59], [-0.85, 0.59], [0.3, 1.01], [1.45, 0.9]], '#e6ead8');
      oval(ctx, 1.12, 0, 0.68, 0.62, '#3b6d81');
      line(ctx, -0.85, -1.03, 1.65, -1.03, 0.17, '#263a39');
      line(ctx, -0.85, 1.03, 1.65, 1.03, 0.17, '#263a39');
      line(ctx, -4.4, -0.65, -4.4, 0.65, 0.2, '#263a39');
      ctx.rotate(ridden ? performance.now() / 28 : 0.85);
      const blade = ridden ? '#263d4892' : '#344c4d';
      line(ctx, -3.75, 0, 3.75, 0, 0.24, blade);
      line(ctx, 0, -3.75, 0, 3.75, 0.21, blade);
      oval(ctx, 0, 0, 0.25, 0.25, color);
    } else if (type === 'snowmobile') {
      for (const side of [-1, 1]) {
        line(ctx, 0.48, side * 0.49, 1.65, side * 0.55, 0.16, '#293d43');
        line(ctx, 1.4, side * 0.55, 1.65, side * 0.55, 0.09, '#d7e8eb');
      }
      polygon(ctx, [[1.14, 0], [0.62, -0.46], [-1.34, -0.36], [-1.34, 0.36], [0.62, 0.46]], color);
      oval(ctx, -0.56, 0, 0.66, 0.3, '#202d36');
      line(ctx, 0.15, -0.33, 0.15, 0.33, 0.1, '#283d43');
    } else if (type === 'snowcat') {
      for (const side of [-1, 1]) {
        line(ctx, -1.84, side * 0.85, 1.68, side * 0.85, 0.53, '#28363b');
        for (let x = -1.8; x < 1.7; x += 0.33) line(ctx, x, side * 0.64, x, side * 1.05, 0.07, '#617175');
      }
      polygon(ctx, [[1.83, -0.68], [-1.82, -0.64], [-1.92, 0.64], [1.83, 0.68]], color);
      polygon(ctx, [[0.56, -0.61], [1.66, -0.53], [1.66, 0.53], [0.56, 0.61]], '#487084');
      polygon(ctx, [[-0.18, -0.55], [-1.62, -0.56], [-1.62, 0.56], [-0.18, 0.55]], '#bd9a45');
    } else if (type === 'skis') {
      line(ctx, -0.97, -0.34, 1.11, -0.34, 0.21, '#dbeaf4');
      line(ctx, -0.97, 0.34, 1.11, 0.34, 0.21, '#dbeaf4');
      line(ctx, -0.59, -0.51, 0.27, -0.67, 0.095, '#75a9cb');
      line(ctx, -0.59, 0.51, 0.27, 0.67, 0.095, '#75a9cb');
    } else if (type === 'jetski') {
      polygon(ctx, [[1.65, 0], [0.94, -0.46], [-0.95, -0.58], [-1.42, -0.4], [-1.42, 0.4], [-0.95, 0.58], [0.94, 0.46]], '#e4f0ed');
      polygon(ctx, [[1.45, 0], [0.75, -0.34], [-0.15, -0.32], [-0.15, 0.32], [0.75, 0.34]], color);
      oval(ctx, -0.63, 0, 0.47, 0.25, '#19323b');
      if (Math.abs(state.speed || 0) > 1.5) {
        line(ctx, -1.45, -0.16, -2.9, -0.52, 0.12, '#c2eef8a9');
        line(ctx, -1.45, 0.16, -2.9, 0.52, 0.12, '#c2eef8a9');
      }
    } else if (type === 'motorboat') {
      polygon(ctx, [[2.48, 0], [1.06, -0.86], [-1.84, -0.88], [-2.08, -0.7], [-2.08, 0.7], [-1.84, 0.88], [1.06, 0.86]], '#e4efed');
      polygon(ctx, [[2.13, 0], [0.93, -0.62], [-1.63, -0.66], [-1.63, 0.66], [0.93, 0.62]], color);
      line(ctx, 0.72, -0.58, 0.72, 0.58, 0.2, '#29576c');
      line(ctx, -0.67, -0.51, -0.67, 0.51, 0.3, '#e6e9df');
      oval(ctx, -2.21, 0, 0.33, 0.31, '#223a44');
    } else if (type === 'kayak') {
      polygon(ctx, [[2.19, 0], [1.1, -0.33], [-0.82, -0.36], [-2.2, 0], [-0.82, 0.36], [1.1, 0.33]], color);
      oval(ctx, 0, 0, 0.58, 0.29, '#264451');
      if (ridden) {
        const stroke = Math.sin(performance.now() / 210) * 0.51;
        line(ctx, 0.31 + stroke, -0.8, 0.31 - stroke, 0.8, 0.08, '#c3bebb');
        oval(ctx, 0.31 + stroke, -0.79, 0.18, 0.105, '#ead389');
        oval(ctx, 0.31 - stroke, 0.79, 0.18, 0.105, '#ead389');
      }
    } else if (type === 'van') {
      polygon(ctx, [[2.61, -0.63], [2.27, -0.99], [-2.64, -0.99], [-2.7, 0.99], [2.27, 0.99], [2.61, 0.63]], color);
      polygon(ctx, [[0.54, -0.89], [0.54, 0.89], [-2.48, 0.89], [-2.48, -0.89]], '#dce5e4');
      if (state.service?.kind === 'shuttle') {
        line(ctx, -2.6, -0.84, 0.56, -0.84, 0.19, '#198b76');
        line(ctx, -2.6, 0.84, 0.56, 0.84, 0.19, '#198b76');
        oval(ctx, -0.85, 0, 0.5, 0.5, '#198b76');
      }
      polygon(ctx, [[1.66, -0.75], [1.93, -0.59], [1.93, 0.59], [1.66, 0.75], [1.52, 0.72], [1.52, -0.72]], '#365d72');
      line(ctx, -2.54, 0, -2.69, 0, 0.12, '#365d72');
      for (const side of [-1, 1]) {
        line(ctx, 1.48, 0.94 * side, 1.35, 1.19 * side, 0.16, '#263942');
        line(ctx, -2.68, 0.69 * side, -2.68, 0.87 * side, 0.15, '#bb4e43');
        line(ctx, 2.52, 0.53 * side, 2.4, 0.74 * side, 0.16, state.headlightsOff || !ridden ? '#9a9e97' : '#fff0bf');
      }
    } else if (type === 'tractor') {
      for (const side of [-1, 1]) {
        line(ctx, -1.74, 0.86 * side, -0.63, 0.86 * side, 0.57, '#1f3032');
        line(ctx, 0.98, 0.75 * side, 1.75, 0.75 * side, 0.37, '#263939');
        for (const x of [-1.48, -1.14, -0.8]) line(ctx, x, 0.67 * side, x - 0.15, 1.05 * side, 0.085, '#556261');
      }
      polygon(ctx, [[2.1, -0.41], [2.1, 0.41], [-1.74, 0.46], [-1.74, -0.46]], color);
      polygon(ctx, [[-1.61, -0.67], [-0.22, -0.67], [-0.22, 0.67], [-1.61, 0.67]], '#c9d5d1');
      line(ctx, -0.25, -0.53, -0.25, 0.53, 0.19, '#396272');
      line(ctx, 2.09, -0.28, 2.09, 0.28, 0.17, '#354548');
      oval(ctx, 0.71, -0.34, 0.13, 0.12, '#333f40');
      line(ctx, -2.18, -0.19, -2.18, 0.19, 0.15, '#2a4549');
    } else if (type === 'scooter' || type === 'motorcycle') {
      const scooter = type === 'scooter';
      oval(ctx, -0.84, 0, 0.39, scooter ? 0.16 : 0.23, '#13242b');
      oval(ctx, 0.85, 0, 0.36, scooter ? 0.15 : 0.21, '#13242b');
      if (scooter) {
        oval(ctx, -0.53, 0, 0.54, 0.34, color);
        polygon(ctx, [[-0.38, -0.24], [0.59, -0.32], [0.85, 0], [0.59, 0.32], [-0.38, 0.24]], color);
        oval(ctx, 0.63, 0, 0.14, 0.21, '#f3efe2');
      } else {
        line(ctx, -0.87, 0, 0.98, 0, 0.16, '#b7c2c3');
        polygon(ctx, [[-1, 0], [-0.77, -0.13], [0.56, -0.27], [0.83, 0], [0.56, 0.27], [-0.77, 0.13]], color);
        line(ctx, -0.79, 0.27, -0.24, 0.27, 0.13, '#aab6b4');
      }
      line(ctx, 0.44, -0.34, 0.44, 0.34, 0.13, '#233942');
      oval(ctx, -0.38, 0, 0.34, 0.18, '#273942');
      oval(ctx, -0.93, 0, 0.07, 0.11, '#ed5140');
    } else {
      const mountain = type === 'mountainbike';
      const tire = mountain ? 0.18 : 0.12;
      oval(ctx, -0.73, 0, 0.42, tire, '#152a31');
      oval(ctx, 0.71, 0, 0.42, tire, '#152a31');
      line(ctx, -0.66, 0, 0.73, 0, mountain ? 0.22 : 0.15, color);
      line(ctx, 0.37, -0.32, 0.37, 0.32, 0.13, mountain ? '#4f9f88' : '#7b9d82');
      oval(ctx, -0.3, 0, 0.22, 0.12, '#263b42');
    }
    if (ridden && !airborne(type) && !utility) {
      oval(ctx, -0.12, 0, 0.29, 0.28, '#162c37');
      oval(ctx, 0.15, 0, 0.18, 0.16, '#e4c39f');
    }
    ctx.restore();
  }

  function drawNpc(ctx, actor) {
    ctx.save();
    ctx.translate(actor.x, actor.y);
    oval(ctx, 0.24, 0.32, 0.41, 0.32, '#172e3770');
    oval(ctx, 0, 0.17, 0.39, 0.27, types[actor.type].color);
    oval(ctx, 0, -0.07, 0.22, 0.24, '#d4ae85');
    oval(ctx, 0.01, -0.14, 0.19, 0.12, '#52403b');
    ctx.restore();
  }

  function drawSiteLabel(ctx, actor) {
    const { name, color } = types[actor.type];
    ctx.save();
    window.SurveyCamera.upright(ctx,actor.x,actor.y);
    ctx.translate(actor.x, actor.y - (airborne(actor.type) ? 5.5 : 1.75));
    ctx.font = '600 1.65px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = '#13282d';
    ctx.strokeText(name, 0, 0);
    ctx.fillStyle = color;
    ctx.fillText(name, 0, 0);
    ctx.restore();
  }

  function create({ district, action, blocked, isWater = () => false, onNotice, surfaceAt, gradeAt, weather, canInteract = () => true,
    onClaim, drawSharedCar, drawGuide, vanLights, driveAssist = () => 'balanced', manualGear = () => null, snowDepthAt = () => 0 }) {
    const spawn = district.spawn;
    const fallback = {
      id: 'guide-start', type: 'guide', name: 'Игровой помощник', fallback: true,
      x: spawn.x - Math.sin(spawn.angle) * 10 + Math.cos(spawn.angle) * 15,
      y: spawn.y + Math.cos(spawn.angle) * 10 + Math.sin(spawn.angle) * 15,
    };
    const sites = [fallback, ...(window.WorldActorSites || []), ...(window.WaterTransportSites || []),
      ...(window.NeighborhoodTransportSites || []), ...(window.UtilityTransportSites || []),
      ...(window.RiverTransportSites || []), ...(window.WinterTransport?.sites || []),
      ...(window.LandmarkActivities || []).flatMap(r=>r.sites)].map((site) => ({
      angle: 0, speed: 0, altitude: 0, ...site,
      checked: false, available: true,
      controls: types[site.type]?.controls, siteName: site.name, name: types[site.type]?.name || site.name,
    }));
    let active = null;
    const mappedById = new Map(sites.map((site) => [site.id, site]));
    const npcs = sites.filter((site) => isNpc(site.type));
    const runways = sites.filter((site) => site.runway);
    const offlineSites = sites.filter((site) => site.type !== 'car');
    let fleet = null;
    let livePeople = null;
    let openedNpc = null;
    let nearby = null;
    let guideDestination = null;
    let lastGround = null;
    let skiStart = null;
    let skiSafePoint = null;
    let skiGlideAngle = 0;

    const ui = document.createElement('aside');
    ui.className = 'world-actors-panel';
    ui.hidden = true;
    ui.setAttribute('aria-label', 'Взаимодействие рядом');
    const prompt = document.createElement('button');
    prompt.className = 'world-actors-prompt';
    prompt.type = 'button';
    const dialogue = document.createElement('div');
    dialogue.className = 'world-actors-dialogue';
    dialogue.hidden = true;
    ui.append(prompt, dialogue);
    document.querySelector('main').append(ui);

    function clearUi() {
      openedNpc = null;
      nearby = null;
      dialogue.hidden = true;
      prompt.hidden = false;
      ui.hidden = true;
    }

    function clearGround(x, y, radius = 0) {
      if (x < 2 + radius || y < 2 + radius || x > district.width - 2 - radius || y > district.height - 2 - radius) return false;
      const type = active?.type;
      if (blocked(x, y, type)) return false;
      if (!radius) return true;
      return !blocked(x + radius, y, type) && !blocked(x - radius, y, type) && !blocked(x, y + radius, type) && !blocked(x, y - radius, type);
    }

    function prepareSite(site) {
      if (site.checked) return;
      site.checked = true;
      if (types[site.type].water) {
        site.available = isWater(site.x, site.y);
        return;
      }
      const radius = airborne(site.type) ? 3 : types[site.type].radius || 0;
      if (clearGround(site.x, site.y, radius)) return;
      for (const offset of [2, 4, 7, 12, 22, 37]) {
        for (let index = 0; index < 12; index++) {
          const angle = site.angle + index * Math.PI / 6;
          const x = site.x + Math.cos(angle) * offset;
          const y = site.y + Math.sin(angle) * offset;
          if (!clearGround(x, y, radius)) continue;
          site.x = x;
          site.y = y;
          return;
        }
      }
      site.available = false;
    }

    function findNearby(pedestrian) {
      let result = null;
      let best = Infinity;
      for (const site of interactiveSites()) {
        if (distance(site, pedestrian) > 52) continue;
        if (!site.shared) prepareSite(site);
        if (!site.available) continue;
        const span = distance(site, pedestrian);
        const range = airborne(site.type) ? 10 : types[site.type].water ? 8 : 5.5;
        if (span > range || span >= best) continue;
        result = site;
        best = span;
      }
      return result;
    }

    function nearestSite(type, origin) {
      const closest = (candidates) => candidates.filter((site) => site.type === type && site.available && !site.driver && !site.owner)
        .reduce((best, site) => !best || distance(site, origin) < distance(best, origin) ? site : best, null);
      const vehicle = fleet ? closest([...fleet.values()]) : null;
      if (vehicle) return { site: vehicle, available: true };
      const site = closest(fleet ? sites : offlineSites);
      return site ? { site, available: !fleet } : null;
    }

    function markTransport(type, origin) {
      const match = nearestSite(type, origin);
      guideDestination = match?.site || null;
      return match;
    }

    function addButton(text, handler) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.addEventListener('click', handler);
      dialogue.append(button);
    }

    function talkTo(actor) {
      openedNpc = actor;
      prompt.hidden = true;
      dialogue.hidden = false;
      ui.hidden = false;
      const name = document.createElement('strong');
      name.textContent = `${actor.name} · ${actor.siteName}`;
      const line = document.createElement('p');
      line.textContent = actor.type === 'vendor' ? 'Могу отметить ближайшие велосипеды на карте.' : 'Могу отметить ближайший транспорт на карте.';
      dialogue.replaceChildren(name, line);
      const options = actor.type === 'vendor' ? ['bicycle', 'mountainbike'] : Object.keys(types).filter((type) => !isNpc(type));
      for (const type of options) {
        if (!nearestSite(type, actor)) continue;
        addButton(types[type].name, () => {
          const match = markTransport(type, actor);
          if (!match) return;
          const km = (distance(actor, match.site) / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
          const status = match.available ? 'Свободен' : 'Точка появления';
          line.textContent = `${types[type].name} · ${match.site.siteName} · ${km} км. ${status}.`;
          onNotice(`На карте отмечено: ${match.site.siteName}`);
        });
      }
      addButton('Закрыть', () => {
        if (!openedNpc) return;
        openedNpc = null;
        dialogue.hidden = true;
        prompt.hidden = false;
        prompt.focus();
      });
    }

    function activate(site) {
      if (isNpc(site.type)) {
        if (openedNpc === site) clearUi();
        else talkTo(site);
        return true;
      }
      if (site.shared) {
        onClaim?.(site);
        return true;
      }
      mount(site);
      return true;
    }

    function mount(site) {
      active = site;
      lastGround = { x: site.x, y: site.y, angle: site.angle };
      if (site.type === 'skis') {
        skiStart = lastGround;
        skiSafePoint = null;
        skiGlideAngle = site.angle;
      }
      if (guideDestination === site) guideDestination = null;
      clearUi();
      onNotice(`${site.name} · ${site.controls}`);
    }

    function updateProximity(pedestrian, target) {
      if (!pedestrian || active || !canInteract()) {
        if (!ui.hidden) clearUi();
        return;
      }
      const candidate = target ?? findNearby(pedestrian);
      if (!candidate) {
        if (!ui.hidden) clearUi();
        return;
      }
      if (openedNpc && candidate !== openedNpc) clearUi();
      nearby = candidate;
      const text = candidate.service?.kind === 'police' ? (candidate.speed > 5 ? 'Экипаж полиции · машина движется' : 'E · Угнать патрульную машину') :
        candidate.service?.kind === 'shuttle' ?
        `E · Места · ${candidate.service.atStop || 'Дождитесь остановки'}` :
        isNpc(candidate.type) ? `E · Поговорить · ${candidate.name}` : candidate.npcDriver ?
        `E · Перехватить · ${candidate.name}` : `E · Использовать · ${candidate.name}`;
      if (prompt.textContent !== text) prompt.textContent = text;
      ui.hidden = false;
    }

    function interact(pedestrian, site = null) {
      if (active || !canInteract()) return false;
      const candidate = site || findNearby(pedestrian);
      return candidate ? activate(candidate) : false;
    }

    // A mouse or touch action uses the same range check as the keyboard interaction.
    prompt.addEventListener('click', () => {
      if (nearby && !active && canInteract() && isNpc(nearby.type)) activate(nearby);
      else if (nearby && !active && canInteract()) {
        // The game's vehicle button owns the transition from walking to transport.
        document.getElementById('vehicleToggle')?.click();
      }
    });

    function groundMultipliers(vehicle) {
      const conditions = weather?.();
      const { clearance, flotation, axle: chassisAxle } = types[vehicle.type];
      const axle = chassisAxle || (vehicle.type === 'skis' ? 0 : 0.55);
      const x = Math.cos(vehicle.angle) * axle;
      const y = Math.sin(vehicle.angle) * axle;
      const sample = (px, py) => {
        const material = surfaceAt?.(px, py);
        const base = gripAt(vehicle.type, material, conditions);
        if (!flotation && (vehicle.type === 'skis' || !(conditions?.snowDepth > 0.015 || conditions?.snow > 0.015))) return base;
        const depth = snowDepthAt(px, py);
        if (!depth && !flotation) return base;
        const load = window.DrivePhysics.snowResistance(depth, clearance || (chassisAxle ? 0.23 : 0.13), flotation);
        if (!flotation) return [base[0] * (1 - 4.2 * load), base[1] * (1 - 1.8 * load)];
        if (material === 'lakeIce') return vehicle.type === 'snowmobile' ? [0.55, 0.40] : [0.73, 0.58];
        const cover = clamp(depth / 0.13, 0, 1);
        return vehicle.type === 'snowmobile' ? [(0.23 + cover * 0.77) * (1 - 2 * load), (0.50 + cover * 0.46) * (1 - load)] :
          [0.87 * (1 - 2.7 * load), 0.98 * (1 - 1.4 * load)];
      };
      const front = sample(vehicle.x + x, vehicle.y + y);
      if (!axle) return front;
      const rear = sample(vehicle.x - x, vehicle.y - y);
      return [(front[0] + rear[0]) / 2, (front[1] + rear[1]) / 2];
    }

    function gripAt(type, surface, conditions) {
      const name = typeof surface === 'string' ? surface : surface?.name || surface?.paving || surface?.kind;
      const snow = conditions?.snow || conditions?.snowfall || conditions?.snowDepth || name === 'snow';
      const wet = (conditions?.wet || conditions?.wetness || conditions?.rain) > 0.15;
      const paved = /asphalt|pav|concrete|stone/.test(name || '');
      if (name === 'lakeIce') return type === 'skis' ? [1.1, 0.37] : [0.56, 0.30];
      if (type === 'skis') return snow > 0.15 ? [1.25, 0.95] : paved ? [0.29, 0.47] : [0.48, 0.66];
      if ((conditions?.ice || 0) > 0.35) return [0.62, 0.34];
      if (type === 'mountainbike') {
        return paved ? [0.94, wet ? 0.76 : 0.96] : [snow > 0.15 ? 0.65 : 0.91, snow > 0.15 ? 0.67 : 0.92];
      }
      const profile = types[type].paving;
      if (profile) {
        const [roadSpeed, roadGrip, dirtSpeed, dirtGrip] = profile;
        const [speed, grip] = paved ? [roadSpeed, roadGrip] : [dirtSpeed, dirtGrip];
        return [speed * (snow > 0.15 ? 0.65 : 1), grip * (snow > 0.15 ? 0.55 : wet ? 0.78 : 1)];
      }
      return paved ? [1, wet ? 0.78 : 1] : [0.74, snow > 0.15 ? 0.55 : 0.82];
    }

    function gradeRate(vehicle, target, rate, angle = vehicle.angle) {
      const slope = gradeAt?.(vehicle.x, vehicle.y);
      if (!slope) return rate;
      const downhill = -(slope.x * Math.cos(angle) + slope.y * Math.sin(angle));
      const gravity = clamp(downhill * 9.81, -1.18, 1.18) / (district.metersPerUnit || 1);
      return Math.max(rate * 0.25, rate + gravity * Math.sign(target - vehicle.speed));
    }

    function updateSkis(vehicle, dt, { up, down, turn, brake, shift, response }) {
      const [speedFactor, grip] = groundMultipliers(vehicle);
      const { speed, accel, turn: turnRate } = types.skis;
      const push = Number(up) - Number(down);
      const formerSpeed = vehicle.speed;
      const target = brake ? 0 : push > 0 ? speed * speedFactor * (shift ? 1.12 : 1)
        : push < 0 ? -Math.max(0.9, 2 * speedFactor) : 0;
      const changingDirection = push * formerSpeed < 0;
      const rate = brake || changingDirection ? 3.6 * grip : push ? accel : 0.65 + (1 - grip) * 1.5;
      const propulsion = rate * (push || brake ? response : 1);
      vehicle.speed = approach(formerSpeed, target, (brake || changingDirection ? propulsion :
        gradeRate(vehicle, target, propulsion, skiGlideAngle)) * dt);

      // At low speed the skier can step around. At speed the skis carve and the glide trails the turn.
      const steering = clamp(1 - Math.abs(vehicle.speed) * 0.09, 0.45, 1);
      vehicle.angle += turn * turnRate * steering * (0.55 + grip * 0.45) * response * dt;
      const angleError = Math.atan2(Math.sin(vehicle.angle - skiGlideAngle), Math.cos(vehicle.angle - skiGlideAngle));
      if (Math.abs(formerSpeed) < 0.25 || formerSpeed * vehicle.speed <= 0) skiGlideAngle = vehicle.angle;
      else skiGlideAngle += angleError * (1 - Math.exp(-dt * (2.4 + 2.6 * grip) * response));

      const moveX = Math.cos(skiGlideAngle) * vehicle.speed * dt;
      const moveY = Math.sin(skiGlideAngle) * vehicle.speed * dt;
      const x = vehicle.x + moveX;
      const y = vehicle.y + moveY;
      if (clearGround(x, y)) {
        vehicle.x = x;
        vehicle.y = y;
      } else if (Math.abs(moveX) >= Math.abs(moveY) && Math.abs(moveX) > 1e-5 && clearGround(x, vehicle.y)) {
        vehicle.x = x;
        vehicle.speed *= 0.6;
      } else if (Math.abs(moveY) > 1e-5 && clearGround(vehicle.x, y)) {
        vehicle.y = y;
        vehicle.speed *= 0.6;
      } else if (Math.abs(moveX) > 1e-5 && clearGround(x, vehicle.y)) {
        vehicle.x = x;
        vehicle.speed *= 0.6;
      } else {
        vehicle.speed = 0;
      }
      const point = { x: vehicle.x, y: vehicle.y, angle: vehicle.angle };
      if ((!skiSafePoint || distance(point, skiSafePoint) >= 2) && clearGround(point.x, point.y, 1.1)) skiSafePoint = point;
      lastGround = point;
    }

    function recoverSkis() {
      if (active?.type !== 'skis') return false;
      if (Math.abs(active.speed) > 1.1) {
        onNotice('Сначала остановитесь на лыжах.');
        return true;
      }
      const safePoint = [skiSafePoint, skiStart].find((point) => point && clearGround(point.x, point.y));
      if (!safePoint) {
        onNotice('Свободная точка для лыж не найдена. Нажмите R, чтобы вернуться на старт.');
        return true;
      }
      Object.assign(active, safePoint, { speed: 0 });
      skiGlideAngle = active.angle;
      lastGround = { ...safePoint };
      onNotice('Лыжи возвращены на свободный участок.');
      return true;
    }

    function update(dt) {
      if (!active) return;
      const vehicle = active;
      const coasting = vehicle.type === 'van' && vehicle.engineOff;
      const up = !coasting && action('up');
      const down = !coasting && action('down');
      const brake = action('brake') || Boolean(coasting && action('down'));
      const shift = action('nitro');
      const turn = Number(action('right')) - Number(action('left'));
      const arcade = driveAssist() === 'arcade';
      const response = arcade ? 1.65 : 1;
      if (vehicle.type === 'skis') {
        updateSkis(vehicle, dt, { up, down, turn, brake, shift, response });
        return;
      }
      const drive = types[vehicle.type];
      const previousAngle = vehicle.angle;
      if (drive.water) {
        const hull = drive.water;
        const target = brake ? 0 : up ? drive.speed * (shift && hull.boost ? 1.12 : 1) : down ? -hull.reverse : 0;
        vehicle.speed = approach(vehicle.speed, target, (brake ? hull.brake * response : up || down ? drive.accel * response : hull.coast) * dt);
        vehicle.angle += turn * drive.turn * clamp(Math.abs(vehicle.speed) / 3, hull.paddle ? 0.72 : 0.35, 1) *
          (vehicle.speed < 0 ? -1 : 1) * response * dt;
        const cos = Math.cos(vehicle.angle), sin = Math.sin(vehicle.angle);
        const wind = weather?.();
        const drift = (hull.paddle ? 0.14 : hull.length ? 0.035 : 0.065) / (1 + Math.abs(vehicle.speed) * 0.22);
        const dx = (cos * vehicle.speed + (wind?.windX || 0) * drift) * dt;
        const dy = (sin * vehicle.speed + (wind?.windY || 0) * drift) * dt;
        const ends = hull.length ? [-hull.length, 0, hull.length] : [0];
        const clearWater = (x, y) => x >= 2 && y >= 2 && x <= district.width - 2 && y <= district.height - 2 &&
          ends.every((end) => {
            const cx = x + end * cos, cy = y + end * sin;
            const { width } = hull;
            return isWater(cx, cy) && (hull.length
              ? isWater(cx - width * sin, cy + width * cos) && isWater(cx + width * sin, cy - width * cos)
              : isWater(x + width, y) && isWater(x - width, y) && isWater(x, y + width) && isWater(x, y - width));
          });
        if (clearWater(vehicle.x + dx, vehicle.y + dy)) {
          vehicle.x += dx;
          vehicle.y += dy;
        } else {
          if (clearWater(vehicle.x + dx, vehicle.y)) vehicle.x += dx;
          if (clearWater(vehicle.x, vehicle.y + dy)) vehicle.y += dy;
          if (hull.length && !clearWater(vehicle.x, vehicle.y)) vehicle.angle = previousAngle;
          vehicle.speed = approach(vehicle.speed, 0, 11 * dt);
        }
        lastGround = { x: vehicle.x, y: vehicle.y, angle: vehicle.angle };
        return;
      }
      if (vehicle.type === 'plane') {
        const inAir = vehicle.altitude > 0;
        const target = inAir ? (down || brake ? 19 : up ? (shift ? 65 : 53) : 27) :
          (brake ? 0 : down ? (vehicle.speed > 0.2 ? 0 : -1.6) : up ? (shift ? 65 : 53) : 0);
        const speedChange = inAir ? (up && !down && !brake ? 5.8 : 3.1) : up ? 7.5 : down || brake ? 8.6 : 2.6;
        vehicle.speed = approach(vehicle.speed, target, speedChange * response * dt);
        vehicle.angle += turn * (inAir ? 0.72 : clamp(vehicle.speed / 3, -0.65, 1.4)) * response * dt;
        if (up && !down && !brake && vehicle.speed >= 24) vehicle.altitude = Math.min(180, vehicle.altitude + (shift ? 17 : 12) * dt);
        else if (inAir) vehicle.altitude = Math.max(0, vehicle.altitude - (down || brake ? 5.8 : 0.75) * dt);
      } else if (vehicle.type === 'helicopter') {
        const target = !brake && vehicle.altitude > 0.35 ? up ? 30 : down ? -9 : 0 :
          !brake && down && vehicle.altitude === 0 ? -1.2 : 0;
        vehicle.speed = approach(vehicle.speed, target, (brake ? 15 : 11) * response * dt);
        vehicle.angle += turn * 1.6 * response * dt;
        vehicle.altitude = clamp(vehicle.altitude + (Number(shift) * 12 - Number(brake) * 9) * response * dt, 0, 180);
      } else {
        const [speedFactor, grip] = groundMultipliers(vehicle);
        const boost = shift && !drive.paving ? 1.12 : 1;
        const gear = drive.gearCount && manualGear();
        const box = Number.isInteger(gear) ? window.DrivePhysics.transmission({ gearCount: drive.gearCount, topSpeedKph: drive.speed * 3.6 }, gear, vehicle.speed) : null;
        const direction = Math.sign(box?.gear || 0);
        const target = brake || (up && down) ? 0 : box ? (down || !up ? 0 : direction * Math.min(box.limit, (direction < 0 ? drive.reverse : drive.speed) * speedFactor)) :
          down ? -(drive.reverse || 0) * speedFactor : up ? drive.speed * speedFactor * boost : 0;
        const stopping = brake || (box ? down : down && (!drive.reverse || vehicle.speed > 0) || up && vehicle.speed < 0);
        const accelerating = up && (!box || direction && vehicle.speed * direction >= -0.2) || !box && down;
        const rate = stopping ? (drive.braking || 7) * (arcade ? Math.max(0.7, grip) : grip) * response :
          accelerating ? drive.accel * (box?.drive ?? 1) * response * clamp(speedFactor * 1.5, 0.34, 1) : 1.5;
        vehicle.speed = approach(vehicle.speed, target, (stopping ? rate : gradeRate(vehicle, target, rate)) * dt);
        const steering = drive.paving ? clamp(Math.abs(vehicle.speed) / 1.4, 0, 1) / (1 + vehicle.speed ** 2 / 370) :
          clamp(Math.abs(vehicle.speed) / 1.4, 0, 1);
        vehicle.angle += turn * drive.turn * (arcade ? Math.max(0.85, grip) : grip) * steering * Math.sign(vehicle.speed) * response * dt;
        vehicle.gear = box?.gear ?? null;
      }
      const wind = vehicle.altitude > 1 ? weather?.() : null;
      const driftX = (wind?.windX || 0) * 0.28;
      const driftY = (wind?.windY || 0) * 0.28;
      const x = clamp(vehicle.x + (Math.cos(vehicle.angle) * vehicle.speed + driftX) * dt, 4, district.width - 4);
      const y = clamp(vehicle.y + (Math.sin(vehicle.angle) * vehicle.speed + driftY) * dt, 4, district.height - 4);
      const radius = airborne(vehicle.type) ? 3 : drive.radius || 0;
      const extentX = Math.cos(vehicle.angle) * (drive.axle || 0);
      const extentY = Math.sin(vehicle.angle) * (drive.axle || 0);
      if ((!district.locations || district.locations.locate(x, y)) && (vehicle.altitude > 1 || (clearGround(x, y, radius) && (!drive.axle ||
          (clearGround(x + extentX, y + extentY, radius) && clearGround(x - extentX, y - extentY, radius)))))) {
        vehicle.x = x;
        vehicle.y = y;
      } else {
        vehicle.speed = 0;
        if (drive.axle) vehicle.angle = previousAngle;
        // Keep the aircraft aloft if the ground below it is occupied.
        if (airborne(vehicle.type) && !clearGround(vehicle.x, vehicle.y, radius)) vehicle.altitude = 1.05;
      }
      if (vehicle.altitude === 0) lastGround = { x: vehicle.x, y: vehicle.y, angle: vehicle.angle };
    }

    function exit(pedestrian, requestRelease) {
      if (!active) return false;
      if (active.altitude > 0.15) {
        onNotice('Сначала приземлитесь.');
        return false;
      }
      if (Math.abs(active.speed) > 1.1) {
        onNotice('Сначала остановитесь.');
        return false;
      }
      const watercraft = Boolean(types[active.type].water);
      const exits = [];
      if (watercraft && Math.hypot(active.shoreX - active.x, active.shoreY - active.y) <= 8) {
        exits.push({ x: active.shoreX, y: active.shoreY });
      }
      const offsets = watercraft ? Array.from({ length: 16 }, (_, index) => index * Math.PI / 8) : [Math.PI / 2, -Math.PI / 2, Math.PI];
      for (const step of watercraft ? [2, 4, 6, 7.5] : [airborne(active.type) ? 5.5 : 2.2]) {
        for (const offset of offsets) {
          exits.push({ x: active.x + Math.cos(active.angle + offset) * step,
            y: active.y + Math.sin(active.angle + offset) * step });
        }
      }
      for (const { x, y } of exits) {
        if (!clearGround(x, y, watercraft ? 0.35 : 0)) continue;
        const dismount = () => {
          Object.assign(pedestrian, { x, y, angle: active.angle });
          active.speed = 0;
          active = null;
          onNotice('Вы снова пешком.');
        };
        if (requestRelease) requestRelease(dismount);
        else dismount();
        return true;
      }
      onNotice(watercraft ? 'Подойдите к берегу и остановитесь перед высадкой.' : 'Рядом нет свободного места для выхода.');
      return false;
    }

    function travel() {
      if (active) {
        if (lastGround) Object.assign(active, lastGround);
        active.speed = 0;
        active.altitude = 0;
        active = null;
      }
      clearUi();
    }

    function interactiveSites() {
      if (!fleet) return offlineSites;
      return [...(livePeople || npcs), ...[...fleet.values()].filter((vehicle) => !vehicle.driver || vehicle.npcDriver)];
    }

    function setPeople(people) {
      livePeople = people.filter((person) => person.health > 0 && person.phase !== 'guard' && person.phase !== 'fleeing' && isNpc(person.siteType))
        .map((person) => ({ ...person, type: person.siteType, shared: true, available: true, siteName: person.name }));
      if (openedNpc && !livePeople.some(({ id }) => id === openedNpc.id)) clearUi();
    }

    function setFleet(vehicles) {
      if (!Array.isArray(vehicles)) return;
      const previous = fleet;
      fleet = new Map(vehicles.filter(({ type, owner, ownerOnline }) => types[type] && !isNpc(type) &&
        (!owner || ownerOnline === false)).map((v) => [v.id, {
        ...v, shared: true, available: true, speed: v.speed || 0, altitude: v.altitude || 0,
        name: v.service?.kind === 'shuttle' ? 'Игровой шаттл' : types[v.type].name,
        drawPose: previous?.get(v.id)?.drawPose || { x: v.x, y: v.y, angle: v.angle },
        siteName: v.siteName || mappedById.get(v.siteId)?.siteName, controls: types[v.type].controls,
      }]));
      if (guideDestination?.shared) {
        const current = fleet.get(guideDestination.id);
        guideDestination = current && !current.driver ? current : mappedById.get(guideDestination.siteId) || null;
      }
      if (guideDestination && !guideDestination.shared) {
        const stocked = [...fleet.values()].find((vehicle) => vehicle.siteId === guideDestination.id && !vehicle.driver);
        if (stocked) guideDestination = stocked;
      }
    }

    function mountShared(id) {
      const vehicle = fleet?.get(id);
      if (vehicle) mount({ ...vehicle });
      return Boolean(vehicle);
    }

    function drawRunway(ctx, site, view) {
      if (!site.runway) return;
      const [[x1, y1], [x2, y2]] = site.runway;
      if (Math.min(x1, x2) > view.right + 25 || Math.max(x1, x2) < view.left - 25 ||
        Math.min(y1, y2) > view.bottom + 25 || Math.max(y1, y2) < view.top - 25) return;
      ctx.save();
      line(ctx, x1, y1, x2, y2, site.paved ? 14 : 9, site.paved ? '#4d5456d9' : '#5665509c');
      ctx.setLineDash([6, 10]);
      line(ctx, x1, y1, x2, y2, 0.25, '#e9eed193');
      ctx.restore();
    }

    function draw(ctx, view, dt = 0, inSight = () => true, atHeight, collect) {
      if(!collect) for (const site of runways) drawRunway(ctx, site, view);
      for (const site of interactiveSites()) {
        if (active?.id === site.id || !within(site, view, 45)) continue;
        if (!site.shared) prepareSite(site);
        if (!site.available || !within(site, view, 8)) continue;
        let item = site;
        if (site.npcDriver) {
          const draw = site.drawPose;
          const blend = 1 - Math.exp(-dt * 19);
          draw.x += (site.x - draw.x) * blend;
          draw.y += (site.y - draw.y) * blend;
          const delta = site.angle - draw.angle;
          draw.angle += Math.atan2(Math.sin(delta), Math.cos(delta)) * blend;
          item = { ...site, ...draw };
        }
        if ((isNpc(site.type) || site.npcDriver) && !inSight(item)) continue;
        if(collect){
          if(!isNpc(site.type)||!site.shared)collect(item,isNpc(site.type));
          continue;
        }
        if (isNpc(site.type)) {
          if (!site.shared) {
            if (drawGuide) drawGuide(item,types[site.type].color);
            else drawNpc(ctx,item);
          }
        }
        else if (site.type === 'car') drawSharedCar?.(item);
        else {
          if (site.npcDriver && site.type === 'van') vanLights?.(item);
          drawTransport(ctx, item, Boolean(site.npcDriver), atHeight, gradeAt);
        }
        if (nearby?.id===site.id || !site.traffic && !site.npcDriver) drawSiteLabel(ctx, item);
      }
      if (!collect && active && within(active, view, 18)) {
        if (active.type === 'van') vanLights?.(active);
        drawTransport(ctx, active, true, atHeight, gradeAt);
      }
    }

    function drawMap(ctx, transform, size, full) {
      const { left, top, scale } = transform;
      const bins = new Set();
      const drawn = new Set();
      const stocked = new Set(fleet && [...fleet.values()].map((vehicle) => vehicle.siteId));
      const potential = full && fleet ? sites.filter((site) => !isNpc(site.type) && !stocked.has(site.id)) : [];
      ctx.save();
      for (const site of [guideDestination, ...interactiveSites(), ...potential]) {
        if (!site || drawn.has(site) || !site.available || site.id === active?.id || site.driver) continue;
        const x = left + site.x * scale;
        const y = top + site.y * scale;
        if (x < -8 || y < -8 || x > size.width + 8 || y > size.height + 8) continue;
        const pointed = site === guideDestination;
        if (full && scale < 0.012 && !airborne(site.type) && !pointed) continue;
        const bin = `${Math.floor(x / 23)}:${Math.floor(y / 23)}`;
        if (!pointed && bins.has(bin)) continue;
        bins.add(bin);
        drawn.add(site);
        ctx.globalAlpha = fleet && !site.shared && !isNpc(site.type) && !pointed ? 0.45 : 1;
        oval(ctx, x, y, pointed ? 9 : 7, pointed ? 9 : 7, pointed ? '#fff0c0' : '#142c35');
        oval(ctx, x, y, pointed ? 7 : 5.7, pointed ? 7 : 5.7, types[site.type].color);
        ctx.fillStyle = '#15272b';
        ctx.font = '800 8px system-ui, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.fillText(types[site.type].icon, x, y + 0.2);
      }
      ctx.restore();
    }

    return {
      get active() { return active; }, findNearby, interact, exit, update, updateProximity, travel, recoverSkis, markTransport,
      get markedTransport() {
        return guideDestination ? { site: guideDestination, available: !fleet || Boolean(guideDestination.shared) } : null;
      },
      draw, drawMap, setFleet, setPeople, mountShared,
      drawRemote,
    };
  }

  function drawRemote(ctx, state, atHeight, gradeAt) {
    drawTransport(ctx, { ...state, type: state.transport }, true, atHeight, gradeAt);
  }

  window.WorldActors = Object.freeze({ create, types, drawRemote });
})();
