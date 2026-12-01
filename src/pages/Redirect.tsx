import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '../integrations/supabase/client';

// Public page: /:slug looks up the destination, records the click, then sends the visitor on.
export default function Redirect() {
  const { slug } = useParams();
  const [missing, setMissing] = useState(false);
  const started = useRef(false); // StrictMode runs effects twice in dev; avoid a double-counted click

  useEffect(() => {
    if (!slug || started.current) return;
    started.current = true;
    supabase
      .rpc('resolve_link', {
        p_slug: slug,
        p_referrer: document.referrer || null,
        p_user_agent: navigator.userAgent,
      })
      .then(({ data, error }) => {
        if (error || !data) setMissing(true);
        else window.location.replace(data as string);
      });
  }, [slug]);

  return (
    <main className="center">
      {missing ? (
        <>
          <h1>Link not found</h1>
          <p>The short link /{slug} does not exist or was changed.</p>
        </>
      ) : (
        <p>Redirecting...</p>
      )}
    </main>
  );
}
