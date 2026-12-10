# buyerdesk

## Setup

```bash
npm install
cp .env.example .env.local   # fill in Supabase keys (and the rest when the APIs are built)
npm run dev                  # UI at http://localhost:5173
npm run dev:full             # UI + /api functions via `vercel dev`
```

Prerequisites: a Buyerdesk Supabase project with `supabase/migrations/001_init.sql` applied, and one user created in Supabase Auth (the app has no sign-up screen).

Environment variables, project layout, and the data and realtime rules are in [docs/SETUP.md](docs/SETUP.md).
