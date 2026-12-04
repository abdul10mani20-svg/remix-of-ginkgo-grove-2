# Worker repair staging — not deployed

`index.js` is a complete Cloudflare Worker built from the uploaded FoxGEN v4 reference. `license-quota.js` is its server-only Happy Little adapter. The extension releases and live Worker remain unchanged until deployment is separately approved.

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

- `ACCOUNT_POOL_JSON`: the complete uploaded 41-account JSON array. The upload was validated as 41 entries with unique emails, UIDs and refresh tokens. It is not copied into this repository.
- `LICENSE_ADMIN_KEY`: matches Happy Little's `ADMIN_API_KEY`; used only by the Worker for atomic consumption.
- `MAINTENANCE_KEY`: a separate random secret for `/debug`, `/keepalive`, `/setup`, `/add-account`, email-only `/refresh`, and tokenless `/accept`.

The Firebase web API key is copied from the original reference and is publishable client configuration, not an admin credential. No refresh tokens, account passwords, Happy Little admin keys or maintenance keys are stored in source.

## Deployment boundary

Creating or migrating the Durable Object, setting secrets, deploying the script, and enabling the schedule are Cloudflare mutations. Durable Objects and requests can incur ongoing Cloudflare charges depending on the account plan. They require an exact deployment confirmation and a verified account backup before execution.

After deployment, verify in order:

1. `GET /health` and authorized `GET /debug` report 41 accounts without exposing token material or token lengths.
2. `POST /quota` matches Happy Little exactly for the active license and device.
3. A real `/switch` consumes exactly one Happy Little switch, returns the selected account's matching Firebase tokens, and completes the original PUT invitation flow.
4. A second switch selects a different non-cooling account; exhausted license quota returns HTTP 429 with the authority's reset timestamp.
5. `/refresh` renews the current session without consuming quota, and monthly keep-alive runs on the configured schedule.

Local tests use synthetic accounts and mocked providers. They do not prove live Firebase exchange, Happy Little consumption, Lovable invitation acceptance, Cloudflare deployment or physical-device behavior.
