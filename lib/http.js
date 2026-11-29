'use strict';
// Shared request guards for the serverless functions.

const MAX_BODY_BYTES = 8000;
const RATE_LIMIT = 10; // requests per IP per window, per function instance
const RATE_WINDOW_MS = 60000;
const MAX_TRACKED_IPS = 5000;

function createRateLimiter(limit = RATE_LIMIT, windowMs = RATE_WINDOW_MS) {
  const hits = new Map();
  function limited(ip, now = Date.now()) {
    const entry = hits.get(ip);
    if (!entry || now > entry.reset) {
      if (hits.size >= MAX_TRACKED_IPS) hits.clear();
      hits.set(ip, { count: 1, reset: now + windowMs });
      return false;
    }
    entry.count += 1;
    return entry.count > limit;
  }
  return { limited, hits, limit, windowMs };
}

function clientIp(req) {
  const fwd = req.headers && req.headers['x-forwarded-for'];
  return (typeof fwd === 'string' && fwd.split(',')[0].trim()) || (req.socket && req.socket.remoteAddress) || 'unknown';
}

/**
 * Common checks: POST, JSON, size cap, rate limit, JSON parse.
 * Returns the parsed body, or undefined after sending an error response.
 */
function guardJsonPost(req, res, limiter) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed.' });
    return undefined;
  }
  const headers = req.headers || {};
  if (!String(headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
    res.status(415).json({ error: 'Send JSON.' });
    return undefined;
  }
  const declared = Number(headers['content-length']);
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if ((Number.isFinite(declared) && declared > MAX_BODY_BYTES) || Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    res.status(413).json({ error: 'Request too large.' });
    return undefined;
  }
  if (limiter.limited(clientIp(req))) {
    res.setHeader('Retry-After', String(limiter.windowMs / 1000));
    res.status(429).json({ error: 'Too many requests. Wait a minute and try again.' });
    return undefined;
  }
  try { return typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { return null; }
}

module.exports = { createRateLimiter, clientIp, guardJsonPost, MAX_BODY_BYTES };
