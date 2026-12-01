import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../integrations/supabase/client';

export default function Login() {
  const nav = useNavigate();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [msg, setMsg] = useState('');

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get('email'));
    const password = String(f.get('password'));
    setMsg('');
    if (mode === 'in') {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return setMsg(error.message);
      nav('/admin');
    } else {
      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) return setMsg(error.message);
      if (data.session) nav('/admin');
      else setMsg('Check your email to confirm your account, then sign in.');
    }
  }

  return (
    <main className="center">
      <h1>Short Linker</h1>
      <form onSubmit={submit} className="stack">
        <input name="email" type="email" placeholder="Email" required />
        <input name="password" type="password" placeholder="Password" minLength={6} required />
        <button>{mode === 'in' ? 'Sign in' : 'Create account'}</button>
      </form>
      <p className="error">{msg}</p>
      <button className="ghost" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
        {mode === 'in' ? 'Need an account? Sign up' : 'Have an account? Sign in'}
      </button>
    </main>
  );
}
