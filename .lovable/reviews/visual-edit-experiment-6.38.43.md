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

## Checks completed so far

- All 119 automated tests pass, including pre-switch invariance, post-switch envelope, original context/thread/files, preserved supplied selection, fallback thread, captured queued mode, confirmed background session and rejected-session blocking.
- Installed Developer prompt lifecycle passes: before switching, two switches, sends after each, reload, same-token renewal, WebSocket, failed renewal and main-account return. Assertions check the experimental fields after switching and their absence before switching and after return.
- Both downloadable ZIPs pass desktop (1280px) and phone (390px) download checks, ZIP integrity checks and manifest-version checks.
- The latest platform build entry reports build OK. The mobile hook already imports React; the attachment contains a continuation instruction, not a reproducible TypeScript diagnostic.

The full packaged-edition browser regression run is in progress and its final outcome will be recorded here before release completion.

## Verification boundary

Fixtures inspect emitted requests; they do not prove Eklas accepts the new fields, consumes the expected account allowance or causes Lovable to execute a Build task. Real post-switch execution remains unverified until tested with an authorized live session. Neither an HTTP 200/202 nor a changed badge proves it.
