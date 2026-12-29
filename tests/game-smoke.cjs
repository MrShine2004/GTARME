'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
let namedDraws = 0;
let paintCalls = null;
const imageDraws = new Set();
class MockPath { moveTo(...a) { valid(a); } lineTo(...a) { valid(a); } quadraticCurveTo(...a) { valid(a); } rect(...a) { valid(a); } closePath() {} }
const gradient = { addColorStop() {} };
function valid(args) { assert(!args.some((v) => typeof v === 'number' && !Number.isFinite(v)), 'Invalid canvas coordinate'); }
const alphaStack = [];
const ctx = new Proxy({ globalAlpha: 1 }, { get(target, key) {
  if (key === 'save') return () => alphaStack.push(target.globalAlpha);
  if (key === 'restore') return () => { target.globalAlpha = alphaStack.pop() ?? 1; };
  if (key === 'measureText') return (text) => ({width: text.length * 6});
  if (key === 'createImageData') return (width,height) => ({data:new Uint8ClampedArray(width*height*4)});
  if (typeof key === 'string' && key.startsWith('create')) return () => gradient;
  return target[key] || ((...args) => {
    valid(args);
    if (paintCalls) paintCalls.push({ key, args, fill: target.fillStyle, stroke: target.strokeStyle });
    if (key === 'drawImage') {
      namedDraws += 1;
      if (args[0].filename) imageDraws.add(args[0].filename);
    }
  });
} });
class Element {
  constructor(id) {
    this.id=id;
    this.events=new Map();
    this.attributes=new Map();
    this.style={setProperty:(key,value)=>this.attributes.set(key,value)};
    this.dataset={};
    this.classList={ add(){},remove(){},toggle(){} };
    this.children=[];
    this.textContent='';
    this.value=id==='carColor'?'#25282b':id==='trafficDensity'?'35':'';
    this.hidden=['surveyPanel','mapPanel','settingsPanel','ferryPrompt'].includes(id);
  }
  addEventListener(type,handler) { if (!this.events.has(type)) this.events.set(type,[]);this.events.get(type).push(handler); }
  dispatch(type,event={}) { for(const handler of this.events.get(type)||[]) handler({ preventDefault(){}, target:this, ...event }); }
  closest(){return this;}
  focus(){document.activeElement=this;}
  matches(){return false;}
  getBoundingClientRect(){return {left:0,top:0,width:this.id==='gameCanvas'?1360:this.id==='miniMap'?220:800,height:this.id==='gameCanvas'?780:this.id==='miniMap'?138:620};}
  after(){}
  getContext(kind){return kind==='webgl'?null:ctx;}
  setAttribute(key,value){this.attributes.set(key,value);}
  showModal(){this.open=true;}
  close(){this.open=false;}
  setPointerCapture(){}
  append(...nodes){this.children.push(...nodes);}
  prepend(...nodes){this.children.unshift(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  querySelector(selector){return this.queries?.get(selector) ?? null;}
  querySelectorAll(){return [];}
}
class Image extends Element {
  constructor(){super('image');}
  set src(x){assert(fs.existsSync('dist/'+x));this.filename=x;this.width=2496;this.height=2800;this.dispatch('load');}
}
const markup = fs.readFileSync('dist/index.html','utf8');
const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map(([_,id])=>[id,new Element(id)]);
const elements = Object.fromEntries(ids);
const controls = ['up','down','left','right','brake'].map((action) => { const el=new Element(action); el.dataset.action=action;return el; });
const document = new Element('document');
document.documentElement = new Element('html');
document.hidden = true;
document.queries = new Map(['main', '.game', '.navigation', '.nitro-readout', '.car-name'].map((name) => [name, new Element(name)]));
elements.mapPanel.queries = new Map([['.map-actions', new Element('.map-actions')]]);
document.createElement = (tag) => new Element(tag);
document.createElementNS = (_,tag) => new Element(tag);
document.getElementById = (id) => elements[id] || null;
document.querySelectorAll = selector => selector==='[data-action]' ? [...controls,elements.touchFire] : controls;
elements.touchFire.dataset.action='fire';
const window = new Element('window');
window.setTimeout=setTimeout;
window.devicePixelRatio=1;
window.location={protocol:'file:', search:''};
const storage=new Map();
window.localStorage={getItem:(key)=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:(key)=>storage.delete(key)};
storage.set('hm-drive-yandex-key', 'legacy-override');
storage.set('hm-drive-yandex-world', 'off');
storage.set('hm-drive-satellite-season', 'winter');
storage.set('hm-drive-traffic', '0');
const queue=[];
const sandbox = { window, document, location:window.location, Image, console, performance, URLSearchParams, atob,
  setTimeout, clearTimeout, Path2D:MockPath, requestAnimationFrame:(handler)=>queue.push(handler) };
vm.createContext(sandbox);
const boot = performance.now();
for (const match of markup.matchAll(/<script src="([^"]+)" defer>/g)) {
  const script=match[1];
  let code=fs.readFileSync('dist/'+script,'utf8');
  if (script === 'game.js') code=code.replace(/\}\)\(\);\s*$/, `window.test = {
    streetInteraction, fleetById, safeVehicleExit, worldActors, walkInput, worldPointAtScreen,
    paintBuildingFootprint, satelliteSceneCache, pedestrian, action, car, camera, blocked, hitsBuilding, detailAround, dry, roads, segments, tiles, roadClearance, width, height, multiplayerPlayers,
    placeTestTree(tree) { vegetation.set(tileKey(columnAt(tree.x), rowAt(tree.y)), [tree]); },
    ferryRoutes, traffic, destinations, travelPosition, mapTransform, overviewView, reset, boardFerry,
    updateCrossing, paintScene, paintPedestrian, cameraTargetZoom, pickMapPoint, localImagery, drivingSatellite, mapSatellite,
    survivalPace, updateSurvivalPace, receiveSurvival, anomalyMotion, followGuide,
    setSurvivalForControls(self) { survivalWorld = { self }; playerMode = 'foot'; },
    get crossing() { return crossing; }, get start() { return selectedStart; }, get color() { return carColor; }
  }; })();`);
  vm.runInContext(code,sandbox,{filename:script});
  if (script === 'geo-chunks.js') {
    window.DriveGeoChunks.create = ({ manifest, attach }) => {
      const loaded = new Set();
      return { ensure(box) {
        for (const { filename, region } of window.DriveGeography.filesIn(manifest, box)) {
          if (loaded.has(filename)) continue;
          attach(JSON.parse(fs.readFileSync('dist/' + filename, 'utf8')), region);
          loaded.add(filename);
        }
        return true;
      } };
    };
  }
}
const ready = performance.now() - boot;
const city=window.DistrictData, game=window.test, car=game.car;
assert.equal(storage.has('hm-drive-yandex-key'), false, 'legacy key override is removed');
assert.equal(storage.has('hm-drive-satellite-season'), false, 'legacy winter setting is removed');
{
  const calls = [];
  const ctx = new Proxy({}, {get: (_,key) => () => calls.push(key)});
  for (const enabled of [false,true]) {
    game.satelliteSceneCache.set('probe',true);
    elements.overlayOutlines.checked=enabled;
    elements.overlayOutlines.dispatch('change');
    assert.equal(game.satelliteSceneCache.size,0);
    assert.equal(storage.get('hm-drive-overlay-outlines'),enabled?'on':'off');
    for (const fill of [false,true]) {
      calls.length=0;
      game.paintBuildingFootprint(ctx,{x:0,y:0,width:4,height:4},fill);
      game.paintBuildingFootprint(ctx,{points:true,rings:[[0,0,4,0,4,4]]},fill);
      for (const method of ['stroke','strokeRect']) assert.equal(calls.includes(method),enabled);
      for (const method of ['fill','fillRect']) assert.equal(calls.includes(method),fill);
    }
  }
}
const firstHud=elements.hudMode.value;
const layouts=new Set();
for(let i=0;i<3;i++){
  elements.hudSwitch.dispatch('click');
  layouts.add(elements.hudMode.value);
}
assert.equal(layouts.size,3);
assert.equal(elements.hudMode.value,firstHud);
elements.showRadar.checked=false;
elements.showRadar.dispatch('change');
elements.showRadar.checked=true;
elements.showRadar.dispatch('change');
assert.equal(elements.imageryMode.value, 'archive');
assert(elements.earthDestination.children.some(option => option.value === 'paris'));
elements.mapButton.dispatch('click');
elements.earthToggle.dispatch('click');
elements.earthDestination.value = 'paris';
elements.earthDestination.dispatch('change');
assert.equal(elements.earthOpenDestination.disabled, false);
elements.earthOpenDestination.dispatch('click');
assert.equal(elements.mapRegion.value, 'paris');
assert.equal(elements.earthAtlas.hidden, true);
elements.closeMapButton.dispatch('click');
game.paintScene(0.016);
assert.match(elements.localSatelliteStatus.textContent, /10 м\/пиксель/, 'native local imagery loads in Kozmodemyansk');
assert([...imageDraws].some((filename) => filename.startsWith('worldcover-kozmodemyansk-')));

const geoGrid = window.DriveGeography.world(city);
const boundary = geoGrid.toWorld(47.943333333333335, 56.63);
game.reset({ x: boundary.x - 100, y: boundary.y, angle: 0 });
const crossed = new Set();
for (let i = 0; i < 120; i++) {
  car.x += 2;
  imageDraws.clear();
  game.paintScene(1 / 120);
  assert(imageDraws.size > 0, `a photograph is drawn throughout the drive, frame ${i}`);
  imageDraws.forEach((filename) => crossed.add(filename));
}
assert.deepEqual([...crossed], ['sentinel-yoshkar-summer-1-1.webp', 'sentinel-yoshkar-summer-2-1.webp']);
elements.imageryMode.value = 'vector';
elements.imageryMode.dispatch('change');
imageDraws.clear();
game.paintScene(1 / 120);
assert.equal(imageDraws.size, 0);
elements.imageryMode.value = 'archive';
elements.imageryMode.dispatch('change');
assert.equal(storage.get('hm-drive-imagery'), 'archive');
game.reset();

elements.explorationToggle.dispatch('click');
const treeArt = window.CityArt;
const drawTree = treeArt.drawTree, drawTreeShadow = treeArt.drawTreeShadow, drawCar = treeArt.drawCar;
const tree = { x: car.x + 3.9, y: car.y, size: 4.5, variant: 0 };
game.placeTestTree(tree);
const mark = (key, detail) => paintCalls.push({ key, detail });
treeArt.drawTree = (ctx, x, y, size, variant, season, snow, detail, opacity, pixelScale, ...extras) => {
  if (x === tree.x && y === tree.y) mark('crown', opacity);
  return drawTree(ctx, x, y, size, variant, season, snow, detail, opacity, pixelScale, ...extras);
};
treeArt.drawTreeShadow = (...args) => {
  if (args[1] === tree.x && args[2] === tree.y) mark('tree-shadow');
  drawTreeShadow(...args);
};
const modelCar = sandbox.window.WorldVolume.car;
sandbox.window.WorldVolume.car = (...args) => { mark('car'); modelCar(...args); };
treeArt.drawCar = (...args) => { mark('car'); drawCar(...args); };
for (const [transport, altitude] of [['helicopter', 3], ['plane', 32]]) {
  game.multiplayerPlayers.set(transport, { x: car.x, y: car.y, mode: 'transport', angle: 0, transport, altitude });
}
paintCalls = [];
game.paintScene(0.016);
const painted = (key, fill) => paintCalls.findIndex((call) => call.key === key && (fill === undefined || call.fill === fill));
const crown = painted('crown');
assert(crown > painted('car') && painted('car') > painted('tree-shadow') && painted('tree-shadow') >= 0);
assert(painted('fill', '#e6ead8') >= 0 && painted('fill', '#e6ead8') < crown, 'a low helicopter is below the canopy');
assert(painted('fill', '#eaf0e4') > crown, 'a high plane is above the canopy');
assert(paintCalls[crown].detail > 0 && paintCalls[crown].detail < 0.75, 'the nearby crown still reveals the local car');
paintCalls = null;
sandbox.window.WorldVolume.car = modelCar;
Object.assign(treeArt, { drawTree, drawTreeShadow, drawCar });
game.multiplayerPlayers.clear();
elements.explorationToggle.dispatch('click');

let readyTiles = 4;
const positions = [];
const projection = { toGlobalPixels: ([lat, lon], zoom) => [lon * 2 ** zoom, -lat * 2 ** zoom] };
const provider = {
  options: { get: () => projection },
  container: { fitToViewport() {} },
  layers: { each: (visit) => visit({ getTileStatus: () => ({ readyTileNumber: readyTiles, totalTileNumber: 4 }) }) },
  setGlobalPixelCenter(center, zoom) {
    positions.push(center[0] / 2 ** zoom);
    return Promise.resolve();
  },
};
game.drivingSatellite.setMap(provider);
const tileClock = Math.ceil(performance.now());
game.drivingSatellite.update({ x: car.x, y: car.y, scale: 4, width: 960, height: 540, pixelRatio: 1 }, tileClock);
game.drivingSatellite.check(tileClock + 100);
assert.equal(game.drivingSatellite.active, false);
game.drivingSatellite.check(tileClock + 500);
assert.equal(game.drivingSatellite.active, true);
readyTiles = 3;
game.drivingSatellite.check(tileClock + 700);
game.drivingSatellite.check(tileClock + 1900);
assert.equal(game.drivingSatellite.active, true, 'one delayed tile does not blink the full basemap');
game.drivingSatellite.check(tileClock + 2500);
assert.equal(game.drivingSatellite.active, true);
readyTiles = 1;
game.drivingSatellite.check(tileClock + 2700);
game.drivingSatellite.check(tileClock + 5700);
assert.equal(game.drivingSatellite.active, false, 'fallback after tile availability stops recovering');
readyTiles = 4;
game.drivingSatellite.check(tileClock + 6000);
assert.equal(game.drivingSatellite.active, false, 'a single positive sample does not switch back');
game.drivingSatellite.check(tileClock + 6400);
assert.equal(game.drivingSatellite.active, true);
const updateArchive = game.localImagery.update;
let archiveRequests = 0;
game.localImagery.update = () => { archiveRequests++; };
game.paintScene(1/60);
assert.equal(archiveRequests, 0, 'online imagery does not prepare a second background');
game.localImagery.update = updateArchive;
positions.length = 0;
game.drivingSatellite.setMap(provider);
game.camera.yaw=Math.PI/2;
elements.cameraTilt.value='60';
elements.cameraTilt.dispatch('change');
elements.imageryMode.value = 'auto';
elements.imageryMode.dispatch('change');
assert.equal(game.camera.yaw,0,'online provider always faces north');
assert.equal(elements.cameraTilt.value,'35');
assert(elements.followCamera.disabled);
for (let i = 0; i < 10; i++) {
  car.x += 2;
  game.paintScene(1 / 120);
}
assert(positions.length >= 1 && positions.length < 10, 'CSS follows render motion between SDK recenter calls');
assert(positions.every((position, i) => !i || position > positions[i - 1]));
game.drivingSatellite.setMap(null);
elements.imageryMode.value = 'archive';
elements.imageryMode.dispatch('change');
assert.equal(elements.cameraTilt.value,'60','going back to local imagery restores the local tilt');
assert(!elements.followCamera.disabled);
elements.cameraTilt.value='0';
elements.cameraTilt.dispatch('change');
game.reset();

const cityPoint = window.DriveGeography.world(city).toWorld(47.8870, 56.6308);
game.detailAround(cityPoint);
const outlines = new Set([...game.tiles.values()].flatMap((tile) => tile.buildings || []));
const outline = [...outlines].find(({ rings }) => rings?.[0]?.some(([x, y]) => x === 140291.2 && y === 80509.1));
assert(outline, 'the Yoshkar-Ola footprint is in the same tiles the canvas uses');
const wallY = (outline.bounds.top + outline.bounds.bottom) / 2;
const wallStart = outline.bounds.left - 1;
const wallEntry = window.DriveGeography.rayBuilding(outline.rings, wallStart, wallY, 1, 0, outline.width + 5);
assert(wallEntry > 0);
assert(game.hitsBuilding(wallStart + wallEntry + 0.01, wallY), 'the rendered footprint is a client collision obstacle');
assert.equal(elements.carModel.children.length, 20, 'all cars are selectable');
assert.equal(game.color,'#25282b');
assert.equal(city.metersPerUnit,1);
assert.equal(game.blocked(car.x,car.y,car.angle), false, 'spawn obstructed');
assert(game.roadClearance(car.x,car.y)<0,'spawn on road');
assert(game.roads.length>=4000);
assert(game.destinations.length>220);
const spawn={...car};
let now=4;
function run(count) {
  for (let i=0;i<count;i++) {
    const input=queue.splice(0);
    assert(input.length>0);
    for(const callback of input) callback(now);
    now+=1000/60;
  }
}
const down=(code) => document.dispatch('keydown',{code});
const up=(code) => document.dispatch('keyup',{code});
const first=performance.now();
run(5);
const firstFrames=performance.now()-first;
assert.equal(Number(elements.speedValue.textContent),0);
assert(elements.miniMapScale.textContent.includes('м'));
assert(namedDraws>0);
{
  const point={pointerId:7,button:2,buttons:2,pointerType:'mouse',clientX:240,clientY:550};
  elements.gameCanvas.dispatch('pointerdown',point);
  document.dispatch('pointermove',{...point,clientX:240+Math.PI/0.012,clientY:210});
  elements.gameCanvas.dispatch('pointerup',point);
  run(2);
  assert.equal(elements.cameraBearing.textContent,'270°');
  assert.equal(elements.cameraTilt.value,'60');
  const target=game.worldPointAtScreen(680+100,780*0.53);
  assert(Math.abs(target.x-game.camera.x)<1e-6);
  assert(Math.abs(target.y-game.camera.y+100/game.camera.zoom)<1e-6);
  down('KeyW');
  const input=game.walkInput();
  up('KeyW');
  assert(Math.abs(input.x+1)<1e-8 && Math.abs(input.y)<1e-8);
  assert.equal(car.speed,0,'looking around leaves the vehicle at rest');
  down('KeyY');up('KeyY');run(3);
  assert(elements.followCamera.checked);
  assert.equal(storage.get('hm-camera-follow'),'on');
  down('Home');up('Home');run(2);
  assert.equal(game.camera.yaw,0);
  assert(!elements.followCamera.checked && elements.cameraNorth.hidden);
  elements.cameraTilt.value='0';
  elements.cameraTilt.dispatch('change');
}
down('KeyW');run(100);up('KeyW');
assert(car.speed>3,'accelerates');
assert(Number(elements.speedValue.textContent)>10);
assert(Math.hypot(car.x-spawn.x,car.y-spawn.y)>2);
const steering=car.angle;
down('ArrowRight');run(27);up('ArrowRight');
assert(Math.abs(car.angle-steering)>0.1,'steering');
const beforeBraking = Math.abs(car.speed);
down('Space');run(50);up('Space');
assert(Math.abs(car.speed) < beforeBraking,'handbrake slows the car');
const face = wallStart + wallEntry;
const approach = [5, 6, 7, 8, 9].map((gap) => ({ x: face - gap, y: wallY, angle: 0 }))
  .find(({ x, y, angle }) => !game.blocked(x, y, angle));
assert(approach, 'there is a clear approach to the Yoshkar-Ola building');
game.reset(approach);
car.speed = 13;
down('KeyW'); run(55); up('KeyW');
assert(car.x > approach.x + 0.5 && car.x < face, 'the car reaches the real building without passing through');
const atWall = car.x;
down('KeyS'); run(110); up('KeyS');
assert(car.speed < -0.45 && car.x < atWall - 0.3, 'the car can reverse away from the real building after impact');
game.reset();
for (const model of window.DriveCars.catalog) {
  elements.carModel.value = model;
  elements.carModel.dispatch('change');
  game.reset();
  down('KeyW'); run(8); up('KeyW');
  const normalSpeed = car.speed;
  game.reset();
  const beforeBoost = Number.parseInt(elements.nitroPercent.textContent);
  down('KeyW'); down('ShiftLeft'); run(8); up('ShiftLeft'); up('KeyW');
  assert(car.speed > normalSpeed, `${model}: NOS accelerates more than throttle alone`);
  assert(Number.parseInt(elements.nitroPercent.textContent) < beforeBoost, `${model}: NOS uses charge`);
}
elements.carModel.value = 'vaz';
elements.carModel.dispatch('change');
game.reset();
elements.vehicleToggle.dispatch('click'); run(6);
assert(document.querySelector('.nitro-readout').hidden, 'NOS hidden when walking');
{
  // A passing driver within reach previously took precedence even while the
  // mobile button offered a return to the player's own car.
  const drivingZoom = game.camera.mode;
  const walkingZoom = game.camera.walkingMode;
  assert(walkingZoom > drivingZoom);
  elements.zoomInButton.dispatch('click');
  assert.equal(game.camera.walkingMode,walkingZoom+1);
  assert.equal(game.camera.mode,drivingZoom);
  elements.zoomOutButton.dispatch('click');
  const findSite = game.worldActors.findNearby;
  const passing = {type:'car', id:'passing', model:'vaz',angle:car.angle,npcDriver:true};
  const gapHome = Math.hypot(game.pedestrian.x-car.x,game.pedestrian.y-car.y);
  game.worldActors.findNearby=()=>passing;
  Object.assign(passing,{x:game.pedestrian.x+gapHome+0.2,y:game.pedestrian.y});
  assert.equal(game.streetInteraction().kind,'personal');
  passing.x=game.pedestrian.x+0.6;
  assert.equal(game.streetInteraction().kind,'personal','stay at the same door while another vehicle passes');
  const startX=game.pedestrian.x;
  game.pedestrian.x+=1;
  assert.equal(game.streetInteraction().kind,'site','a step toward the other vehicle changes the target');
  game.pedestrian.x=startX;
  const driver={...car,type:'car'};
  const door=game.safeVehicleExit(driver);
  assert(door);
  Object.assign(passing,{x:door.x,y:door.y});
  game.fleetById.set(passing.id,passing);
  const alternate=game.safeVehicleExit(driver);
  assert(!alternate || Math.hypot(door.x-alternate.x,door.y-alternate.y)>1.4);
  game.fleetById.delete(passing.id);
  passing.x=game.pedestrian.x+gapHome+0.2;
  run(7);
  assert.equal(elements.touchInteract.textContent,'Сесть');
  elements.vehicleToggle.dispatch('click'); run(8);
  game.worldActors.findNearby=findSite;
  assert(!document.querySelector('.nitro-readout').hidden,'return to personal car without grabbing a passerby');
}
game.reset(); run(6);
assert(!document.querySelector('.nitro-readout').hidden, 'NOS visible in the car');
elements.calmCamera.checked=true;
elements.calmCamera.dispatch('change');
assert.equal(storage.get('hm-calm-camera'),'on');
Object.assign(game.camera,{ x:car.x - 1000, y:car.y });
car.speed=25;
game.paintScene(1/60);
assert(Math.abs(game.camera.x-car.x)<1e-6,'relocation snaps without traversing the intervening map');
car.angle+=Math.PI;
game.paintScene(1/60);
assert(Math.abs(game.camera.x-car.x)+Math.abs(game.camera.y-car.y)<1e-6,'no pan from turning alone');
game.reset();
elements.gameMenuButton.dispatch('click');
assert.equal(elements.fullscreenButton.hidden,true,'hide fullscreen control when API unavailable');
assert.equal(elements.fullscreenHint.hidden,false);
elements.closeGameMenu.dispatch('click');
elements.settingsButton.dispatch('click');
assert(elements.settingsPanel.open);
const qualityOptions = elements.graphicsQuality;
assert.equal(qualityOptions.value, 'balanced');
window.devicePixelRatio = 2;
for (const [quality, expectedWidth] of [['performance', 1360], ['balanced', 2040], ['detail', 2720]]) {
  qualityOptions.value = quality;
  qualityOptions.dispatch('change');
  assert.equal(elements.gameCanvas.width, expectedWidth);
  assert.equal(storage.get('hm-drive-graphics'), quality);
}
window.devicePixelRatio = 1;
qualityOptions.value = 'balanced';
qualityOptions.dispatch('change');
elements.carColor.value='#0c7945';elements.carColor.dispatch('input');
assert.equal(game.color,'#0c7945');
assert.equal(storage.get('hm-drive-color'),'#0c7945');
elements.trafficDensity.value='0';elements.trafficDensity.dispatch('input');
assert.equal(game.traffic.vehicles.length,0);
assert.equal(elements.trafficDensityValue.textContent,'0 %');
elements.closeSettingsButton.dispatch('click');
assert(!elements.settingsPanel.open);
for(let i=0;i<22;i++)elements.gameCanvas.dispatch('wheel',{deltaY:155});
assert.equal(game.camera.mode,0);
assert(elements.surveyPanel.hidden && !elements.mapPanel.open,'scrolling past the limit stays in gameplay');
down('KeyM');run(3);
assert(!elements.surveyPanel.hidden);
down('KeyM');run(2);
assert(elements.surveyPanel.hidden);
elements.mapButton.dispatch('click');run(3);
assert(elements.mapPanel.open);
assert(elements.overviewMapScale.textContent.includes('км'));
assert.equal(elements.overviewImageryStatus.textContent, 'Снимки Copernicus Sentinel‑2');
assert([...imageDraws].some((filename) => filename.startsWith('worldcover-mari-el-3-0')),
  'fit-to-map imagery loads the other end of the republic independently of the player');
const target=game.destinations.find((p)=>p.name==='Микряково');
assert(target);
assert(elements.destinationResults.children.length <= 60);
elements.destinationFilter.value='микрЯково';
elements.destinationFilter.dispatch('input');
assert.equal(elements.destinationResults.children[0].textContent,target.name);
elements.destinationSelect.value=String(game.destinations.indexOf(target));elements.destinationSelect.dispatch('change');
assert.equal(elements.travelButton.disabled,false);
elements.travelButton.dispatch('click');run(3);
assert(!elements.mapPanel.open);
assert(Math.hypot(target.x-car.x,target.y-car.y)<350,'travel to settlement');
assert(game.roadClearance(car.x,car.y)<0&&game.dry(car.x,car.y));
elements.mapButton.dispatch('click');run(2);
elements.mapZoomIn.dispatch('click');run(2);
assert(game.overviewView.zoom>1,'zoom in');
const oldZoom=game.overviewView.zoom;
for(let i=0;i<18;i++)elements.mapZoomIn.dispatch('click');
assert.equal(game.mapTransform(800,620,true).scale,48,'street scale in a large region');
assert(elements.mapZoomIn.disabled && elements.mapPanel.open);
run(3);
assert.match(elements.overviewMapScale.textContent,/ [12] м$/);
elements.mapZoomOut.dispatch('click');
assert(!elements.mapZoomIn.disabled && elements.mapPanel.open);
game.overviewView.zoom=oldZoom;
const p=game.travelPosition(target);
const transform=game.mapTransform(800,620,true);
const click={x:p.x*transform.scale+transform.left, y:p.y*transform.scale+transform.top};
game.pickMapPoint(click);
assert.equal(elements.spawnButton.disabled,false);
elements.spawnButton.dispatch('click');run(2);
assert(!elements.mapPanel.open);
assert(Math.hypot(p.x-car.x,p.y-car.y)<25,'map pick start');
const selected={...car};
down('KeyW');run(30);up('KeyW');down('KeyR');run(1);
assert.equal(car.x,selected.x,'R to chosen start');
const route=game.ferryRoutes.find((r)=>r.name.includes('Коротни'));
assert(route,'real two-bank ferry is usable');
for(let i=0;i<2;i++){
 const from=route.landings[i],to=route.landings[1-i];
 game.reset(from);run(6);
 assert.equal(elements.ferryPrompt.hidden,false,'ferry prompt at both docks');
 elements.ferryButton.dispatch('click');
 assert(game.crossing,'board');
 for(let step=0;step<40 && game.crossing;step++)game.updateCrossing(1);
 assert(!game.crossing);
 assert.equal(car.x,to.x,'disembark on other bank');
 assert.equal(car.y,to.y);
 assert(game.dry(car.x,car.y));
}
const stickControl = elements.touchStick;
stickControl.dispatch('pointerdown', { pointerId: 1, clientX: 400, clientY: 570 });
run(25);
assert(car.speed < 0, 'the joystick backs up');
stickControl.dispatch('pointermove', { pointerId: 1, clientX: 535, clientY: 535 });
run(7);
assert(car.steering > 0, 'the same pointer steers while in reverse');
stickControl.dispatch('pointercancel', { pointerId: 1 });
assert.equal(elements.touchKnob.style.transform, 'translate(-50%, -50%)');
assert.equal(elements.soundButton.attributes.get('aria-pressed'), 'true', 'sound is enabled by default');
assert(namedDraws>200);
down('KeyE');up('KeyE');
const finger={pointerId:5,clientX:480,clientY:320};
elements.touchFire.dispatch('pointerdown',finger);
elements.touchFire.dispatch('pointermove',{...finger,clientY:299});
assert.equal(game.action('fire'),false);
assert.equal(game.pedestrian.angle,-Math.PI/2);
elements.touchFire.dispatch('pointermove',{...finger,clientY:272});
stickControl.dispatch('pointerdown',{pointerId:1,clientX:780,clientY:310});
assert.equal(game.pedestrian.angle,-Math.PI/2);
assert.equal(game.action('fire'),true);
elements.touchFire.dispatch('pointercancel',finger);
stickControl.dispatch('pointercancel',{pointerId:1});
assert.equal(game.action('fire'),false);
down('KeyE');up('KeyE');
elements.survivalMenu.hidden = elements.survivalInventory.hidden = true;
const survivor = { gait: 'walk' };
game.setSurvivalForControls(survivor);
assert.equal(game.survivalPace(), 'walk', 'walking is the default pace');
down('KeyX');
assert.equal(game.survivalPace(), 'slow', 'holding X requests a quiet step');
up('KeyX');
assert.equal(game.survivalPace(), 'walk', 'releasing X returns to a walk');
down('ShiftLeft');
assert.equal(game.survivalPace(), 'sprint', 'Shift requests sprinting');
down('KeyC');
assert.equal(game.survivalPace(), 'crouch', 'crouching takes priority over sprint');
assert.equal(game.survivalPace(false), 'crouch', 'crouching is retained when a menu pauses movement');
up('ShiftLeft');
survivor.gait = 'crouch';
game.updateSurvivalPace();
assert.equal(elements.survivalPaceName.textContent, 'Крадётесь', 'the HUD reflects the server stance');
down('KeyC');
assert.equal(game.survivalPace(), 'walk', 'C also stands up');
elements.touchSurvivalPace.dispatch('click');
assert.equal(game.survivalPace(), 'slow', 'the touch control cycles to quiet walking');
elements.touchSurvivalPace.dispatch('click');
assert.equal(game.survivalPace(), 'crouch', 'the touch control cycles to crouching');
survivor.vehicle = 'test-vehicle';
survivor.seat = 0;
game.updateSurvivalPace();
assert(elements.touchSurvivalPace.hidden && !elements.touchBrake.hidden, 'seats restore the handbrake button');
assert(elements.touchNitro.hidden, 'driving in survival has neither sprint nor nitro');
survivor.seat = 1;
game.updateSurvivalPace();
assert(elements.touchBrake.hidden && elements.touchNitro.hidden, 'passengers cannot brake or sprint');
assert.equal(game.survivalPace(), 'walk', 'seats ignore the on-foot stance');
game.receiveSurvival(null);
game.setSurvivalForControls({ gait: 'walk' });
assert.equal(game.survivalPace(), 'walk', 'leaving survival clears toggled crouch');
const gains = [];
const param = () => ({ value: 0, calls: 0, setTargetAtTime(value) { this.value = value; this.calls++; },
  setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
const audioNode = () => ({ connect(node) { return node; }, start() {}, stop() {}, frequency: param(), Q: param() });
const tones = [], filters = [];
const mixer = window.GameAudio.create({
  sampleRate: 48000, currentTime: 0, destination: {},
  createBuffer: (channels, size) => ({ getChannelData: () => new Float32Array(size) }),
  createBiquadFilter() { const n=audioNode(); filters.push(n); return n; },
  createOscillator() { const n=audioNode(); tones.push(n); return n; },
  createBufferSource: audioNode,
  createGain() {
    const node = { ...audioNode(), gain: param() };
    gains.push(node.gain);
    return node;
  },
});
const soundFrame = { dt: 1 / 60, volume: 1, speed: 8, footSpeed: 0, windSpeed: 10, windLevel: 1, surface: 'pavement' };
mixer.update({ ...soundFrame, type: 'car' });
assert(gains[1].value > 0, 'car has an active engine voice');
const cabinCutoff = filters[0].frequency.value;
const volumeCalls=gains[0].calls;
for(let i=0;i<30;i++)mixer.update({...soundFrame,type:'car'});
assert.equal(gains[0].calls,volumeCalls,'steady volume does not schedule redundant Web Audio automation');
mixer.silence();
assert.equal(gains[0].value,0);
mixer.update({...soundFrame,type:'car'});
assert(gains[0].value>0,'unmuting restores automation');
const passing = (id,distanceM) => {
  mixer.update({ ...soundFrame, type:null, speed:0, dt:0.1,
    remote:{ type:'van', id, distanceM, speed:14, level:0.2, pan:0.5 } });
  return tones[0].frequency.value;
};
const steady = passing('a',12);
assert(filters[0].frequency.value > cabinCutoff);
assert(passing('a',10)>steady);
assert(passing('a',12)<steady);
assert.equal(passing('b',2),steady);
assert.equal(passing('b',22),steady);
mixer.update({ ...soundFrame, type:'car', lateralSpeed:5 });
const scrub = gains[3].value;
mixer.update({ ...soundFrame, type:'car', lateralSpeed:0 });
assert(scrub > gains[3].value);
mixer.update({ ...soundFrame, type: 'car', engineOff: true });
assert.equal(gains[1].value, 0, 'a stopped engine is silent while the car coasts');
assert(gains[3].value > 0, 'coasting retains tyre noise');
mixer.update({ ...soundFrame, type: 'mountainbike' });
assert.equal(gains[1].value, 0, 'mountain bike turns the engine voice off');
assert(gains[3].value > 0, 'mountain bike has its own rolling sound');
mixer.update({ ...soundFrame, type: null, windLevel: 0 });
assert.equal(gains[1].value + gains[3].value + gains[4].value, 0, 'no vehicle voice on foot and wind is independently adjustable');
assert.equal(window.GameAudio.surface('asphalt', { slush: 0.3 }, false), 'slush');
assert.equal(window.GameAudio.surface('asphalt', { snow: 0.8 }, true), 'floor');
mixer.update({...soundFrame,type:null,rain:1,rainLevel:1});
const outdoorRain=gains[5].value;
assert(outdoorRain>0);
mixer.update({...soundFrame,type:null,rain:1,rainLevel:1,indoor:true});
assert(gains[5].value>0 && gains[5].value<outdoorRain);
mixer.update({...soundFrame,type:null,rain:1,rainLevel:0});
assert.equal(gains[5].value,0);
const quietCount=gains.length;
mixer.update({...soundFrame,shotLevel:0});
mixer.play('pistol');
assert.equal(gains.length,quietCount,'muted reports do not start voices');
mixer.update({...soundFrame,shotLevel:1});
for(const effect of ['pistol','shotgun','revolver','carbine','sniper','pumpShotgun']){
  const n=gains.length;
  mixer.play(effect);
  assert(gains.length-n>=4 && gains.length-n<=6,'bounded report layers: '+effect);
}
const before = gains.length;
mixer.play('reload', 0.55);
assert.equal(gains.length - before, 3, 'reloading has its own timed cue');
for (const item of ['snacks', 'thermos', 'bandage', 'cloth', 'crowbar', 'flashlight', 'backpack']) {
  const count = gains.length;
  mixer.play(item);
  assert(gains.length > count, `${item} has an audible cue`);
}
const newWeapons = ['bat', 'hatchet', 'spear', 'revolver', 'crossbow', 'carbine', 'pumpShotgun'];
const silhouettes = new Set();
for (const weapon of newWeapons) {
  const count = gains.length;
  mixer.play(weapon);
  assert(gains.length > count, `${weapon} has an audible attack cue`);
  paintCalls = [];
  game.paintPedestrian({ x: 0, y: 0, angle: 0, held: weapon }, '#52add1');
  const parts = paintCalls.filter(({ key }) => key === 'fillRect').map(({ args, fill }) => [fill, ...args]);
  assert(parts.length > 0, `${weapon} is visible in the character's hands`);
  silhouettes.add(JSON.stringify(parts));
}
assert.equal(silhouettes.size, newWeapons.length, 'new weapons use distinct silhouettes');
game.setSurvivalForControls({ id: 'local', visionMode: 'thermal' });
paintCalls = [];
game.paintPedestrian({ id: 'visible', x: 0, y: 0, angle: 0, health: 2, zombie: true }, '#52add1');
assert(paintCalls.some(({ key, fill }) => key === 'fill' && fill === '#ffae49'), 'the thermal optic renders visible infected as warm silhouettes');
game.setSurvivalForControls({ gait: 'walk' });
const beforeBolt = gains.length;
mixer.play('reload-bolt');
assert(gains.length > beforeBolt, 'the crossbow has its own reload cue');
paintCalls = [];
const roomBounds = { left: 0, top: 0, right: 20, bottom: 20 };
const boltWorld = { bounds: roomBounds, openWorld: true, self: { inside: null }, simulationTime: 500,
  team: [], zombies: [], buildings: [], ground: [], vehicles: [],
  shots: [{ id: 1, started: 500, x: 8, y: 9, angle: 0, length: 4, inside: null, projectile: 'bolt' }],
};
let boltFrame = 1000;
sandbox.performance = { now: () => boltFrame };
window.SurvivalView.exterior(ctx, boltWorld, () => {}, () => {}, roomBounds, (actor) => actor);
const boltStart = paintCalls.findLast(({ key }) => key === 'lineTo');
assert.deepEqual(boltStart.args, [8, 9], 'the bolt begins at the weapon');
boltFrame += 160;
window.SurvivalView.exterior(ctx, boltWorld, () => {}, () => {}, roomBounds, (actor) => actor);
sandbox.performance = performance;
const boltTip = paintCalls.findLast(({ key }) => key === 'lineTo');
assert.deepEqual(boltTip.args, [12, 9], 'the bolt ends at the server-authoritative hit position');
assert.notEqual(boltTip.stroke, '#ffdb93', 'the bolt uses its own trace style');
paintCalls = null;
assert(window.test.cameraTargetZoom(720, 0, 5) > 2 * window.test.cameraTargetZoom(720, 0, 2));
const turningPatrol = game.anomalyMotion({ x: 20, y: 30, angle: 0, speed: 10 }, 0, 1, false, 0.1);
assert(turningPatrol.angle > 0 && turningPatrol.x === 20 && turningPatrol.y === 30);
const reversingPatrol = game.anomalyMotion({ x: 20, y: 30, angle: 0, speed: 10 }, -1, 0, false, 0.1);
assert(reversingPatrol.speed < 0 && reversingPatrol.x < 20);

for(const id of Object.keys(window.SurvivalItems)) {
  assert(markup.includes('<symbol id="item-'+id+'"'),'missing item icon '+id);
}
const inventoryElements = new Map();
const getInventory = (id) => {
  if (!inventoryElements.has(id)) inventoryElements.set(id, new Element(id));
  return inventoryElements.get(id);
};
getInventory('inventoryContext').hidden = true;
const inventoryActions = [];
const preferences = new Map([
  ['hm-inventory-order', JSON.stringify([null, null, null, null, null, null, null, null, null, 'bandage'])],
  ['hm-inventory-quick', JSON.stringify(['nightVision', 'thermos', 'bandage', 'raincoat', 'backpack'])],
]);
const inventory = window.GameInventory.create({
  get: getInventory, request: (type, item) => inventoryActions.push([type, item]),
  read: (key) => preferences.get(key), write: (key, value) => preferences.set(key, value),
});
const inventoryPlayer = {
  health: 3, handItem: 'nightVision', outerwear: 'raincoat', pack: true, slots: 10,
  inventory: { snacks: 1, thermos: 1, bandage: 1, raincoat: 1, crowbar: 1, nightVision: 1, backpack: 1 },
};
const backpackGrid = getInventory('inventoryGrid');
const label = (element) => element.attributes.get('aria-label');
inventory.render({ self: inventoryPlayer });
assert.equal(backpackGrid.children.length, 10, 'the backpack opens two additional inventory slots');
assert.equal(label(backpackGrid.children[9]), 'Бинт, 1', 'the expanded slot keeps its saved assignment');
for (let slot = 0; slot < 5; slot++) inventory.shortcut(slot);
assert.deepEqual(inventoryActions.splice(0), [['equip', 'nightVision'], ['use-item', 'thermos'], ['use-item', 'bandage'],
  ['equip', 'raincoat'], ['equip', 'backpack']]);

inventory.render({ self: { ...inventoryPlayer, pack: false, slots: 8 } });
assert.equal(backpackGrid.children.length, 8);
assert(backpackGrid.children.some((element) => label(element) === 'Бинт, 1'), 'shrinking moves the item out of the hidden slot');
const carriedPack = backpackGrid.children.find((element) => label(element) === 'Вместительный рюкзак, 1');
document.elementFromPoint = () => getInventory('inventoryBackpack');
document.dispatch('pointerdown', { target: carriedPack, button: 0, pointerId: 9, clientX: 0, clientY: 0 });
document.dispatch('pointermove', { pointerId: 9, clientX: 12, clientY: 10 });
document.dispatch('pointerup', { pointerId: 9, clientX: 12, clientY: 10 });
assert.deepEqual(inventoryActions, [['equip', 'backpack']], 'dragging the backpack to the back slot equips it');

const battleElements = new Map();
paintCalls = [];
window.SurvivalView.paintTracer(ctx, { x: 10, y: 2, angle: 0 }, 5, 0.2);
window.SurvivalView.paintTracer(ctx, { x: 10, y: 2, angle: 0 }, 5, 1);
const tracerHeads = paintCalls.filter(({ key }) => key === 'lineTo').map(({ args }) => args);
assert(tracerHeads[0][0] > 10 && tracerHeads[0][0] < tracerHeads[1][0], 'the tracer moves away from the weapon');
assert.deepEqual(tracerHeads[1], [15, 2], 'the tracer ends at the clipped impact distance');

const getBattle = (id) => {
  if (!battleElements.has(id)) battleElements.set(id, new Element(id));
  return battleElements.get(id);
};
const battleActions = [];
let battleWarnings = 0;
const battle = window.BattleUI.create({ get: getBattle, playerId: () => 'first', playerName: (id) => id,
  admit: () => '', show() {}, request: (action, code, options) => battleActions.push([action, code, options.format]),
  play: () => battleWarnings++,
});
getBattle('battleButton').dispatch('click');
getBattle('battleFormat').value = 'duo';
getBattle('battleQuick').dispatch('click');
getBattle('battleCode').value = '1234ABCD';
getBattle('battleJoin').dispatch('click');
getBattle('battlePractice').dispatch('click');
assert.deepEqual(battleActions, [['battle-quick', null, 'duo'], ['battle-join', '1234abcd', 'duo'], ['battle-practice', null, 'duo']]);
const lobbyView = { phase: 'lobby', code: '1234abcd', host: 'first', publicRoom: false, format: 'duo', teamSize: 2, limit: 12,
  participants: ['first', 'second', 'third'].map((id) => ({ id, ready: true, team: null, alive: true })) };
battle.receive({ ...lobbyView, participants: lobbyView.participants.slice(0, 1) });
assert.match(battle.summary(), /1 из 12 мест · минимум 2 игрока/);
assert.equal(getBattle('battleStart').disabled, true);
assert.equal(getBattle('battlePractice').hidden, false);
battle.receive(lobbyView);
assert.equal(getBattle('battleRoster').children.length, 3, 'private lobby shows the ready participants');
assert.equal(getBattle('battleStart').disabled, false, 'ready private lobby with more than one team can start');
assert.equal(getBattle('battleStart').hidden, false);
battle.receive({ ...lobbyView, publicRoom: true });
assert.equal(getBattle('battleStart').hidden, true, 'public lobbies start automatically');
const activeBattle = { ...lobbyView, phase: 'active', yourTeam: 1, stage: 'waiting', remainingMs: 5300,
  current: { x: 12, y: 7, radius: 5 }, next: { x: 10, y: 8, radius: 2 } };
battle.receive(activeBattle, null, null, { x: 20, y: 3 });
assert.equal(battle.open, false, 'switching to the live match closes the lobby');
assert.match(battle.summary(), /Вне зоны.*6 с/);
battle.receive(activeBattle, null, null, { x: 21, y: 3 });
assert.equal(battleWarnings, 1, 'the boundary warning does not repeat every packet');
paintCalls = [];
window.BattleUI.paintZones(ctx, activeBattle, { left: 0, right: 30, top: 0, bottom: 24 }, 1);
assert.deepEqual(paintCalls.filter(({ key }) => key === 'arc').map(({ args }) => args.slice(0, 3)),
  [[12, 7, 5], [12, 7, 5], [10, 8, 2]], 'both safe-zone rings use their world coordinates');
paintCalls = null;
battle.receive({ ...activeBattle, phase: 'finished', winner: { team: 1, ids: ['first'] } });
assert.equal(battle.open, true, 'the panel shows the result of the finished match');
assert.equal(battle.summary(), 'Победа!');

const bend={segments:[
  {x:0,y:0,dx:50,dy:0,length:50,end:{x:50,y:0}},
  {x:50,y:0,dx:0,dy:50,length:50,end:{x:50,y:50}}
]};
game.followGuide({x:5,y:0},bend);
assert.equal(bend.ahead.y,0,'guide follows the first street instead of pointing through the block');
game.followGuide({x:48,y:0},bend);
assert.equal(bend.ahead.x,50);
assert(bend.ahead.y>0,'show the upcoming turn');
game.followGuide({x:-100,y:0},bend);
assert.equal(bend.ahead,null,'no fake road line away from the planned street');

console.log(`Game smoke OK: driving, controls, settings, map, ferry, touch, audio and inventory (${Math.round(ready + firstFrames)} ms startup)`);
