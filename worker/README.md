# Worker repair staging — not deployed

`license-quota.js` is a server-only, Fetch API adapter for the verified Happy Little contract. It is not a complete Worker or a replacement for the uploaded baseline. No account credentials are stored here. The extension releases remain unchanged.

## Integration boundary

1. `/quota`: pass the extension's existing `license_key` and `device_id` to `readQuota`. Return only its selected public quota fields; do not return the upstream verification body, which echoes the license key.
2. `/switch`: read/verify quota; `assertSwitchAvailable` can reject exhausted licenses early. This does not reserve anything.
3. Allocate a non-excluded, non-cooling candidate using the preserved pool allocator and mint its Firebase token using the baseline code. A globally serialized, persistent account allocation/cooldown mechanism must be confirmed before integration; KV alone cannot guarantee atomic allocation across concurrent requests.
4. Call `consumeSwitch` once with the selected account's email and the same device identity. This is the final license authorization. An earlier positive read does not authorize token release. Use the Worker secret `LICENSE_ADMIN_KEY`, whose value must match Happy Little's `ADMIN_API_KEY`.
5. Only after confirmed consumption, persist the account cooldown and proceed with the original `PUT /projects/{projectId}/collaborators/accept-invite` flow and token payload. Do not retry an uncertain consume outcome or automatically refund it. The verified rollback API cannot target a switch ID and is unsuitable for a blind compensating retry.
6. Preserve the baseline refresh and monthly keep-alive paths. Renewal must not consume another switch or extend switch cooldown. Configure the monthly schedule explicitly; a comment in the script does not create one.

Before token release, allocation, consumption, and cooldown persistence need a confirmed failure-recovery design. The helper deliberately does not pretend to solve that distributed transaction or implement a partial cooldown. It must not be deployed by itself.

## Newly verified blockers

- The upload includes prose and outer square brackets, so it is not directly deployable JavaScript.
- Its fallback array contains **three** account records, not the requested 41. No records or tokens may be invented or shortened.
- Cloudflare's settings read reports **no bindings**, including KV or secret bindings. Its schedules read reports **no schedules**. These reads do not disclose the deployed script body or prove which pool it currently embeds.
- `/accept` in the reference falls back to the first pool account when an email cannot be matched. That is not safe for a selected-account flow; integration must refuse missing/mismatched identity without changing the exact acceptance method/URL.
- The reference has no quota gate or account cooldown. It also exposes pool maintenance and email-based token refresh without an access check. A replacement must not republish those credential-release paths unauthenticated; an explicit compatible authorization plan is required.
- Live Firebase exchange, Happy Little consumption, actual account switching, and physical-device behavior remain unverified. Local adapter tests are not end-to-end account tests.

No Cloudflare resources, secrets, pool records, usage logs, schedules, or deployed code were changed. Obtain the actual deployed source and verified pool backup, then present the exact Worker/storage/security changes and any ongoing costs for confirmation before mutation.