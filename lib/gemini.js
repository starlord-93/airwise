'use strict';
// Minimal Google Gemini client (REST, no SDK) with structured JSON output.
//
// Google retires model versions over time (a retired model answers 404), and
// the free tier has small per-model quotas (429). So the model is not
// hard-coded: GEMINI_MODEL can pin one, otherwise we start with the
// "gemini-flash-latest" alias. If a model is gone, over quota, overloaded or
// too slow, we ask the API which Flash models this key can use and try the
// next one, all inside one time budget.

const API = 'https://generativelanguage.googleapis.com/v1beta';
// Flash-Lite first: it answers in a few seconds and has the biggest free
// quota. The full Flash alias is the next choice.
const DEFAULT_MODEL = 'gemini-flash-lite-latest';
const SECOND_MODEL = 'gemini-flash-latest';
// The Vercel functions run for up to 45 s (vercel.json).
const TOTAL_BUDGET_MS = 40000;
const FIRST_TRY_MS = 15000; // leave time to fall back to another model
const LIST_TIMEOUT_MS = 6000;
const RETRYABLE = new Set([404, 408, 429, 500, 502, 503, 504]);
const MAX_MODELS = 4;

let activeModel = null; // cached per function instance after a success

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
 * Flash models this key can call, best first: newest full Flash, then the
 * lighter, faster Flash-Lite models (which also have bigger free quotas).
 */
async function listFlashModels(key) {
  try {
    const r = await fetch(`${API}/models?pageSize=200`, {
      headers: { 'x-goog-api-key': key },
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    });
    if (!r.ok) return [];
    const data = await r.json();
    const ids = (Array.isArray(data && data.models) ? data.models : [])
      .filter((m) => m && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((id) => /^gemini-[\d.]+-flash/.test(id) && !/(image|tts|audio|live|embed|exp|preview|thinking)/.test(id));
    const rank = (id) => versionOf(id) * 10 - (/lite/.test(id) ? 5 : 0) - (/-\d{3}$/.test(id) ? 1 : 0);
    return ids.sort((a, b) => rank(b) - rank(a));
  } catch {
    return [];
  }
}

/** Back-compat helper: the best Flash model other than `exclude`. */
async function discoverModel(key, exclude) {
  return (await listFlashModels(key)).find((id) => id !== exclude) || null;
}

function callModel({ key, model, system, prompt, schema, maxOutputTokens, thinking, deadline }) {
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
    signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now())),
  });
}

/** One model, with a retry without thinkingConfig if the model rejects it. */
async function tryModel(args) {
  const thinking = thinkingFor(args.model);
  let r = await callModel({ ...args, thinking });
  if (r.status === 400 && thinking) r = await callModel({ ...args, thinking: null });
  return r;
}

/** Google's short error status, e.g. "RESOURCE_EXHAUSTED", for the logs. */
async function errorReason(r) {
  try {
    const body = await r.json();
    const e = body && body.error;
    return e ? `${e.status || ''} ${String(e.message || '').slice(0, 120)}`.trim() : '';
  } catch {
    return '';
  }
}

/** Returns the model's reply text. Throws with a log-friendly summary. */
async function generateJson({ key, system, prompt, schema, maxOutputTokens = 2048 }) {
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const base = { key, system, prompt, schema, maxOutputTokens };
  const candidates = [...new Set([activeModel, configuredModel(), SECOND_MODEL].filter(Boolean))];
  const tried = [];
  const errors = [];
  let listed = false;

  while (tried.length < MAX_MODELS && deadline - Date.now() > 2000) {
    let model = candidates.find((m) => !tried.includes(m));
    if (!model) {
      if (listed) break;
      listed = true;
      candidates.push(...await listFlashModels(key));
      continue;
    }
    tried.push(model);
    const attemptDeadline = tried.length === 1 ? Math.min(deadline, Date.now() + FIRST_TRY_MS) : deadline;
    try {
      const r = await tryModel({ ...base, model, deadline: attemptDeadline });
      if (r.ok) {
        if (model !== activeModel && tried.length > 1) console.error(`Gemini: switched to ${model} after: ${errors.join('; ')}`);
        activeModel = model;
        const data = await r.json();
        const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
        return Array.isArray(parts) ? parts.filter((p) => p && !p.thought).map((p) => p.text || '').join('') : '';
      }
      errors.push(`${model}: HTTP ${r.status} ${await errorReason(r)}`.trim());
      if (activeModel === model) activeModel = null;
      if (!RETRYABLE.has(r.status)) break; // 400/401/403: key or request problem, another model will not help
    } catch (err) {
      errors.push(`${model}: ${err && err.name === 'TimeoutError' ? 'timeout' : (err && err.message) || 'error'}`);
      if (activeModel === model) activeModel = null;
    }
  }
  throw new Error(`Gemini failed (${errors.join('; ') || 'no model available'})`);
}

/** For tests only. */
function _reset() { activeModel = null; }

module.exports = { API, DEFAULT_MODEL, SECOND_MODEL, TOTAL_BUDGET_MS, stringSchema, generateJson, listFlashModels, discoverModel, thinkingFor, _reset };
