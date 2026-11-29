# AirWise: Urban Air Quality Assistant

PromptWars Virtual, Challenge 6. AirWise helps families and communities in Indian cities plan their day during winter smog.

## Problem
Winter smog pushes AQI to unhealthy levels. People see a number but do not know what to do: when to go out, which mask to use, how to commute, how to keep indoor air clean.

## Features
- City search with **real, live AQI** (US AQI, PM2.5, PM10, NO2, O3) from the Open-Meteo Air Quality API (Copernicus CAMS data). No simulated data.
- 24-hour hourly AQI chart with the 3 cleanest hours marked.
- Profiles: family with young children, elderly or respiratory condition, daily commuter, outdoor worker, fitness runner.
- **Google Gemini (gemini-2.5-flash)** turns the live data, forecast and profile into a personal plan: summary, best time outside, mask advice, commute tips, indoor air hacks and a warning for sensitive people.

## Architecture
- `public/`: static front end (HTML, CSS, vanilla JS). Calls Open-Meteo directly for data.
- `api/advice.js`: Vercel serverless function. Validates input, builds the prompt, calls the Gemini API with the server-side key, returns sanitised JSON.
- `lib/aqi.js`: shared logic (AQI bands, cleanest hours, validation, prompt).

## Security
- Gemini key stays on the server (`GEMINI_API_KEY` env var). Never sent to the browser.
- Allow-listed profiles, numeric range checks, city sanitising, body size limit, safe error messages.
- All text rendered with `textContent` (no `innerHTML`). Strict Content-Security-Policy and security headers in `vercel.json`.

## Accessibility
Semantic HTML, labelled inputs, skip link, `aria-live` status and results, keyboard focus styles, AQI shown as number and text (not colour alone).

## Run tests
```
npm test
```

## Deploy (Vercel)
1. Import this repo in Vercel.
2. Add environment variable `GEMINI_API_KEY` (free key from Google AI Studio).
3. Deploy.

## Built with
Google Antigravity and Gemini for prompt-driven development.
