(() => {
  'use strict';

  const labels = { solo: 'Каждый сам за себя', duo: 'Пары', squad: 'Отряды' };
  const errors = { busy: 'Выйдите из другого режима, общего транспорта или гонки.',
    missing: 'Лобби с таким кодом не найдено.', full: 'В лобби уже нет свободных мест.',
    invalid: 'Проверьте код и формат матча.', started: 'Матч уже начался.',
    'not-ready': 'Для старта нужны хотя бы два игрока. Все должны быть готовы.', arena: 'Пока нет подходящей арены.',
    'practice-busy': 'Тренировка доступна без других участников.' };

  function ring(ctx, circle) {
    if (!circle || ![circle.x, circle.y, circle.radius].every(Number.isFinite) || circle.radius <= 0) return false;
    ctx.moveTo(circle.x + circle.radius, circle.y);
    ctx.arc(circle.x, circle.y, circle.radius, 0, Math.PI * 2);
    return true;
  }

  function paintZones(ctx, battle, bounds, scale) {
    if (!battle?.current || !(scale > 0)) return;
    const { left, top, right, bottom } = bounds;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    if (ring(ctx, battle.current)) {
      ctx.fillStyle = '#be514a2f';
      ctx.fill('evenodd');
      ctx.beginPath();
      ring(ctx, battle.current);
      ctx.strokeStyle = '#ffb286';
      ctx.lineWidth = 2 / scale;
      ctx.stroke();
    }
    ctx.beginPath();
    if (ring(ctx, battle.next)) {
      ctx.strokeStyle = '#9ce9ff';
      ctx.lineWidth = 1.6 / scale;
      ctx.setLineDash([5 / scale, 4 / scale]);
      ctx.stroke();
    }
    ctx.restore();
  }

  function create({ get, request, playerId, playerName, admit, show, play, pickSpawn }) {
    const panel = get('battlePanel');
    const button = get('battleButton');
    const format = get('battleFormat');
    const spawnButton = get('battleSpawnPick');
    const zoneButton = get('battleZonePick');
    const clearZone = get('battleZoneClear');
    const code = get('battleCode');
    const roster = get('battleRoster');
    const ready = get('battleReady');
    const start = get('battleStart');
    const practice = get('battlePractice');
    const leave = get('battleLeave');
    const status = get('battleStatus');
    const fields={weather:get('battleWeather'),time:get('battleTime'),season:get('battleSeason')};
    const climate=get('battleClimate'), apply=get('battleApplyClimate');
    const readClimate=()=>Object.fromEntries(Object.entries(fields).map(([k,el])=>[k,el.value||'live']));
    let seenClimate='';
    function refreshClimate(inLobby,leader){
      climate.hidden=Boolean(view && !inLobby);
      if(climate.hidden)return false;
      const current=view?.climate;
      const stamp=current ? [view.code,view.host,current.weather,current.time,current.season].join('/') : '';
      for(const [key,field] of Object.entries(fields)){
        if(current && stamp!==seenClimate) field.value=current[key];
        field.disabled=!!view && !leader;
      }
      seenClimate=stamp;
      const dirty=leader && current && Object.entries(fields).some(([k,el])=>el.value!==current[k]);
      apply.hidden=!dirty;
      const labels=Object.values(fields).map(el=>el.selectedOptions?.[0]?.textContent).filter(Boolean);
      const summary=climate.querySelector('summary');
      if(summary) {
        const title='Условия · '+labels.join(' / ');
        if(summary.textContent!==title)summary.textContent=title;
      }
      const help=get('battleClimateHelp');
      const text=!view?'Для нового матча и тренировки. При подключении действуют условия комнаты.':
        leader?'Изменение условий сбросит готовность всех игроков.':'Условия выбирает ведущий.';
      if(help.textContent!==text)help.textContent=text;
      return !!dirty;
    }
    for(const field of Object.values(fields))field.addEventListener('change',()=>refresh());
    apply.addEventListener('click',()=>send('battle-climate'));
    let view = null, error = '', signature = '', outside = false, stage, eliminated = false;

    function setOpen(open) {
      if (open) show();
      panel.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      if (open) refresh();
    }

    function summary() {
      if (!view) return '';
      if (view.phase === 'finished') {
        if (view.practice) return view.winner ? 'Тренировка пройдена!' : 'Тренировка завершена · вы погибли';
        if (view.winner == null) return 'Матч завершён · ничья';
        if (view.winner.team === view.yourTeam) return 'Победа!';
        return view.teamSize > 1 ? `Матч завершён · победила команда ${view.winner.team}` :
          `Матч завершён · победитель ${view.participants.find(p => p.id === view.winner.ids[0])?.name || playerName(view.winner.ids[0])}`;
      }
      if (view.phase === 'lobby') return `${view.participants.length} из ${view.limit} мест · минимум 2 игрока`;
      const seconds = Math.max(0, Math.ceil(view.remainingMs / 1000));
      const phase = view.stage === 'final' ? 'Последняя зона' : view.stage === 'shrinking' ? `Зона сужается · ${seconds} с` : `До сужения · ${seconds} с`;
      if (view.practice) return `${outside ? 'Вне зоны · ' : ''}Продержитесь ${Math.ceil(view.practiceRemainingMs / 1000)} с · ${phase}`;
      const alive = view.participants.filter(({ alive }) => alive).length;
      return `${eliminated ? 'Наблюдение · ' : ''}${outside ? 'Вне зоны · ' : ''}В живых: ${alive} · ${phase}`;
    }

    function refresh() {
      if (panel.hidden) return;
      const inLobby = view?.phase === 'lobby';
      const players = inLobby && view.participants || [];
      const self = players.find(({ id }) => id === playerId());
      const count = view?.marks?.length || 0;
      const areaName = count ? `Точки зоны ${count}/3` : 'Случайная зона';
      const zoneError = inLobby && view.zoneError ? 'Первая зона не помещается вокруг этих точек. Сбросьте зону и отметьте точки ближе или к суше.' : '';
      const line = zoneError || error || (inLobby ? `Код ${view.code} · ${labels[view.format]} · ${areaName} · ${summary()}` : summary()) ||
        'Матч с друзьями от 2 игроков с воздушной высадкой или одиночная тренировка против заражённых.';
      if (status.textContent !== line) status.textContent = line;
      get('battleEntry').hidden = Boolean(view);
      get('battleMembers').hidden = !inLobby;
      get('battleRematch').hidden = !(view?.phase === 'finished' && view.host === playerId());
      leave.hidden = !view;
      ready.hidden = !inLobby;
      const readiness = self?.ready ? 'Снять готовность' : 'Готов';
      if (ready.textContent !== readiness) ready.textContent = readiness;
      const leader = view?.host === playerId();
      spawnButton.hidden = !inLobby || !leader || players.length !== 1;
      zoneButton.hidden = !inLobby || !leader || count >= 3;
      clearZone.hidden = !inLobby || !leader || count === 0;
      start.hidden = !inLobby || !leader || view.publicRoom;
      start.disabled = inLobby && (players.some(({ ready }) => !ready) || players.length < 2);
      practice.hidden = Boolean(view && (!inLobby || !leader || players.length !== 1));
      const dirty=refreshClimate(inLobby,leader);
      if(dirty) start.disabled=true;
      ready.disabled=practice.disabled=dirty;
      const instructions = get('battleInstructions');
      if (inLobby) {
        spawnButton.textContent = view.spawnSelected ? 'Изменить старт тренировки' : 'Выбрать старт тренировки';
        const text = players.length < 2 ? 'Пригласите друга по коду. Вдвоём можно начать матч.' : view.publicRoom ?
          'Матч начнётся автоматически, когда все нажмут «Готов».' : 'Все нажимают «Готов», затем ведущий нажимает «Начать матч».';
        if (instructions.textContent !== text) instructions.textContent = text;
      }
      const mark = JSON.stringify(players);
      if (mark === signature) return;
      signature = mark;
      roster.replaceChildren(...players.map(({ id, name: nickname, ready: confirmed, team }) => {
        const row = document.createElement('li');
        const name = id === playerId() ? 'Вы' : nickname || playerName(id);
        const group = view.teamSize > 1 && team != null ? ` · команда ${team}` : '';
        row.textContent = `${name}${group} · ${confirmed ? 'готов' : 'ожидает'}`;
        return row;
      }));
    }

    function receive(next, problem, command, position, watching) {
      const previous = view;
      view = next || null;
      if (command?.startsWith('battle-') || problem) error = problem ? errors[problem] || 'Действие сейчас недоступно.' : '';
      if (!next && previous) { error = ''; setOpen(false); }
      if (next && (!previous || previous.phase !== next.phase)) {
        setOpen(next.phase === 'lobby' || next.phase === 'finished');
      }
      if (next?.phase === 'active') {
        eliminated = Boolean(watching) || next.participants.some(({ id, alive }) => id === playerId() && !alive);
        const circle = next.current;
        const beyond = !eliminated && circle && position && Math.hypot(position.x - circle.x, position.y - circle.y) > circle.radius;
        if (!eliminated && (beyond && !outside || next.stage === 'shrinking' && stage !== next.stage)) play();
        outside = Boolean(beyond);
        stage = next.stage;
      } else { outside = false; stage = null; eliminated = false; }
      refresh();
    }

    function send(action, entryCode = null, spawn = undefined) {
      const blocked = admit(action);
      if (blocked) { error = blocked; refresh(); return; }
      error = '';
      request(action, entryCode, { format: format.value || 'solo', spawn, climate: readClimate() });
      refresh();
    }

    button.addEventListener('click', () => setOpen(panel.hidden));
    get('battleClose').addEventListener('click', () => setOpen(false));
    get('battleQuick').addEventListener('click', () => send('battle-quick'));
    get('battleCreate').addEventListener('click', () => send('battle-create'));
    get('battleJoin').addEventListener('click', () => {
      const entered = code.value.trim().toLowerCase();
      if (!/^[a-f0-9]{8}$/.test(entered)) { error = 'Введите код из восьми знаков.'; refresh(); return; }
      send('battle-join', entered);
    });
    ready.addEventListener('click', () => send('battle-ready'));
    spawnButton.addEventListener('click', () => pickSpawn?.('spawn'));
    zoneButton.addEventListener('click', () => pickSpawn?.('zone'));
    clearZone.addEventListener('click', () => send('battle-zone', null, null));
    get('battleRematch').addEventListener('click', () => send('battle-rematch'));
    start.addEventListener('click', () => send('battle-start'));
    practice.addEventListener('click', () => send('battle-practice'));
    leave.addEventListener('click', () => send('leave'));
    setOpen(false);
    return { receive, refresh, setOpen, summary, chooseSpawn: (point) => send('battle-spawn', null, point),
      chooseZone: (point) => send('battle-zone', null, point),
      get open() { return !panel.hidden; }, get state() { return view; } };
  }

  window.BattleUI = { create, paintZones };
})();
