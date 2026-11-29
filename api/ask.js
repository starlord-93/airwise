'use strict';
const { parseModelJson } = require('../lib/aqi');
const { ASK_SYSTEM, validateAskRequest, buildAskPrompt, sanitizeAnswer } = require('../lib/ask');
const { createRateLimiter, guardJsonPost } = require('../lib/http');
const { stringSchema, generateJson } = require('../lib/gemini');

const limiter = createRateLimiter();
const SCHEMA = stringSchema(['answer']);

async function handler(req, res) {
  const body = guardJsonPost(req, res, limiter);
  if (body === undefined) return undefined;
  const v = validateAskRequest(body);
  if (!v.ok) return res.status(400).json({ error: v.error });

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    console.error('GEMINI_API_KEY is not set; Ask AirWise is off.');
    return res.status(503).json({ error: 'The AI assistant is not available right now. Your plan above still applies.' });
  }
  try {
    const text = await generateJson({ key, system: ASK_SYSTEM, prompt: buildAskPrompt(v.value), schema: SCHEMA, maxOutputTokens: 1024 });
    const answer = sanitizeAnswer(parseModelJson(text));
    if (!answer) throw new Error('Gemini returned an empty answer');
    return res.status(200).json({ answer, source: 'gemini' });
  } catch (err) {
    console.error('Gemini ask failed:', err && err.message);
    return res.status(502).json({ error: 'Could not get an answer. Try again in a moment.' });
  }
}

module.exports = handler;
module.exports._internal = { hits: limiter.hits, RATE_LIMIT: limiter.limit };
