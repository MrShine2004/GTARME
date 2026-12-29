'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunlight, extend, edges, cast, viewport, vehicle } = require('../dist/scene-light.js');
const meter = require('../dist/frame-meter.js');

test('shadow length uses solar elevation, world axes and metres, including sunrise and night', () => {
  const sun = { east: 1, north: 0, altitude: 45 };
  const ray = sunlight(sun, 0.6, 0.5);
  assert.ok(Math.abs(ray.x+2) < 1e-9);
  assert.equal(ray.strength, 0.6);
  assert.ok(sunlight({ east:0, north:1, altitude:1 },1,1).y <= 2.6);
  assert.ok(Math.abs(sunlight({...sun, altitude:90},1,1).x) < 1e-9);
  assert.equal(sunlight(sun,0,1), null);
  assert.equal(sunlight({...sun,altitude:-1},1,1), null);
  const box = {left:10, right:20, top:30, bottom:40};
  assert.deepEqual(extend(box,-7,5), {left:10,right:27,top:25,bottom:40});
});

test('exterior walls and courtyards cast in the same direction for either ring orientation', () => {
  const outer = [[0,0],[8,0],[8,8],[0,8],[0,0]], hole = [[2,2],[6,2],[6,6],[2,6]];
  for (const a of [outer, outer.toReversed()]) for (const b of [hole,hole.toReversed()]) {
    const sides = edges([a,b]);
    assert.equal(sides.length,8);
    const quads = [];
    const path = { moveTo(x,y){ quads.push([[x,y]]); }, lineTo(x,y){ quads.at(-1).push([x,y]); }, closePath(){} };
    cast(path, sides, 1, 0);
    assert.deepEqual(quads.map(q=>q.map(([x])=>x)), [[8,8,9,9],[2,2,3,3]]);
  }
});

test('diagonal view culls empty corners while retaining off-screen roofs and shadows', () => {
  const b = (x,y) => ({left:x-1, right:x+1, top:y-1, bottom:y+1});
  const visible = viewport({x:0,y:0,yaw:Math.PI/4},100,50);
  assert.ok(!visible(b(76,76),0));
  assert.ok(visible(b(76,76),60));
  assert.ok(visible(b(76,76),0,-45,-45));
  assert.ok(!visible(b(76,76),0,45,45));
  assert.ok(visible(b(20,-20),0));
});

test('turning the chassis keeps the cast shadow pointing away from the sun', () => {
  for (const angle of [0,0.7,Math.PI/2,Math.PI]) {
    const shapes = [];
    const ctx = {save(){},restore(){},rotate(){},beginPath(){},rect(...args){shapes.push(args);},fill(){},globalAlpha:1};
    vehicle(ctx,angle,4,2,1.5,{ x:-1, y:0, strength:1 });
    const [x,y,w,h] = shapes[0], u = x+w/2, v = y+h/2;
    assert.ok(Math.abs(u*Math.sin(angle)+v*Math.cos(angle)) < 1e-8);
    assert.ok(Math.abs(u*Math.cos(angle)-v*Math.sin(angle)+0.81) < 1e-8);
  }
});

test('frame meter counts renders, separates idle survey and forgets pauses', () => {
  const m = meter.create();
  assert.equal(m.record(0,'drive'),null);
  for (let i=1;i<95;i++) m.record(i*15,'drive');
  assert.deepEqual(m.record(1510,'drive'),{fps:63,p95:15});
  assert.equal(m.record(2000,'idle'),null);
  for (let t=2150;t<3500;t+=150) m.record(t,'idle');
  assert.deepEqual(m.record(3500,'idle'),{fps:7,p95:150});
  m.reset();
  assert.equal(m.record(18000,'idle'),null);
});
