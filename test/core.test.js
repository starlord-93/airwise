'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { aqiCategory, upcomingHours, cigarettesPerDay, cleanestHours } = require('../public/aqi-core.js');
const { fallbackPlan, parseModelJson, sanitizePlan, validateAdviceRequest, PLAN_FIELDS } = require('../lib/aqi');

test('aqiCategory band edges and missing values', () => {
  assert.equal(aqiCategory(0).name, 'Good');
  assert.equal(aqiCategory(50).name, 'Good');
  assert.equal(aqiCategory(51).name, 'Moderate');
  assert.equal(aqiCategory(150).key, 'usg');
  assert.equal(aqiCategory(200).name, 'Unhealthy');
  assert.equal(aqiCategory(300).name, 'Very unhealthy');
  assert.equal(aqiCategory(301).name, 'Hazardous');
  assert.equal(aqiCategory(null).name, 'Unknown');
  assert.equal(aqiCategory(undefined).name, 'Unknown');
  assert.equal(aqiCategory('').name, 'Unknown');
});

test('upcomingHours starts at the current hour and caps the count', () => {
  const time = []; const us_aqi = [];
  for (let h = 0; h < 48; h++) {
    const d = h < 24 ? '2026-11-30' : '2026-12-01';
    time.push(`${d}T${String(h % 24).padStart(2, '0')}:00`);
    us_aqi.push(h === 10 ? null : 100 + h);
  }
  const out = upcomingHours({ time, us_aqi }, '2026-11-30T08:45', 24);
  assert.equal(out.length, 24);
  assert.equal(out[0].time, '2026-11-30T08:00');
  assert.ok(out.every((h) => Number.isFinite(h.aqi)), 'skips missing values');
  assert.deepEqual(upcomingHours(null, 'x'), []);
});

test('cleanestHours breaks ties by earliest time', () => {
  const hours = [
    { time: '2026-11-30T05:00', aqi: 90 },
    { time: '2026-11-30T03:00', aqi: 90 },
    { time: '2026-11-30T04:00', aqi: 90 },
    { time: '2026-11-30T02:00', aqi: 90 },
  ];
  assert.deepEqual(cleanestHours(hours, 2).map((h) => h.time.slice(11)), ['02:00', '03:00']);
});

test('cigarettesPerDay uses the 22 ug/m3 rule', () => {
  assert.equal(cigarettesPerDay(22), 1);
  assert.equal(cigarettesPerDay(110), 5);
  assert.equal(cigarettesPerDay(null), null);
  assert.equal(cigarettesPerDay(-5), null);
});

test('validateAdviceRequest rejects prototype tricks and bad shapes', () => {
  assert.equal(validateAdviceRequest({ profile: '__proto__', city: 'Delhi', current: { us_aqi: 10 } }).ok, false);
  assert.equal(validateAdviceRequest({ profile: 'toString', city: 'Delhi', current: { us_aqi: 10 } }).ok, false);
  assert.equal(validateAdviceRequest([]).ok, false);
  assert.equal(validateAdviceRequest({ profile: 'family', city: 'Delhi', current: { us_aqi: 5000 } }).ok, false);
  const v = validateAdviceRequest({ profile: 'runner', city: 'x'.repeat(500), current: { us_aqi: 10, pm2_5: 'oops' }, forecast: new Array(100).fill({ time: '2026-11-30T01:00', aqi: 1 }) });
  assert.equal(v.ok, true);
  assert.equal(v.value.city.length, 80);
  assert.equal(v.value.current.pm2_5, null);
  assert.equal(v.value.forecast.length, 24);
});

test('fallbackPlan gives safe advice that matches the AQI and profile', () => {
  const forecast = [{ time: '2026-11-30T14:00', aqi: 180 }, { time: '2026-11-30T06:00', aqi: 320 }];
  const bad = fallbackPlan({ profile: 'family', city: 'Delhi', current: { us_aqi: 310 }, forecast });
  for (const f of PLAN_FIELDS) assert.equal(typeof bad[f], 'string');
  assert.match(bad.summary, /Delhi/);
  assert.match(bad.mask, /N95/);
  assert.match(bad.bestTimeOutside, /14:00/);
  assert.match(bad.sensitiveGroupWarning, /Children/);

  const good = fallbackPlan({ profile: 'commuter', city: 'Shillong', current: { us_aqi: 30 }, forecast: [] });
  assert.match(good.mask, /No mask/);
  assert.equal(good.sensitiveGroupWarning, '');
});

test('parseModelJson and sanitizePlan clean model output', () => {
  assert.deepEqual(parseModelJson('```json\n{"summary":"hi"}\n```'), { summary: 'hi' });
  assert.equal(parseModelJson('not json'), null);
  const p = sanitizePlan({ summary: ' ok ', mask: 42, extra: 'drop me', commute: 'x'.repeat(2000) });
  assert.equal(p.summary, 'ok');
  assert.equal(p.mask, '');
  assert.equal(p.commute.length, 600);
  assert.equal('extra' in p, false);
});

test('hourLabel marks hours on the next day', () => {
  const { hourLabel } = require('../public/aqi-core.js');
  assert.equal(hourLabel('2026-11-30T14:00', '2026-11-30T02:30'), '14:00');
  assert.equal(hourLabel('2026-12-01T01:00', '2026-11-30T02:30'), '01:00 tomorrow');
  assert.equal(hourLabel(null, 'x'), '');
});

test('chartTop snaps to the next AQI band edge', () => {
  const { chartTop } = require('../public/aqi-core.js');
  assert.equal(chartTop(40), 100);
  assert.equal(chartTop(120), 150);
  assert.equal(chartTop(232), 300);
  assert.equal(chartTop(450), 500);
  assert.equal(chartTop(720), 800);
  assert.equal(chartTop(NaN), 100);
});

test('scalePosition gives each band an equal share of the scale', () => {
  const { scalePosition } = require('../public/aqi-core.js');
  assert.equal(scalePosition(0), 0);
  assert.equal(scalePosition(50), 16.7);
  assert.equal(scalePosition(150), 50);
  assert.equal(scalePosition(250), 75);
  assert.equal(scalePosition(900), 100);
  assert.equal(scalePosition(null), 0);
});

test('whoMultiple compares values with WHO guidelines', () => {
  const { whoMultiple } = require('../public/aqi-core.js');
  assert.equal(whoMultiple('pm2_5', 15), 1);
  assert.equal(whoMultiple('pm2_5', 204), 13.6);
  assert.equal(whoMultiple('pm10', 90), 2);
  assert.equal(whoMultiple('ozone', null), null);
  assert.equal(whoMultiple('toString', 10), null);
  assert.equal(whoMultiple('co', 10), null);
});

test('bestWindow finds the cleanest run of hours', () => {
  const { bestWindow } = require('../public/aqi-core.js');
  const hours = [200, 180, 120, 110, 130, 220].map((aqi, i) => ({ time: `2026-11-30T${String(10 + i).padStart(2, '0')}:00`, aqi }));
  assert.deepEqual(bestWindow(hours, 2), { start: '2026-11-30T12:00', end: '2026-11-30T13:00', avg: 115, startIndex: 2 });
  assert.equal(bestWindow(hours, 3).start, '2026-11-30T12:00');
  assert.equal(bestWindow(hours, 1).avg, 110);
  assert.equal(bestWindow(hours, 7), null);
  assert.equal(bestWindow(hours, 0), null);
  assert.equal(bestWindow(null, 2), null);
});

test('exposureCigarettes scales the daily estimate by hours outside', () => {
  const { exposureCigarettes } = require('../public/aqi-core.js');
  assert.equal(exposureCigarettes(220, 24), 10);
  assert.equal(exposureCigarettes(220, 6), 2.5);
  assert.equal(exposureCigarettes(220, 0), 0);
  assert.equal(exposureCigarettes(220, 48), 10);
  assert.equal(exposureCigarettes(null, 2), null);
});
