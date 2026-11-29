'use strict';
const { validateAdviceRequest, buildPrompt } = require('../lib/aqi');

const MODEL = 'gemini-2.5-flash';
const FIELDS = ['summary', 'bestTimeOutside', 'mask', 'commute', 'indoorHacks', 'sensitiveGroupWarning'];

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (raw.length > 8000) return res.status(413).json({ error: 'Request too large.' });
  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { body = null; }
  const v = validateAdviceRequest(body);
  if (!v.ok) return res.status(400).json({ error: v.error });

  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ error: 'Server is not configured.' });

  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: buildPrompt(v.value) }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) return res.status(502).json({ error: 'AI service is unavailable. Try again.' });
    const data = await r.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(text);
    const out = {};
    for (const f of FIELDS) out[f] = typeof parsed[f] === 'string' ? parsed[f].slice(0, 600) : '';
    return res.status(200).json(out);
  } catch {
    return res.status(502).json({ error: 'Could not create advice. Try again.' });
  }
};
