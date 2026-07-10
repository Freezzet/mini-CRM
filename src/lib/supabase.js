import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isConfigured = Boolean(url && key);

if (!isConfigured) {
  console.error(
    'Не заданы VITE_SUPABASE_URL и/или VITE_SUPABASE_ANON_KEY. ' +
      'Локально — в .env.local, на Vercel — в Settings → Environment Variables (после добавления нужен redeploy).'
  );
}

export const supabase = isConfigured ? createClient(url, key) : null;
