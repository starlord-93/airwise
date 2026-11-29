'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { aqiCategory, cleanestHours, validateAdviceRequest, buildPrompt } = require('../lib/aqi');

test('aqiCategory maps US AQI bands', () => {
  assert.equal(aqiCategory(20).name, 'Good');
  assert.equal(aqiCategory(100).name, 'Moderate');
  assert.equal(aqiCategory(151).name, 'Unhealthy');
  assert.equal(aqiCategory(350).name, 'Hazardous');
  assert.equal(aqiCategory(-1).name, 'Unknown');
  assert.equal(aqiCategory('abc').name, 'Unknown');
});

test('cleanestHours returns lowest AQI hours in time order', () => {
  const hours = [
    { time: '2026-11-29T06:00', aqi: 300 },
    { time: '2026-11-29T14:00', aqi: 120 },
    { time: '2026-11-29T15:00', aqi: 110 },
    { time: '2026-11-29T22:00', aqi: 250 },
    { time: '2026-11-29T13:00', aqi: 130 },
  ];
  assert.deepEqual(cleanestHours(hours).map((h) => h.time.slice(11)), ['13:00', '14:00', '15:00']);
  assert.deepEqual(cleanestHours(null), []);
});

test('validateAdviceRequest accepts good input and sanitises city', () => {
  const v = validateAdviceRequest({ profile: 'family', city: 'Delhi<script>', current: { us_aqi: 280 }, forecast: [{ time: '2026-11-29T10:00', aqi: 200 }, { time: 'bad', aqi: 1 }] });
  assert.equal(v.ok, true);
  assert.equal(v.value.city, 'Delhiscript');
  assert.equal(v.value.forecast.length, 1);
});

test('validateAdviceRequest rejects bad input', () => {
  assert.equal(validateAdviceRequest(null).ok, false);
  assert.equal(validateAdviceRequest({ profile: 'hacker', city: 'Delhi', current: { us_aqi: 10 } }).ok, false);
  assert.equal(validateAdviceRequest({ profile: 'family', city: '', current: { us_aqi: 10 } }).ok, false);
  assert.equal(validateAdviceRequest({ profile: 'family', city: 'Delhi', current: {} }).ok, false);
});

test('buildPrompt includes live data and profile', () => {
  const v = validateAdviceRequest({ profile: 'commuter', city: 'Mumbai', current: { us_aqi: 160, pm2_5: 70 }, forecast: [] });
  const p = buildPrompt(v.value);
  assert.match(p, /Mumbai/);
  assert.match(p, /Daily commuter/);
  assert.match(p, /AQI: 160/);
});
