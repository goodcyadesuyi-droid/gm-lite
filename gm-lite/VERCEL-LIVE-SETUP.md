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

The Home screen now has WorkOS AuthKit sign-in/sign-up controls. A member enters the public WorkOS Client ID (`client_...`) in the sign-in panel; the browser SDK handles the hosted sign-in and returns an access token. Add the same Client ID as `WORKOS_CLIENT_ID` in Vercel. Add the production site origin and exact redirect URI (the site's root URL) to the WorkOS application's allowed origins and Redirect URIs. The API verifies bearer access tokens using WorkOS OpenID discovery and signing keys, and checks the token's `client_id` against `WORKOS_CLIENT_ID`.

## Database setup

Open the Neon SQL Editor for the production database and run the complete contents of `schema-live.sql` once. The API does not run schema migrations automatically. Create a separate Neon project for G.M LITE LIVE (for example, `gm-lite-live`) and use its pooled connection string as `DATABASE_URL` in the existing G.M LITE Vercel project. This keeps Neon as a separate managed database project while serving the same G.M LITE app.

## API routes

- `GET /health` — lightweight liveness probe; confirms the Node process can answer HTTP requests.\n- `GET /health/ready` — dependency-aware readiness probe; checks a real PostgreSQL query plus WorkOS and LiveKit configuration. Returns HTTP 200 only when all three are ready, otherwise HTTP 503. It never exposes credentials or connection details.
- `GET /api/live/rooms` — active broadcasts and participant counts.
- `POST /api/live/token` — issue a host or viewer LiveKit token (WorkOS auth required).
- `POST /api/live/end` — end a host's own broadcast (WorkOS auth required).
- `GET /api/live/:roomName/chat` and `POST /api/live/:roomName/chat`.
- `POST /api/live/:roomName/gifts` — free demo gifts only; no payments.
- `GET /api/live/leaderboard` — weekly free-gift points.

## Current scope and safety

This is backend scaffolding, not a claim that public broadcasting is already live. WorkOS, Neon and LiveKit credentials still need to be configured; the SQL schema must be applied; the frontend now calls the Live API, obtains WorkOS access tokens, uses the LiveKit browser SDK to publish camera/audio and subscribe to remote streams, and polls persisted chat. This is implemented in the repository but still requires real WorkOS, Neon and LiveKit configuration plus a successful production test. Paid gifts, payment processing, moderation tools and real-time chat push are not enabled. Chat currently uses persisted HTTP polling rather than WebSockets.

Never commit `.env` files or paste secret keys into chat.


## Go-live checklist

1. Create the Neon project for G.M LITE LIVE, copy its pooled connection string, and set `DATABASE_URL` in the existing Vercel project.
2. Run `schema-live.sql` in that Neon project's SQL Editor.
3. Create a LiveKit Cloud project and set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in Vercel.
4. Create/configure a WorkOS AuthKit application. Add the production origin and root URL as allowed origin/redirect URI, then set `WORKOS_CLIENT_ID` in Vercel.
5. In G.M LITE, open Log in, enter the public WorkOS Client ID and complete sign-in.
6. Redeploy the existing Vercel project and test with two separate devices: one host starts LIVE; the second signs in and joins from the Home LIVE row.

Do not mark public LIVE as production-ready until both devices can see/hear each other, chat persists, and ending the host stream removes the room from Home.


## Separate Render LIVE API security

The Render API now verifies WorkOS AuthKit bearer access tokens for LIVE token issuance, ending a broadcast, posting chat messages and sending gifts. Configure `WORKOS_CLIENT_ID` on the Render service using the same WorkOS application as the web app. The API obtains the issuer/JWKS metadata from WorkOS and checks the token issuer, signature, client ID and subject. Do not accept client-supplied identities or display names for authenticated actions. `CORS_ORIGIN` is an explicit comma-separated production-origin allowlist; when empty, browser cross-origin requests are denied while same-origin/non-browser requests remain possible. Set it to the exact G.M LITE origin when the frontend and API are hosted separately.
