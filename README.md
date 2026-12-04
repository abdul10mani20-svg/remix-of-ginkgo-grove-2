# Welcome to your Lovable project

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Open your project in the [Lovable editor](https://lovable.dev) and keep building.

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: connect the project to GitHub and every change made in Lovable is committed straight to your repository.
- **Full ownership**: this code is yours. Push to your repository and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Built with

- TanStack Start
- TypeScript
- React
- Tailwind CSS

## Restoration release 6.38.37
- Activation gate checks the same license policy at startup, at expiry, on storage updates and on resume. Happy Little heartbeat remains the revocation authority; offline behavior is unchanged.
- Pool identity observations no longer clear the selected session. A separate bounded refresh helper renews aging Firebase tokens without selecting another account or consuming switches. Failed refreshes retain credentials.
- Mode changes are confirmed before buildit dispatch; native Chat/Build changes are followed.
- License-scoped quota replies persist across restarts; per-slot clocks tick each second and reset availability is confirmed by the worker.
- Protected UI/vendor code is compacted without runtime string decryption; sensitive background/license modules retain string protection. Obfuscation is deterrence, not encryption or unbreakable enforcement.

Verification uses local authenticated-state fixtures, not a real Lovable account or Quetta device; live switching, remote revocation timing and real-device performance need user confirmation.

Release checks: 43 automated tests, eight invitation layouts, both final ZIPs installed in Chromium, all preserved feature fixtures in each edition, and both downloads at desktop/mobile sizes. Run `python3 extension/tests/restoration-features.py` for activation/expiry/revocation, retained-session/401 recovery, delayed mode switching/buildit, mobile pointer dragging, and persistent worker-confirmed countdown checks. Set `LXP_EXTENSION_DIR` to an extracted edition to verify the packaged code instead of the source tree.
