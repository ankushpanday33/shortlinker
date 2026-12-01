-- Short Linker schema. Run once (Lovable applies migrations in this folder, or paste into the Supabase SQL editor).

create table public.links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  slug text not null unique,
  url text not null,
  created_at timestamptz not null default now(),
  constraint slug_format check (slug ~ '^[A-Za-z0-9_-]{1,64}$'),
  constraint slug_not_reserved check (lower(slug) not in ('admin', 'login', 'api')),
  constraint url_http check (url ~* '^https?://')
);

create table public.clicks (
  id bigint generated always as identity primary key,
  link_id uuid not null references public.links(id) on delete cascade,
  clicked_at timestamptz not null default now(),
  referrer text,
  user_agent text
);
create index clicks_link_id_idx on public.clicks(link_id, clicked_at desc);

alter table public.links enable row level security;
alter table public.clicks enable row level security;

-- Owners manage their own links.
create policy "owner manages links" on public.links
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Owners can read clicks on their own links. Nobody inserts directly; see resolve_link().
create policy "owner reads clicks" on public.clicks
  for select to authenticated
  using (exists (select 1 from public.links l where l.id = link_id and l.user_id = auth.uid()));

-- Links with click totals (respects the caller's RLS).
create view public.link_stats with (security_invoker = true) as
select l.id, l.slug, l.url, l.created_at,
       count(c.id)::int as clicks,
       max(c.clicked_at) as last_clicked_at
from public.links l
left join public.clicks c on c.link_id = l.id
group by l.id;

-- Public redirect: looks up the slug, records the click, returns the destination url (or null).
create or replace function public.resolve_link(p_slug text, p_referrer text default null, p_user_agent text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_url text;
begin
  select id, url into v_id, v_url from public.links where slug = p_slug;
  if v_id is null then
    return null;
  end if;
  insert into public.clicks (link_id, referrer, user_agent)
  values (v_id, left(p_referrer, 500), left(p_user_agent, 300));
  return v_url;
end;
$$;

revoke all on function public.resolve_link(text, text, text) from public;
grant execute on function public.resolve_link(text, text, text) to anon, authenticated;
