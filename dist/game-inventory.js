(() => {
  'use strict';

  const itemData = window.SurvivalItems;
  const slots = 8;
  const quickSlots = 5;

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
    const hands = get('inventoryHands'), clothes = get('inventoryClothes'), panel = get('survivalInventory');
    const bagKey = 'hm-inventory-order', quickKey = 'hm-inventory-quick';
    const ordered = restore(read, bagKey, slots);
    const shortcuts = restore(read, quickKey, quickSlots);
    const origins = new WeakMap(), targets = new WeakMap();
    let state, drag, targetNode, pendingDrop, signature = '', suppressClickUntil = 0;
    const carried = (item) => state?.self.inventory[item] || 0;
    const container = () => state?.container;
    const equipped = () => state?.self.optics ? 'binoculars' : state?.self.weapon;
    const alive = () => state?.self.health > 0;
    const canHandle = () => alive() && !state.self.vehicle;

    function closeContext() {
      const open = !context.hidden;
      context.hidden = true;
      return open;
    }

    function quickAction(item) {
      const definition = itemData[item];
      if (definition.weapon || definition.optics || item === 'jacket') request('equip', item);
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
      if (from < 0 || from === index) return;
      [ordered[from], ordered[index]] = [ordered[index], ordered[from]];
      write(bagKey, JSON.stringify(ordered));
    }

    function transfer(target, origin) {
      if (!canHandle() || !origin) return;
      const { item, place } = origin;
      if (target.place === 'bag') {
        if (place === 'source') {
          pendingDrop = { item, index: target.index, count: carried(item), expires: performance.now() + 4000 };
          request('loot', item, { container: origin.container });
        } else if (place === 'hands' || place === 'clothes') request('unequip', item);
        else if (place === 'bag') {
          moveBagItem(item, target.index);
          render(state, true);
        }
      } else if (target.place === 'quick' && place !== 'source' && carried(item)) {
        bindQuick(target.index, item);
      } else if (target.place === 'source' && place !== 'source' && carried(item) && container()) {
        request('deposit', item, { container: container().key, count: 'all' });
      } else if (carried(item) && (target.place === 'hands' && (itemData[item].weapon || itemData[item].optics) ||
          target.place === 'clothes' && item === 'jacket')) {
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
    }

    function pointerMove(event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 7) return;
      if (!drag.active) {
        drag.active = true;
        closeContext();
        preview.textContent = itemData[drag.origin.item].label;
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

    function openContext(origin, anchor, x, y) {
      const { item, place, index } = origin;
      const definition = itemData[item];
      if (!definition) return;
      const title = document.createElement('strong');
      title.textContent = definition.label;
      const description = document.createElement('p');
      description.textContent = definition.purpose;
      const actions = [];
      const add = (name, run, enabled = canHandle()) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = name;
        button.disabled = !enabled;
        button.addEventListener('click', () => { closeContext(); run(); });
        actions.push(button);
      };
      if (place === 'source') {
        if (!container() || container().key !== origin.container) return;
        add('Взять один', () => request('loot', item, { container: origin.container, count: 1 }));
        if (container().items[item] > 1) add('Взять стопку', () => request('loot', item, { container: origin.container }));
      } else if (carried(item)) {
        const active = item === equipped() || item === 'jacket' && state.self.coat;
        if (active) add(item === 'jacket' ? 'Снять' : 'Убрать из рук', () => request('unequip', item));
        else if (definition.use) add(definition.use, () => quickAction(item));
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
        }
        add('Передать напарнику', () => request('give', item));
        add('Выложить на землю', () => request('drop', item));
      }
      if (place === 'quick') add('Очистить быстрый слот', () => bindQuick(index, null), true);
      else if (place !== 'source' && !shortcuts.includes(item) && shortcuts.includes(null)) {
        add('В свободный быстрый слот', () => bindQuick(shortcuts.indexOf(null), item), Boolean(carried(item)));
      }
      context.replaceChildren(title, description, ...actions);
      context.hidden = false;
      const bounds = anchor.getBoundingClientRect();
      context.style.left = Math.max(8, Math.min(x || bounds.left, window.innerWidth - context.offsetWidth - 10)) + 'px';
      context.style.top = Math.max(8, Math.min(y || bounds.top, window.innerHeight - context.offsetHeight - 10)) + 'px';
      actions.find((button) => !button.disabled)?.focus();
    }

    function cell(item, index, place, count) {
      const empty = !item && place === 'bag';
      const node = document.createElement(empty ? 'span' : 'button');
      const origin = { item, index, place, container: place === 'source' ? container().key : null };
      if (!empty) {
        node.type = 'button';
        node.title = item ? itemData[item].label : `Быстрый слот ${index + 1}`;
        if (place === 'quick') {
          const key = document.createElement('kbd');
          key.textContent = String(index + 1);
          node.append(key);
          node.classList.toggle('is-equipped', Boolean(item && item === equipped()));
          node.classList.toggle('is-unavailable', Boolean(item && !count));
        }
        if (item) {
          const name = document.createElement('span');
          name.textContent = itemData[item].label;
          const quantity = document.createElement('strong');
          quantity.textContent = `×${count}`;
          node.append(name, quantity);
        }
        node.setAttribute('aria-label', item ? `${itemData[item].label}, ${count}` : node.title);
        node.addEventListener('click', (event) => {
          if (!item) return;
          if (place === 'source') request('loot', item, { container: origin.container });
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
      for (let i = 0; i < ordered.length; i++) if (!inventory[ordered[i]]) ordered[i] = null;
      for (const item of Object.keys(inventory)) {
        const index = ordered.indexOf(null);
        if (!ordered.includes(item) && index >= 0) ordered[index] = item;
      }
      if (pendingDrop) {
        if (performance.now() >= pendingDrop.expires) pendingDrop = null;
        else if ((inventory[pendingDrop.item] || 0) > pendingDrop.count) {
          moveBagItem(pendingDrop.item, pendingDrop.index);
          pendingDrop = null;
        }
      }
      const data = JSON.stringify([inventory, state.self.coat, equipped(), container(), panel.hidden, canHandle()]);
      if (!changed && data === signature) return;
      signature = data;
      hotbar.replaceChildren(...shortcuts.map((item, index) => cell(item, index, 'quick', carried(item))));
      if (panel.hidden) return;
      const worn = state.self.coat ? 'jacket' : null;
      dragItem(hands, { item: equipped(), place: 'hands' });
      dragItem(clothes, { item: worn, place: 'clothes' });
      hands.onclick = () => equipped() && openContext({ item: equipped(), place: 'hands' }, hands);
      clothes.onclick = () => worn && openContext({ item: worn, place: 'clothes' }, clothes);
      bag.replaceChildren(...ordered.map((item, index) => cell(item, index, 'bag', carried(item))));
      const open = container();
      source.hidden = !open;
      if (!open) return;
      const entries = Object.entries(open.items);
      get('inventorySourceTitle').textContent = open.label;
      get('inventorySourceEmpty').hidden = !!entries.length;
      sourceGrid.replaceChildren(...entries.map(([item, count], index) => cell(item, index, 'source', count)));
    }

    dropTarget(hands, { place: 'hands' });
    dropTarget(clothes, { place: 'clothes' });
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
