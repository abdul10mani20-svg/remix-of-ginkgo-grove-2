# Verified Happy Little integration contract

Source: the uploaded Happy Little source archive, inspected without executing it or importing its environment files. This confirms the source contract, not which migrations or code are deployed live.

## Correction to earlier advice
`POST /api/public/v1/licenses/consume-switch` **does exist** in this source. Previous claims that this path itself was wrong were not supported. Its required body and machine authorization must be supplied correctly; 400, 401 and 503 errors must not be relabeled as exhausted quota.

## Verified endpoints

All bodies are JSON. URLs below are relative to `https://happy-little101.lovable.app`.

| Operation | POST path | Required body | Machine authorization |
| --- | --- | --- | --- |
| Validate and read customer quota | `/api/public/v1/licenses/verify` | `license_key`, `device_id` | Not required; the license is validated |
| Reserve/consume a switch | `/api/public/v1/licenses/consume-switch` | `license_key`, `device_id`; optional `account_email` | `X-Admin-Key`, matching the website’s `ADMIN_API_KEY` |
| Roll back a recently failed switch | `/api/public/v1/licenses/rollback-switch` | `license_key`, `account_email`; optional `device_id` | Same header |
| Read administrative license details | `/api/public/v1/admin/license-info` | `license_key` | Same header |

The Worker uses its server-side `LICENSE_ADMIN_KEY` value in `X-Admin-Key`; the website expects its corresponding secret under `ADMIN_API_KEY`. Names need not match, but the actual shared value must match. Neither value belongs in the extension.

Body schemas require a license key of 16–100 characters and a device ID of 8–512 characters. Account email is normalized to lowercase. Do not substitute a license activation body (`licenseKey`, `deviceIdentifier`, `operation`) for this switch API body.

## Reply and enforcement
- `daily_switch_limit` is a nonnegative integer; explicit null means unlimited.
- `switches_used_in_window` is usage, not availability.
- `switches_remaining` is the available count.
- `next_switch_available_at` and `resets_in_seconds` describe availability when exhausted.
- Administrative `switch_logs` use `switched_at`, not `used_at`, and include historical entries. They contain account/device details and must not be forwarded wholesale to the browser.
- Consumption adds a log and returns `ok: true`, `allowed: true`, `switch_id` and the updated quota.
- The database locks the license row before counting and consuming. This prevents concurrent consume requests from exceeding its rolling limit.
- The rolling window is exactly 1445 minutes (24 hours and five minutes).
- Exhaustion is `daily_switch_limit_reached` with HTTP 429. Validation failure is 403; unauthorized machine credentials are 401; malformed bodies are 400; unconfigured/unavailable service is 503.
- A verification response reports validity and quota; the Worker must inspect remaining switches before allocation, and the consume operation remains the final authorization.
- The rollback helper targets the latest matching account/device within five minutes, not a supplied switch ID. No consume idempotency key exists in this source. Do not blindly retry consume or rollback requests after uncertain responses.
- License quota is implemented here; account-pool cooldown is not. These are separate limits.

## Places checked
Read the verify/consume/rollback route handlers, administrative info route, `switch-api.server.ts`, `switch-schemas.ts`, `switch-http.ts`, migrations 0010/0011, the admin workspace reader, and desktop/mobile/details license table displays. All website displays read `switches_used_in_window` and limits from the shared rolling calculation. No website code, permissions, settings or historical records were changed.

Extension normalization and its Worker quota request have been adjusted for explicit unlimited limits, `switched_at` log timestamps, and the existing device identity. Original switching, token exchange and server enforcement remain unchanged by this contract adaptation.

## Remaining requirement
The credential-free original/current Worker code is still needed to integrate these exact APIs without inventing account records or changing the baseline Firebase/PUT acceptance flow. No Worker deployment or real quota consumption has been performed.

## Verification of this adaptation
All 65 automated tests pass, including four concrete contract regressions. Both packaged 6.38.39 editions pass installed Chromium synthetic manual/automatic switching, exhausted-quota blocking and main-account restoration. Both website download buttons return ZIPs with the correct version. The preview reports build OK. These are fixtures, not proof of live Happy Little consumption or Firebase exchange. The reported `use-mobile.tsx` file already imports React; the supplied filename is not a reproducible TypeScript diagnostic.