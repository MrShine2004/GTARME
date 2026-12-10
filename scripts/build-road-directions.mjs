import fs from 'node:fs';
import { extractPbf } from './pbf-region.mjs';
import geography from '../world-geography.cjs';
import geo from '../dist/geography.js';

// Older road records retained only a one-way flag. Recover orientation from ordered OSM nodes.
const projection = geo.world(geography.district);
const reverseWays = new Map();
for (const filename of process.argv.slice(2)) {
  const {elements} = extractPbf(filename, (lat,lon) => lat>53 && lat<58 && lon>44 && lon<55,
    (type,tags)=>type==='way' && tags.highway && tags.oneway==='-1');
  for(const way of elements) {
    if(!way.geometry?.length || reverseWays.has(way.id)) continue;
    reverseWays.set(way.id,way.geometry.map(({lat,lon})=>{
      const p=projection.toWorld(lon,lat);
      return [Math.round(p.x*10)/10,Math.round(p.y*10)/10].join(',');
    }));
  }
}
const byNode=new Map();
for(const nodes of reverseWays.values()) {
  for(const key of new Set(nodes)) {
    if(!byNode.has(key))byNode.set(key,[]);
    byNode.get(key).push(nodes);
  }
}
const reverse=new Set();
for(const road of geography.readRoads(false)) {
  if(!road.oneway || road.points.length<2)continue;
  const keys=road.points.map(point=>point.join(','));
  if(byNode.get(keys[0])?.some(nodes=>{
    let index=-1;
    return keys.every(key=>(index=nodes.indexOf(key,index+1))>=0);
  }))reverse.add(keys.length+'|'+keys[0]+'|'+keys.at(-1));
}
if (!reverseWays.size) throw Error('Provide the regional OSM PBF extracts');
fs.writeFileSync('road-directions.json',JSON.stringify([...reverse].sort()));
console.log('Verified reverse-oneway records:',reverse.size);
