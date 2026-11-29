'use strict';
// Tiny local server: serves public/ and routes POST /api/advice to the
// Vercel function. No dependencies. Usage: npm start (binds to 127.0.0.1).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const handlers = { '/api/advice': require('../api/advice'), '/api/ask': require('../api/ask') };

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(__dirname, '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

function vercelRes(res) {
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(b)); return res; };
  return res;
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const handler = handlers[url.pathname];
  if (handler) {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 16000) req.destroy(); });
    req.on('end', () => {
      try { req.body = raw ? JSON.parse(raw) : {}; } catch { req.body = raw; }
      handler(req, vercelRes(res));
    });
    return;
  }
  const file = path.normalize(path.join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(ROOT)) { res.statusCode = 403; return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.statusCode = 404; return res.end('Not found'); }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`AirWise running at http://127.0.0.1:${PORT}`));
