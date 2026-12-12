'use strict';

const { district, isWater } = require('./world-geography.cjs');
const { world } = require('./dist/geography.js');
const { grid, grade } = require('./dist/world-elevation.js');
const projection = world(district);
let terrainGrade, elevation, nightRadiance;

function heightAt(x, y) {
  elevation ||= [require('./dist/elevation-data.js'), ...require('./dist/landmark-elevation.js')]
    .map(data => grid(data, projection).sample);
  for (const sample of elevation) {
    const height = sample(x, y);
    if (height !== null) return height;
  }
  return null;
}

function gradeAt(x, y) {
  if (isWater(x, y)) return null;
  terrainGrade ||= grade(heightAt, district.metersPerUnit || 1);
  return terrainGrade(x, y);
}

function radianceAt(x, y) {
  nightRadiance ||= grid(require('./dist/night-radiance-data.js'), projection).sample;
  return nightRadiance(x, y);
}

module.exports = { gradeAt, heightAt, radianceAt };
