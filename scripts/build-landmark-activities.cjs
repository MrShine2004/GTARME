'use strict';
// Rebuild from the same OSM extracts as build-landmarks.cjs.
const fs = require('node:fs');
const { district, isWater } = require('../world-geography.cjs');
const { buildingAt } = require('../building-geometry.cjs');
const geo = require('../dist/geography.js').world(district);
const { createRoadRoutes, distance } = require('../road-routes.cjs');
const clear = p => !isWater(p.x,p.y) && !buildingAt(p.x,p.y);
const roads = createRoadRoutes(clear);
const data = [];
for (const region of district.locations.regions) {
  const {id, name} = region;
  const source = JSON.parse(fs.readFileSync('outputs/poi-' + id + '.json')).elements;
  const sites = [];
  const ways = source.filter(e => e.geometry && (e.tags?.highway === 'service' || e.tags?.highway === 'residential'))
    .map(e => ({e, p:geo.toWorld(e.geometry[0].lon,e.geometry[0].lat)}))
    .filter(({p}) => district.locations.locate(p.x,p.y)?.id === id)
    .sort((a,b) => distance(a.p,region)-distance(b.p,region));
  for (const {e,p} of ways) {
    if (sites.length >= 12) break;
    if (sites.some(site => distance(site,p)<130)) continue;
    const end = geo.toWorld(e.geometry[1].lon,e.geometry[1].lat);
    const angle = Math.atan2(end.y-p.y,end.x-p.x);
    const point = [1,-1].map(s=>({x:p.x-s*4*Math.sin(angle),y:p.y+s*4*Math.cos(angle)})).find(clear);
    if (!point) continue;
    const type = ['van','bicycle','car','mountainbike'][sites.length%4];
    sites.push({...point,angle,type,id:id+'-'+type+'-'+e.id,source:'way/'+e.id,name:e.tags['name:ru']||e.tags.name||name,context:'street'});
  }
  const pier = source.filter(e=>e.geometry && e.tags?.man_made==='pier');
  for (const e of pier) {
    if (sites.filter(s=>s.type==='motorboat').length >= 3) break;
    let found;
    for (const vertex of e.geometry) {
      const shore = geo.toWorld(vertex.lon,vertex.lat);
      if (district.locations.locate(shore.x,shore.y)?.id!==id || !clear(shore)) continue;
      for(let i=0;i<16;i++){
        const angle=i*Math.PI/8, x=shore.x+6*Math.cos(angle),y=shore.y+6*Math.sin(angle);
        if (!isWater(x,y)||buildingAt(x,y)) continue;
        found={x,y,angle,shoreX:shore.x,shoreY:shore.y,type:'motorboat',id:id+'-pier-'+e.id,source:'way/'+e.id,name:e.tags.name||'Причал'};
        break;
      }
      if(found) break;
    }
    if(found) sites.push(found);
  }
  const vans=sites.filter(s=>s.type==='van');
  const pickup=vans[0];
  const drop=vans.slice(1).reverse().find(s=>roads.path(pickup,s,{type:'van'}));
  const bike=sites.find(s=>s.type==='mountainbike')||pickup;
  const targets = {
    kyoto: [135.6746,35.0165], 'cape-town': [18.4026,-33.9485],
    rome: [12.4871,41.8934], samarkand: [66.9745,39.6532],
    rio: [-43.1907,-22.9815], 'new-york': [-73.976,40.7643],
    paris: [2.302,48.8546], singapore: [103.8545,1.2895],
  };
  const target = targets[id] && roads.roadPoint(geo.toWorld(...targets[id]),'bicycle');
  const scenic = target && roads.path(bike,target,{type:'bicycle'});
  const route=scenic?.length >= 4 ? scenic : sites.filter(s=>s!==bike && s.type!=='motorboat').map(s=>roads.path(bike,s,{type:'bicycle'}))
    .filter(Boolean).sort((a,b)=>b.length-a.length)[0];
  if (!route || !pickup) throw Error('No accessible itinerary in '+id);
  const points=[bike,...[0.35,0.68,1].map(f=>route[Math.floor((route.length-1)*f)])];
  const tours=[{id:id+'-land',name: id==='kyoto'?'Велопрогулка по Арасияме':id==='cape-town'?'У подножия Столовой горы':'По улицам · '+name,types:['bicycle','mountainbike'],points:points.map(({x,y})=>({x,y}))}];
  if(id==='sydney'){
    const boat=sites.filter(s=>s.type==='motorboat').sort((a,b)=>distance(a,geo.toWorld(151.209,-33.854))-distance(b,geo.toWorld(151.209,-33.854)))[0];
    if(!boat)throw Error('Missing Sydney boarding point');
    const goals=[[151.2073,-33.8536],[151.208,-33.8529],[151.2108,-33.8520],[151.2138,-33.8527],[151.2164,-33.8549]].map(([x,y])=>geo.toWorld(x,y));
    const path=[{x:boat.x,y:boat.y}];
    for(const to of goals){
      const from=path.at(-1), steps=Math.ceil(distance(from,to)/3);
      if(Array.from({length:steps},(_,i)=>(i+1)/steps).every(t=>isWater(from.x+(to.x-from.x)*t,from.y+(to.y-from.y)*t)))path.push(to);
    }
    if(path.length<2)throw Error('No navigable harbour leg');
    tours.push({id:'sydney-water',name:'Гавань и Сиднейская опера',types:['motorboat','jetski','kayak'],points:path});
  }
  data.push({id,sites,tours,pickup:pickup.id,drop:drop?.id});
}
fs.writeFileSync('dist/landmark-activities.js', "'use strict';\n{const data="+JSON.stringify(data)+"; if(typeof module==='object' && module.exports) module.exports=data; else window.LandmarkActivities=data;}\n");
