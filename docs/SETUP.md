# Buyerdesk — developer setup

## Prerequisites

- Node 20+ (developed on Node 24)
- A Supabase project for Buyerdesk, separate from MyStore Hub's, with `supabase/migrations/001_init.sql`, `002_replies_alerts.sql` and `003_store_alerts.sql` applied (`001_verify.sql`, `002_verify.sql`, `003_verify.sql` check them)
- One user created in Supabase → Authentication → Users, with **Allow new users to sign up** turned off. The app has no sign-up screen.
- For the `/api` functions locally: the Vercel CLI (`npm i -g vercel`), with the folder linked to a Vercel project (`vercel link`)

## Environment

Copy `.env.example` to `.env.local` and fill it in.

| Variable | Where it's used | Notes |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | browser + server | Buyerdesk Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | browser | anon key; RLS limits every table to authenticated users |
| `SUPABASE_SERVICE_ROLE_KEY` | server only | used in `api/_lib/supabaseAdmin.js`; never prefix with `VITE_` |
| `MYSTOREHUB_API_URL` | server | full function URL, e.g. `https://mystorehub.vercel.app/api/tiktok`; Buyerdesk appends `?action=get_token` / `?action=buyer_orders` |
| `MYSTOREHUB_API_SECRET` | server | must equal MyStore Hub's `BUYERDESK_API_SECRET` (sent as `x-buyerdesk-secret`) |
| `SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY` | server | Shopee Open Platform app credentials |
| `VITE_VAPID_PUBLIC_KEY` | browser | web push; generate with `npx web-push generate-vapid-keys` |
| `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | server | web push |
| `CRON_SECRET` | server | schedulers send it as `Authorization: Bearer …` or `?secret=…` |
| `MYSTOREHUB_SUPABASE_URL` | server | MyStore Hub's Supabase URL (`https://qwpcxgfrmihosliineoo.supabase.co`), read by the store alerts |
| `MYSTOREHUB_SUPABASE_SERVICE_ROLE_KEY` | server only | MyStore Hub's service-role key. Buyerdesk only reads with it (`api/_lib/mshDb.js`) |
| `TIKTOK_APP_KEY`, `TIKTOK_APP_SECRET` | server | same values as MyStore Hub's; TikTok stock and returns for the store alerts |
| `LAZADA_APP_KEY`, `LAZADA_APP_SECRET` | server | same values as MyStore Hub's; Lazada stock for the low-stock alert |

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
  integrations.js       ?action=buyer_orders|push_subscribe|push_unsubscribe|push_test|summary_test  (user JWT)
  cron.js               ?action=morning_summary|unreplied|store_alerts|reconcile  (CRON_SECRET)
  _lib/                 shared helpers; the _ prefix keeps them from being deployed as functions
src/
  pages/                LoginPage, InboxPage (3 columns), DeepLinkPage (/c), SettingsPage
  components/inbox|chat|orders|settings
  components/ui/        shadcn/ui components (new-york style, Tailwind v3, Radix)
  hooks/                useConversations, useMessages, useShops, useQuickReplies, useBuyerOrders
  lib/data.js           every Supabase query, with explicit column lists
  lib/api.js            calls /api with the user's JWT
  lib/time.js           all display times in Asia/Kuala_Lumpur
  i18n/                 en + zh-CN
```

Still stubs that return `501`: `webhook?platform=lazada|tiktok` and `cron?action=reconcile`.

## Quick replies

Quick replies (Settings → Quick replies) can use these tags, filled in when you pick the reply in a chat:

| Tag | Filled with |
| --- | --- |
| `{buyer_name}` | the chat's buyer name |
| `{shop_name}` | the shop the chat belongs to |
| `{order_number}` | the order picked in the order panel (the newest order unless you tap another card) |
| `{tracking_number}` | that order's tracking number |

A tag with no value (for example no tracking number yet) stays in the message box as `{tracking_number}` and a warning shows, so it is never sent by accident.

## Order panel

The right column (the **Orders** button on mobile) lists the buyer's last 20 orders from MyStore Hub through `integrations?action=buyer_orders` → MyStore Hub `api/tiktok?action=buyer_orders` (needs `MYSTOREHUB_API_URL` and `MYSTOREHUB_API_SECRET`). Shopee and TikTok shops only. Tap a card to use that order in quick replies; the copy icon copies its tracking number.

## Unreplied chat alerts (web push)

A push is sent when a Shopee buyer's newest message has waited longer than the time set in Settings → Notifications (default 15 minutes, on). Each buyer message alerts once; messages older than 24 hours never alert. Several waiting chats arrive as one push. Lazada and TikTok are not included (their apps have no chat API access).

How it works:

1. Settings → **Push notifications on this device** saves the browser's push subscription (`integrations?action=push_subscribe`). Turn it on for each device. iPhone needs Buyerdesk added to the Home Screen first.
2. Every 5 minutes a scheduler calls `GET /api/cron?action=unreplied&secret=<CRON_SECRET>`. It syncs page 1 of each Shopee shop's conversations (so replies sent from Seller Centre count), claims waiting chats with `claim_unreplied_conversations()` and sends with `web-push` (VAPID, no Firebase).

Vercel Hobby cron runs at most once a day, so use an external scheduler, for example [cron-job.org](https://cron-job.org): URL `https://<your-domain>/api/cron?action=unreplied&secret=<CRON_SECRET>`, every 5 minutes, GET. The response shows `claimed` / `delivered`, or `skipped: "no-devices"` / `"disabled"`.

Needs `VITE_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` and `CRON_SECRET` in Vercel. Changing `VITE_VAPID_PUBLIC_KEY` later means turning push off and on again on every device.

## Store alerts (web push)

Moved here from MyStore Hub. Each alert has an on/off switch in Settings → **Store alerts** (`app_settings`, from `003_store_alerts.sql`). They go to every device that has push turned on.

| Alert | Source | Notes |
| --- | --- | --- |
| Low stock | Shopee: MyStore Hub `products` (its own sync keeps stock fresh). Lazada + TikTok: Buyerdesk reads stock once an hour into `stock_levels` | Default 5 or less. One push per shop; each item alerts once, and again only after it goes back above the level |
| Morning summary | MyStore Hub `todays_actionable_orders()` and `orders`, plus Buyerdesk's Shopee inbox | Default 08:00 Malaysia time; sends within 4 hours of the chosen hour, once a day. **Send morning summary now** sends one without using up today's |
| Returns and refunds | Shopee + Lazada: MyStore Hub `orders` status. TikTok: Return/Refund API (last 24 h) | Shopee doesn't say return vs refund; Lazada reports returns only. The first run marks existing returns silently |
| Bad reviews | Shopee `product/get_comment`, every 30 min | Default 1–3 stars. Lazada and TikTok apps have no review permission. The first check only sets the starting point |

Buyerdesk never writes to MyStore Hub's database. What was already announced is kept in Buyerdesk's `alert_marks` and `alert_shop_state`.

The **morning summary** is sent by Vercel Cron (`crons` in `vercel.json`): `/api/cron?action=morning_summary` once a day at `0 0 * * *` UTC, 8 AM Malaysia time. Vercel adds `Authorization: Bearer <CRON_SECRET>` by itself, so only `CRON_SECRET` has to be set. Hobby cron may fire any time within that hour. To change the time, edit the schedule in `vercel.json`.

Low stock, returns/refunds and bad reviews need a frequent scheduler and are not scheduled by default. To turn them on, call `GET https://<your-domain>/api/cron?action=store_alerts&secret=<CRON_SECRET>` every 10 minutes from an external scheduler such as cron-job.org. The JSON response shows each shop's result and any error. Push links for stock, returns and reviews open MyStore Hub pages.


### Shopee console setup

- The app needs the SellerChat API permission.
- In Push Mechanism, enable **Webchat Push (code 10)**.
- Set the live push callback URL to:

  ```
  https://<domain>/api/webhook?platform=shopee
  ```

  For example: `https://buyerdesk.vercel.app/api/webhook?platform=shopee`.

  Shopee signs each push with `hex HMAC-SHA256(partner_key, callback_url + '|' + raw_body)`, sent in the `Authorization` header. The function rebuilds the callback URL from the request's `x-forwarded-proto`, `host` and path, so the URL in the console must match **exactly**: same scheme, same host (no `www.` difference), the same `?platform=shopee` and no trailing slash. A mismatch fails every push with 401 (logged as `[webhook] bad signature`).

- Every Shopee shop must have a row in `shops` (`platform='shopee'`, `shop_id` = the Shopee shop id, `shop_name`, `active=true`). Pushes and syncs for shops that aren't in `shops` fail on the foreign key.

### Tokens

Buyerdesk never stores or refreshes Shopee tokens. For each request it calls
`POST ${MYSTOREHUB_API_URL}?action=get_token` with header `x-buyerdesk-secret`
and body `{platform:'shopee', shop_id}`, then keeps the token in memory for that one invocation only (`createTokenCache()` in `api/_lib/mystorehub.js`). Tokens are never logged; errors log only Shopee's `error` code and `request_id`.

### How data flows

| Trigger | Call | What it does |
| --- | --- | --- |
| App open (at most once per 60 s) and the Refresh button | `chat?action=sync` `{full?}` | For each active Shopee shop, reads `get_conversation_list` (1 page of 25, or up to 10 pages with `full: true`) and upserts only the conversations that changed |
| Opening a chat with no local messages, or scrolling past local history | `chat?action=messages` `{conversation_uuid, before_message_id?}` | Reads `get_message` (50 at a time) and inserts the messages it doesn't already have |
| Composer | `chat?action=send` `{conversation_uuid, text, client_id}` | Inserts a `sending` row, calls `send_message`, then marks the row `sent` (with the real message_id) or `failed` |
| Image button | `chat?action=upload` (multipart: `file`, `conversation_uuid`, `client_id`) | Calls `upload_image`, then `send_message` with type image |
| Chat opened with unread messages | `chat?action=read` | Calls `read_conversation` up to the latest buyer message, then sets `unread_count = 0` |
| Shopee push code 10 | `webhook?platform=shopee` | Verifies the signature, upserts the message, updates the conversation, adds 1 to unread for buyer messages, and calls `notifyNewMessage()` (a no-op for now) |

Notes:

- `client_id` is the optimistic bubble's id and becomes the stored row's id, so realtime updates land on the same bubble.
- When Shopee pushes our own sent message back, the webhook adopts the matching `sending` row instead of inserting a duplicate.
- The webhook makes no outbound call except one `get_one_conversation` for a conversation it hasn't seen, capped at 1.5 s. If that call is too slow, the conversation is created from the push data alone.

### Shopee limits

The composer enforces these and the server checks them again:

- A message can be at most 600 characters; the server rejects longer ones with 400.
- A warning shows when the buyer's last message is more than 7 days old.
- A warning shows after 5 seller messages in a row with no buyer reply.

The warnings don't block sending.

### Testing a push locally

`vercel dev` with a tunnel (for example `cloudflared tunnel --url http://localhost:3000`) works, but you must register the tunnel URL as the callback, because the signature includes it.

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
| `/` | inbox, no chat selected (`/?tab=unreplied` opens the Unreplied tab) |
| `/chat/:id` | inbox with that chat open |
| `/c?platform=&shop_id=&buyer_id=&buyer_name=&order_sn=` | deep link from MyStore Hub, always lands in the chat. Matches on (platform, shop_id, buyer_id), falls back to buyer_name. For Shopee, if neither finds a stored chat it calls `/api/chat?action=open_buyer`, which looks up the buyer ID from `order_sn` when missing, searches the shop's newest 500 Shopee chats, and otherwise opens an empty chat with `conversation_id` `pending:<buyer_id>`. Shopee refuses a first message without order information, so the first send in a pending chat sends the buyer's newest order card (from MyStore Hub) first; the row then takes the real conversation id (also adopted by the webhook or sync if they see the chat first) |
| `/settings` | quick replies, notifications (this device + unreplied alert), language, log out |

If you're signed out, protected routes send you to `/login` and back to the original URL (query string included) once you sign in.


## Shopee push key

Shopee signs webhook pushes with the **Live Push Partner Key** (Console → Push Mechanism → Set Push → Generate), not the API partner key. Set it as `SHOPEE_PUSH_PARTNER_KEY` in Vercel. If unset, `SHOPEE_PARTNER_KEY` is used.
