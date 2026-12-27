import { createClient } from '@supabase/supabase-js';

// Public values: the URL and the publishable (anon) key are meant to ship in the browser.
// Row Level Security in the database decides what each visitor can read or write.
const url = process.env.REACT_APP_SUPABASE_URL;
const key = process.env.REACT_APP_SUPABASE_KEY;

if (!url || !key) {
  // eslint-disable-next-line no-console
  console.error('Missing REACT_APP_SUPABASE_URL or REACT_APP_SUPABASE_KEY');
}

export const makeClient = (auth) => createClient(url || 'http://localhost', key || 'missing', { auth });

// Implicit flow so a password reset link also works in a browser other than the one that asked for it.
export const supabase = makeClient({ persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: 'implicit' });

export const PRODUCT_BUCKET = 'product-images';
export const PROOF_BUCKET = 'payment-proofs';
