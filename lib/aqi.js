'use strict';

const PROFILES = Object.freeze({
  family: 'Family with young children',
  elderly: 'Elderly person or respiratory condition',
  commuter: 'Daily commuter',
  outdoor: 'Outdoor worker',
  runner: 'Fitness runner',
});

const BANDS = [
  { max: 50, name: 'Good', key: 'good' },
  { max: 100, name: 'Moderate', key: 'moderate' },
  { max: 150, name: 'Unhealthy for sensitive groups', key: 'usg' },
  { max: 200, name: 'Unhealthy', key: 'unhealthy' },
  { max: 300, name: 'Very unhealthy', key: 'very' },
  { max: Infinity, name: 'Hazardous', key: 'hazardous' },
];

function aqiCategory(aqi) {
  const n = Number(aqi);
  if (!Number.isFinite(n) || n < 0) return { name: 'Unknown', key: 'unknown' };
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

function num(v, min, max) {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 10) / 10 : null;
}

/** Validate the advice request body. Returns {ok, value} or {ok:false, error}. */
function validateAdviceRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Invalid request body.' };
  }
  const profile = typeof body.profile === 'string' ? body.profile : '';
  if (!Object.prototype.hasOwnProperty.call(PROFILES, profile)) {
    return { ok: false, error: 'Unknown profile.' };
  }
  const city = typeof body.city === 'string' ? body.city.replace(/[^\p{L}\p{N} ,.'-]/gu, '').trim().slice(0, 80) : '';
  if (!city) return { ok: false, error: 'City is required.' };
  const c = body.current || {};
  const current = {
    us_aqi: num(c.us_aqi, 0, 1000),
    pm2_5: num(c.pm2_5, 0, 2000),
    pm10: num(c.pm10, 0, 3000),
    nitrogen_dioxide: num(c.nitrogen_dioxide, 0, 2000),
    ozone: num(c.ozone, 0, 2000),
  };
  if (current.us_aqi === null) return { ok: false, error: 'AQI value is missing.' };
  const forecast = (Array.isArray(body.forecast) ? body.forecast : [])
    .slice(0, 24)
    .map((h) => ({ time: String((h && h.time) || '').slice(0, 16), aqi: num(h && h.aqi, 0, 1000) }))
    .filter((h) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(h.time) && h.aqi !== null);
  return { ok: true, value: { profile, city, current, forecast } };
}

function buildPrompt({ profile, city, current, forecast }) {
  const best = cleanestHours(forecast).map((h) => `${h.time.slice(11)} (AQI ${h.aqi})`).join(', ') || 'not available';
  return [
    'You are AirWise, a practical air quality health assistant for Indian cities during winter smog.',
    `City: ${city}. User profile: ${PROFILES[profile]}.`,
    `Live US AQI: ${current.us_aqi} (${aqiCategory(current.us_aqi).name}). PM2.5: ${current.pm2_5} ug/m3, PM10: ${current.pm10} ug/m3, NO2: ${current.nitrogen_dioxide} ug/m3, O3: ${current.ozone} ug/m3.`,
    `Next 24h hourly AQI (local time): ${forecast.map((h) => `${h.time.slice(11)}=${h.aqi}`).join(', ')}.`,
    `Cleanest upcoming hours: ${best}.`,
    'Give specific, actionable advice for today for this profile. Do not invent data. Do not give a medical diagnosis.',
    'Reply ONLY with JSON with these string fields: summary, bestTimeOutside, mask, commute, indoorHacks, sensitiveGroupWarning (empty string if not relevant). Keep each field under 60 words. Use simple English.',
  ].join('\n');
}

module.exports = { PROFILES, aqiCategory, cleanestHours, validateAdviceRequest, buildPrompt };
