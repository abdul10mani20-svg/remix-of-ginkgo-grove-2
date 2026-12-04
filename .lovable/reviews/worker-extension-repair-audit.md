# Worker and extension repair audit

## Rule
A switch must invite and accept the selected account before claiming completion. Every switch must respect the active license and the Worker’s refusal. The count shown to the user must describe license availability, not the number of pool accounts. Each rolling slot returns after 24 hours and five minutes, but only the server can authorize a switch.

## Checked paths

| Place | Source or verification | Result |
| --- | --- | --- |
| Manual switch from Account Switch panel | `trivis-vx-bar.js`, `k9m2vx.js`; installed Chromium fixtures in both ZIPs | Uses the existing switch pipeline. Rejects HTTP failures before session writes. No automatic replay after a lost reply; one wake retry only when no receiver exists. |
| Alternate `ZOKYS_SWITCH_ACCOUNT` entry | Read the shared handler in `k9m2vx.js` | Calls the same manual switch routine. |
| Automatic switch request | `zokys-pool-bridge.js`, `k9m2vx.js`; installed fixtures in both ZIPs | Now calls the existing manual pipeline, including invitation, exclusion, backup, refresh metadata and quota history. Does not consume a switch without an active license. |
| Invite-sent completion | `k9m2vx.js`; unit and installed fixtures | Restored direct `PUT /projects/{projectId}/collaborators/accept-invite` before Worker fallback. Rejects explicit refusal and stale-session completion. |
| Captured invite-link completion | `k9m2vx.js`, `zokys-pool-bridge.js`; unit fixtures | Uses the matching stored token, not a message-supplied token. Failed or stale acceptance no longer resets counters or marks the session ready. |
| Native Share invitation | `autoAddCollaboratorViaDOM` in `zokys-pool-fetch-patch.js`; eight browser layouts | Preserved; tested desktop, mobile drawer, two-step, positioned, accessible-link, submenu and failure layouts. |
| Account Switch quota/countdown | `trivis-vx-bar.js`, `dual-mode-background.js`, `dual-mode-core.js`; installed fixtures | Unknown/malformed responses no longer count as confirmed quota. Exact 2/2 and 0/2 tested. Clock maturation does not independently unlock switching. |
| Background quota history | Read `dual-mode-background.js`; installed fixtures | License-scoped history is preserved. Actual automatic switches now include the timestamp needed by this existing listener. |
| License activation, expiry, revocation and heartbeat | Read primary license handlers and `license-policy.js`; installed fixtures | Primary background gate now agrees with exact expiry and malformed-expiry rejection. Existing activation and revocation fixtures pass. |
| Session handshakes in fetch, DOM and WebSocket dispatch | Read `ensureSession`, `dispatchViaEklas`, fetch interception and bridge events; unit and installed fixtures | Full private token identity replaces shared-header prefixes. A different account does not reuse another account’s in-flight handshake. Credential fragments removed from these logs. |
| Refresh and reload/tab persistence | Read `session-refresh-background.js`; installed fixtures | Existing single-account renewal and restoration-race guards preserved. No switch consumed by renewal. |
| Main-account return | Existing security tests and real Chrome scripting fixtures for both ZIPs | Original auth restoration, backup retention and reload pass with synthetic accounts. |
| Chat/Build, buildit, mobile panel | Installed fixtures for both ZIPs | Native/extension mode synchronization, delayed menus, buildit order and touch dragging pass. |
| Attachment placeholder, Stop and protected/readable parity | Existing regression suite | Preservation assertions pass. Original files outside the explicit merge allowlist retain baseline hashes. |
| Download page | Read index route and its app-specific metadata; browser downloads | Both ZIPs distribute release 6.38.38. |
| Deployed Cloudflare Worker settings | Read Cloudflare scripts inventory and `shiny-star-dc3a/settings` | Worker exists; settings report no bindings. No settings, account data or deployed code changed. |
| Worker health/debug/quota | Non-mutating requests from this sandbox | All returned HTTP 403. This does not establish the reason or prove a Worker-code bug; no circumvention or switching probe performed. |
| Happy Little quota reads/consumption and database functions | Read uploaded route handlers, schemas, migrations 0010/0011, admin workspace and desktop/mobile/details table | Verified source: device-bound verification, machine-authorized atomic consumption, 1445-minute rolling quota and five-minute matching rollback. See the Happy Little contract review. Live deployment unverified. |

## Verification
- 61 automated tests pass across six test files.
- Both packaged MV3 editions pass local complete manual and automatic switch flows with synthetic account records: one invite and direct acceptance per switch, refresh metadata retained, and the exhausted button disabled.
- Both editions pass installed activation/expiry/revocation, same-account renewal, reload/tab persistence, desktop/mobile modes, touch dragging, ticking countdowns and main-account restoration fixtures.
- Eight invitation layouts pass.
- No live account session or real license quota has been tested. Local fixtures are not proof of live Firebase token exchange or Happy Little enforcement.

## Still blocked
1. Deployed Worker source, with credentials/account records removed, is needed for a trustworthy baseline comparison.
2. Happy Little’s source contract is verified; integrating it and verifying the live deployment still require the Worker source. A status-only read cannot prevent concurrent quota consumption by itself.
3. Exact Worker/storage changes require confirmation before any Cloudflare mutation; existing settings and settled usage records remain unchanged.
4. Live switching and physical Quetta behavior require the user’s real session/device after the server contract is verified.