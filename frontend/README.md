# AutoBath frontend

Use Node 20.19+ or Node 22.12+ (Node 24 recommended for deployment). Install with
`npm ci --ignore-scripts`, run `npm test`, and build with `npm run build`.
`npm start` starts Vite for local development, bound to loopback by default.
`npm run preview` serves the built bundle locally.

Vite replaces Create React App and keeps the existing `build/` output directory,
hashed assets in `build/static/`, and Vercel security headers/SPA rewrites.
Production source maps remain disabled. The existing `REACT_APP_SUPABASE_URL`
and `REACT_APP_SUPABASE_KEY` variable names are retained for deployment compatibility.
They must be browser-safe (publishable/anon) values only; no other environment
variables are injected. Never use a service-role secret in this frontend. Build fails closed on a modern secret key or legacy JWT service-role key without echoing the value.

This migration is stacked on the booking-horizon security PR. Merge that PR
first and verify the new base before merging this one. Confirm production Node
version, Vercel output directory and framework preset, check build assets and
all direct routes in a preview with mock data, and only deploy after owner approval.
React Router 6 still has advisories requiring a separate major upgrade.
