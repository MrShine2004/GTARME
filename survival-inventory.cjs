'use strict';

const items = require('./dist/survival-items.js');

const itemKeys = Object.keys(items);
const base = Object.freeze({ capacity: 9, slots: 8 });
const carry = (member) => member.pack && member.backpack > 0 ? items.backpack.carry : base;
const inventory = (member) => itemKeys.filter((item) => member[item] > 0);
const stackLimit = (item) => items[item].unique || (items[item].weapon && !items[item].copies) ? 1 : 10000;
const gearList = (gear) => Array.isArray(gear) ? gear : gear ? [gear] : [];
const compactGear = (gear) => gear.length > 1 ? gear : gear[0];

function copiesOf(member, item) {
  return member.gear?.[item] ? [member.gear[item], ...(member.spareGear?.[item] || [])] : [];
}

function setCopies(member, item, gear) {
  const [active, ...spares] = gear;
  if (active) member.gear[item] = active;
  else delete member.gear[item];
  if (spares.length) (member.spareGear ||= {})[item] = spares;
  else if (member.spareGear) delete member.spareGear[item];
}

function itemWeight(item, count, gear) {
  const definition = items[item];
  const ammo = definition.weapon?.ammo;
  return count * definition.kg + (ammo && gear?.rounds ? gear.rounds * items[ammo].kg : 0);
}

function weight(member) {
  return inventory(member).reduce((sum, item) => sum + itemWeight(item, member[item], member.gear?.[item]), 0);
}

function fits(member, item, gear) {
  const { slots, capacity } = carry(member);
  const stored = member[item] || 0;
  if (!stored && inventory(member).length >= slots) return 0;
  const count = Math.max(0, Math.floor((capacity - weight(member) + 1e-7) / itemWeight(item, 1, gear)));
  return Math.max(0, Math.min(stackLimit(item) - stored, count));
}

function canLosePack(member, removing = false) {
  return inventory(member).length - Number(removing) <= base.slots &&
    weight(member) - (removing ? items.backpack.kg : 0) <= base.capacity + 1e-7;
}

function outerwear(member) {
  if (member.outerwear === 'raincoat' && member.raincoat) return 'raincoat';
  return member.coat && member.jacket ? 'jacket' : null;
}

module.exports = { items, itemKeys, base, carry, inventory, itemWeight, weight, stackLimit, fits, canLosePack, outerwear,
  copiesOf, setCopies, gearList, compactGear };
