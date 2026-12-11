# The desktop app

How to build and run `apps/uw-desktop` on your own computer. What the app does is in [`docs/PRD.md`](../../docs/PRD.md) (Desktop & Offline), how it is built in [`docs/architecture.md`](../../docs/architecture.md) (section 22), and why in ADR 0068 and ADR 0069 ([`docs/decisions.md`](../../docs/decisions.md)).

## What you need

- **Node and pnpm**, as for the rest of the repository ([`README.md`](../../README.md)), then `pnpm install` at the root.
- **Rust through rustup.** The Rust version is pinned in [`src-tauri/rust-toolchain.toml`](src-tauri/rust-toolchain.toml), with `clippy` and `rustfmt`. Only rustup reads that file. A Rust installed another way, from Homebrew or a Linux package for example, ignores the pin and builds with whatever version it has, so `pnpm desktop:check` can fail or pass differently from CI. Install rustup from [rustup.rs](https://rustup.rs); the first `cargo` command in `src-tauri` then fetches the pinned version.
- **On Linux,** the WebKitGTK and build packages the Desktop workflow installs, listed in its `apt-get install` step ([`.github/workflows/desktop.yml`](../../.github/workflows/desktop.yml)).
- **On macOS,** the Xcode command line tools (`xcode-select --install`).
- **On Windows,** the Microsoft C++ build tools and WebView2, which Windows 11 already has.

## Commands

Run these from the repository root.

| Command | What it does |
|---|---|
| `pnpm desktop:check` | Builds the front end, then runs `cargo fmt --check`, a strict clippy and `cargo test` |
| `pnpm --filter @uw/uw-desktop test` | The front end's tests |
| `pnpm --filter @uw/uw-desktop run dev` | Opens the app from the source, rebuilding the front end first |
| `pnpm --filter @uw/uw-desktop run bundle` | Builds the installers for this system into `src-tauri/target/release/bundle/` |
| `pnpm --filter @uw/uw-desktop run e2e` | The end-to-end walk on Linux, against a local server and Postgres (`e2e/run.ts`) |

## Which platform it shows

The platform's origin is fixed when the app is built, from `UW_DESKTOP_ORIGIN` (staging when it is not set). An `http` origin on this computer, such as `http://127.0.0.1:8787`, is the development server and needs no sign-in. `UW_DESKTOP_ACCESS_TEAM` and `UW_DESKTOP_IDP_HOSTS` name the Cloudflare Access team and the identity provider hosts the window may show while signing in; their defaults are in `src-tauri/src/origin.rs`. Change any of them, then build again.

## Releases

Each release tag (`vX.Y.Z` on `main`) runs the Desktop Release workflow ([`.github/workflows/desktop-release.yml`](../../.github/workflows/desktop-release.yml)), which builds the installers for macOS on Apple silicon, Windows and Linux and attaches them to a draft GitHub Release named after the tag. An owner publishes the draft. The workflow sets no `UW_DESKTOP_ORIGIN`, so these installers connect to staging. Their file names and the app's own version come from `version` in `src-tauri/tauri.conf.json` (0.1.0 today), not from the tag, so two releases can carry the same version. There is no update channel: people download a newer release and install it by hand.

## Opening a build

Builds are not signed. On macOS, the first time, Control-click the app, choose Open, then Open again in the warning. On Windows, choose More info, then Run anyway. The app keeps its copy and its settings (`desktop-state.json`) in the system's app data folder for `org.unfoldingword.desktop`, one copy per platform origin.
