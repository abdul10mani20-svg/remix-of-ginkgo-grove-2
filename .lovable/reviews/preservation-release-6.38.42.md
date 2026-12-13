# Preservation release — 6.38.42

## Confirmed source state

The current source already removes the two hardcoded pool-password defaults, allows the switch-login file in the baseline merge guard, defaults Dual Mode to Build and blocks main-token fallback when a pool session is selected but unsynchronized. The mobile hook already imports React; no reproduction of the pasted TS2686 wording was found in the current build.

This release preserves the runtime rather than applying the speculative visual-edit transformation. Both editions are regenerated from the same current source.

## Locked requirements

- Existing pre-switch Eklas routing, prompt-file conversion and dot companion message remain untouched.
- The switched Firebase identity is selected through the existing bridge and guarded renewal. One router per document and serialized session/chat pairs must remain.
- No donor pool/relay overhaul or Worker deployment changes.
- No invented default pool password.
- Keep the established Eklas chat contract, including `intent: "edit"`, until a replacement is supported by verified evidence. The new regression exercises both pre-switch and switched identity, original attachments, project/thread/context and absence of invented visual-edit fields.

## Correction to previous discussion

LASTZONE's client-side relay and the screenshots do not establish its private server's Lovable request transformation. Adding `intent: "visual_edit"`, a fabricated root selector or `src/App.tsx` is not a verified way to invoke the Build agent and was not implemented.

The earlier reported Eklas `/session` HTTP 200 was paired with a `/chat` HTTP 401 using a test token. That evidence does not establish end-to-end authorization, ten-prompt allowance, successful project changes or that the key works perfectly. No new live Eklas call was made in this release, avoiding replacement of the shared service session with a dummy token.

## Checks

117 automated tests pass. Both website download buttons return intact 6.38.42 ZIPs at desktop and phone widths, with no hardcoded pool password. The platform build entry after packaging is clean.

All seven installed-extension browser suites now pass for both Developer and Protected editions: prompt routing, switch repairs, restoration, security, merged features, invitation layouts and installed license/main-account bridging. The remaining verification job completed with exit code 0. All such scenarios use synthetic service replies and account records; they do not prove live server execution.

The first installed-suite run stopped in the merged-controls fixture: it still expected the obsolete implicit Chat default. The source defaults to Build as required. The corrected fixture asserts Build, explicitly selects Chat, then checks that buildit selects Build before sending. Its desktop and phone checks pass, together with Master Prompt, attachment, Stop and cancellation checks; no runtime change was needed.

## Remaining evidence

Before implementing a post-switch visual-edit enhancement, obtain an authorized, redacted successful request trace or server-side dispatch contract from the relevant service, and confirm Eklas supports it. Preserve the pre-switch path. Do not copy private donor service credentials or HMAC material.
