'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { addWindows, canSeeAcross } = require('../survival-apertures.cjs');
const { toWorld } = require('../dist/room-geometry.js');
const { emit, audible } = require('../survival-sound.cjs');

function makeBuilding(scale = 1, nx = 0, ny = 1) {
  const building = { id: 'home', width: 10, height: 8, scale,
    door: { x: 19 + nx * 1.8, y: 26 + ny * 1.8, wallX: 19, wallY: 26, nx, ny } };
  building.rings = [[[-0.2, -0.2], [10.2, -0.2], [10.2, 8], [-0.2, 8], [-0.2, -0.2]]
    .map(([x, y]) => {
      const point = toWorld(building, x, y);
      return [point.x, point.y];
    })];
  return building;
}

test('window endpoints stay on the rotated facade and leave room for the doorway', () => {
  for (const scale of [0.45, 0.7, 1.15]) {
    const building = makeBuilding(scale, 0.6, 0.8);
    const windows = addWindows(building, () => true);
    assert.equal(windows.length, 2);
    for (const window of windows) {
      assert.deepEqual({ x: window.worldX, y: window.worldY }, toWorld(building, window.x, building.height));
      assert(Math.abs(window.x - building.width / 2) * scale > 0.74 + window.width * scale / 2);
    }
  }
  const obstructed = makeBuilding();
  assert.equal(addWindows(obstructed, (x) => x > obstructed.door.x).length, 1);
  assert.equal(addWindows(obstructed, () => false).length, 0);
});

test('open windows work apart from the door and leave opaque walls and furnishings intact', () => {
  const building = makeBuilding(0.7, 0.6, 0.8);
  building.windows = addWindows(building, () => true);
  const [left, right] = building.windows;
  const outsideOf = (x, distance) => ({ ...toWorld(building, x, building.height + distance / building.scale), inside: null });
  const lookThrough = (x, doorOpen, openWindows, visible = () => true) =>
    canSeeAcross(building, { x, y: 3.5, inside: building.id }, outsideOf(x, 4), { doorOpen, openWindows }, visible);
  assert(!lookThrough(left.x, false, new Set()));
  assert(lookThrough(left.x, false, new Set([left.id])));
  assert(!lookThrough(right.x, false, new Set([left.id])));
  assert(!lookThrough(left.x + left.width, false, new Set([left.id])));
  assert(!lookThrough(left.x, true, new Set([left.id]), (from) => !from.inside));
  assert(!lookThrough(5, false, new Set([left.id])));
  assert(lookThrough(5, true, new Set()));
  const outside = outsideOf(left.x, 4);
  const inside = { x: left.x, y: 3.5, inside: building.id };
  const access = { doorOpen: false, openWindows: new Set([left.id]) };
  assert(canSeeAcross(building, outside, inside, access, () => true));
  assert(!canSeeAcross(building, outsideOf(left.x, 9), inside, access, () => true));
  assert(!canSeeAcross(building, outside, { ...inside, inside: 'other' }, access, () => true));
});

test('an aperture on a real Kozmodemyansk footprint admits a sightline but leaves the facade impassable', () => {
  const { areaFor } = require('../survival-areas.cjs');
  const { walk } = require('../survival.cjs');
  const area = areaFor('kozmo');
  const footprint = area.buildings[0];
  const building = { ...footprint, windows: addWindows(footprint, area.dry) };
  const window = building.windows[0];
  assert(window);
  const inside = { x: window.x, y: building.height - 0.9, inside: building.id };
  const outside = { ...toWorld(building, window.x, building.height + 2 / building.scale), inside: null };
  const accessible = { doorOpen: false, openWindows: new Set([window.id]) };
  const visible = (from, to) => from.inside || area.wall(from.x, from.y,
    Math.atan2(to.y - from.y, to.x - from.x), Math.hypot(to.x - from.x, to.y - from.y)) === null;
  assert(canSeeAcross(building, inside, outside, accessible, visible));
  assert(!canSeeAcross(building, inside, outside, { ...accessible, openWindows: new Set() }, visible));
  const door = building.door;
  for (let step = 0; step < 30; step++) walk(outside, -door.nx * 0.15, -door.ny * 0.15, new Set(), area);
  assert.equal(outside.inside, null);
});

test('mapped entrances on real Kozmodemyansk and Yoshkar-Ola facades can be crossed and closed', () => {
  const { buildings } = require('../building-entrances.json');
  const { areaFor } = require('../survival-areas.cjs');
  const { onWorld } = require('../survival-world.cjs');
  const { walk } = require('../survival.cjs');
  const cases = [
    ['kozmo', 'mari-el:buildings-115', 5825365383],
    ['yoshkar', 'mari-el:osm-relation-16150968-0', 11083049650],
  ];
  for (const [town, key, nodeId] of cases) {
    const [x, y] = buildings[key].find((entry) => entry[2] === nodeId);
    const area = onWorld(areaFor(town));
    const room = area.nearDoors({ left: x - 1, right: x + 1, top: y - 1, bottom: y + 1 })
      .find(({ id }) => id.endsWith(`:${key}`));
    const { door } = room;
    assert.equal(area.byBuilding.get(room.id), room);
    assert.equal(door.source, 'osm');
    assert.equal(door.nodeId, nodeId);
    assert(Math.hypot(door.wallX - x, door.wallY - y) <= 0.57);
    assert(area.dry(door.x, door.y));

    const survivor = { x: door.x, y: door.y, inside: null };
    const closed = new Set([room.id]);
    const dx = door.nx * 0.13, dy = door.ny * 0.13;
    for (let step = 0; step < 24; step++) walk(survivor, -dx, -dy, closed, area);
    assert.equal(survivor.inside, null);
    for (let step = 0; step < 24 && !survivor.inside; step++) walk(survivor, -dx, -dy, new Set(), area);
    assert.equal(survivor.inside, room.id);
    for (let step = 0; step < 24 && survivor.inside; step++) walk(survivor, dx, dy, new Set(), area);
    assert.equal(survivor.inside, null);
    assert(area.dry(survivor.x, survivor.y));
  }

  const kozmo = areaFor('kozmo');
  const area = onWorld(kozmo);
  const unmarked = kozmo.shapes.filter(({ key }) => !buildings[key]).map(area.interior).find(Boolean);
  assert(unmarked);
  assert.equal(unmarked.door.source, undefined);
  assert(area.dry(unmarked.door.x, unmarked.door.y));
});

test('a closed shutter muffles item sounds, and open shutters let more sound outside', () => {
  const building = makeBuilding();
  building.windows = addWindows(building, () => true);
  const [window] = building.windows;
  const actor = { id: 'inside', x: window.x, y: building.height - 1, inside: building.id };
  const listener = { id: 'outside', ...toWorld(building, window.x, building.height + 1), inside: null };
  const room = { area: { byBuilding: new Map([[building.id, building]]) }, closed: new Set([building.id]), openWindows: new Set() };
  emit(room, actor, 'reload', 5000);
  const [behind] = audible(room, listener);
  room.openWindows.add(window.id);
  const [through] = audible(room, listener);
  assert.equal(through.kind, 'reload');
  assert(through.level > behind.level && through.level < 1);
  assert(!Object.hasOwn(through, 'x'), 'a sound cue does not reveal hidden player coordinates');
});

test('audible effects pan across the screen without coordinates',()=>{
  const room={area:{byBuilding:new Map(),wall:()=>null}};
  emit(room,{x:4,y:0,id:'a'},'inventory',0);
  const listener={x:0,y:0,id:'b'};
  assert.equal(audible(room,listener)[0].pan,0.8);
  assert.equal(audible(room,{...listener,x:8})[0].pan,-0.8);
  assert.equal(audible(room,{...listener,x:20}).length,0);
  const [back]=audible(room,listener,Math.PI);
  assert.equal(back.pan,-.8);
  assert.equal(back.level,audible(room,listener)[0].level);
  assert.deepEqual(Object.keys(back).sort(),['id','kind','level','pan']);
  room.effects[0].x=0;
  room.effects[0].y=4;
  assert.equal(audible(room,listener,Math.PI/2)[0].pan,-.8);
  assert.equal(audible(room,listener,-Math.PI/2)[0].pan,.8);
  assert.equal(audible(room,{...listener,y:20},Math.PI/2).length,0);
});
