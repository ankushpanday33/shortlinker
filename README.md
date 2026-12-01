# Short Linker

URL shortener built for Lovable: React + Vite frontend, Supabase (Postgres + auth) backend.

- Create short links with a custom slug or an auto-generated one
- Change a slug or destination any time, click history is kept
- Every visit to a short link is logged (time, referrer, user agent)
- Total clicks per slug, clicks per day, recent clicks
- Sign-in protected dashboard at `/admin`; short links (`/<slug>`) are public

## Host it on Lovable

1. In Lovable, create a project and connect it to this GitHub repo (or import the repo from the GitHub connector).
2. Enable Lovable Cloud, or connect your own Supabase project. This sets `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for you.
3. Apply the database schema in `supabase/migrations/20261201000000_init.sql` (ask Lovable to "run the migration in supabase/migrations", or paste it into the Supabase SQL editor).
4. Publish. Open `/login`, create your account, then use `/admin`.
5. For your own domain, add it under the Lovable project's domain settings.

Notes:
- Redirects happen in the browser (the page looks up the slug, logs the click, then forwards). Crawlers that do not run JavaScript are not counted, which keeps numbers closer to real people.
- Each signed-in user only sees their own links. If you want only you to sign up, turn off sign-ups in Supabase Auth settings after creating your account.
- Slugs: 1-64 characters, letters, numbers, `-` and `_`. `admin`, `login` and `api` are reserved.

## Run locally

```powershell
npm install
# create .env.local with VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY
npm run dev
```

## legacy-node/

The earlier standalone Node server (SQLite or Turso). Not used by Lovable.
