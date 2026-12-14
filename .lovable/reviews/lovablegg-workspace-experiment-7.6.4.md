# Lovable GG workspace experiment 7.6.4

## Isolation and reproduction
This is a separate experiment, not a LovableXPro release. Its extension and Worker are unchanged. Run `python3 scripts/package-lovablegg.py <lovablegg-patched.zip> /tmp/gg-release` to reproduce both editions. The script checks the baseline SHA-256 before patching. The baseline upload is needed for future packaging and the sender regression test.

## Confirmed sending behavior
The supplied sidepanel constructs `_0x5976e0`, a native fix_error body, but dispatches `_0x3f8d1f` to its private `/functions/v1/send-lovable-prompt` service. Merely editing the former would not change that request. The experiment therefore modifies the actual service message, includes the context as `rawBody`, and updates marked native chat sends in the page hook. It preserves existing fix_error intent and wrapper, attachments, token/project selection, service URLs, licensing, and explicit Plan mode. Existing normal edit sends are not reclassified.

The added directive requests implementation across relevant workspace files, rather than literal-string replacement. The selection points to #root / src/App.tsx, an explicitly requested fallback rather than verified project selection or LastZone behavior. Existing error entries get error_type build. Supplied build_event_id values are retained, including the baseline's empty value; no fake ID or active build reference is generated.

## Security boundaries
The original pageHook explicitly blocked billing endpoints, altered credit fields and logged full request/response payloads. These are excluded from both experimental packages. The replacement only captures the token/project on exact HTTPS api.lovable.dev project chat/message paths, formats special-message bodies, and passes service responses through unchanged. It does not override billing or license decisions.

## Checks
- All 123 project tests pass.
- The actual packaged sidepanel function runs for each edition under synthetic Chrome and service fixtures; checks project/token, original file attachment, transformed message, rawBody and Plan-mode invariance.
- Chromium native Request fixtures exercise both editions' packaged hook, including preserved authorization and billing fields and passthrough of an HTTP 402 refusal. These are hook fixtures, not full licensed extension installations.
- Both ZIPs pass integrity checks and all 28 packaged JavaScript files parse.
- Project build entry reports build OK.

## Limits
No licensed Lovable GG service or signed-in real project execution was tested. Its private server can discard rawBody or apply another transformation; extension-only changes cannot prove or guarantee the full tool-running agent path. Neither payload formatting nor synthetic HTTP acceptance establishes LastZone-equivalent execution. The original vendor scripts remain obfuscated even in the Developer edition; only the added helpers are readable. Protected compacts only those added helpers.
