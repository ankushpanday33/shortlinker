import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../integrations/supabase/client';

interface LinkRow {
  id: string;
  slug: string;
  url: string;
  created_at: string;
  clicks: number;
  last_clicked_at: string | null;
}
interface ClickRow {
  clicked_at: string;
  referrer: string | null;
  user_agent: string | null;
}

const shortUrl = (slug: string) => `${window.location.origin}/${slug}`;

function randomSlug() {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

function friendlyError(e: { code?: string; message: string }) {
  if (e.code === '23505') return 'That slug is already taken';
  if (e.code === '23514') return 'Slug must be 1-64 characters (letters, numbers, - or _), not "admin" or "login"; URL must start with http(s)://';
  return e.message;
}

export default function Admin() {
  const nav = useNavigate();
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [msg, setMsg] = useState('');
  const [selected, setSelected] = useState<LinkRow | null>(null);
  const [clicks, setClicks] = useState<ClickRow[]>([]);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('link_stats')
      .select('*')
      .order('clicks', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) setMsg(error.message);
    else setLinks((data ?? []) as LinkRow[]);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) nav('/login');
      else load();
    });
  }, [nav, load]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const slug = String(f.get('slug') || '').trim() || randomSlug();
    const { error } = await supabase.from('links').insert({ url: String(f.get('url')).trim(), slug });
    if (error) return setMsg(friendlyError(error));
    setMsg('');
    form.reset();
    load();
  }

  async function rename(l: LinkRow) {
    const slug = prompt(`New slug for "${l.slug}":`, l.slug)?.trim();
    if (!slug || slug === l.slug) return;
    const { error } = await supabase.from('links').update({ slug }).eq('id', l.id);
    if (error) return setMsg(friendlyError(error));
    setMsg('');
    setSelected(null);
    load();
  }

  async function changeUrl(l: LinkRow) {
    const url = prompt('New destination URL:', l.url)?.trim();
    if (!url || url === l.url) return;
    const { error } = await supabase.from('links').update({ url }).eq('id', l.id);
    if (error) return setMsg(friendlyError(error));
    setMsg('');
    load();
  }

  async function remove(l: LinkRow) {
    if (!confirm(`Delete "${l.slug}" and its click history?`)) return;
    const { error } = await supabase.from('links').delete().eq('id', l.id);
    if (error) return setMsg(error.message);
    setSelected(null);
    load();
  }

  async function showStats(l: LinkRow) {
    const { data, error } = await supabase
      .from('clicks')
      .select('clicked_at, referrer, user_agent')
      .eq('link_id', l.id)
      .order('clicked_at', { ascending: false })
      .limit(1000);
    if (error) return setMsg(error.message);
    setSelected(l);
    setClicks((data ?? []) as ClickRow[]);
  }

  const perDay = Object.entries(
    clicks.reduce<Record<string, number>>((acc, c) => {
      const day = c.clicked_at.slice(0, 10);
      acc[day] = (acc[day] ?? 0) + 1;
      return acc;
    }, {}),
  ).slice(0, 30);

  return (
    <>
      <header>
        <span>Short Linker</span>
        <button
          className="ghost"
          onClick={async () => {
            await supabase.auth.signOut();
            nav('/login');
          }}
        >
          Sign out
        </button>
      </header>
      <main className="wide">
        <form onSubmit={create} className="row">
          <input name="url" placeholder="https://long-url.example.com/page" required className="grow3" />
          <input name="slug" placeholder="custom-slug (optional)" className="grow1" />
          <button>Shorten</button>
        </form>
        <p className="error">{msg}</p>

        <table>
          <thead>
            <tr>
              <th>Short link</th>
              <th>Destination</th>
              <th>Clicks</th>
              <th>Last click</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {links.map((l) => (
              <tr key={l.id}>
                <td>
                  <a href={shortUrl(l.slug)} target="_blank" rel="noreferrer">{shortUrl(l.slug)}</a>
                </td>
                <td className="url" title={l.url}>{l.url}</td>
                <td className="clicks">{l.clicks}</td>
                <td>{l.last_clicked_at ? new Date(l.last_clicked_at).toLocaleString('en-GB') : 'never'}</td>
                <td className="actions">
                  <button className="ghost" onClick={() => navigator.clipboard.writeText(shortUrl(l.slug))}>Copy</button>
                  <button className="ghost" onClick={() => showStats(l)}>Stats</button>
                  <button className="ghost" onClick={() => rename(l)}>Edit slug</button>
                  <button className="ghost" onClick={() => changeUrl(l)}>Edit URL</button>
                  <button className="ghost" onClick={() => remove(l)}>Delete</button>
                </td>
              </tr>
            ))}
            {links.length === 0 && (
              <tr><td colSpan={5}>No links yet.</td></tr>
            )}
          </tbody>
        </table>

        {selected && (
          <section className="detail">
            <h3>{selected.slug}: {clicks.length} clicks{clicks.length === 1000 ? '+' : ''}</h3>
            <b>Per day</b>
            <ul>{perDay.map(([d, n]) => <li key={d}>{d}: {n}</li>)}{perDay.length === 0 && <li>No clicks yet</li>}</ul>
            <b>Recent clicks</b>
            <ul>
              {clicks.slice(0, 20).map((c, i) => (
                <li key={i}>{new Date(c.clicked_at).toLocaleString('en-GB')} | {c.referrer || 'direct'}</li>
              ))}
              {clicks.length === 0 && <li>None</li>}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}
