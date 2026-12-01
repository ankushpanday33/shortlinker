# Short Linker

Self-hosted URL shortener. No dependencies, needs Node 22.5 or newer (uses built-in SQLite).

- Create short links with a custom slug or an auto-generated one
- Change a slug (or destination) any time, click history is kept
- Every redirect is logged: time, referrer, user agent
- See total clicks per slug, clicks per day, and recent clicks
- Dashboard at `/`

## Run

```powershell
npm start
```

Options (environment variables): `PORT` (3000), `BASE_URL` (used in returned short URLs), `DB_FILE` (links.db), `ADMIN_KEY` (if set, the API and dashboard calls need header `x-admin-key`).

Set `ADMIN_KEY` before exposing this to the internet. Redirects (`/<slug>`) are always public.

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
