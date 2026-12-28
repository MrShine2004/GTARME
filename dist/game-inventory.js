(() => {
  'use strict';

  const itemData = window.SurvivalItems;
  const defaultSlots = 8;
  const maximumSlots = 10;
  const quickSlots = 5;

  function itemIcon(id, empty=false) {
    const svg='http://www.w3.org/2000/svg';
    const icon=document.createElementNS(svg,'svg');
    icon.setAttribute('class',empty?'item-icon empty-slot':'item-icon');
    icon.setAttribute('aria-hidden','true');
    const use=document.createElementNS(svg,'use');
    use.setAttribute('href','#item-'+id);
    icon.append(use);
    return icon;
  }

  function equipmentSlot(item) {
    const definition = itemData[item];
    if (definition?.weapon || definition?.optics) return 'hands';
    if (definition?.equipment === 'outerwear') return 'clothes';
    if (definition?.equipment === 'pack') return 'pack';
    return null;
  }

  function restore(getPreference, key, size) {
    let source = [];
    try { source = JSON.parse(getPreference(key)) || []; } catch {}
    if (!Array.isArray(source)) source = [];
    const seen = new Set();
    return Array.from({ length: size }, (_, index) => {
      const item = source[index];
      if (typeof item !== 'string' || !Object.hasOwn(itemData, item) || seen.has(item)) return null;
      seen.add(item);
      return item;
    });
  }

  function create({ get, request, read, write }) {
    const bag = get('inventoryGrid'), hotbar = get('survivalHotbar'), context = get('inventoryContext');
    const preview = get('inventoryDrag');
    const source = get('inventorySource'), sourceGrid = get('inventorySourceGrid');
    const panel = get('survivalInventory');
    const equipment = [
      ['hands', get('inventoryHands')],
      ['clothes', get('inventoryClothes')],
      ['pack', get('inventoryBackpack')],
    ];
    const bagKey = 'hm-inventory-order', quickKey = 'hm-inventory-quick';
    const ordered = restore(read, bagKey, maximumSlots);
    const shortcuts = restore(read, quickKey, quickSlots);
    const origins = new WeakMap(), targets = new WeakMap();
    let state, drag, targetNode, pendingDrop, signature = '', suppressClickUntil = 0;
    const carried = (item) => state?.self.inventory[item] || 0;
    const container = () => state?.container;
    const alive = () => state?.self.health > 0;
    const canHandle = () => alive() && !state.self.vehicle;
    const bagSlots = () => Math.min(maximumSlots, Math.max(defaultSlots, state?.self.slots || defaultSlots));

    function sourceContents() {
      if (container()) return container();
      if (!canHandle()) return null;
      let closest, reach = 1.45;
      for (const pile of state.ground || []) {
        if (!Number.isInteger(pile.key) || pile.inside !== state.self.inside) continue;
        const gap = Math.hypot(pile.x - state.self.x, pile.y - state.self.y);
        if (gap <= reach) { closest = pile; reach = gap; }
      }
      return closest ? { key: closest.key, label: 'На земле рядом', items: { [closest.item]: closest.count }, ground: true } : null;
    }

    function take(origin, count) {
      if (origin.ground) request('loot-ground', origin.item, { ground: origin.container, count });
      else request('loot', origin.item, { container: origin.container, count });
    }

    function equippedIn(place) {
      const self = state?.self;
      if (!self) return null;
      if (place === 'hands') return self.handItem || (self.optics ? 'binoculars' : self.weapon);
      if (place === 'clothes') return self.outerwear || (self.coat ? 'jacket' : null);
      if (place === 'pack') return self.pack ? 'backpack' : null;
      return null;
    }

    function closeContext() {
      const open = !context.hidden;
      context.hidden = true;
      return open;
    }

    function quickAction(item) {
      const definition = itemData[item];
      if (equipmentSlot(item)) request('equip', item);
      else if (definition.use) request('use-item', item);
      else if (item === 'boards') request('fortify');
      else if (item === 'fuel' || item === 'scrap') request('ride', item === 'fuel' ? 'refuel' : 'repair');
      else if (state?.self.weapon && itemData[state.self.weapon].weapon.ammo === item) request('reload');
    }

    function bindQuick(index, item) {
      const previous = shortcuts.indexOf(item);
      if (item && previous >= 0 && previous !== index) shortcuts[previous] = shortcuts[index];
      shortcuts[index] = item;
      write(quickKey, JSON.stringify(shortcuts));
      render(state, true);
    }

    function moveBagItem(item, index) {
      const from = ordered.indexOf(item);
      if (from < 0 || from === index || index >= bagSlots()) return;
      [ordered[from], ordered[index]] = [ordered[index], ordered[from]];
      write(bagKey, JSON.stringify(ordered));
    }

    function transfer(target, origin) {
      if (!canHandle() || !origin) return;
      const { item, place } = origin;
      if (target.place === 'bag') {
        if (place === 'source') {
          pendingDrop = { item, index: target.index, count: carried(item), expires: performance.now() + 4000 };
          take(origin);
        } else if (place === equipmentSlot(item)) request('unequip', item);
        else if (place === 'bag') {
          moveBagItem(item, target.index);
          render(state, true);
        }
      } else if (target.place === 'quick' && place !== 'source' && carried(item)) {
        bindQuick(target.index, item);
      } else if (target.place === 'source' && place !== 'source' && carried(item) && container()) {
        request('deposit', item, { container: container().key, count: 'all' });
      } else if (carried(item) && target.place === equipmentSlot(item)) {
        request('equip', item);
      }
    }

    function dropTarget(node, target) {
      targets.set(node, target);
    }

    function dragItem(node, origin) {
      if (origin.item) origins.set(node, origin);
      else origins.delete(node);
      node.classList.toggle('inventory-grabbable', Boolean(origin.item));
      node.oncontextmenu = (event) => {
        if (!origin.item) return;
        event.preventDefault();
        event.stopPropagation();
        openContext(origin, node, event.clientX, event.clientY);
      };
    }

    function findNode(node, index) {
      while (node && !index.has(node)) node = node.parentElement;
      return node;
    }

    function targetAt(x, y) {
      return findNode(document.elementFromPoint(x, y), targets);
    }

    function clearDrag() {
      drag = null;
      targetNode?.classList.remove('inventory-drop-target');
      targetNode = null;
      preview.hidden = true;
    }

    function pointerDown(event) {
      if (!context.hidden && !context.contains(event.target)) closeContext();
      if (event.button !== 0 || !canHandle()) return;
      suppressClickUntil = 0;
      const node = findNode(event.target, origins);
      if (!node) return;
      drag = { origin: origins.get(node), pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false };
      if(event.pointerType==='touch' && drag.origin.item){
        const held=drag;
        setTimeout(()=>{
          if(drag!==held || held.active || !canHandle() || !node.isConnected) return;
          clearDrag();
          suppressClickUntil=performance.now()+1500;
          openContext(held.origin,node,held.x,held.y);
        },450);
      }
    }

    function pointerMove(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 7) return;
      if (!drag.active) {
        drag.active = true;
        closeContext();
        preview.textContent = itemData[drag.origin.item].label;
        preview.prepend(itemIcon(drag.origin.item));
        preview.hidden = false;
      }
      preview.style.left = event.clientX + 12 + 'px';
      preview.style.top = event.clientY + 12 + 'px';
      const under = targetAt(event.clientX, event.clientY);
      if (under !== targetNode) {
        targetNode?.classList.remove('inventory-drop-target');
        targetNode = under;
        targetNode?.classList.add('inventory-drop-target');
      }
      event.preventDefault();
    }

    function pointerUp(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const { origin, active } = drag;
      const node = active && targetAt(event.clientX, event.clientY);
      clearDrag();
      if (!active) return;
      suppressClickUntil = performance.now() + 250;
      if (node) transfer(targets.get(node), origin);
    }

    function positionContext(anchor, x, y) {
      const bounds = anchor.getBoundingClientRect();
      context.style.left = Math.max(8, Math.min(x || bounds.left, window.innerWidth - context.offsetWidth - 10)) + 'px';
      context.style.top = Math.max(8, Math.min(y || bounds.top, window.innerHeight - context.offsetHeight - 10)) + 'px';
    }

    function chooseCount(anchor, x, y, item, label, maximum, submit) {
      const form = document.createElement('form');
      const field = document.createElement('label');
      field.textContent = `${itemData[item].label} · количество`;
      const count = document.createElement('input');
      count.type = 'number';
      count.inputMode = 'numeric';
      count.required = true;
      count.min = '1';
      count.max = String(maximum);
      count.step = '1';
      count.value = '1';
      const confirm = document.createElement('button');
      confirm.type = 'submit';
      confirm.textContent = label;
      field.append(count);
      form.append(field, confirm);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const quantity = Number(count.value);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > maximum || !canHandle()) return;
        closeContext();
        submit(quantity);
      });
      context.replaceChildren(form);
      context.hidden = false;
      positionContext(anchor, x, y);
      count.focus();
    }

    function openContext(origin, anchor, x, y) {
      const { item, place, index } = origin;
      const definition = itemData[item];
      if (!definition) return;
      const title = document.createElement('strong');
      title.textContent = definition.label;
      title.prepend(itemIcon(item));
      const description = document.createElement('p');
      const gear = place !== 'source' && definition.copies ? state?.self.equipment?.[item] : null;
      const spares = gear?.spares || [];
      const wear = gear ? ` Состояние ${gear.condition}%${spares.length ? ` · запасные ${spares.map((value) => `${value}%`).join(', ')}` : ''}.` : '';
      description.textContent = definition.purpose + wear;
      const actions = [];
      const add = (name, run, enabled = canHandle()) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = name;
        button.disabled = !enabled;
        button.addEventListener('click', () => { closeContext(); run(); });
        actions.push(button);
      };
      const batch = (label, maximum, requestCount) => {
        if (maximum > 1) add(`${label}…`, () => chooseCount(anchor, x, y, item, label, maximum, requestCount));
      };
      if (place === 'source') {
        const open = sourceContents();
        if (!open || open.key !== origin.container) return;
        add('Взять один', () => take(origin, 1));
        if (open.items[item] > 1) add('Взять стопку', () => take(origin));
        batch('Взять указанное количество', open.items[item], (count) => take(origin, count));
      } else if (carried(item)) {
        const slot = equipmentSlot(item);
        const active = equippedIn(slot) === item;
        if (active) add(slot === 'hands' ? 'Убрать из рук' : 'Снять', () => request('unequip', item));
        else if (definition.use) add(definition.use, () => quickAction(item));
        if (active && spares.some((value) => value > gear.condition)) {
          add('Взять менее изношенный', () => request('switch-copy', item));
        }
        if (definition.weapon?.ammo && active) {
          const ready = !state.self.reloading && state.self.equipment[item].rounds < definition.weapon.magazine &&
            carried(definition.weapon.ammo);
          add('Перезарядить', () => request('reload'), canHandle() && ready);
        }
        if (item === 'boards') add('Укрепить дверь', () => request('fortify'));
        if (item === 'fuel') add('Заправить ближайшую машину', () => request('ride', 'refuel'));
        if (item === 'scrap') add('Починить ближайшую машину', () => request('ride', 'repair'));
        if (container()) {
          const key = container().key;
          add('Положить в контейнер', () => request('deposit', item, { container: key, count: 1 }));
          if (carried(item) > 1) add('Положить всю стопку', () => request('deposit', item, { container: key, count: 'all' }));
          batch('Положить выбранное количество', carried(item), (count) => request('deposit', item, { container: key, count }));
        }
        add('Передать напарнику', () => request('give', item));
        add('Выложить на землю', () => request('drop', item));
        batch('Передать несколько', carried(item), (count) => request('give', item, { count }));
        batch('Выложить несколько', carried(item), (count) => request('drop', item, { count }));
      }
      if (place === 'quick') add('Очистить быстрый слот', () => bindQuick(index, null), true);
      else if (place !== 'source' && !shortcuts.includes(item) && shortcuts.includes(null)) {
        add('В свободный быстрый слот', () => bindQuick(shortcuts.indexOf(null), item), Boolean(carried(item)));
      }
      context.replaceChildren(title, description, ...actions);
      context.hidden = false;
      positionContext(anchor, x, y);
      actions.find((button) => !button.disabled)?.focus();
    }

    function cell(item, index, place, count, source = null) {
      const empty = !item && place === 'bag';
      const node = document.createElement(empty ? 'span' : 'button');
      const origin = { item, index, place, container: source?.key, ground: source?.ground === true };
      if (!empty) {
        node.type = 'button';
        node.title = item ? itemData[item].label : `Быстрый слот ${index + 1}`;
        if (place === 'quick') {
          const key = document.createElement('kbd');
          key.textContent = String(index + 1);
          node.append(key);
          node.classList.toggle('is-equipped', Boolean(item && item === equippedIn(equipmentSlot(item))));
          node.classList.toggle('is-unavailable', Boolean(item && !count));
        }
        if (item) {
          const name = document.createElement('span');
          name.textContent = itemData[item].label;
          const quantity = document.createElement('strong');
          quantity.textContent = `×${count}`;
          node.append(itemIcon(item), name, quantity);
        }
        node.setAttribute('aria-label', item ? `${itemData[item].label}, ${count}` : node.title);
        node.addEventListener('click', (event) => {
          if (!item) return;
          if (place === 'source' && count <= 1) take(origin, 1);
          else if (place === 'quick' && carried(item) && canHandle()) quickAction(item);
          else openContext(origin, node, event.clientX, event.clientY);
        });
        dragItem(node, carried(item) || place === 'source' ? origin : { ...origin, item: null });
        if (place === 'quick' && item && !carried(item)) {
          node.oncontextmenu = (event) => {
            event.preventDefault();
            openContext(origin, node, event.clientX, event.clientY);
          };
        }
      }
      dropTarget(node, origin);
      return node;
    }

    function render(next, changed = false) {
      state = next;
      hotbar.hidden = !state;
      if (!state) { signature = ''; pendingDrop = null; clearDrag(); closeContext(); return; }
      const inventory = state.self.inventory;
      const visibleSlots = bagSlots();
      for (let i = 0; i < ordered.length; i++) if (i >= visibleSlots || !inventory[ordered[i]]) ordered[i] = null;
      for (const item of Object.keys(inventory)) {
        const index = ordered.indexOf(null);
        if (!ordered.includes(item) && index >= 0 && index < visibleSlots) ordered[index] = item;
      }
      if (pendingDrop) {
        if (performance.now() >= pendingDrop.expires) pendingDrop = null;
        else if ((inventory[pendingDrop.item] || 0) > pendingDrop.count) {
          moveBagItem(pendingDrop.item, pendingDrop.index);
          pendingDrop = null;
        }
      }
      const open = sourceContents();
      const data = JSON.stringify([inventory, visibleSlots, equippedIn('hands'), equippedIn('clothes'), equippedIn('pack'),
        open, panel.hidden, canHandle()]);
      if (!changed && data === signature) return;
      signature = data;
      hotbar.replaceChildren(...shortcuts.map((item, index) => cell(item, index, 'quick', carried(item))));
      if (panel.hidden) return;
      for (const [place, node] of equipment) {
        const item = equippedIn(place);
        const symbol=item || {clothes:'shirt',hands:'hands',pack:'backpack'}[place];
        if (node.dataset.icon!==symbol || node.dataset.empty!==String(!item)) {
          node.querySelector('.item-icon')?.remove();
          node.prepend(itemIcon(symbol,!item));
          node.dataset.icon=symbol;
          node.dataset.empty=String(!item);
        }
        dragItem(node, { item, place });
        node.onclick = () => item && openContext({ item, place }, node);
      }
      bag.replaceChildren(...ordered.slice(0, visibleSlots).map((item, index) => cell(item, index, 'bag', carried(item))));
      source.hidden = !open;
      if (!open) return;
      const entries = Object.entries(open.items);
      get('inventorySourceTitle').textContent = open.label;
      get('inventorySourceEmpty').hidden = !!entries.length;
      sourceGrid.replaceChildren(...entries.map(([item, count], index) => cell(item, index, 'source', count, open)));
    }

    for (const [place, node] of equipment) dropTarget(node, { place });
    dropTarget(source, { place: 'source' });
    document.addEventListener('pointerdown', pointerDown);
    document.addEventListener('pointermove', pointerMove, { passive: false });
    document.addEventListener('pointerup', pointerUp);
    document.addEventListener('pointercancel', clearDrag);
    document.addEventListener('click', (event) => {
      if (event.detail && performance.now() < suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
    return { render, closeContext, shortcut(index) {
      const item = shortcuts[index];
      if (item && carried(item) && canHandle()) quickAction(item);
    } };
  }
  window.GameInventory = { create };
})();
