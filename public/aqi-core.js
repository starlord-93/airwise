/*
 * AirWise core logic, shared by the browser (window.AirWiseCore) and the
 * server (require). One source of truth for AQI bands and forecast maths.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AirWiseCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PROFILES = Object.freeze({
    family: 'Family with young children',
    elderly: 'Elderly person or respiratory condition',
    commuter: 'Daily commuter',
    outdoor: 'Outdoor worker',
    runner: 'Fitness runner',
  });

  // US EPA AQI bands.
  const BANDS = Object.freeze([
    { max: 50, name: 'Good', key: 'good' },
    { max: 100, name: 'Moderate', key: 'moderate' },
    { max: 150, name: 'Unhealthy for sensitive groups', key: 'usg' },
    { max: 200, name: 'Unhealthy', key: 'unhealthy' },
    { max: 300, name: 'Very unhealthy', key: 'very' },
    { max: Infinity, name: 'Hazardous', key: 'hazardous' },
  ]);

  const UNKNOWN = Object.freeze({ name: 'Unknown', key: 'unknown' });

  function aqiCategory(aqi) {
    if (aqi === null || aqi === undefined || aqi === '') return UNKNOWN;
    const n = Number(aqi);
    if (!Number.isFinite(n) || n < 0) return UNKNOWN;
    const b = BANDS.find((x) => n <= x.max);
    return { name: b.name, key: b.key };
  }

  /** Return the `count` cleanest hours from [{time, aqi}], sorted by time. */
  function cleanestHours(hours, count = 3) {
    if (!Array.isArray(hours)) return [];
    return hours
      .filter((h) => h && typeof h.time === 'string' && Number.isFinite(h.aqi))
      .slice()
      .sort((a, b) => a.aqi - b.aqi || a.time.localeCompare(b.time))
      .slice(0, count)
      .sort((a, b) => a.time.localeCompare(b.time));
  }

  /**
   * Turn Open-Meteo hourly arrays into the next `count` hours from `nowTime`
   * (both in the city's local time, ISO "YYYY-MM-DDTHH:MM").
   */
  function upcomingHours(hourly, nowTime, count = 24) {
    if (!hourly || !Array.isArray(hourly.time) || !Array.isArray(hourly.us_aqi)) return [];
    const from = typeof nowTime === 'string' ? nowTime.slice(0, 13) : '';
    return hourly.time
      .map((t, i) => ({ time: t, aqi: hourly.us_aqi[i] }))
      .filter((h) => typeof h.time === 'string' && h.time.slice(0, 13) >= from && Number.isFinite(h.aqi))
      .slice(0, count);
  }

  /**
   * Berkeley Earth rule of thumb: 22 ug/m3 of PM2.5 over a day is about the
   * same harm as smoking one cigarette.
   */
  function cigarettesPerDay(pm25) {
    const n = Number(pm25);
    if (pm25 === null || pm25 === undefined || !Number.isFinite(n) || n < 0) return null;
    return Math.round((n / 22) * 10) / 10;
  }

  /** "14:00", or "01:00 tomorrow" when `time` falls on a later day than `refTime`. */
  function hourLabel(time, refTime) {
    if (typeof time !== 'string') return '';
    const hh = time.slice(11, 16);
    return typeof refTime === 'string' && time.slice(0, 10) > refTime.slice(0, 10) ? `${hh} tomorrow` : hh;
  }

  const BAND_EDGES = [0, 50, 100, 150, 200, 300, 500];

  /** Chart ceiling: the first band edge at or above `max` (at least 100). */
  function chartTop(max) {
    const n = Number(max);
    if (!Number.isFinite(n) || n <= 100) return 100;
    return BAND_EDGES.find((e) => e >= n) || Math.ceil(n / 100) * 100;
  }

  /**
   * Position (0-100) of `aqi` on a scale where each of the six bands gets the
   * same width, so "Good" is not squeezed next to "Hazardous".
   */
  function scalePosition(aqi) {
    const n = Number(aqi);
    if (aqi === null || aqi === undefined || !Number.isFinite(n) || n <= 0) return 0;
    if (n >= 500) return 100;
    const i = BAND_EDGES.findIndex((e) => n <= e) - 1;
    const lo = BAND_EDGES[i]; const hi = BAND_EDGES[i + 1];
    return Math.round(((i + (n - lo) / (hi - lo)) / 6) * 1000) / 10;
  }

  // WHO 2021 air quality guidelines (24-hour means; ozone is the 8-hour peak), ug/m3.
  const WHO_LIMITS = Object.freeze({ pm2_5: 15, pm10: 45, nitrogen_dioxide: 25, ozone: 100 });

  /** How many times above the WHO guideline a value is (1 decimal), or null. */
  function whoMultiple(pollutant, value) {
    const limit = Object.prototype.hasOwnProperty.call(WHO_LIMITS, pollutant) ? WHO_LIMITS[pollutant] : 0;
    const n = Number(value);
    if (!limit || value === null || value === undefined || !Number.isFinite(n) || n < 0) return null;
    return Math.round((n / limit) * 10) / 10;
  }

  /**
   * Cleanest run of `length` back-to-back hours (lowest average AQI).
   * Returns {start, end, avg, startIndex} or null. Ties go to the earliest.
   */
  function bestWindow(hours, length) {
    const len = Math.floor(Number(length));
    if (!Array.isArray(hours) || !(len >= 1) || hours.length < len) return null;
    let best = null;
    let sum = 0;
    for (let i = 0; i < hours.length; i++) {
      const a = hours[i] && Number(hours[i].aqi);
      if (!Number.isFinite(a)) return null;
      sum += a;
      if (i >= len) sum -= hours[i - len].aqi;
      if (i >= len - 1 && (!best || sum < best.sum)) best = { sum, startIndex: i - len + 1 };
    }
    const first = hours[best.startIndex];
    const last = hours[best.startIndex + len - 1];
    return { start: first.time, end: last.time, avg: Math.round(best.sum / len), startIndex: best.startIndex };
  }

  /** Cigarette-equivalent of breathing `pm25` for `hoursOutside` hours. */
  function exposureCigarettes(pm25, hoursOutside) {
    const perDay = cigarettesPerDay(pm25);
    const h = Number(hoursOutside);
    if (perDay === null || !Number.isFinite(h) || h < 0) return null;
    return Math.round(perDay * (Math.min(h, 24) / 24) * 10) / 10;
  }

  return { PROFILES, BANDS, WHO_LIMITS, aqiCategory, cleanestHours, upcomingHours, cigarettesPerDay, hourLabel, chartTop, scalePosition, whoMultiple, bestWindow, exposureCigarettes };
});
