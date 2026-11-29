'use strict';
const {
  PLAN_FIELDS, SYSTEM_INSTRUCTION, validateAdviceRequest, buildPrompt, sanitizePlan, parseModelJson, fallbackPlan,
} = require('../lib/aqi');

const MODEL = 'gemini-2.5-flash';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
const MAX_BODY_BYTES = 8000;
const GEMINI_TIMEOUT_MS = 15000;
const RATE_LIMIT = 10; // requests per IP per window
const RATE_WINDOW_MS = 60000;
const MAX_TRACKED_IPS = 5000;

// Structured output: Gemini must return exactly these string fields.
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: Object.fromEntries(PLAN_FIELDS.map((f) => [f, { type: 'STRING' }])),
  required: PLAN_FIELDS.slice(),
};

// Best-effort, per-instance rate limit to protect the Gemini quota.
const hits = new Map();
function rateLimited(ip, now = Date.now()) {
  const entry = hits.get(ip);
  if (!entry || now > entry.reset) {
    if (hits.size >= MAX_TRACKED_IPS) hits.clear();
    hits.set(ip, { count: 1, reset: now + RATE_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT;
}

function clientIp(req) {
  const fwd = req.headers && req.headers['x-forwarded-for'];
  return (typeof fwd === 'string' && fwd.split(',')[0].trim()) || (req.socket && req.socket.remoteAddress) || 'unknown';
}

async function askGemini(key, value) {
  const r = await fetch(GEMINI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ role: 'user', parts: [{ text: buildPrompt(value) }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
        temperature: 0.4,
        maxOutputTokens: 1024,
        thinkingConfig: { thinkingBudget: 0 }, // fast replies, no hidden reasoning tokens
      },
    }),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`Gemini HTTP ${r.status}`);
  const data = await r.json();
  const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
  const text = Array.isArray(parts) ? parts.map((p) => (p && p.text) || '').join('') : '';
  const plan = sanitizePlan(parseModelJson(text));
  if (!plan.summary) throw new Error('Gemini returned an empty plan');
  return plan;
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const type = String((req.headers && req.headers['content-type']) || '');
  if (!type.toLowerCase().startsWith('application/json')) {
    return res.status(415).json({ error: 'Send JSON.' });
  }
  const declared = Number(req.headers['content-length']);
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if ((Number.isFinite(declared) && declared > MAX_BODY_BYTES) || Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    return res.status(413).json({ error: 'Request too large.' });
  }
  if (rateLimited(clientIp(req))) {
    res.setHeader('Retry-After', String(RATE_WINDOW_MS / 1000));
    return res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
  }
  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { body = null; }
  const v = validateAdviceRequest(body);
  if (!v.ok) return res.status(400).json({ error: v.error });

  const key = process.env.GEMINI_API_KEY;
  if (key) {
    try {
      const plan = await askGemini(key, v.value);
      return res.status(200).json({ ...plan, source: 'gemini' });
    } catch (err) {
      // Log the reason server-side only; never leak details to the client.
      console.error('Gemini request failed:', err && err.message);
    }
  } else {
    console.error('GEMINI_API_KEY is not set; using built-in guidance.');
  }
  return res.status(200).json({ ...fallbackPlan(v.value), source: 'rules' });
}

module.exports = handler;
module.exports._internal = { rateLimited, hits, RATE_LIMIT };
