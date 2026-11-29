'use strict';
(() => {
  const { aqiCategory, cleanestHours, upcomingHours, cigarettesPerDay, hourLabel } = window.AirWiseCore;
  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text; // always textContent, never innerHTML
    if (cls) e.className = cls;
    return e;
  };
  const status = (t) => { $('status').textContent = t; };
  const PROFILE_KEY = 'airwise.profile';

  async function getJSON(url) {
    let r;
    try { r = await fetch(url); } catch { throw new Error('Network problem. Check your connection and try again.'); }
    if (!r.ok) throw new Error('The air quality service is busy. Try again in a moment.');
    return r.json();
  }

  async function geocode(name) {
    const d = await getJSON('https://geocoding-api.open-meteo.com/v1/search?count=5&language=en&format=json&name=' + encodeURIComponent(name));
    if (!d.results || !d.results.length) throw new Error(`We could not find "${name}". Try another city name.`);
    // Prefer an Indian match (AirWise is built for Indian cities), else the top hit.
    return d.results.find((x) => x.country_code === 'IN') || d.results[0];
  }

  async function airQuality(lat, lon) {
    const u = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
    u.search = new URLSearchParams({
      latitude: lat, longitude: lon,
      current: 'us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone',
      hourly: 'us_aqi', forecast_days: '2', timezone: 'auto',
    }).toString();
    const d = await getJSON(u.toString());
    if (!d.current || !Number.isFinite(d.current.us_aqi)) throw new Error('Live AQI is not available for this place right now.');
    return d;
  }

  const hourOf = (t) => t.slice(11, 16);
  const fmtVal = (v) => (Number.isFinite(v) ? `${Math.round(v)} µg/m³` : 'n/a');

  function renderNow(place, d) {
    const c = d.current;
    const k = aqiCategory(c.us_aqi);
    $('place').textContent = place;
    $('aqi').textContent = Math.round(c.us_aqi);
    $('cat').textContent = k.name;
    $('aqi-card').className = 'aqi ' + k.key;
    $('updated').textContent = `Updated ${hourOf(c.time)} local time`;

    const dl = $('pollutants');
    dl.replaceChildren();
    [['PM2.5', c.pm2_5], ['PM10', c.pm10], ['NO₂', c.nitrogen_dioxide], ['O₃', c.ozone]].forEach(([n, v]) => {
      const w = el('div');
      w.append(el('dt', n), el('dd', fmtVal(v)));
      dl.append(w);
    });

    const cig = cigarettesPerDay(c.pm2_5);
    $('cig').textContent = cig === null ? ''
      : `Breathing this air all day is like smoking about ${cig} cigarette${cig === 1 ? '' : 's'}.`;

    const hours = upcomingHours(d.hourly, c.time, 24);
    const best = cleanestHours(hours, 3);
    const bestTimes = new Set(best.map((h) => h.time));
    const max = Math.max(...hours.map((h) => h.aqi), 1);
    const ol = $('chart');
    ol.replaceChildren();
    hours.forEach((h, i) => {
      const isBest = bestTimes.has(h.time);
      const hc = aqiCategory(h.aqi);
      const li = el('li', null, hc.key + (isBest ? ' best' : ''));
      li.style.height = Math.max(4, (h.aqi / max) * 100) + '%';
      li.title = `${hourLabel(h.time, c.time)}: AQI ${Math.round(h.aqi)} (${hc.name})`;
      li.append(el('span', `${li.title}${isBest ? ', one of the cleanest hours' : ''}`, 'sr-only'));
      if (i % 3 === 0) {
        const t = el('span', hourOf(h.time).slice(0, 2), 't');
        t.setAttribute('aria-hidden', 'true');
        li.append(t);
      }
      ol.append(li);
    });
    $('best').textContent = best.length
      ? 'Cleanest hours ahead (★): ' + best.map((h) => `${hourLabel(h.time, c.time)} (AQI ${Math.round(h.aqi)})`).join(', ') + '.'
      : 'Hourly forecast is not available.';
    $('now').hidden = false;
    return hours;
  }

  const CARDS = [
    ['summary', 'Summary', 'ℹ'],
    ['bestTimeOutside', 'Best time to go outside', '⏰'],
    ['mask', 'Mask advice', '😷'],
    ['commute', 'Commute tips', '🚇'],
    ['indoorHacks', 'Indoor air hacks', '🏠'],
    ['sensitiveGroupWarning', 'Warning for sensitive people', '⚠'],
  ];

  function renderPlan(p) {
    const cards = $('cards');
    cards.replaceChildren();
    CARDS.filter(([f]) => typeof p[f] === 'string' && p[f]).forEach(([f, title, icon]) => {
      const a = el('article', null, f === 'sensitiveGroupWarning' ? 'warn' : '');
      const h = el('h3');
      const i = el('span', icon + ' ', 'icon');
      i.setAttribute('aria-hidden', 'true');
      h.append(i, document.createTextNode(title));
      a.append(h, el('p', p[f]));
      cards.append(a);
    });
    $('source').textContent = p.source === 'gemini'
      ? 'Plan written by Google Gemini from the live data above.'
      : 'Gemini is unavailable right now, so this plan uses AirWise built-in guidance.';
    $('plan').hidden = false;
  }

  let busy = false;
  async function run({ withPlan }) {
    if (busy) return;
    const city = $('city').value.trim();
    const profile = $('profile').value;
    if (!city) { status('Enter a city name.'); $('city').focus(); return; }
    busy = true;
    $('go').disabled = true;
    $('form').setAttribute('aria-busy', 'true');
    if (withPlan) $('plan').hidden = true;
    try {
      status('Getting live air quality data...');
      const g = await geocode(city);
      const d = await airQuality(g.latitude, g.longitude);
      const place = [g.name, g.admin1, g.country].filter(Boolean).join(', ');
      const hours = renderNow(place, d);
      if (!withPlan) { status(`Live air quality loaded for ${g.name}.`); return; }
      status('Creating your personal plan...');
      let r;
      try {
        r = await fetch('/api/advice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ city: g.name, profile, current: d.current, forecast: hours }),
        });
      } catch { throw new Error('Network problem. Check your connection and try again.'); }
      const p = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(p.error || 'Could not create the plan. Try again.');
      renderPlan(p);
      status('Your plan is ready.');
      $('plan-h').focus();
    } catch (err) {
      status(err.message || 'Something went wrong. Try again.');
    } finally {
      busy = false;
      $('go').disabled = false;
      $('form').removeAttribute('aria-busy');
    }
  }

  try {
    const saved = localStorage.getItem(PROFILE_KEY);
    if (saved && $('profile').querySelector(`option[value="${CSS.escape(saved)}"]`)) $('profile').value = saved;
  } catch { /* storage blocked: ignore */ }
  $('profile').addEventListener('change', () => {
    try { localStorage.setItem(PROFILE_KEY, $('profile').value); } catch { /* ignore */ }
  });

  $('form').addEventListener('submit', (e) => { e.preventDefault(); run({ withPlan: true }); });
  run({ withPlan: false }); // show live data for the default city straight away
})();
