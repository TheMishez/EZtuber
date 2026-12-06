<p align="center"><img src="assets/ezgg-logo.png" alt="EZGG" width="360"></p>

# EZ Tuber

A free, **open-source (MIT)** PNGtuber app by EZGGco. Your avatar reacts to your mic, swaps
expressions with hotkeys, and drops into OBS as a browser source.

<p align="center"><img src="assets/icon.png" alt="EZ Tuber icon" width="128"></p>

## Features

- **Mic-driven avatar**: idle and talking images, with a draggable threshold on a live level meter and an adjustable hold time
- **Mic filters**: noise suppression and a low-cut filter for fans, desk bumps and keyboard rumble
- **Blinking**: optional blink images for idle and talking, at random natural intervals
- **Effects per state**: hop or shake while talking, gentle idle float, darken when quiet
- **Unlimited states (expressions)**, each triggered by a global hotkey, a **MIDI** note/knob, a **gamepad** button or a **mouse** button (Middle / Mouse4 / Mouse5), all with Learn buttons
- **GIF / APNG / WebP animation**
- **Mute and push-to-talk** hotkeys (push-to-talk works on key release too)
- **OBS browser source** with a transparent background (`http://127.0.0.1:7856/overlay/`), or a desktop avatar window (transparent, green, magenta or any colour) for window capture
- **WebSocket API** for Stream Deck, Touch Portal, chat bots and scripts. See [docs/WEBSOCKET_API.md](docs/WEBSOCKET_API.md)
- **Import PNGTuber Plus avatars** (`.save`): each costume becomes a state, with idle/talk/blink images rendered from its layers
- **Simple avatar format**: a folder with `avatar.json` and images. See [docs/AVATAR_FORMAT.md](docs/AVATAR_FORMAT.md)
- **Lightweight**: Tauri (system WebView2) plus a small std-only Rust server, so it can run alongside your game all stream

## Build it (Windows)

Prerequisites: [Rust](https://rustup.rs), [Node.js 20+](https://nodejs.org), and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) (MSVC Build Tools + WebView2, which Windows 10/11 already has).

```bash
npm install
npm run dev      # run it
npm run build    # installer -> src-tauri/target/release/bundle/nsis/
```

## Develop the UI without Rust

```bash
npm run dev:web          # http://127.0.0.1:7856/ui/
npm run test:e2e         # browser tests against the dev server (needs Playwright)
npm run test:rust        # backend unit tests
```

`dev/` contains a small Node stand-in for the Rust backend that uses the same routes and protocol. It
fakes `window.__TAURI__` so the control panel runs in a normal browser.

## Layout

```
src/ui/          control panel (HTML/CSS/JS, no framework)
src/overlay/     avatar renderer, served by the backend for OBS and the avatar window
src-tauri/src/   Rust: server.rs (HTTP), ws.rs (WebSocket), engine.rs (state), store.rs (avatars), lib.rs (Tauri commands, hotkeys)
assets/          starter avatar and icon
dev/             Node stand-in backend for UI work
```

## License

MIT. Use it, fork it, stream with it, ship it. See [LICENSE](LICENSE).

EZ Tuber is an independent project. It contains no code, art or assets from any other PNGtuber
software and is not affiliated with any of them. The starter "EZ Blob" avatar is original art
under the same MIT license.

## Releases

Every push to `main` builds a Windows installer in GitHub Actions (look for the **EZ-Tuber-windows**
artifact). To publish a release, push a tag such as `v0.1.0`, and the installer is attached
automatically.
