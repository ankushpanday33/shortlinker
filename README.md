# Short Linker

Self-hosted URL shortener. Node 22.5+. Data lives in libSQL: a local file when run locally, Turso when hosted.

- Create short links with a custom slug or an auto-generated one
- Change a slug (or destination) any time, click history is kept
- Every redirect is logged: time, referrer, user agent
- See total clicks per slug, clicks per day, and recent clicks
- Dashboard at `/`

## Run locally

```powershell
npm install
npm start
```

Environment variables: `PORT` (3000), `BASE_URL` (optional, else taken from the request), `DB_FILE` (links.db), `TURSO_URL` and `TURSO_TOKEN` (hosted database), `ADMIN_KEY` (if set, the API and dashboard calls need header `x-admin-key`).

Set `ADMIN_KEY` before exposing this to the internet. Redirects (`/<slug>`) are always public.

## Deploy on Vercel

Vercel has no persistent disk, so use a free Turso database:

1. Create a database, then get its URL and an auth token (`turso db show <name> --url`, `turso db tokens create <name>`)
2. In the Vercel project settings add env vars `TURSO_URL`, `TURSO_TOKEN` and `ADMIN_KEY`
3. Redeploy. Tables are created automatically on the first request.

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/links` | `{ "url": "...", "slug": "optional" }` create |
| GET | `/api/links` | list all links with click counts |
| GET | `/api/links/:slug` | one link |
| PATCH | `/api/links/:slug` | `{ "slug": "new-slug", "url": "new-url" }` edit |
| GET | `/api/links/:slug/clicks` | total, per-day, recent clicks |
| DELETE | `/api/links/:slug` | delete link and its clicks |
| GET | `/:slug` | 302 redirect and record a click |

Slugs: 1-64 characters, letters, numbers, `-` and `_`.
