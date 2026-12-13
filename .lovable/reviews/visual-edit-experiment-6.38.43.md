# Experimental post-switch Visual Edit format — 6.38.43

## Scope and evidence

The user repeatedly and explicitly authorized implementing the discussed post-switch format despite the missing private-server details. This release adds that experiment; it does not claim to reproduce LASTZONE's server-side behavior or to prove live Build activation.

A fresh read-only inspection of LASTZONE-10.3.0-PC.zip confirms client-side Setup/project pairing, account switching and prompt interception/forwarding. No `visual_edit` or `selected_elements` dispatch contract was found. Its private server is not included in the archive. No donor server, credentials, pool service or relay overhaul was adopted.

## Changes

- `extension/scripts/content/zokys-pool-fetch-patch.js`: keep the existing pre-switch `intent: "edit"` assembly. When a selected pool token matches the submitted session, capture that fact before joining the serialized queue and apply `intent: "visual_edit"`, `view: "preview"`, the original thread or `main`, and the original nonempty selection or the explicitly requested root fallback.
- `extension/scripts/k9m2vx.js`: apply the same experimental envelope to the existing pool-only `FOXGEN_DISPATCH_PROMPT` sender after its guarded renewal, confirmed handshake and unchanged-account checks.
- The fallback `{tag_name: "div", selector: "#root", component_name: "src/App.tsx", inner_text: ""}` is a user-authorized experimental value, not a discovered project path or native Lovable contract. Supplied nonempty selection metadata takes precedence.
- Preserve message/files/project/context, `.txt` conversion and dot companion, license checks, session renewal, account restoration and existing session/chat pairing. Do not retry with a different intent on rejection: that could duplicate an accepted request.
- Worker source, deployed configuration, quota authority, account secrets and Eklas key placement are unchanged. No live prompt or switch quota was consumed by these fixture checks.
- Both downloadable editions use version 6.38.43. The website labels the release experimental and explicitly states live activation is unverified.

## Completed checks

- All 119 automated tests pass, including pre-switch invariance, post-switch envelope, original context/thread/files, preserved supplied selection, fallback thread, captured queued mode, confirmed background session and rejected-session blocking.
- Installed Developer and Protected prompt lifecycles pass: before switching, two switches, sends after each, reload, same-token renewal, WebSocket, failed renewal and main-account return. Assertions check the experimental fields after switching and their absence before switching and after return.
- Both downloadable ZIPs pass desktop (1280px) and phone (390px) download checks, ZIP integrity checks and manifest-version checks.
- The latest platform build entry reports build OK. The mobile hook already imports React; the attachment contains a continuation instruction, not a reproducible TypeScript diagnostic.

- All six installed-extension suites pass for each packaged edition: prompt routing, switch repairs, restoration, security, merged features and installed Chrome bridge/restore.
- All eight source invitation-layout fixtures pass: desktop, drawer, two-step, positioned, aria-share, submenu, rejected input and missing Share.
- All 51 JavaScript files in each packaged edition parse successfully. A separate read-only review found no actionable regressions in the changes; this is not live-service verification.

## Verification boundary

Fixtures inspect emitted requests; they do not prove Eklas accepts the new fields, consumes the expected account allowance or causes Lovable to execute a Build task. Real post-switch execution remains unverified until tested with an authorized live session. Neither an HTTP 200/202 nor a changed badge proves it.


## Cross-flow preservation audit

Rule: keep existing sending behavior before switching; apply the requested experimental format to switched-account Build sends without changing explicit native Chat or the Master Prompt workflow.

| User-facing place or background flow | Code read during this change | Result |
| --- | --- | --- |
| Normal composer Send and Enter, including attachments and dot companion | `foxgen_prompt_file.js` `convertPromptToFileAndSend` and key/click listeners; `zokys-pool-fetch-patch.js` `patchedFetch` | Follows the rule. Unchanged file preparation converges on the updated page sender. Installed composer sends cover both modes of account identity. |
| Floating-panel Build/Plan send | `zokys-chat-send.js` send flow, task-file creation, pending prompt cache and final send | Follows the rule through the same composer/fetch path; no second endpoint or changed file conversion. Panel file/dot behavior passes both editions. |
| Popup and in-page buildit | `panel/dual-mode.js` `sendToActiveTab`; `dual-mode-controls.js` `INJECT_PROMPT`, `sendPrompt`, `submitPrompt`, buildit click handler | Follows the rule. Aligns Build then submits through the existing composer path. Mode/buildit fixtures pass desktop/mobile in both editions. |
| WebSocket Build sends | `zokys-pool-fetch-patch.js` `patchWebSocket`, `dispatchViaEklas`, `relayWithSession` | Follows the rule through the same updated page assembly. Installed lifecycle verifies switched identity and visual-edit intent. |
| Fallback DOM Send when prompt-file engine is absent | `zokys-pool-fetch-patch.js` `hookDomSend` and `dispatchViaEklas` | Read: converges on the same updated assembly; it remains disabled when the primary prompt-file engine exists. No separate live DOM-fallback execution is claimed. |
| Service-worker prompt handler | `k9m2vx.js` `FOXGEN_DISPATCH_PROMPT` | Follows the rule after pool-only renewal, confirmed handshake and unchanged-account validation. Unit tests cover payload and rejection paths. |
| Explicit Chat mode | `isChatMode`, `sendNativeChat`, WebSocket Chat branch, `zokys-chat-send.js` Chat delegation, shared mode bridge | Intentionally preserved native Chat bypass, not forced into the experimental Build format. Both editions' mode/security/merged suites pass. |
| Master Prompt save and return to project | `dual-mode-controls.js` `applyToInstructions`; `dual-mode-instructions.js` `applyRequest`; `dual-mode-background.js` message handlers | Separate Instructions operation, not a prompt dispatch; unchanged. Save confirmation and tab-return fixtures pass. |
| Reload, renewal, automatic/manual switching and return to main | Pool-bridge initial sync, storage/resume renewal listeners; shared page dispatcher and background renewal guard | No new alternate sender. Installed lifecycle/switch/restore suites pass; after main-account return the original format is verified. |
| Web download screen | `src/routes/index.tsx` and whole `src`/`worker` search for Eklas or dispatch senders | Distributes the two ZIPs only, with an experimental notice; no app-owned prompt sender or database function was found. Both downloads tested at 1280px and 390px. |
| Worker scheduled keepalive | `worker/index.js` scheduled handler, internal keepalive route and `keepAliveAllAccounts` loop | Refreshes stored Firebase credentials, not prompts. No Eklas prompt dispatch exists in Worker source. Left unchanged, with no live execution in this turn. |

No existing sent prompts, licenses, quotas, permissions or settled records were rewritten. No extra failing dispatch path was found in the code read for this audit.
