# Buyerdesk — developer setup

## Prerequisites

- Node 20+ (developed on Node 24)
- A Supabase project for Buyerdesk, separate from MyStore Hub's, with `supabase/migrations/001_init.sql` applied (`001_verify.sql` checks it)
- One user created in Supabase → Authentication → Users, with **Allow new users to sign up** turned off. The app has no sign-up screen.
- For the `/api` functions locally: the Vercel CLI (`npm i -g vercel`), with the folder linked to a Vercel project (`vercel link`)

## Environment

Copy `.env.example` to `.env.local` and fill it in.

| Variable | Where it's used | Notes |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | browser + server | Buyerdesk Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | browser | anon key; RLS limits every table to authenticated users |
| `SUPABASE_SERVICE_ROLE_KEY` | server only | used in `api/_lib/supabaseAdmin.js`; never prefix with `VITE_` |
| `MYSTOREHUB_API_URL` | server | e.g. `https://mystorehub.vercel.app` |
| `MYSTOREHUB_API_SECRET` | server | must equal MyStore Hub's `BUYERDESK_API_SECRET` (sent as `x-buyerdesk-secret`) |
| `SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY` | server | Shopee Open Platform app credentials |
| `VITE_VAPID_PUBLIC_KEY` | browser | web push; generate with `npx web-push generate-vapid-keys` |
| `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | server | web push |
| `CRON_SECRET` | server | Vercel Cron sends it as `Authorization: Bearer …` |

On Vercel, add the same variables under Project → Settings → Environment Variables.

## Running locally

```bash
npm install
npm run dev        # UI only, http://localhost:5173. /api calls fail ("not available yet")
npm run dev:full   # vercel dev: UI + /api functions together, http://localhost:3000
```

Other scripts:

- `npm run build` builds into `dist/` (including the service worker and `manifest.webmanifest`)
- `npm run preview` serves the production build. Use this to test PWA install and offline behaviour; the service worker is off in `npm run dev`.
- `npm run pwa-assets` regenerates the PNG icons and favicon in `public/` from `public/favicon.svg`

## Project layout

```
api/                    Vercel functions (4 of Hobby's 12), routed by ?action=
  webhook.js            ?platform=shopee|lazada|tiktok  (platform signature, no user JWT)
  chat.js               ?action=sync|messages|send|read|upload  (user JWT)
  integrations.js       ?action=buyer_orders|push_subscribe|push_test  (user JWT)
  cron.js               ?action=reconcile  (Bearer CRON_SECRET)
  _lib/                 shared helpers; the _ prefix keeps them from being deployed as functions
src/
  pages/                LoginPage, InboxPage (3 columns), DeepLinkPage (/c), SettingsPage
  components/inbox|chat|orders|settings
  components/ui/        shadcn/ui components (new-york style, Tailwind v3, Radix)
  hooks/                useConversations, useMessages, useShops, useQuickReplies
  lib/data.js           every Supabase query, with explicit column lists
  lib/api.js            calls /api with the user's JWT
  lib/time.js           all display times in Asia/Kuala_Lumpur
  i18n/                 en + zh-CN
```

Every `/api` action is currently a stub that returns `501 { error, action, todo }`.

## Data and egress rules

- **No `select('*')`.** Column lists live in `src/lib/data.js`. Update them when you add a migration.
- **Keyset pagination**, 50 rows a page:
  - conversations ordered by `(last_message_at desc, id desc)`
  - messages ordered by `(created_at desc, id desc)`; older pages load when you scroll to the top
  - Conversations with no messages (`last_message_at` null) are not listed.
- **Realtime**, with no polling:
  - One `conversations-feed` channel listens for INSERT and UPDATE. Each incoming row is checked against the current filter in the browser, so changing a filter never resubscribes.
  - One `messages-<uuid>` channel, filtered by `conversation_uuid=eq.<open chat>`, is removed when you switch chats.
- Shops and quick replies are fetched once per page load and cached in memory.

## Routes

| Path | Purpose |
| --- | --- |
| `/login` | email/password sign-in |
| `/` | inbox, no chat selected |
| `/chat/:id` | inbox with that chat open |
| `/c?platform=&shop_id=&buyer_id=&buyer_name=` | deep link from MyStore Hub: matches on (platform, shop_id, buyer_id), falls back to buyer_name, and shows "No chat yet with this buyer" if neither finds a chat |
| `/settings` | quick replies, notifications (placeholder), language, log out |

If you're signed out, protected routes send you to `/login` and back to the original URL (query string included) once you sign in.
