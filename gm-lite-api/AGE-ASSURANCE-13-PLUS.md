# G.M LITE 13+ age assurance — provider integration boundary

## Product rule and age-based account paths

G.M LITE uses two distinct age paths. **Facial age estimation is the primary method for establishing 13+ eligibility**, subject to provider validation, privacy safeguards, and legal review before launch.

- **13 and older:** The person completes the age check and, after a valid server-verified `verified_13_plus` result, receives their own G.M LITE user account and a unique platform-generated User ID. This is an internal account identifier, not a government identity document and not an ID borrowed from another person. The 13–17 profile is a standard age-appropriate profile; adult-only features remain unavailable until the applicable adult-age threshold is independently established.
- **12 and younger:** They must not use another person's 13+ ID or account. A separate parent/guardian-supervised child path may be offered only after the parent/guardian is verified, gives the required consent, and the child experience is confirmed lawful for the launch jurisdiction. The child receives a separate restricted child profile and separate platform ID, never 13+ status. If that supervised path is not legally and operationally available, the child may browse only what is permitted without an account and must wait until 13 to create a 13+ account.
- **Parent/guardian route:** Parent guidance/consent is a separate supervised-child route; it does not change the child's age, turn the child into a 13+ user, or grant 13+ profile permissions. Parent verification and child consent records must be minimized and protected.

A confirmed under-13 result must prevent 13+ account creation. Facial age estimation is probabilistic, not proof of exact age. Low-confidence, borderline, failed, inaccessible, or potentially biased results must not automatically be treated as an under-13 finding. Route those cases to an accessible alternative verification or appeal/manual-review process.

## Primary camera experience

1. Explain the purpose, data processed, provider, retention, and available alternatives before requesting camera permission.
2. Request the front camera only after affirmative consent and only while the age-check screen is active.
3. Show clear face-position guidance and only use provider-validated liveness prompts where needed. A smile or keeping eyes open is not proof of age and, by itself, does not reliably prove liveness.
4. Send capture data directly to a vetted age-assurance provider over TLS using a short-lived session token. Do not proxy or persist raw captures in G.M LITE storage.
5. Accept a signed, server-verifiable provider assertion containing only an age threshold/age band, decision/confidence outcome, assurance method, timestamp, expiry, and opaque assertion ID. Do not accept a client-supplied boolean.
6. Persist only the minimal result in `gm_age_assurance`. Never store selfie/video, face embeddings, faceprints, inferred exact DOB, or identity-match templates.
7. Delete transient capture material immediately after the provider's decision according to the provider contract. Prohibit model training and secondary use for ads, recommendations, identity, or profiling by contract.
8. Offer alternative verification or appeal/manual review when confidence is insufficient, the user cannot use a camera, a disability/accessibility need applies, provider service fails, or a fairness concern is raised. Do not force repeated facial scans for the same valid assurance.

## Required provider validation gates — mandatory before launch

No provider has been selected or credentials supplied. Facial age estimation must remain unavailable in production until all gates below pass:

- Obtain independently evaluated performance data for the 13-year threshold, especially false acceptance and false rejection rates close to age 13.
- Evaluate accuracy and disparate error rates across relevant age ranges, skin tones, genders, and other tested populations; require a documented mitigation and escalation plan for material disparities.
- Validate presentation-attack/liveness controls independently; do not rely on gestures such as smiling or not blinking as age evidence.
- Confirm data residency, subprocessors, encryption, short retention/deletion, incident response, and enforceable no-training/no-secondary-use terms.
- Require signed assertions, short-lived sessions, server-side verification, replay protection, and auditable provider security controls.
- Validate accessibility, an alternative route, human appeal/review, and a clear process for disputed or uncertain outcomes.
- Complete privacy impact assessment and legal review for each launch jurisdiction, including requirements for children and biometric/face data.

Do not launch facial age estimation as the sole route. It is the primary route only when provider validation succeeds; a fallback and appeal route remain available.

## Server API contract (to implement after provider selection)

- `POST /api/age-assurance/session` — creates a short-lived provider session with rate limits and origin/CSRF protections.
- `POST /api/age-assurance/webhook` — verifies provider signature, timestamp, replay/idempotency, and session binding; stores only the minimal result.
- `GET /api/age-assurance/status` — returns `pending | verified_13_plus | under_13 | manual_review | expired`; never returns provider raw payload.
- `POST /api/age-assurance/appeal` — creates a review case with minimal additional data.

The provider's signed assertion, not the browser, is authoritative. Registration and protected account actions must fail closed until a valid `verified_13_plus` result exists. Reuse a valid result until expiry to avoid repeated checks, subject to provider and legal requirements. A low-confidence result must route to the fallback/review process rather than being converted into an under-13 decision.

## Data minimization and user protections

- Store only the assurance status, coarse age band, provider/method, opaque assertion ID, verification/expiry timestamps, and a minimal review reason code.
- Never store raw captures, biometric templates, faceprints, or inferred exact birth dates in the app database, logs, analytics, or object storage.
- Do not use age-check data for advertising, recommendations, identity matching, or unrelated profiling.
- Restrict access to age-assurance records, log administrative access, and define deletion/expiry handling.
- Give users a plain-language notice and an accessible alternative before camera access.

## Current blockers

- Choose and contract with an age-assurance provider.
- Obtain provider sandbox credentials and webhook signing secret.
- Validate provider accuracy, fairness, liveness, privacy, and security against the gates above.
- Complete privacy impact assessment and legal review for launch jurisdictions.
- Implement and test server endpoints, signup gating, accessible fallback/review, expiry jobs, and abuse controls.

## Verification checklist

- Under-13 result cannot create an account.
- 13+ assertion is accepted only after server-side signature verification.
- Expired, replayed, or tampered assertions are rejected.
- Uncertain results route to alternative/review, not an unsupported age claim.
- Camera access occurs only after notice and affirmative consent.
- No raw selfie/video/faceprint is persisted in app DB, logs, analytics, or object storage.
- Alternative verification and appeal are available and usable.
- Facial estimation remains disabled in production until provider validation and legal/privacy gates are complete.
