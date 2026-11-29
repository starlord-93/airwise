'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/advice');

const GOOD_BODY = {
  profile: 'elderly',
  city: 'Delhi',
  current: { us_aqi: 250, pm2_5: 160, pm10: 260, nitrogen_dioxide: 40, ozone: 20 },
  forecast: [{ time: '2026-11-30T14:00', aqi: 170 }, { time: '2026-11-30T15:00', aqi: 160 }],
};

function mockRes() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

let ipCounter = 0;
function mockReq(body, { method = 'POST', type = 'application/json', ip } = {}) {
  return {
    method,
    headers: { 'content-type': type, 'x-forwarded-for': ip || `10.0.0.${++ipCounter}` },
    body,
  };
}

async function call(req) {
  const res = mockRes();
  await handler(req, res);
  return res;
}

const realFetch = global.fetch;
const realKey = process.env.GEMINI_API_KEY;
const realError = console.error;
test.beforeEach(() => { console.error = () => {}; });
test.afterEach(() => {
  global.fetch = realFetch;
  console.error = realError;
  if (realKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = realKey;
});

test('rejects wrong method, content type, size and bad input', async () => {
  assert.equal((await call(mockReq(GOOD_BODY, { method: 'GET' }))).statusCode, 405);
  assert.equal((await call(mockReq(GOOD_BODY, { type: 'text/plain' }))).statusCode, 415);
  assert.equal((await call(mockReq({ ...GOOD_BODY, city: 'x'.repeat(9000) }))).statusCode, 413);
  const bad = await call(mockReq({ ...GOOD_BODY, profile: 'admin' }));
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.body.error, 'Unknown profile.');
  assert.equal((await call(mockReq('{not json'))).statusCode, 400);
});

test('uses Gemini with structured output and returns only known fields', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  let sent;
  global.fetch = async (url, opts) => {
    sent = { url, opts };
    const plan = { summary: 'Stay in.', bestTimeOutside: '15:00', mask: 'N95', commute: 'Metro', indoorHacks: 'Purifier', sensitiveGroupWarning: 'Careful', evil: '<script>' };
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(plan) }] } }] }) };
  };
  const res = await call(mockReq(GOOD_BODY));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.source, 'gemini');
  assert.equal(res.body.summary, 'Stay in.');
  assert.equal('evil' in res.body, false);
  assert.match(sent.url, /\/models\/[a-z0-9.-]+:generateContent$/);
  assert.equal(sent.opts.headers['x-goog-api-key'], 'test-key');
  const payload = JSON.parse(sent.opts.body);
  assert.equal(payload.generationConfig.responseMimeType, 'application/json');
  assert.ok(payload.generationConfig.responseSchema.required.includes('mask'));
  assert.match(payload.contents[0].parts[0].text, /Delhi/);
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('falls back to built-in guidance when Gemini fails or no key is set', async () => {
  process.env.GEMINI_API_KEY = 'test-key';
  global.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const res = await call(mockReq(GOOD_BODY));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.source, 'rules');
  assert.match(res.body.mask, /N95/);

  delete process.env.GEMINI_API_KEY;
  global.fetch = async () => { throw new Error('must not call Gemini without a key'); };
  const res2 = await call(mockReq(GOOD_BODY));
  assert.equal(res2.body.source, 'rules');
});

test('rate limits a single IP', async () => {
  delete process.env.GEMINI_API_KEY;
  const { RATE_LIMIT } = handler._internal;
  let last;
  for (let i = 0; i <= RATE_LIMIT; i++) last = await call(mockReq(GOOD_BODY, { ip: '203.0.113.9' }));
  assert.equal(last.statusCode, 429);
  assert.equal(last.headers['retry-after'], '60');
});
