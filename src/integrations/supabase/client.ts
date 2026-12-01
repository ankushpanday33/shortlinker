import { createClient } from '@supabase/supabase-js';

// Lovable Cloud / the Lovable Supabase connector sets these two variables for you.
const url = import.meta.env.VITE_SUPABASE_URL as string;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

export const supabase = createClient(url, key);
