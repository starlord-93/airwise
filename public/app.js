'use strict';
(() => {
  const { aqiCategory, cleanestHours, upcomingHours, cigarettesPerDay, hourLabel, chartTop, scalePosition, whoMultiple } = window.AirWiseCore;
  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text; // always textContent, never innerHTML
    if (cls) e.className = cls;
    return e;
  };
  const status = (t) => { $('status').textContent = t; };
  const PROFILE_KEY = 'airwise.profile';
  const profileInputs = () => document.querySelectorAll('input[name="profile"]');
  const currentProfile = () => (document.querySelector('input[name="profile"]:checked') || {}).value || 'family';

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
    [['PM2.5', 'pm2_5'], ['PM10', 'pm10'], ['NO₂', 'nitrogen_dioxide'], ['O₃', 'ozone']].forEach(([n, key]) => {
      const v = c[key];
      const x = whoMultiple(key, v);
      const w = el('div', null, x === null ? '' : x > 1 ? 'over' : 'ok');
      w.append(el('dt', n), el('dd', fmtVal(v)));
      if (x !== null) {
        const meter = el('span', null, 'meter');
        meter.setAttribute('aria-hidden', 'true');
        const bar = el('span');
        bar.style.width = Math.min(100, (x / 10) * 100) + '%';
        meter.append(bar);
        w.append(el('dd', x > 1 ? x + '× WHO limit' : 'Within WHO limit', 'who'), meter);
      }
      dl.append(w);
    });

    const cig = cigarettesPerDay(c.pm2_5);
    $('cig').textContent = cig === null ? ''
      : `Breathing this air all day is like smoking about ${cig} cigarette${cig === 1 ? '' : 's'}.`;

    $('scale-pin').style.left = scalePosition(c.us_aqi) + '%';

    const hours = upcomingHours(d.hourly, c.time, 24);
    renderChart(hours, c.time);
    const best = cleanestHours(hours, 3);
    $('best').textContent = best.length
      ? 'Cleanest hours ahead (★): ' + best.map((h) => `${hourLabel(h.time, c.time)} (AQI ${Math.round(h.aqi)})`).join(', ') + '.'
      : 'Hourly forecast is not available.';
    $('now').hidden = false;
    return hours;
  }

  // Interactive 24-hour bar chart. Pure DOM + CSS; one tab stop, arrow keys
  // move between hours (roving tabindex), hover or focus shows the details.
  function renderChart(hours, nowTime) {
    const ol = $('chart');
    const grid = $('grid');
    ol.replaceChildren();
    grid.replaceChildren();
    if (!hours.length) { $('chart-detail').textContent = ''; return; }

    const top = chartTop(Math.max(...hours.map((h) => h.aqi)));
    [50, 100, 150, 200, 300, 500].filter((v) => v <= top).forEach((v) => {
      const line = el('div', null, 'grid-line');
      line.style.bottom = (v / top) * 100 + '%';
      line.append(el('span', String(v)));
      grid.append(line);
    });

    const bestTimes = new Set(cleanestHours(hours, 3).map((h) => h.time));
    const bars = [];
    const select = (i, focus) => {
      bars.forEach((b, j) => {
        b.tabIndex = j === i ? 0 : -1;
        b.parentElement.classList.toggle('sel', j === i);
      });
      const h = hours[i];
      const hc = aqiCategory(h.aqi);
      const detail = $('chart-detail');
      const chip = el('span', null, 'chip ' + hc.key);
      chip.setAttribute('aria-hidden', 'true');
      detail.replaceChildren(
        el('strong', i === 0 ? 'Now' : hourLabel(h.time, nowTime)),
        document.createTextNode(` · AQI ${Math.round(h.aqi)} · `),
        chip,
        document.createTextNode(hc.name + (bestTimes.has(h.time) ? ' · ★ cleanest' : '')),
      );
      if (focus) bars[i].focus();
    };

    hours.forEach((h, i) => {
      const isBest = bestTimes.has(h.time);
      const hc = aqiCategory(h.aqi);
      const li = el('li', null, hc.key + (isBest ? ' best' : '') + (i === 0 ? ' now' : ''));
      const label = `${i === 0 ? 'Now, ' : ''}${hourLabel(h.time, nowTime)}: AQI ${Math.round(h.aqi)}, ${hc.name}${isBest ? ', one of the cleanest hours' : ''}`;
      const bar = el('button', null, 'bar');
      bar.type = 'button';
      bar.setAttribute('aria-label', label);
      const fill = el('span', null, 'fill');
      fill.style.height = Math.max(3, Math.min(100, (h.aqi / top) * 100)) + '%';
      if (isBest) { const s = el('span', '★', 'star'); s.setAttribute('aria-hidden', 'true'); fill.append(s); }
      bar.append(fill);
      bar.addEventListener('mouseenter', () => select(i, false));
      bar.addEventListener('focus', () => select(i, false));
      bar.addEventListener('click', () => select(i, true));
      bar.addEventListener('keydown', (e) => {
        const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: hours.length - 1 }[e.key];
        if (next === undefined) return;
        e.preventDefault();
        select(Math.max(0, Math.min(hours.length - 1, next)), true);
      });
      li.append(bar);
      if (i % 3 === 0) {
        const t = el('span', i === 0 ? 'Now' : hourOf(h.time).slice(0, 2), 't');
        t.setAttribute('aria-hidden', 'true');
        li.append(t);
      }
      bars.push(bar);
      ol.append(li);
    });
    select(0, false);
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

  function showPlanSkeleton() {
    const cards = $('cards');
    cards.replaceChildren();
    for (let i = 0; i < 4; i++) cards.append(el('div', null, 'skeleton'));
    $('source').textContent = '';
    $('share').hidden = true;
    $('plan').hidden = false;
    $('plan').setAttribute('aria-busy', 'true');
  }

  const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let lastPlan = null;
  let busy = false;

  /** where: {city} to search by name, or {lat, lon} for the user's location. */
  async function run({ withPlan, where }) {
    if (busy) return;
    const profile = currentProfile();
    const target = where || { city: $('city').value.trim() };
    if (!target.city && target.lat === undefined) { status('Enter a city name.'); $('city').focus(); return; }
    busy = true;
    document.querySelectorAll('#form button').forEach((b) => { b.disabled = true; });
    $('form').setAttribute('aria-busy', 'true');
    $('now').classList.add('loading');
    try {
      status('Getting live air quality data...');
      let name; let place; let lat; let lon;
      if (target.lat !== undefined) {
        ({ lat, lon } = target);
        name = 'Current location';
        place = 'your location';
      } else {
        const g = await geocode(target.city);
        lat = g.latitude; lon = g.longitude; name = g.name;
        place = [g.name, g.admin1, g.country].filter(Boolean).join(', ');
        $('city').value = g.name;
      }
      const d = await airQuality(lat, lon);
      const hours = renderNow(place, d);
      document.dispatchEvent(new CustomEvent('airwise:data', { detail: { name, place, current: d.current, hours } }));
      if (!withPlan) { status(`Live air quality loaded for ${place}.`); return; }
      status('Creating your personal plan...');
      showPlanSkeleton();
      $('plan').scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
      let r;
      try {
        r = await fetch('/api/advice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ city: name, profile, current: d.current, forecast: hours }),
        });
      } catch { throw new Error('Network problem. Check your connection and try again.'); }
      const p = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(p.error || 'Could not create the plan. Try again.');
      lastPlan = { place, aqi: Math.round(d.current.us_aqi), plan: p };
      renderPlan(p);
      $('share').hidden = false;
      status('Your plan is ready.');
      $('plan-h').focus();
    } catch (err) {
      if (withPlan) $('plan').hidden = true;
      status(err.message || 'Something went wrong. Try again.');
    } finally {
      busy = false;
      document.querySelectorAll('#form button').forEach((b) => { b.disabled = false; });
      $('form').removeAttribute('aria-busy');
      $('now').classList.remove('loading');
      $('plan').removeAttribute('aria-busy');
    }
  }

  function planText() {
    const { place, aqi, plan } = lastPlan;
    const lines = [`AirWise plan for ${place} (US AQI ${aqi}, ${aqiCategory(aqi).name})`];
    CARDS.forEach(([f, title]) => { if (plan[f]) lines.push('', `${title}: ${plan[f]}`); });
    return lines.join('\n');
  }

  $('share').addEventListener('click', async () => {
    if (!lastPlan) return;
    const text = planText();
    try {
      if (navigator.share) { await navigator.share({ title: 'My AirWise plan', text, url: location.origin }); return; }
      await navigator.clipboard.writeText(text);
      status('Plan copied to the clipboard.');
    } catch (e) {
      if (!e || e.name !== 'AbortError') status('Could not share the plan.');
    }
  });

  document.querySelectorAll('.chip-btn[data-city]').forEach((b) => b.addEventListener('click', () => {
    $('city').value = b.dataset.city;
    run({ withPlan: false, where: { city: b.dataset.city } });
  }));

  $('locate').addEventListener('click', () => {
    if (!navigator.geolocation) { status('Location is not available in this browser.'); return; }
    status('Finding your location...');
    navigator.geolocation.getCurrentPosition(
      // Round to about 1 km: enough for air data, kinder to privacy.
      (pos) => run({ withPlan: false, where: { lat: Math.round(pos.coords.latitude * 100) / 100, lon: Math.round(pos.coords.longitude * 100) / 100 } }),
      () => status('Could not get your location. Search for a city instead.'),
      { timeout: 10000, maximumAge: 600000 },
    );
  });

  try {
    const saved = localStorage.getItem(PROFILE_KEY);
    profileInputs().forEach((r) => { if (r.value === saved) r.checked = true; });
  } catch { /* storage blocked: ignore */ }
  profileInputs().forEach((r) => r.addEventListener('change', () => {
    try { localStorage.setItem(PROFILE_KEY, currentProfile()); } catch { /* ignore */ }
  }));

  // Installable app: cache the static shell for fast repeat visits.
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  $('form').addEventListener('submit', (e) => { e.preventDefault(); run({ withPlan: true }); });
  run({ withPlan: false }); // show live data for the default city straight away
})();
