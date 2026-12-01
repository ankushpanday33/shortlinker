// Short URL linker: custom/editable slugs, click tracking, per-slug stats.
// Runs locally (node server.js) and on Vercel (api/index.js re-exports the handler).
// Storage: libSQL. Locally a file (links.db). On Vercel use Turso (TURSO_URL + TURSO_TOKEN).
import http from 'node:http';
import { createClient } from '@libsql/client';
import { readFileSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const PORT = Number(process.env.PORT || 3000);
const ADMIN_KEY = process.env.ADMIN_KEY || ''; // if set, required for /api/* (header x-admin-key)
const BASE_URL = (process.env.BASE_URL || '').replace(/\/$/, ''); // optional; else derived from request
const here = path.dirname(fileURLToPath(import.meta.url));

const db = createClient({
  url: process.env.TURSO_URL || `file:${process.env.DB_FILE || 'links.db'}`,
  authToken: process.env.TURSO_TOKEN || undefined,
});

let ready;
function init() {
  ready ??= db.batch([
    `CREATE TABLE IF NOT EXISTS links (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       slug TEXT NOT NULL UNIQUE,
       url TEXT NOT NULL,
       created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    `CREATE TABLE IF NOT EXISTS clicks (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       link_id INTEGER NOT NULL,
       clicked_at TEXT NOT NULL DEFAULT (datetime('now')),
       referrer TEXT,
       user_agent TEXT)`,
    'CREATE INDEX IF NOT EXISTS idx_clicks_link ON clicks(link_id)',
  ]).catch((e) => { ready = undefined; throw e; });
  return ready;
}

const run = async (sql, args = []) => (await db.execute({ sql, args })).rows.map((r) => ({ ...r }));
const one = async (sql, args) => (await run(sql, args))[0];
const bySlug = (slug) => one('SELECT * FROM links WHERE slug = ?', [slug]);
const countClicks = async (id) => Number((await one('SELECT COUNT(*) AS n FROM clicks WHERE link_id = ?', [id])).n);

const RESERVED = new Set(['api', 'admin', 'favicon.ico', 'robots.txt']);
const SLUG_RE = /^[A-Za-z0-9_-]{1,64}$/;
const randomSlug = () => randomBytes(5).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 6);

function validUrl(u) {
  try {
    const p = new URL(u);
    return p.protocol === 'http:' || p.protocol === 'https:';
  } catch { return false; }
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function checkSlug(slug) {
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) throw new HttpError(400, 'Slug must be 1-64 chars: letters, numbers, - or _');
  if (RESERVED.has(slug.toLowerCase())) throw new HttpError(400, 'That slug is reserved');
}

function baseUrl(req) {
  if (BASE_URL) return BASE_URL;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}
const shape = (req, row) => ({ ...row, short_url: `${baseUrl(req)}/${row.slug}` });

function authorized(req) {
  if (!ADMIN_KEY) return true;
  const got = Buffer.from(String(req.headers['x-admin-key'] || ''));
  const want = Buffer.from(ADMIN_KEY);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function readJson(req) {
  if (req.body !== undefined) { // Vercel may have parsed the body already
    if (Buffer.isBuffer(req.body)) req = { ...req, body: req.body.toString() };
    if (typeof req.body === 'object') return req.body ?? {};
    try { return req.body ? JSON.parse(req.body) : {}; } catch { throw new HttpError(400, 'Invalid JSON'); }
  }
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1e5) throw new HttpError(413, 'Body too large');
  }
  try { return body ? JSON.parse(body) : {}; } catch { throw new HttpError(400, 'Invalid JSON'); }
}

function send(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
}

async function api(req, res, parts) {
  if (!authorized(req)) throw new HttpError(401, 'Missing or wrong x-admin-key');
  const [, resource, slug, sub] = parts; // ['api','links',slug,'clicks']
  if (resource !== 'links') throw new HttpError(404, 'Not found');

  if (!slug) {
    if (req.method === 'GET') {
      const rows = await run(`
        SELECT l.slug, l.url, l.created_at, COUNT(c.id) AS clicks, MAX(c.clicked_at) AS last_clicked_at
        FROM links l LEFT JOIN clicks c ON c.link_id = l.id
        GROUP BY l.id ORDER BY clicks DESC, l.created_at DESC`);
      return send(res, 200, rows.map((r) => shape(req, r)));
    }
    if (req.method === 'POST') {
      const { url, slug: wanted } = await readJson(req);
      if (!validUrl(url)) throw new HttpError(400, 'url must be a valid http(s) URL');
      let s = wanted;
      if (s) checkSlug(s);
      else do { s = randomSlug(); } while (await bySlug(s));
      if (await bySlug(s)) throw new HttpError(409, 'Slug already taken');
      try {
        await run('INSERT INTO links (slug, url) VALUES (?, ?)', [s, url]);
      } catch (e) {
        if (/UNIQUE/i.test(String(e.message))) throw new HttpError(409, 'Slug already taken');
        throw e;
      }
      return send(res, 201, shape(req, await bySlug(s)));
    }
    throw new HttpError(405, 'Method not allowed');
  }

  const link = await bySlug(slug);
  if (!link) throw new HttpError(404, 'No such slug');
  const id = Number(link.id);

  if (sub === 'clicks' && req.method === 'GET') {
    return send(res, 200, {
      slug: link.slug,
      total_clicks: await countClicks(id),
      per_day: await run(`SELECT date(clicked_at) AS day, COUNT(*) AS clicks FROM clicks
                          WHERE link_id = ? GROUP BY day ORDER BY day DESC LIMIT 30`, [id]),
      recent: await run(`SELECT clicked_at, referrer, user_agent FROM clicks
                         WHERE link_id = ? ORDER BY id DESC LIMIT 200`, [id]),
    });
  }
  if (!sub && req.method === 'GET') {
    return send(res, 200, shape(req, { ...link, clicks: await countClicks(id) }));
  }
  if (!sub && (req.method === 'PATCH' || req.method === 'PUT')) {
    const body = await readJson(req);
    const newSlug = body.slug ?? link.slug;
    const newUrl = body.url ?? link.url;
    if (!validUrl(newUrl)) throw new HttpError(400, 'url must be a valid http(s) URL');
    if (newSlug !== link.slug) {
      checkSlug(newSlug);
      if (await bySlug(newSlug)) throw new HttpError(409, 'Slug already taken');
    }
    await run('UPDATE links SET slug = ?, url = ? WHERE id = ?', [newSlug, newUrl, id]); // clicks stay attached via id
    return send(res, 200, shape(req, await bySlug(newSlug)));
  }
  if (!sub && req.method === 'DELETE') {
    await db.batch([
      { sql: 'DELETE FROM clicks WHERE link_id = ?', args: [id] },
      { sql: 'DELETE FROM links WHERE id = ?', args: [id] },
    ]);
    return send(res, 200, { deleted: slug });
  }
  throw new HttpError(405, 'Method not allowed');
}

export default async function handler(req, res) {
  try {
    await init();
    const { pathname } = new URL(req.url, 'http://x');
    const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (parts[0] === 'api') return await api(req, res, parts);

    if (pathname === '/' || pathname === '/admin') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(readFileSync(path.join(here, 'public', 'index.html')));
    }

    if (parts.length === 1 && (req.method === 'GET' || req.method === 'HEAD')) {
      const link = await bySlug(parts[0]);
      if (link) {
        if (req.method === 'GET') {
          await run('INSERT INTO clicks (link_id, referrer, user_agent) VALUES (?, ?, ?)',
            [link.id, req.headers.referer || null, String(req.headers['user-agent'] || '').slice(0, 300)]);
        }
        res.writeHead(302, { location: link.url, 'cache-control': 'no-store' });
        return res.end();
      }
    }
    throw new HttpError(404, 'Not found');
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error(e);
    send(res, 500, { error: 'Internal error' });
  }
}

if (!process.env.VERCEL && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  http.createServer(handler).listen(PORT, () => console.log(`Short linker running at http://localhost:${PORT}`));
}
