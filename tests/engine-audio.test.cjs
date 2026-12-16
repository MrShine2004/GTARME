'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {catalog,models} = require('../dist/car-models.js');
const {transmission,engineState} = require('../dist/driving-physics.js');
const dt=1/30;

test('all production cars use transmission RPM, including R and neutral',()=>{
  for(const id of catalog){
    const model=models[id];
    const frame=(manual,pedal=0,speed=10)=>engineState({},model,{manual,pedal,speed},dt);
    assert.equal(frame(2).rpm,transmission(model,2,10).rpm,id);
    assert(frame(2).rpm>frame(4).rpm,id);
    assert.equal(frame(0).rpm,850);
    assert(frame(0,1,0).rpm>5000);
    assert(frame(-1,1,-3).load>0);
    assert.equal(frame(2,-1).load,0);
    assert.equal(frame(2,0.5).gear,2);
  }
});

test('load responds to terrain and throttle at constant road speed',()=>{
  const read=(pedal,slope,boost=false)=>engineState({},models.vaz2107,{speed:12,manual:2,pedal,slope,boost},dt);
  assert(read(1,0.1).load>read(1,-0.1).load);
  assert(read(1,0,true).load>read(1,0).load);
  assert.equal(read(0,0.1).load,0);
  assert.equal(read(1,0).rpm,read(0,0).rpm);
});

test('upshift interrupts torque and drops RPM without hunting',()=>{
  for(const id of catalog){
    const model=models[id], state={};
    const update=(speed,pedal)=>engineState(state,model,{speed,pedal},dt);
    const threshold=transmission(model,1,0).limit*5700/6400;
    update(threshold-0.1,1);
    const before=state.rpm;
    update(threshold+0.1,1);
    assert.equal(state.gear,2,id);
    assert(state.cut>0 && state.load<0.4 && state.rpm<before,id);
    for(let i=0;i<60;i++)assert.equal(update(threshold,1).gear,2,id);
    assert(state.load>0.6 && !state.cut);
    assert.equal(update(-2,-1).gear,-1);
  }
});
