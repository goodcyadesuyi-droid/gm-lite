# G.M LITE LIVE — Vercel deployment

This project keeps the existing G.M LITE interface in `index.html`. The LIVE API is a Vercel Node.js Function at `api/live/[...path].js`.

## Services

- Vercel: static app and serverless API.
- Neon: PostgreSQL persistence.
- WorkOS AuthKit: verifies the signed-in G.M LITE member before issuing a LiveKit token or accepting chat/gift actions.
- LiveKit Cloud: real-time audio/video transport.

## Vercel project root

Set the Vercel project's Root Directory to `gm-lite` (the folder containing this file and `index.html`). Install command: `npm install`. No build command is required for the static HTML app and API functions.

## Environment variables

Add these in Vercel Project → Settings → Environment Variables. Keep all values server-side; never place API secrets in `index.html`.

- `DATABASE_URL`: Neon pooled connection string.
- `WORKOS_CLIENT_ID`: WorkOS AuthKit application Client ID.
- `LIVEKIT_URL`: LiveKit Cloud WebSocket URL (usually starts with `wss://`).
- `LIVEKIT_API_KEY`: LiveKit server API key.
- `LIVEKIT_API_SECRET`: LiveKit server API secret.
- `CORS_ORIGIN`: exact production origin, e.g. `https://your-gm-lite-domain.example`. For same-origin use, this may be left empty.

The API verifies WorkOS AuthKit bearer access tokens using the OpenID discovery document and its published signing keys. Requests that create room tokens, post chat, end streams, or send gifts require `Authorization: Bearer <WorkOS access token>`. The API compares the token's `client_id` with `WORKOS_CLIENT_ID`.

## Database setup

Open the Neon SQL Editor for the production database and run the complete contents of `schema-live.sql` once. The API does not run schema migrations automatically.

## API routes

- `GET /api/live/health` — reports which integrations are configured; no secrets returned.
- `GET /api/live/rooms` — active broadcasts and participant counts.
- `POST /api/live/token` — issue a host or viewer LiveKit token (WorkOS auth required).
- `POST /api/live/end` — end a host's own broadcast (WorkOS auth required).
- `GET /api/live/:roomName/chat` and `POST /api/live/:roomName/chat`.
- `POST /api/live/:roomName/gifts` — free demo gifts only; no payments.
- `GET /api/live/leaderboard` — weekly free-gift points.

## Current scope and safety

This is backend scaffolding, not a claim that public broadcasting is already live. WorkOS, Neon and LiveKit credentials still need to be configured; the SQL schema must be applied; the existing frontend must obtain a WorkOS access token and use the LiveKit browser SDK to publish/subscribe. Paid gifts, payment processing, moderation tools and real-time chat push are not enabled. Chat currently uses persisted HTTP polling rather than WebSockets.

Never commit `.env` files or paste secret keys into chat.
