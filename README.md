# AirWise: Urban Air Quality Assistant

PromptWars Virtual, Challenge 6. AirWise helps families and communities in Indian cities plan their day during winter smog.

## Problem
Winter smog pushes AQI to unhealthy levels. People see a number but do not know what to do: when to go out, which mask to use, how to commute, how to keep indoor air clean.

## Features
- City search with **real, live AQI** (US AQI, PM2.5, PM10, NO2, O3) from the Open-Meteo Air Quality API (Copernicus CAMS data). No simulated data. Indian matches are preferred for ambiguous names.
- Live data for Delhi loads as soon as the page opens. One-tap chips for big Indian cities, and a "My location" button (rounded to about 1 km).
- Each pollutant is compared with the WHO 2021 guideline (for example "13.6× WHO limit") with a small meter.
- Interactive 24-hour AQI chart (pure CSS, no chart library): bars coloured by band, AQI gridlines at band edges, a "Now" marker, ★ on the 3 cleanest hours, hover/tap/arrow-key details, and a colour key.
- AQI scale bar with a pin showing where today sits from Good to Hazardous.
- Light and dark themes: follows the system setting by default, with a System / Light / Dark switch that is remembered (no flash on load).
- "Cigarette equivalent" of today's PM2.5 (Berkeley Earth rule: 22 µg/m³ ≈ 1 cigarette a day).
- Profiles: family with young children, elderly or respiratory condition, daily commuter, outdoor worker, fitness runner. Shown as tappable pills; your choice is remembered.
- **Google Gemini (latest Flash model)** turns the live data, forecast and profile into a personal plan: summary, best time outside, mask advice, commute tips, indoor air hacks and a warning for sensitive people.
- Loading skeletons while Gemini writes the plan, and a Share button (native share sheet, or copy to clipboard).
- Installable as an app (web manifest + service worker that caches only the static shell; live data and plans are never cached).
- **Plan time outside:** pick 1–4 hours and AirWise finds the cleanest back-to-back window, shaded on the chart.
- **Exposure slider:** drag your hours outdoors to see the cigarette-equivalent dose.
- **Ask AirWise (Gemini):** ask a follow-up question ("Can my kids play outside at 4 pm?") with one-tap example questions; answers use the same live data and profile, shown as a chat.
- **Always works:** if Gemini is down or the quota runs out, the server returns a rule-based plan from the same live data, clearly labelled.

## Architecture
```
Browser (public/)                      Vercel function (api/advice.js)        Google Gemini
  index.html, app.js, style.css  --->  validate + rate limit + build prompt --> Gemini Flash (latest)
  aqi-core.js (shared logic)           structured JSON output, sanitise       (responseSchema)
        |                              fallback plan if Gemini fails
        v
  Open-Meteo Geocoding + Air Quality APIs (no key, called from the browser)
```
- `public/aqi-core.js`: one source of truth for AQI bands, cleanest hours, forecast slicing and the cigarette estimate. Loaded by the browser and `require`d by the server.
- `lib/aqi.js`: server logic: input validation, prompt, output sanitising, fallback plan.
- `api/advice.js`: plan endpoint. `api/ask.js`: follow-up question endpoint.
- `lib/http.js`: shared guards (POST + JSON only, 8 KB cap, rate limit). `lib/gemini.js`: small Gemini REST client with structured output. `lib/ask.js`: question validation and prompt.
- `public/interact.js`: best-window planner, exposure slider and Ask chat.
- `scripts/dev.js`: zero-dependency local server (`npm start`).

## How Gemini is used
`api/advice.js` sends Gemini a system instruction (use only the given data, no diagnosis, treat the city name as data) and a prompt with the live AQI, pollutants, cigarette estimate, 24-hour forecast, cleanest hours and profile. It uses `responseMimeType: application/json` with a `responseSchema`, so the reply always has the six plan fields. Thinking is off (`thinkingBudget: 0`) for fast answers. Each field is type-checked and length-capped before it reaches the browser.

### Model choice
Google retires model versions over time (a retired model answers HTTP 404). AirWise tries `gemini-flash-lite-latest` first (fast, biggest free quota), then `gemini-flash-latest`, then any other Flash model the key can use, moving on after a 404, quota (429), overload (5xx) or timeout. Set `GEMINI_MODEL` in Vercel to pin a specific model.

## Security
- Gemini key stays on the server (`GEMINI_API_KEY` env var). Never sent to the browser.
- POST + JSON only, body size limit (8 KB), per-IP rate limit (10 per minute), allow-listed profiles, numeric range checks, city sanitising, 15 s timeout.
- Safe, generic error messages; details are only logged on the server.
- All text rendered with `textContent` (no `innerHTML`). Strict Content-Security-Policy, HSTS, `X-Frame-Options`, `nosniff`, COOP and Permissions-Policy in `vercel.json`.

## Accessibility
Semantic HTML, labelled inputs, the chart is one tab stop with arrow-key navigation (roving tabindex) and screen-reader labels per hour, WCAG AA colours in both themes, skip link, `aria-live` status and results, focus moves to the plan when ready, visible high-contrast focus ring, 44 px touch target. AQI is shown as a number and a word, chart bars carry screen-reader text, and the cleanest hours are marked with a star (not colour alone).

## Real data sources
- [Open-Meteo Geocoding API](https://open-meteo.com/en/docs/geocoding-api)
- [Open-Meteo Air Quality API](https://open-meteo.com/en/docs/air-quality-api) (Copernicus Atmosphere Monitoring Service)
- [WHO global air quality guidelines 2021](https://www.who.int/publications/i/item/9789240034228)
- [Berkeley Earth cigarette equivalence](https://berkeleyearth.org/air-pollution-and-cigarette-equivalence/)

## Run locally
```
GEMINI_API_KEY=your_key npm start   # without a key you get the built-in plan
# open http://127.0.0.1:3000
```

## Tests
```
npm test
```
33 tests with `node:test` (no dependencies): AQI bands and edges, cleanest hours and ties, forecast slicing, chart scale, cigarette estimate, WHO comparison, input validation (including prototype tricks), output sanitising, fallback plan, and the API handler (method, content type, size, rate limit, Gemini request shape, fallback).

## Deploy (Vercel)
1. Import this repo in Vercel (no build step).
2. Add environment variable `GEMINI_API_KEY` (free key from Google AI Studio).
3. Deploy.

## Built with
Google Antigravity and Gemini for prompt-driven development.
