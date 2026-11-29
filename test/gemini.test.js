'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const gemini = require('../lib/gemini');

const realFetch = global.fetch;
const realModel = process.env.GEMINI_MODEL;
const realError = console.error;
test.beforeEach(() => { gemini._reset(); console.error = () => {}; delete process.env.GEMINI_MODEL; });
test.afterEach(() => {
  global.fetch = realFetch;
  console.error = realError;
  if (realModel === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = realModel;
});

const ok = (text) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) });
const status = (s) => ({ ok: false, status: s, json: async () => ({}) });
const args = { key: 'k', system: 's', prompt: 'p', schema: gemini.stringSchema(['answer']) };

test('switches to the newest available Flash model after a 404', async () => {
  const calls = [];
  global.fetch = async (url) => {
    calls.push(url);
    if (url.includes('/models?')) {
      return { ok: true, json: async () => ({ models: [
        { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.8-flash-image', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-9-flash-preview', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding-9', supportedGenerationMethods: ['embedContent'] },
      ] }) };
    }
    return url.includes('gemini-3.8-flash:') ? ok('{"answer":"hi"}') : status(404);
  };
  assert.equal(await gemini.generateJson(args), '{"answer":"hi"}');
  assert.ok(calls[0].includes('/models/gemini-flash-latest:generateContent'));
  assert.ok(calls.some((u) => u.includes('/models?')));
  // The working model is remembered: the next call goes straight to it.
  calls.length = 0;
  await gemini.generateJson(args);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('gemini-3.8-flash:'));
});

test('GEMINI_MODEL pins the model, and thinking settings match the family', async () => {
  process.env.GEMINI_MODEL = 'gemini-2.5-flash';
  let body;
  global.fetch = async (url, opts) => { body = JSON.parse(opts.body); return ok('{}'); };
  await gemini.generateJson(args);
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
  assert.deepEqual(gemini.thinkingFor('gemini-3.8-flash'), { thinkingLevel: 'minimal' });
  process.env.GEMINI_MODEL = 'bad model; rm -rf';
  gemini._reset();
  let url;
  global.fetch = async (u) => { url = u; return ok('{}'); };
  await gemini.generateJson(args);
  assert.ok(url.includes('gemini-flash-latest'));
});

test('retries without thinkingConfig when the model rejects it', async () => {
  const bodies = [];
  global.fetch = async (url, opts) => {
    const b = JSON.parse(opts.body);
    bodies.push(b);
    return b.generationConfig.thinkingConfig ? status(400) : ok('{"answer":"ok"}');
  };
  assert.equal(await gemini.generateJson(args), '{"answer":"ok"}');
  assert.equal(bodies.length, 2);
});

test('throws a short error when nothing works', async () => {
  global.fetch = async (url) => (url.includes('/models?') ? { ok: true, json: async () => ({ models: [] }) } : status(404));
  await assert.rejects(gemini.generateJson(args), /not found/);
  gemini._reset();
  global.fetch = async () => status(429);
  await assert.rejects(gemini.generateJson(args), /HTTP 429/);
});
