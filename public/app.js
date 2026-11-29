'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const BANDS = [[50,'Good','good'],[100,'Moderate','moderate'],[150,'Unhealthy for sensitive groups','usg'],[200,'Unhealthy','unhealthy'],[300,'Very unhealthy','very'],[Infinity,'Hazardous','hazardous']];
  const cat = (a) => { const b = BANDS.find((x) => a <= x[0]); return b ? { name: b[1], key: b[2] } : { name: 'Unknown', key: 'unknown' }; };
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
  const status = (t) => { $('status').textContent = t; };

  async function getJSON(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('Request failed');
    return r.json();
  }

  async function geocode(name) {
    const d = await getJSON('https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=' + encodeURIComponent(name));
    if (!d.results || !d.results.length) throw new Error('City not found. Try another name.');
    return d.results[0];
  }

  async function airQuality(lat, lon) {
    const u = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
    u.search = new URLSearchParams({ latitude: lat, longitude: lon, current: 'us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone', hourly: 'us_aqi', forecast_days: '2', timezone: 'auto' }).toString();
    return getJSON(u.toString());
  }

  function renderNow(place, d) {
    const c = d.current; const k = cat(c.us_aqi);
    $('place').textContent = place;
    $('aqi').textContent = Math.round(c.us_aqi);
    $('cat').textContent = k.name;
    $('aqi-card').className = 'aqi ' + k.key;
    const dl = $('pollutants'); dl.replaceChildren();
    [['PM2.5', c.pm2_5], ['PM10', c.pm10], ['NO2', c.nitrogen_dioxide], ['O3', c.ozone]].forEach(([n, v]) => {
      const w = el('div'); w.append(el('dt', n), el('dd', v == null ? 'n/a' : `${v} µg/m³`)); dl.append(w);
    });
    const now = c.time;
    const hours = d.hourly.time.map((t, i) => ({ time: t, aqi: d.hourly.us_aqi[i] }))
      .filter((h) => h.time >= now.slice(0, 13) && Number.isFinite(h.aqi)).slice(0, 24);
    const best = hours.slice().sort((a, b) => a.aqi - b.aqi).slice(0, 3).map((h) => h.time);
    const max = Math.max(...hours.map((h) => h.aqi), 1);
    const ol = $('chart'); ol.replaceChildren();
    hours.forEach((h) => {
      const li = el('li', null, cat(h.aqi).key + (best.includes(h.time) ? ' best' : ''));
      li.style.height = Math.max(2, (h.aqi / max) * 100) + '%';
      li.title = `${h.time.slice(11)}: AQI ${Math.round(h.aqi)} (${cat(h.aqi).name})`;
      li.setAttribute('aria-label', li.title);
      ol.append(li);
    });
    $('best').textContent = 'Cleanest hours ahead: ' + best.slice().sort().map((t) => t.slice(11)).join(', ') + ' (outlined).';
    $('now').hidden = false;
    return hours;
  }

  function renderPlan(p) {
    const cards = $('cards'); cards.replaceChildren();
    const items = [['Summary', p.summary], ['Best time to go outside', p.bestTimeOutside], ['Mask advice', p.mask], ['Commute tips', p.commute], ['Indoor air hacks', p.indoorHacks], ['Warning for sensitive people', p.sensitiveGroupWarning]];
    items.filter(([, v]) => v).forEach(([h, v], i) => {
      const a = el('article', null, i === 5 ? 'warn' : ''); a.append(el('h3', h), el('p', v)); cards.append(a);
    });
    $('plan').hidden = false;
  }

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const city = $('city').value.trim(); const profile = $('profile').value;
    if (!city) { status('Enter a city name.'); $('city').focus(); return; }
    $('go').disabled = true; $('plan').hidden = true;
    try {
      status('Getting live air quality data...');
      const g = await geocode(city);
      const d = await airQuality(g.latitude, g.longitude);
      const place = [g.name, g.admin1, g.country].filter(Boolean).join(', ');
      const hours = renderNow(place, d);
      status('Creating your personal plan with Gemini...');
      const r = await fetch('/api/advice', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ city: g.name, profile, current: d.current, forecast: hours }) });
      const p = await r.json();
      if (!r.ok) throw new Error(p.error || 'Could not create the plan.');
      renderPlan(p);
      status('Your plan is ready.');
    } catch (err) {
      status(err.message || 'Something went wrong. Try again.');
    } finally { $('go').disabled = false; }
  });
})();
