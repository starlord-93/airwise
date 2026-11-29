'use strict';
// Minimal Google Gemini client (REST, no SDK) with structured JSON output.

const MODEL = 'gemini-2.5-flash';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
const TIMEOUT_MS = 15000;

/** Build a Gemini responseSchema for an object of required string fields. */
function stringSchema(fields) {
  return {
    type: 'OBJECT',
    properties: Object.fromEntries(fields.map((f) => [f, { type: 'STRING' }])),
    required: fields.slice(),
  };
}

/** Returns the model's reply text. Throws on HTTP or network errors. */
async function generateJson({ key, system, prompt, schema, maxOutputTokens = 1024 }) {
  const r = await fetch(GEMINI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: schema,
        temperature: 0.4,
        maxOutputTokens,
        thinkingConfig: { thinkingBudget: 0 }, // fast replies, no hidden reasoning tokens
      },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`Gemini HTTP ${r.status}`);
  const data = await r.json();
  const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
  return Array.isArray(parts) ? parts.map((p) => (p && p.text) || '').join('') : '';
}

module.exports = { MODEL, GEMINI_URL, stringSchema, generateJson };
