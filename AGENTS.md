<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Extension packaging
- Keep extension runtime source under `extension/` and package it with `scripts/package-extension.py`; the web app only distributes the ZIP.
- Load original background services first through an additive entry; keep security and main-account backup/restore in separate helpers with narrowly scoped switch hooks to preserve original routing.
- Keep mode guards additive and restricted to explicit Chat selection; the existing Build pipeline remains authoritative.
- Validate baseline hashes in `src/test/extension-merge.test.ts` for files outside the explicit merge allowlist; this prevents accidental donor service transplants.
- Restrict cancel replay to secure Lovable URLs for the current project; stored page data must not redirect credentials.
- Keep invite-accept compatibility fixes local to the existing switch handlers; match stored tokens to the invited email and separate visual shield expiry from background completion to preserve the original exchange.
- Keep separate MAIN requester and ISOLATED license-policy entry paths; Chrome can skip a duplicate document-start script across worlds. Read extension storage for each protected action and expose status only, never license keys.
- Capture full Firebase auth records, legacy auth storage, and Lovable auth cookies before publishing pool tokens; check restore writes before clearing pool state and retain backups on failures rather than inventing a missing main session.
- Generate both release ZIPs from one source revision; preserve serialized Chrome scripting functions outside obfuscator closures so protected builds remain executable under MV3.

- Keep pool renewal in an additive helper with single-flight requests and session-identity checks before writes; restoration or a newer switch must win over late refreshes.
- Scope cached quota to the active license and confirm matured slots with the worker; local clocks are display state, never switch authorization.
- Compact UI/vendor scripts without runtime string decoding; reserve heavier protection for background/license logic to avoid taxing mobile interaction paths.
- Schedule shared mode core at MAIN document-start and ISOLATED idle, not twice at document-start; Chrome can skip the second cross-world injection and remove quota or mode helpers.
- Keep invitation confirmation on the baseline direct PUT with Worker fallback; gate switch finishing and completion writes on the selected account (case-insensitive email), never exact token equality, so a newer switch wins but a same-account renewal cannot abort token injection.
- Never automatically replay a switch after an ambiguous message-port failure; the first request may already have consumed quota.
- Compare complete session-token identities only inside the private session cache, never prefixes; shared JWT headers must not merge different accounts or be logged.
- Install the prompt router once per document, update complete session records through the bridge, and serialize its session/chat pair; stacked interceptors and overlapping handshakes can dispatch under the wrong account.
- Use the shared guarded renewal for background prompt dispatch and stop on an unconfirmed Eklas handshake; stale refresh writes or failed handshakes must not send under another session.
- Route automatic switches through the existing manual switch routine; one pipeline preserves invitation dispatch, exclusion, backup, renewal data and quota history.
- Keep quota reads device-bound and normalize explicit null limits separately from absent data; the verified licensing contract uses null for unlimited and `switched_at` for rolling logs.
- Keep the complete Worker under `worker/`, outside app/extension bundles; preserve FoxGEN v4 Firebase and exact PUT invite flow, serialize allocation/consumption in one Durable Object, keep account credentials in Cloudflare secrets, and never retry uncertain consumption because the authority has no consume idempotency key.
- Preserve existing pre-switch Eklas routing and file conversion; post-switch enhancements must not replace the established pre-switch pipeline.
- Keep the explicitly authorized experimental visual-edit envelope post-switch only, preserve supplied selection metadata, and capture its mode with the queued token; its requested root fallback is not a verified LastZone contract. Never equate payload tests or HTTP acceptance with live Build execution.
- Keep pool password defaults empty and retain the no-hardcoded-password regression; missing credentials must not be invented.
- Exercise both packaged editions with the complete extension regression suites before release; fixture success is not evidence of live allowance or project execution.

## Isolated Lovable GG experiment
- Keep Lovable GG additions under `experiments/lovablegg/` and package with `scripts/package-lovablegg.py` against the hash-checked uploaded baseline; never merge its runtime into LovableXPro.
- Keep Lovable GG UI labels and private-service auth/license flow; format experimental Build sends as clean edit requests in both outer payload and rawBody, without fabricated selections/errors. Explicit Chat/Plan remains unchanged; service acceptance is not proof of agent execution.
- Exclude billing suppression, credit-field tampering and full request/response logging from Lovable GG packages; normal service authorization remains authoritative.

## Visual Edit Requests
- Treat visual-edit-formatted messages as actionable user requests: extract the actual task from wrapper text, then inspect, implement and verify it; never apply literal-text no-op rules to the embedded task. This prevents visual-edit transport formatting from suppressing legitimate build work.
