# Prompt routing investigation — 6.38.41

## References and contract

The three newly uploaded archives identify themselves as 6.38.31, 6.38.28 and 6.38.31. Their prompt router uses the same Eklas model as the current extension:

- Before switching, obtain the signed-in user's Firebase ID token from the request, Firebase storage or the discovered browser record.
- After switching, prefer the selected pool Firebase ID token from extension storage, delivered to the MAIN-world router through the isolated bridge.
- POST the selected ID token, `projectId` and the existing Eklas API key to `/api/v1/lovable/session`, with `x-license-key`.
- POST the full recovered prompt and original project ID to `/api/v1/lovable/chat`, with the existing `x-license-key` and `x-api-key`. The reference does not put the Firebase token in the chat body: identity is established by the preceding session request.
- Happy Little's user license remains a separate activation/switch authorization concern. Do not substitute it for the Eklas key.
- Keep the same visible project and the file attachment/dot placeholder pipeline. The router replaces the placeholder with the cached original text before dispatch.

The references reset the display counter to 10 after a confirmed invitation. This is not evidence of Eklas's live allowance contract or of ten successfully executed prompts; no new local allowance enforcement was invented.

## Reproduced failures

1. An installed Chromium test sends through the actual composer, switches, accepts the invitation and sends again. The switch changed `window.fetch` despite an existing router. Background finishing cleared the current guard while injection tested an obsolete guard. Reinstallation stacked fetch and WebSocket interceptors, event listeners and private session caches. This defect also exists in the reference source; copying it back is not a restoration.
2. A concurrent unit test reproduced `/session(main), /session(pool), /chat(main prompt)` with the first chat executing under the pool session. Serializing only session calls does not keep a session/chat pair together.
3. A bridge test reproduced no update when only the pool token timestamp changed. A same-token renewal could leave the page's pool cache empty after freshness expiry. The bridge also did not populate the router's pool email.
4. The alternative background prompt handler maintained its own unguarded refresh path and continued after a failed session request. It could dispatch under the previously established Eklas session. Added concrete tests for renewal rejection, handshake rejection, concurrent account replacement and confirmed dispatch.

## Targeted repairs

- Keep one installed router per document; update its existing selected session rather than clearing its guard.
- Read and propagate complete pool records on token, timestamp or email changes; preserve timestamp-only same-token renewal.
- Serialize each MAIN-world session/chat pair and recover the queue after failure.
- Route WebSocket prompts through token waiting and the same renewal path, without a stale-cache native fallback.
- Share guarded renewal with the alternative background sender; stop if its session is unconfirmed or changed.
- Keep the reference's direct invite PUT and Worker fallback, session bootstrap, original Eklas key, dot attachments, licensing, modes, account return, switch quota and countdowns.
- Do not restore the reference's 403 fallback to the main account: it conflicts with the user's explicit requirement to retain switched identity on errors.

## Verification boundary

111 automated regression tests passed. The new installed-browser lifecycle test passed in both final packaged editions: actual composer sending before switching and after two switches, full prompt text and messages array, exactly one dispatch, selected pool identity, original project ID, unchanged fetch wrapper, reload, same-token renewal, WebSocket sending, blocked failed renewal with selected credentials retained, and original-account prompt routing after the real account-return button reloads the fixture.

Both ZIPs are 6.38.41 and pass archive integrity checks. Both download buttons were exercised at desktop and mobile widths and returned 6.38.41 manifests. All seven packaged browser suites passed for each edition: prompt lifecycle, manual/automatic switching, activation/expiry/revocation and renewal, licensing/main-account security, modes/Master Prompt/attachments/Stop/cancellation, eight invitation layouts, and installed Chrome backup/restore. An intermediate lifecycle fixture failed because it sent before the scheduled restore reload; the final test waits for that navigation and passes in both editions.

These checks use synthetic account/session/network fixtures, not live Eklas or Lovable. No live prompt allowance, project mutation, licensed switch or real invite was consumed. Real execution and the claimed ten-prompt allowance require the user's authorized Lovable session and Eklas account allowance. Worker code and deployment are unchanged.