/* Server Node untuk VPS (pengganti runtime Vercel).
 * Serve public/ + routing /api/<nama> ke handler api/<nama>.js yang sama.
 * Env: PORT (default 3000), APP_MODE/TAB_PREFIX/dll sama seperti Vercel. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

/* Header cache sama seperti vercel.json */
function cacheHeader(p) {
  if (p === '/' || p === '/index.html' || p === '/ring.html') return 'no-cache';
  if (p === '/sw.js') return 'public, max-age=0, must-revalidate';
  if (p.endsWith('manifest.webmanifest')) return 'public, max-age=3600';
  if (/^\/icons\//.test(p) || /^\/(favicon.*|logo\.png|apple-touch-icon\.png)$/.test(p))
    return 'public, max-age=86400, immutable';
  if (/^\/(zona|bantenlama)\//.test(p)) return 'public, max-age=86400';
  return 'public, max-age=3600';
}

const handlers = {};
async function loadHandler(name) {
  if (!handlers[name]) handlers[name] = (await import(`./api/${name}.js`)).default;
  return handlers[name];
}

function shimRes(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = (body) => {
    if (body !== null && typeof body === 'object') return res.json(body);
    if (!res.headersSent) res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(body == null ? '' : String(body));
    return res;
  };
  return res;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = decodeURIComponent(url.pathname);
    shimRes(res);

    if (p === '/healthz') {
      return res.status(200).json({ ok: true, mode: process.env.APP_MODE || 'ring', ts: new Date().toISOString() });
    }

    const apiMatch = p.match(/^\/api\/([a-z]+)$/);
    if (apiMatch) {
      req.query = Object.fromEntries(url.searchParams);
      if (req.method === 'POST' || req.method === 'PUT') {
        const chunks = [];
        let size = 0;
        for await (const c of req) { size += c.length; if (size > 2_000_000) throw new Error('body terlalu besar'); chunks.push(c); }
        const raw = Buffer.concat(chunks).toString('utf8');
        req.body = raw ? JSON.parse(raw) : {};
      } else req.body = {};
      const handler = await loadHandler(apiMatch[1]).catch(() => null);
      if (!handler) return res.status(404).json({ error: 'API tidak ditemukan' });
      return await handler(req, res);
    }

    const filePath = path.join(PUB, p === '/' ? 'index.html' : p);
    if (!filePath.startsWith(PUB)) return res.status(403).send('Forbidden');
    fs.readFile(filePath, (err, data) => {
      if (err) return res.status(404).send('Tidak ditemukan');
      res.setHeader('Content-Type', MIME[path.extname(filePath)] || 'application/octet-stream');
      res.setHeader('Cache-Control', cacheHeader(p));
      res.end(data);
    });
  } catch (e) {
    console.error('server error:', e && e.message);
    if (!res.headersSent) { res.statusCode = 500; res.setHeader('Content-Type', 'application/json'); }
    res.end(JSON.stringify({ error: 'Server error' }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`zona ${process.env.APP_MODE || 'ring'} listen 127.0.0.1:${PORT}`);
});
