(() => {
  'use strict';

  const state = { room: null, invites: [], players: [], clientId: '', command: null, available: false };
  const draft = { mode: 'checkpoints', points: [], invited: new Set() };
  let hooks;
  let launch;
  let dialog;
  let content;
  let notice;
  let hud;
  let mapNotice;
  let mapControls;
  let mapMessage;
  let movePoint;
  let movePointCount = -1;
  let picking = false;
  let feedback = '';
  let sequence = 0;
  let previousView = '';

  const modes = { checkpoints: 'Через контрольные точки', free: 'Свободный маршрут' };
  const playerName = (id) => state.players.find((p) => p.id === id)?.name || `Игрок ${id.slice(0, 4).toUpperCase()}`;
  const myEntry = () => state.room?.players.find((player) => player.id === state.clientId);
  const waitingForStart = () => state.room?.stage === 'countdown' && !myEntry()?.rank;
  const teleportLocked = () => Boolean((waitingForStart() || state.room?.stage === 'running') && !myEntry()?.rank);

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(label, click, primary = false) {
    const result = element('button', label, primary ? 'action-button' : 'race-action');
    result.type = 'button';
    result.addEventListener('click', click);
    return result;
  }

  function queue(action, params) {
    if (state.command) return;
    feedback = '';
    state.command = { id: `${Date.now().toString(36)}-${(++sequence).toString(36)}`, action, ...params };
    render(true);
  }

  function setPicking(active) {
    picking = active;
    document.getElementById('mapPanel')?.classList.toggle('is-race-picking', active);
    updateMap();
    hooks.redraw?.();
  }

  function editRoute() {
    dialog.close();
    setPicking(true);
    hooks.openMap?.();
  }

  function showDialog() {
    if (dialog.open) return;
    hooks.clearInput?.();
    render(true);
    dialog.showModal();
  }

  function endPicking() {
    setPicking(false);
    hooks.closeMap?.();
    showDialog();
  }

  function pickPoint(point) {
    if (!picking) return false;
    const maximum = draft.mode === 'free' ? 2 : 8;
    const last = draft.points.at(-1);
    if (!point) mapMessage = 'Выберите место рядом с дорогой.';
    else if (movePoint.value !== '') {
      const index = Number(movePoint.value);
      const neighbors = [draft.points[index - 1], draft.points[index + 1]].filter(Boolean);
      if (neighbors.some((other) => Math.hypot(other.x - point.x, other.y - point.y) < 55)) {
        mapMessage = 'Оставьте не меньше 55 м до соседних точек.';
      } else {
        draft.points[index] = { x: point.x, y: point.y };
        movePoint.value = '';
        mapMessage = '';
      }
    }
    else if (draft.points.length >= maximum) mapMessage = 'Все точки отмечены. Выберите точку для переноса.';
    else if (last && Math.hypot(last.x - point.x, last.y - point.y) < 55) mapMessage = 'Между соседними точками должно быть не меньше 55 м.';
    else {
      draft.points.push({ x: point.x, y: point.y });
      mapMessage = '';
    }
    updateMap();
    return true;
  }

  function updateMap() {
    if (!mapNotice) return;
    const locked = teleportLocked();
    document.getElementById('mapPanel')?.classList.toggle('is-race-locked', locked);
    mapNotice.hidden = !picking && !locked;
    mapControls.hidden = !picking;
    if (picking) {
      if (movePointCount !== draft.points.length) {
        const selected = movePoint.value;
        const options = [element('option', 'Добавить точку')];
        options[0].value = '';
        for (let index = 0; index < draft.points.length; index++) {
          const option = element('option', `Перенести точку ${index + 1}`);
          option.value = String(index);
          options.push(option);
        }
        movePoint.replaceChildren(...options);
        movePoint.value = Number(selected) < draft.points.length ? selected : '';
        movePointCount = draft.points.length;
      }
      const description = draft.mode === 'free'
        ? 'Отметьте на дороге старт и финиш.'
        : 'Первая точка — старт, последняя — финиш. Между ними может быть до шести контрольных точек.';
      mapNotice.textContent = mapMessage || `${description} Точек на карте: ${draft.points.length}.`;
    } else if (locked) {
      mapNotice.textContent = 'Быстрый переезд снова доступен после финиша или выхода из гонки.';
    }
  }

  function actionRow(...buttons) {
    const row = element('div', '', 'race-actions');
    row.append(...buttons);
    return row;
  }

  function modeLabel(mode) {
    return modes[mode] || modes.checkpoints;
  }

  function renderSetup() {
    const section = element('div', '', 'race-section');
    section.append(element('h3', 'Новая гонка'));
    const label = element('label', 'Формат гонки', 'race-field');
    const select = element('select');
    for (const [value, text] of Object.entries(modes)) {
      const option = element('option', text);
      option.value = value;
      option.selected = value === draft.mode;
      select.append(option);
    }
    select.addEventListener('change', () => {
      draft.mode = select.value;
      if (draft.mode === 'free' && draft.points.length > 2) draft.points = [draft.points[0], draft.points.at(-1)];
      render(true);
    });
    label.append(select);
    section.append(label);
    const minimum = draft.mode === 'free' ? 2 : 3;
    const routeReady = draft.points.length >= minimum;
    const routeButton = button(draft.points.length ? 'Изменить точки' : 'Выбрать точки на карте', editRoute);
    section.append(actionRow(routeButton));
    if (draft.mode === 'checkpoints' && draft.points.length >= 2) {
      section.append(actionRow(button('Расставить контрольные точки', () => queue('suggest', { points: [draft.points[0], draft.points.at(-1)] }))));
    }
    if (draft.points.length) section.append(element('p', `Точек на карте: ${draft.points.length}`, 'race-muted'));
    const players = state.players.filter((player) => player.id !== state.clientId);
    if (!players.length) {
      section.append(element('p', 'Приглашения доступны, когда в игру зайдёт хотя бы один соперник.', 'race-muted'));
    } else {
      const list = element('fieldset', '', 'race-roster');
      list.append(element('legend', 'Пригласить игроков'));
      for (const player of players) {
        const row = element('label', '', 'race-invite');
        const input = element('input');
        input.type = 'checkbox';
        input.checked = draft.invited.has(player.id);
        input.addEventListener('change', () => {
          if (input.checked) draft.invited.add(player.id);
          else draft.invited.delete(player.id);
          send.disabled = !routeReady || selectedPlayers().length === 0 || selectedPlayers().length > 15 || Boolean(state.command);
        });
        const marker = element('span', '', 'race-player-color');
        if (/^#[0-9a-f]{6}$/i.test(player.color)) marker.style.backgroundColor = player.color;
        row.append(input, marker, document.createTextNode(playerName(player.id)));
        list.append(row);
      }
      section.append(list);
    }
    const selectedPlayers = () => players.filter((player) => draft.invited.has(player.id)).map((player) => player.id);
    const send = button('Позвать на гонку', () => queue('create', {
      mode: draft.mode, points: draft.points, invitees: selectedPlayers(),
    }), true);
    send.disabled = !routeReady || selectedPlayers().length === 0 || selectedPlayers().length > 15;
    section.append(actionRow(send));
    return section;
  }

  function renderInvites() {
    const section = element('div', '', 'race-section');
    section.append(element('h3', 'Приглашения'));
    for (const invite of state.invites) {
      section.append(element('p', `${playerName(invite.host)} приглашает. ${modeLabel(invite.mode)}.`));
      section.append(actionRow(
        button('Принять', () => queue('accept', { raceId: invite.id }), true),
        button('Отклонить', () => queue('decline', { raceId: invite.id })),
      ));
    }
    return section;
  }

  function elapsed(ms) {
    const tenths = Math.max(0, Math.floor(ms / 100));
    return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
  }

  function participantStatus(room, participant) {
    if (participant.rank) return `${participant.rank} место · ${elapsed(participant.time)}`;
    if (participant.left) return 'Вышел';
    if (room.stage === 'finished') return 'Без финиша';
    if (room.stage === 'lobby') return participant.ready ? 'На старте' : 'Едет к старту';
    return `${Math.max(0, participant.next - 1)} из ${room.points.length - 1}`;
  }

  function renderRoom(room) {
    const section = element('div', '', 'race-section');
    const own = myEntry();
    const participants = room.players.filter((player) => !player.left);
    const organizer = room.host === state.clientId;
    const ready = participants.length >= 2 && participants.every((player) => player.ready);
    const title = { lobby: 'Сбор на старте', countdown: 'Отсчёт', running: own?.rank ? 'Результаты заезда' : 'Гонка идёт', finished: 'Результаты заезда' };
    section.append(element('h3', title[room.stage]), element('p', modeLabel(room.mode), 'race-muted'));
    if (room.stage === 'lobby') {
      section.append(element('p', 'Старт отмечен на карте. Подъедьте к нему на машине. После отсчёта начнётся гонка.'));
      if (room.pending) section.append(element('p', `Приглашений без ответа: ${room.pending}`, 'race-muted'));
    }
    const list = element('ul', '', 'race-results');
    const sorted = [...room.players].sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
    for (const participant of sorted) {
      const row = element('li');
      const name = participant.id === state.clientId ? 'Вы' : playerName(participant.id);
      row.append(element('span', name), element('span', participantStatus(room, participant), 'race-muted'));
      list.append(row);
    }
    section.append(list);
    const buttons = [];
    if (room.stage === 'lobby' && organizer) {
      const start = button('Начать гонку', () => queue('start', { raceId: room.id }), true);
      start.disabled = !ready;
      buttons.push(start);
    }
    if (room.stage === 'finished' && organizer && participants.length > 1)
      buttons.push(button('Реванш на этой трассе', () => queue('rematch', {raceId:room.id}), true));
    const openMap = button('Открыть карту', () => { dialog.close(); hooks.openMap?.(); });
    buttons.push(openMap, button(room.stage === 'lobby' && organizer ? 'Отменить гонку' : 'Выйти из гонки', () => queue('leave', { raceId: room.id })));
    section.append(actionRow(...buttons));
    return section;
  }

  function getMarker() {
    const room = state.room;
    const own = myEntry();
    if (!room || own?.rank || room.stage === 'finished') return null;
    const next = room.stage === 'running' ? own?.next || 0 : 0;
    const point = room.points[next];
    if (!point) return null;
    return { ...point, label: next === 0 ? 'Старт' : next === room.points.length - 1 ? 'Финиш' : `КТ ${next}` };
  }

  function updateHud() {
    if (!hud) return;
    const room = state.room;
    const own = myEntry();
    let text = '';
    if (room?.stage === 'countdown') text = `Старт через ${Math.max(1, Math.ceil(room.startsIn / 1000))}`;
    else if (own?.rank) text = `Финиш · ${own.rank} место · ${elapsed(own.time)}`;
    else if (room?.stage === 'finished') text = 'Гонка завершена';
    else if (room?.stage === 'running') {
      const marker = getMarker();
      const actor = state.players.find((player) => player.id === state.clientId);
      let distanceLabel = '';
      if (actor && marker) {
        const meters = Math.hypot(marker.x - actor.x, marker.y - actor.y);
        distanceLabel = meters >= 1000 ? ` · ${(meters / 1000).toFixed(1)} км` : ` · ${Math.round(meters / 10) * 10} м`;
      }
      text = room.offCourse ? 'Вернитесь к последнему месту на маршруте' : `Гонка · ${marker?.label || 'Финиш'}${distanceLabel}`;
    }
    else if (room) text = own?.ready ? 'Гонка · вы на старте' : 'Гонка · подъедьте к старту';
    else if (state.invites.length) text = 'Приглашение на гонку';
    hud.hidden = !text;
    if (hud.textContent !== text) hud.textContent = text;
    if (launch) launch.classList.toggle('race-has-invite', Boolean(state.invites.length));
  }

  function render(force = false) {
    if (!content) return;
    updateHud();
    updateMap();
    if (notice.textContent !== feedback) notice.textContent = feedback;
    const roomView = state.room && { ...state.room, startsIn: undefined };
    const view = JSON.stringify([state.available, roomView, state.invites,
      state.players.map(({ id, color, name }) => [id, color, name]), state.command?.id]);
    if (!force && view === previousView) return;
    previousView = view;
    if (!state.available) {
      content.replaceChildren(element('p', 'Гонки доступны через игровой сервер с включённым мультиплеером.', 'race-muted'));
    } else if (state.room) {
      content.replaceChildren(renderRoom(state.room));
    } else {
      content.replaceChildren(...(state.invites.length ? [renderInvites()] : []), renderSetup());
    }
    if (state.command) {
      for (const control of content.querySelectorAll('button, input, select')) control.disabled = true;
    }
  }

  function sync(payload, players, clientId) {
    state.available = Boolean(payload);
    state.clientId = clientId || '';
    state.players = Array.isArray(players) ? players : [];
    state.room = payload?.room || null;
    state.invites = payload?.invites || [];
    if (state.command && payload?.ack?.id === state.command.id) {
      feedback = payload.ack.error || '';
      if (!feedback && state.command.action === 'suggest' && Array.isArray(payload.ack.points)) draft.points = payload.ack.points;
      if (!feedback && state.command.action === 'create') {
        draft.points = [];
        draft.invited.clear();
      }
      if (!feedback && state.command.action === 'start') dialog?.close();
      state.command = null;
    }
    if (picking && state.room) setPicking(false);
    render();
  }

  function drawMap(ctx, { left, top, scale }, full) {
    const points = picking ? draft.points : state.room?.points;
    if (!points?.length) return;
    const marker = getMarker();
    ctx.save();
    if (points.length > 1 && (picking ? draft.mode : state.room.mode) === 'checkpoints') {
      ctx.beginPath();
      for (const point of points) ctx.lineTo(left + point.x * scale, top + point.y * scale);
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = '#8ce3eea8';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const [index, point] of points.entries()) {
      const x = left + point.x * scale;
      const y = top + point.y * scale;
      const selected = marker && point.x === marker.x && point.y === marker.y;
      const finish = index > 0 && index === points.length - 1;
      ctx.beginPath();
      ctx.arc(x, y, full ? 6 : 4.5, 0, 2 * Math.PI);
      ctx.fillStyle = selected ? '#f7d285' : '#8ce3ee';
      ctx.strokeStyle = '#19282a';
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
      if (full) {
        ctx.font = 'bold 11px system-ui, sans-serif';
        ctx.strokeStyle = '#142429';
        ctx.lineWidth = 3;
        const label = index === 0 ? 'Старт' : finish ? 'Финиш' : `КТ ${index}`;
        ctx.strokeText(label, x + 8, y + 4);
        ctx.fillStyle = '#e7faff';
        ctx.fillText(label, x + 8, y + 4);
      }
    }
    if (marker && !full) drawMapDirection(ctx, left + marker.x * scale, top + marker.y * scale);
    ctx.restore();
  }

  function drawMapDirection(ctx, x, y) {
    const pixelRatio = ctx.getTransform().a;
    const centerX = ctx.canvas.width / pixelRatio / 2;
    const centerY = ctx.canvas.height / pixelRatio / 2;
    const dx = x - centerX;
    const dy = y - centerY;
    const fit = Math.min(
      (centerX - 11) / Math.abs(dx),
      (centerY - 11) / Math.abs(dy),
    );
    if (!Number.isFinite(fit) || fit <= 0 || fit >= 1) return;
    ctx.translate(centerX + dx * fit, centerY + dy * fit);
    ctx.rotate(Math.atan2(dy, dx));
    ctx.beginPath();
    ctx.moveTo(7, 0);
    ctx.lineTo(-4, -4);
    ctx.lineTo(-4, 4);
    ctx.closePath();
    ctx.fillStyle = '#f7d285';
    ctx.strokeStyle = '#19282a';
    ctx.lineWidth = 1.3;
    ctx.fill();
    ctx.stroke();
  }

  function drawWorld(ctx, bounds) {
    const marker = getMarker();
    const radius = marker?.label === 'Старт' ? 35 : 18;
    if (!marker || marker.x + radius < bounds.left || marker.x - radius > bounds.right ||
        marker.y + radius < bounds.top || marker.y - radius > bounds.bottom) return;
    ctx.save();
    ctx.beginPath();
    ctx.arc(marker.x, marker.y, radius, 0, 2 * Math.PI);
    ctx.fillStyle = '#8ce3ee25';
    ctx.strokeStyle = '#8ce3eedd';
    ctx.lineWidth = 0.5;
    ctx.setLineDash([1.4, 1.1]);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    window.SurveyCamera.upright(ctx,marker.x,marker.y);
    ctx.font = 'bold 2.4px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.strokeStyle = '#142429';
    ctx.lineWidth = 0.4;
    ctx.strokeText(marker.label, marker.x, marker.y - 2);
    ctx.fillStyle = '#e7faff';
    ctx.fillText(marker.label, marker.x, marker.y - 2);
    ctx.restore();
  }

  function init(options) {
    if (dialog) return;
    launch = document.getElementById('raceButton');
    if (!launch) return;
    hooks = options;
    dialog = element('dialog', '', 'race-dialog panel');
    dialog.id = 'racePanel';
    dialog.setAttribute('aria-labelledby', 'raceTitle');
    launch.setAttribute('aria-controls', dialog.id);
    launch.setAttribute('aria-haspopup', 'dialog');
    const title = element('h2', 'Гонки');
    title.id = 'raceTitle';
    const close = button('×', () => dialog.close());
    close.setAttribute('aria-label', 'Закрыть гонки');
    const header = element('header', '', 'race-header');
    header.append(title, close);
    content = element('div', '', 'race-content');
    notice = element('p', '', 'race-feedback');
    notice.setAttribute('role', 'status');
    dialog.append(header, content, notice);
    dialog.addEventListener('close', () => hooks.focusGame?.());
    hud = button('', showDialog);
    hud.className = 'race-hud panel';
    hud.hidden = true;
    document.querySelector('.game')?.append(dialog);
    document.querySelector('.navigation')?.append(hud);
    const mapPanel = document.getElementById('mapPanel');
    mapPanel?.addEventListener('close', () => {
      if (!mapPanel.open && picking) setPicking(false);
    });
    const mapActions = mapPanel?.querySelector('.map-actions');
    if (mapActions) {
      mapNotice = element('p', '', 'race-map-notice');
      mapNotice.hidden = true;
      movePoint = element('select');
      movePoint.setAttribute('aria-label', 'Редактирование контрольной точки');
      mapControls = actionRow(
        movePoint,
        button('Убрать последнюю точку', () => { draft.points.pop(); mapMessage = ''; updateMap(); hooks.redraw?.(); }),
        button('Готово', endPicking, true),
      );
      mapControls.classList.add('race-map-controls');
      mapControls.hidden = true;
      mapActions.prepend(mapNotice, mapControls);
    }
    launch.addEventListener('click', showDialog);
  }

  window.MariElRaces = {
    init, sync, teleportLocked, waitingForStart, pickPoint, drawMap, drawWorld, playerName,
    isPicking: () => picking,
    isDialogOpen: () => Boolean(dialog?.open),
    challenge({peer,points}){
      if(state.room || state.command) return showDialog();
      queue('create',{mode:'free',points,invitees:[peer]});
      showDialog();
    },
    pendingCommand: () => state.command || undefined,
  };
})();
