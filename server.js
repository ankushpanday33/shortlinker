// Short URL linker: custom/editable slugs, click tracking, per-slug stats.
// Zero dependencies. Needs Node 22.5+ (uses built-in node:sqlite).
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PORT = Number(process.env.PORT || 3000);
const ADMIN_KEY = process.env.ADMIN_KEY || ''; // if set, required for /api/* (header x-admin-key)
const DB_FILE = process.env.DB_FILE || 'links.db';
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
const here = path.dirname(fileURLToPath(import.meta.url));

const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    url TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS clicks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    link_id INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
    clicked_at TEXT NOT NULL DEFAULT (datetime('now')),
    referrer TEXT,
    user_agent TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_clicks_link ON clicks(link_id);
`);

const RESERVED = new Set(['api', 'admin', 'favicon.ico', 'robots.txt']);
const SLUG_RE = /^[A-Za-z0-9_-]{1,64}$/;

const q = {
  list: db.prepare(`
    SELECT l.slug, l.url, l.created_at,
           COUNT(c.id) AS clicks, MAX(c.clicked_at) AS last_clicked_at
    FROM links l LEFT JOIN clicks c ON c.link_id = l.id
    GROUP BY l.id ORDER BY clicks DESC, l.created_at DESC`),
  bySlug: db.prepare('SELECT * FROM links WHERE slug = ?'),
  insert: db.prepare('INSERT INTO links (slug, url) VALUES (?, ?)'),
  update: db.prepare('UPDATE links SET slug = ?, url = ? WHERE id = ?'),
  del: db.prepare('DELETE FROM links WHERE id = ?'),
  click: db.prepare('INSERT INTO clicks (link_id, referrer, user_agent) VALUES (?, ?, ?)'),
  clicksFor: db.prepare(`SELECT clicked_at, referrer, user_agent FROM clicks
                         WHERE link_id = ? ORDER BY id DESC LIMIT 200`),
  count: db.prepare('SELECT COUNT(*) AS n FROM clicks WHERE link_id = ?'),
  daily: db.prepare(`SELECT date(clicked_at) AS day, COUNT(*) AS clicks FROM clicks
                     WHERE link_id = ? GROUP BY day ORDER BY day DESC LIMIT 30`),
};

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
  if (!SLUG_RE.test(slug)) throw new HttpError(400, 'Slug must be 1-64 chars: letters, numbers, - or _');
  if (RESERVED.has(slug.toLowerCase())) throw new HttpError(400, 'That slug is reserved');
}

function shape(row) {
  return { ...row, short_url: `${BASE_URL}/${row.slug}` };
}

function authorized(req) {
  if (!ADMIN_KEY) return true;
  const got = Buffer.from(String(req.headers['x-admin-key'] || ''));
  const want = Buffer.from(ADMIN_KEY);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function readJson(req) {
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
    if (req.method === 'GET') return send(res, 200, q.list.all().map(shape));
    if (req.method === 'POST') {
      const { url, slug: wanted } = await readJson(req);
      if (!validUrl(url)) throw new HttpError(400, 'url must be a valid http(s) URL');
      let s = wanted;
      if (s) checkSlug(s);
      else do { s = randomSlug(); } while (q.bySlug.get(s));
      if (q.bySlug.get(s)) throw new HttpError(409, 'Slug already taken');
      q.insert.run(s, url);
      return send(res, 201, shape(q.bySlug.get(s)));
    }
    throw new HttpError(405, 'Method not allowed');
  }

  const link = q.bySlug.get(slug);
  if (!link) throw new HttpError(404, 'No such slug');

  if (sub === 'clicks' && req.method === 'GET') {
    return send(res, 200, {
      slug: link.slug,
      total_clicks: q.count.get(link.id).n,
      per_day: q.daily.all(link.id),
      recent: q.clicksFor.all(link.id),
    });
  }
  if (!sub && req.method === 'GET') {
    return send(res, 200, shape({ ...link, clicks: q.count.get(link.id).n }));
  }
  if (!sub && (req.method === 'PATCH' || req.method === 'PUT')) {
    const body = await readJson(req);
    const newSlug = body.slug ?? link.slug;
    const newUrl = body.url ?? link.url;
    if (!validUrl(newUrl)) throw new HttpError(400, 'url must be a valid http(s) URL');
    if (newSlug !== link.slug) {
      checkSlug(newSlug);
      if (q.bySlug.get(newSlug)) throw new HttpError(409, 'Slug already taken');
    }
    q.update.run(newSlug, newUrl, link.id); // click history stays attached via link id
    return send(res, 200, shape(q.bySlug.get(newSlug)));
  }
  if (!sub && req.method === 'DELETE') {
    q.del.run(link.id);
    return send(res, 200, { deleted: slug });
  }
  throw new HttpError(405, 'Method not allowed');
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://x');
    const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (parts[0] === 'api') return await api(req, res, parts);

    if (pathname === '/' || pathname === '/admin') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(readFileSync(path.join(here, 'public', 'index.html')));
    }

    if (parts.length === 1 && (req.method === 'GET' || req.method === 'HEAD')) {
      const link = q.bySlug.get(parts[0]);
      if (link) {
        if (req.method === 'GET') {
          q.click.run(link.id, req.headers.referer || null, (req.headers['user-agent'] || '').slice(0, 300));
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
});

server.listen(PORT, () => console.log(`Short linker running at ${BASE_URL}`));
