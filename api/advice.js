'use strict';
const {
  PLAN_FIELDS, SYSTEM_INSTRUCTION, validateAdviceRequest, buildPrompt, sanitizePlan, parseModelJson, fallbackPlan,
} = require('../lib/aqi');
const { createRateLimiter, guardJsonPost } = require('../lib/http');
const { stringSchema, generateJson } = require('../lib/gemini');

const limiter = createRateLimiter();
const SCHEMA = stringSchema(PLAN_FIELDS);

async function handler(req, res) {
  const body = guardJsonPost(req, res, limiter);
  if (body === undefined) return undefined;
  const v = validateAdviceRequest(body);
  if (!v.ok) return res.status(400).json({ error: v.error });

  const key = process.env.GEMINI_API_KEY;
  if (key) {
    try {
      const text = await generateJson({ key, system: SYSTEM_INSTRUCTION, prompt: buildPrompt(v.value), schema: SCHEMA });
      const plan = sanitizePlan(parseModelJson(text));
      if (!plan.summary) throw new Error('Gemini returned an empty plan');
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
module.exports._internal = { hits: limiter.hits, RATE_LIMIT: limiter.limit };
