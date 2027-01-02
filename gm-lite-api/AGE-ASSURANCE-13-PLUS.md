# G.M LITE 13+ age assurance — provider integration boundary

## Product rule

G.M LITE's minimum account age is 13. A user must receive a valid `verified_13_plus` result before account creation is finalized and before account-only features are enabled. Public browsing may remain available without an account. Under-13 users must not be permitted to create an account. Users whose age cannot be estimated confidently must receive an accessible alternative/manual-review route, not an automatic under-13 decision.

## Camera experience

1. Explain purpose, data processed, provider, retention, and alternatives before requesting camera permission.
2. Request the front camera only after affirmative consent and only while the age-check screen is active.
3. Show face-position guidance and provider-directed liveness actions (for example, smile or turn head). Do not hard-code 'smile and do not blink' as proof of age: those gestures do not establish age or reliably prove liveness.
4. Send capture data directly to a vetted age-assurance provider over TLS using a short-lived session token. Do not proxy or persist raw captures in G.M LITE storage.
5. Accept a signed, server-verifiable provider assertion containing only an age threshold/age band, decision, assurance method, timestamp, expiry, and opaque assertion ID. Do not accept a client-supplied boolean.
6. Persist only the minimal result in `gm_age_assurance`. Never store selfie/video, face embeddings, faceprints, inferred exact DOB, or identity-match templates.
7. Delete transient capture material immediately after the provider's decision according to the provider contract. No secondary use for ads, recommendations, identity, or profiling.
8. Provide an accessible alternative and appeal/manual-review path for low confidence, camera unavailable, disability, bias, or provider failure.

## Required provider selection gates

No provider has been selected or credentials supplied. Before implementation, evaluate independently measured error rates near age 13 and across age, skin tone, and gender groups; liveness testing; data residency and retention; no-training/no-secondary-use terms; signed assertions and replay protection; accessibility; and legal review for launch regions.

Do not launch facial age estimation as the sole gate until these checks are completed. Age estimation is probabilistic, especially close to the threshold.

## Server API contract (to implement after provider selection)

- `POST /api/age-assurance/session` — creates a short-lived provider session with rate limits and origin/CSRF protections.
- `POST /api/age-assurance/webhook` — verifies provider signature, timestamp, replay/idempotency, and session binding; stores only the minimal result.
- `GET /api/age-assurance/status` — returns `pending | verified_13_plus | under_13 | manual_review | expired`; never returns provider raw payload.
- `POST /api/age-assurance/appeal` — creates a review case with minimal additional data.

The provider's signed assertion, not the browser, is authoritative. Registration and protected account actions must fail closed until a valid `verified_13_plus` result exists. Reuse a valid result until expiry to avoid repeated checks, subject to provider and legal requirements.

## Current blockers

- Choose and contract with an age-assurance provider.
- Obtain provider sandbox credentials and webhook signing secret.
- Complete privacy impact assessment and legal review for launch jurisdictions.
- Implement and test server endpoints, signup gating, accessibility alternative, expiry jobs, and abuse controls.

## Verification checklist

- Under-13 result cannot create an account.
- 13+ assertion is accepted only after server-side signature verification.
- Expired, replayed, or tampered assertions are rejected.
- Uncertain results route to alternative/review, not an unsupported age claim.
- No raw selfie/video/faceprint is persisted in app DB, logs, analytics, or object storage.
- User can read the notice and choose an available alternative before camera access.