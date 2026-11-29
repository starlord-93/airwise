'use strict';
// Minimal Google Gemini client (REST, no SDK) with structured JSON output.
//
// Google retires model versions over time, and a retired model answers 404.
// So the model is not hard-coded: GEMINI_MODEL can pin one, otherwise we use
// the "gemini-flash-latest" alias, and on a 404 we ask the API which Flash
// models this key can use and switch to the newest one.

const API = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_MODEL = 'gemini-flash-latest';
// Newer Flash models think before answering, so allow up to 40 s in total
// (the Vercel functions run for up to 45 s; see vercel.json).
const TOTAL_BUDGET_MS = 40000;
const LIST_TIMEOUT_MS = 8000;
const remaining = (deadline) => Math.max(1000, deadline - Date.now());

let activeModel = null; // cached per function instance after a successful pick

function configuredModel() {
  const m = String(process.env.GEMINI_MODEL || '').trim();
  return /^[a-z0-9.-]{3,60}$/i.test(m) ? m : DEFAULT_MODEL;
}

/** Build a Gemini responseSchema for an object of required string fields. */
function stringSchema(fields) {
  return {
    type: 'OBJECT',
    properties: Object.fromEntries(fields.map((f) => [f, { type: 'STRING' }])),
    required: fields.slice(),
  };
}

/** Keep replies fast: the least thinking each model family accepts. */
function thinkingFor(model) {
  if (/gemini-2\.5/.test(model)) return { thinkingBudget: 0 };
  if (/gemini-[3-9]/.test(model) || /latest/.test(model)) return { thinkingLevel: 'minimal' };
  return null;
}

/** Version number from a model id, for sorting: "gemini-3.8-flash" -> 3.8. */
const versionOf = (id) => Number((id.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);

/**
 * Ask the API which models this key can call and pick the newest stable
 * Flash model (Flash-Lite as a fallback). Returns a model id or null.
 */
async function discoverModel(key, exclude) {
  const r = await fetch(`${API}/models?pageSize=200`, {
    headers: { 'x-goog-api-key': key },
    signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
  });
  if (!r.ok) return null;
  const data = await r.json();
  const ids = (Array.isArray(data && data.models) ? data.models : [])
    .filter((m) => m && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
    .map((m) => String(m.name || '').replace(/^models\//, ''))
    .filter((id) => /^gemini-[\d.]+-flash/.test(id) && !/(image|tts|audio|live|embed|exp|preview|thinking)/.test(id) && id !== exclude);
  const rank = (id) => versionOf(id) * 10 - (/lite/.test(id) ? 5 : 0) - (/-\d{3}$/.test(id) ? 1 : 0);
  ids.sort((a, b) => rank(b) - rank(a));
  return ids[0] || null;
}

async function callModel({ key, model, system, prompt, schema, maxOutputTokens, thinking, deadline }) {
  const generationConfig = { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.4, maxOutputTokens };
  if (thinking) generationConfig.thinkingConfig = thinking;
  return fetch(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig,
    }),
    signal: AbortSignal.timeout(remaining(deadline)),
  });
}

/** One model, with a retry without thinkingConfig if the model rejects it. */
async function tryModel(args) {
  const thinking = thinkingFor(args.model);
  let r = await callModel({ ...args, thinking });
  if (r.status === 400 && thinking) r = await callModel({ ...args, thinking: null });
  return r;
}

/** Returns the model's reply text. Throws on HTTP or network errors. */
async function generateJson({ key, system, prompt, schema, maxOutputTokens = 2048 }) {
  const args = { key, system, prompt, schema, maxOutputTokens, deadline: Date.now() + TOTAL_BUDGET_MS };
  let model = activeModel || configuredModel();
  let r = await tryModel({ ...args, model });
  if (r.status === 404) {
    const found = await discoverModel(key, model);
    if (!found) throw new Error(`Gemini model ${model} not found and no Flash model available`);
    console.error(`Gemini model ${model} is not available; switching to ${found}.`);
    model = found;
    r = await tryModel({ ...args, model });
  }
  if (!r.ok) throw new Error(`Gemini HTTP ${r.status} (${model})`);
  activeModel = model;
  const data = await r.json();
  const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
  return Array.isArray(parts) ? parts.filter((p) => p && !p.thought).map((p) => p.text || '').join('') : '';
}

/** For tests only. */
function _reset() { activeModel = null; }

module.exports = { API, DEFAULT_MODEL, TOTAL_BUDGET_MS, stringSchema, generateJson, discoverModel, thinkingFor, _reset };
