# FoxGEN Worker — deployed

`index.js` is a complete Cloudflare Worker built from the uploaded FoxGEN v4 reference. `license-quota.js` is its server-only Happy Little adapter. It is deployed to `shiny-star-dc3a`; the extension releases are unchanged by Worker deployment.

## Preserved baseline behavior

- Firebase refresh-token exchange and optional email/password sign-in retain the original API flow and full token payload.
- `/switch` keeps round-robin selection, the original response fields, and the exact `PUT https://api.lovable.dev/projects/{projectId}/collaborators/accept-invite` invitation method and URL.
- `/accept`, `/refresh`, `/debug`, `/health`, `/keepalive`, `/setup`, `/add-account`, root `POST /switch`, and monthly scheduled keep-alive remain available.
- Existing `FOXGEN_KV` data can be read and mirrored when that binding is configured. The Durable Object is authoritative for allocations, account updates, cooldowns and the round-robin index.
- Renewal and scheduled keep-alive never consume a switch and never extend a switch cooldown.

## Additive enforcement

1. `POST /quota` passes the extension's `license_key` and `device_id` to Happy Little and returns only public quota fields.
2. `POST /switch` verifies the same identity before selecting an account. Exhausted or malformed quota never authorizes token release.
3. One Durable Object serializes account selection, reservation, consumption and cooldown writes. Accounts are reserved before the non-idempotent consume call so a crash cannot make the same account immediately reusable.
4. `consume-switch` is called once with the selected email and device identity. Definite 4xx refusals release the reservation. Unknown outcomes keep the account cooling down and are never retried or blindly refunded.
5. Successful switches retain a persistent **24 hour 5 minute** per-account cooldown. Exclusion and cooldown are never bypassed by the original fallback-to-full-pool behavior.
6. Tokenless `/accept` requires the exact selected email and maintenance authorization; it never falls back to the first pool account.

## Required configuration

`wrangler.toml` declares the `PoolCoordinator` Durable Object and monthly cron. Set these Cloudflare secrets without placing their values in source control:

- `ACCOUNT_POOL_JSON_1` through `ACCOUNT_POOL_JSON_6`: the complete uploaded 41-account JSON array split into ordered arrays of at most seven records because Cloudflare limits each secret to 5 KB. The upload was validated as 41 entries with unique emails, UIDs and refresh tokens. It is not copied into this repository. Small pools may instead use the original single `ACCOUNT_POOL_JSON` secret.
- `LICENSE_ADMIN_KEY`: matches Happy Little's `ADMIN_API_KEY`; used only by the Worker for atomic consumption.
- `MAINTENANCE_KEY`: a separate random secret for `/debug`, `/keepalive`, `/setup`, `/add-account`, email-only `/refresh`, and tokenless `/accept`.

The Firebase web API key is copied from the original reference and is publishable client configuration, not an admin credential. No refresh tokens, account passwords, Happy Little admin keys or maintenance keys are stored in source.

## Deployment and live verification

The authorized deployment created the SQLite Durable Object, installed the split account-pool secrets and other protected secrets, deployed the script, and enabled the monthly schedule. Durable Objects and requests can incur ongoing Cloudflare charges depending on the account plan. The `fetch_redirect_error` compatibility flag preserves redirect-blocking behavior required by the licensing adapter.

Verified live on 2026-12-04:

1. `GET /health` returns 200 and authorized `GET /debug` reports 41 unique accounts with refresh tokens; unauthorized debug returns 401.
2. Invalid fixture identities reach Happy Little and return its `invalid_or_expired_license` response as clean JSON from both `/quota` and `/switch`, without consuming quota.
3. A real email-only `/refresh` completed Firebase token renewal and returned matching token fields without consuming switch quota or setting a cooldown.
4. The monthly `0 0 1 * *` trigger is active.

Still requires the user's real license, device and Lovable session: exact active-license quota, one atomic consumption, a real switch and PUT invitation, second-account selection, exhaustion reset, and physical-device behavior. Do not use a fixture or an unauthorized probe to consume customer quota.
