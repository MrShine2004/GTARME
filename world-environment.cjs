'use strict';

const { district, isWater } = require('./world-geography.cjs');
const { world } = require('./dist/geography.js');
const { grid, grade } = require('./dist/world-elevation.js');
const projection = world(district);
let terrainGrade, nightRadiance;

function gradeAt(x, y) {
  if (isWater(x, y)) return null;
  terrainGrade ||= grade(grid(require('./dist/elevation-data.js'), projection).sample, district.metersPerUnit || 1);
  return terrainGrade(x, y);
}

function radianceAt(x, y) {
  nightRadiance ||= grid(require('./dist/night-radiance-data.js'), projection).sample;
  return nightRadiance(x, y);
}

module.exports = { gradeAt, radianceAt };
