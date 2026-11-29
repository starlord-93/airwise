'use strict';
// Interactive tools: best outdoor window, exposure slider and "Ask AirWise".
// Listens for the 'airwise:data' event that app.js fires after live data loads.
(() => {
  const C = window.AirWiseCore;
  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text; // never innerHTML
    if (cls) e.className = cls;
    return e;
  };
  const profile = () => (document.querySelector('input[name="profile"]:checked') || {}).value || 'family';
  let data = null; // { name, place, current, hours }

  const nextHour = (t) => `${String((Number(t.slice(11, 13)) + 1) % 24).padStart(2, '0')}:00`;

  function updateWindow() {
    if (!data) return;
    const len = Number((document.querySelector('input[name="window"]:checked') || {}).value || 2);
    document.querySelectorAll('#chart li').forEach((li) => li.classList.remove('win'));
    const w = C.bestWindow(data.hours, len);
    const out = $('window-out');
    if (!w) { out.textContent = 'Not enough forecast hours for that.'; return; }
    const lis = document.querySelectorAll('#chart li');
    for (let i = w.startIndex; i < w.startIndex + len; i++) if (lis[i]) lis[i].classList.add('win');
    const now = data.current.time;
    const endLabel = nextHour(w.end) + (w.end.slice(0, 10) > now.slice(0, 10) || nextHour(w.end) === '00:00' ? ' tomorrow' : '');
    const cat = C.aqiCategory(w.avg);
    out.replaceChildren(
      el('strong', `${C.hourLabel(w.start, now)} to ${endLabel}`),
      document.createTextNode(` · average AQI ${w.avg}, ${cat.name.toLowerCase()}. Shaded on the chart.`),
    );
  }

  function updateExposure() {
    if (!data) return;
    const h = Number($('exposure').value);
    const cig = C.exposureCigarettes(data.current.pm2_5, h);
    const hoursText = `${h} hour${h === 1 ? '' : 's'}`;
    $('exposure').setAttribute('aria-valuetext', hoursText);
    $('exposure-val').textContent = hoursText;
    const out = $('exposure-out');
    if (cig === null) { out.textContent = 'PM2.5 data is not available.'; return; }
    out.replaceChildren(
      document.createTextNode('About the same as smoking '),
      el('strong', `${cig} cigarette${cig === 1 ? '' : 's'}`),
      document.createTextNode(h > 0 && data.current.us_aqi > 100 ? '. A well-fitted N95 cuts this a lot.' : '.'),
    );
  }

  async function ask(question) {
    if (!data) return;
    const q = question.trim();
    const log = $('answers');
    if (q.length < 3) { $('ask-status').textContent = 'Type a question first.'; $('question').focus(); return; }
    const item = el('div', null, 'qa');
    item.append(el('p', q, 'q'));
    const a = el('p', null, 'a skeleton-line');
    a.setAttribute('aria-busy', 'true');
    item.append(a);
    log.prepend(item);
    while (log.children.length > 5) log.lastElementChild.remove();
    $('ask-btn').disabled = true;
    $('ask-status').textContent = 'Thinking...';
    try {
      const r = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, profile: profile(), city: data.name, current: data.current, forecast: data.hours }),
      });
      const p = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(p.error || 'Could not get an answer. Try again.');
      a.textContent = p.answer;
      $('ask-status').textContent = 'Answer ready.';
      $('question').value = '';
    } catch (err) {
      a.textContent = err.message && !/fetch/i.test(err.message) ? err.message : 'Network problem. Try again.';
      a.classList.add('err');
      $('ask-status').textContent = '';
    } finally {
      a.classList.remove('skeleton-line');
      a.removeAttribute('aria-busy');
      $('ask-btn').disabled = false;
    }
  }

  document.querySelectorAll('input[name="window"]').forEach((r) => r.addEventListener('change', updateWindow));
  $('exposure').addEventListener('input', updateExposure);
  $('ask-form').addEventListener('submit', (e) => { e.preventDefault(); ask($('question').value); });
  document.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
    $('question').value = b.dataset.q;
    ask(b.dataset.q);
  }));

  document.addEventListener('airwise:data', (e) => {
    data = e.detail;
    $('ask-place').textContent = data.place;
    $('ask').hidden = false;
    updateWindow();
    updateExposure();
  });
})();
