'use strict';

const items = require('./dist/survival-items.js');

const fists = Object.freeze({ range: 1.30, delay: 510, damage: 0.45, spread: 0.30, noise: 4, stagger: 140 });

function finishReload(actor, now) {
  if (!actor.reload || now < actor.reload.at) return;
  const { item } = actor.reload;
  actor.reload = null;
  const gear = actor.gear[item];
  if (actor.health <= 0 || actor.weapon !== item || !gear) return;
  const weapon = items[item].weapon;
  const count = Math.min(actor[weapon.ammo] || 0, weapon.magazine - gear.rounds);
  actor[weapon.ammo] -= count;
  gear.rounds += count;
}

function weaponAction(actor, action, now, sounds) {
  const item = actor.weapon || 'fists';
  const weapon = item === 'fists' ? fists : items[item].weapon;
  const gear = actor.gear[item];
  if (action === 'reload') {
    if (item === 'fists') return { message: 'Экипируйте оружие в инвентаре.' };
    if (!weapon.ammo) return { message: 'Этот предмет не перезаряжается.' };
    if (actor.reload) return { message: 'Перезарядка уже идёт.' };
    if (gear.rounds >= weapon.magazine) return { message: 'Оружие уже полностью заряжено.' };
    if (!actor[weapon.ammo]) return { message: 'Нет подходящих боеприпасов.' };
    actor.reload = { item, at: now + weapon.reload };
    sounds(weapon.reloadSound || 'reload');
    return { message: 'Перезарядка.' };
  }
  if (actor.reload || now - actor.lastShot < weapon.delay) return { message: '' };
  actor.lastShot = now;
  if (weapon.ammo) {
    if (!gear.rounds) {
      sounds('dry');
      return { message: 'Оружие разряжено. R — перезарядить.' };
    }
    gear.rounds--;
  } else if (gear) {
    if (!gear.condition) return { message: 'Инструмент сломан.' };
    gear.condition = Math.max(0, gear.condition - weapon.wear);
  }
  return { item, weapon };
}

function pelletAngles(weapon, heading, unsteady, shotNumber) {
  const spread = weapon.spread * (unsteady ? 1.55 : 1);
  const count = weapon.pellets || 1;
  const aim = Math.sin(shotNumber * 17.23 + 3) * spread / 2;
  return Array.from({ length: count }, (_, index) =>
    heading + aim + (count > 1 ? spread * (index / (count - 1) - 0.5) : 0));
}

module.exports = { finishReload, weaponAction, pelletAngles };
