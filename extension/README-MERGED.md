# LovableXPro — merged edition 6.38.32

Foundation: lovablexpro_fixed 6.38.31. Selected feature source: 6.43.1.

## Install
1. Unzip LovableXPro-merged.zip into a permanent folder.
2. Open chrome://extensions in Chrome (or your Chromium browser's extensions page).
3. Enable Developer mode.
4. Disable the previous LovableXPro installation to avoid duplicate scripts.
5. Click Load unpacked and select the folder containing manifest.json.
6. Refresh your open Lovable project tabs.

## Included
- Popup Chat / Build selection, saved Master Prompt, Apply to Instructions, and buildit.
- On-page mode controls and native mode synchronization.
- Precision Stop detection and cancel-only retry relay.
- A single dot accompanies .txt attachments for manual and panel Build sends.
- Chat Mode sends full text through Lovable's native Chat mode; Build retains the stable attachment and Eklas pipeline.

## Preservation
The original k9m2vx.js, backend endpoints, authentication, license handling,
flow.js and zokys-pool-bridge.js are unchanged. A small worker entry loads
the original worker first, then only the Personal Instructions handler.
Neither pool-service.js nor shared/relay-client.js is included.
Existing permissions and host permissions are unchanged.

Cancel replay is restricted to HTTPS Lovable cancel requests for the current
project. It does not replay another project's cancellation or a foreign URL.
Instructions tabs remain open so you can inspect Lovable's saved confirmation.

## Verification limits
Local regression checks and browser fixtures cover the added controls and
attachment behavior. A signed-in live Lovable send, account switching, and
server-side cancellation could not be verified here; confirm those in your
own browser before relying on the merged edition for production work.