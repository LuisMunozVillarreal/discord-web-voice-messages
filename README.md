# Discord Web Voice Messages (Chrome extension)

Send **native voice messages** (the waveform bubble, like on mobile) from
Discord *web*. No desktop app, no Vencord — a self-contained Manifest V3
extension.

## Why

Discord's web client can *receive* voice messages but has no UI to *send*
them — that button exists only on mobile (and in client mods like Vencord).
This extension replicates Vencord's `VoiceMessages` plugin approach directly
against the real Discord web client: it hooks Discord's own internal upload
pipeline (`CloudUpload`) and posts the message with the voice-message flag
(`flags: 1 << 13`), waveform and duration. The result is an indistinguishable,
native voice message.

## Install (unpacked, for personal use)

Use Node 22 and npm. From the checkout, run:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
```

Only the first command needs registry access (or a populated npm cache). The second runs offline, checks the encoder files against pinned hashes and creates `dist/`. The repository root is **not** loadable on its own. To rebuild, move aside or remove the previous generated `dist/` first.

For a personal installation, enable Developer mode at `chrome://extensions`, choose **Load unpacked** and select `dist/`. Then open or reload Discord web. Keep that directory in place while the extension is installed. After a source update, repeat both commands and reload the extension and the Discord tab. This repository provides source, not a redistributable extension package.

## Use

- A **mic button** appears in the right-hand composer toolbar, before Discord's
  gift/GIF/emoji controls. It is never inserted into the fixed-width attach (`+`)
  wrapper. If Discord exposes no geometrically safe in-composer control, the mic
  stays hidden instead of overlapping `+` or floating outside the text bar.
- The mic remains clickable during Discord-internal discovery. Recording starts
  independently; if necessary, sending waits briefly for Discord's upload
  modules instead of disabling the control.
- Click it → recording starts and the mic becomes a **Send** button. A bin icon
  appears beside it so the recording can be stopped and deleted without upload.
  A `m:ss` counter and live audio-level bar appear above the controls; the dot/bar
  turn red and move when microphone input is being received. Click **Send** →
  stops, computes the waveform, uploads, and posts a native voice message.
- Status toasts show recording/sending/sent/errors.
- Console debug: `__hermesVmsg.status()` returns `version`, `captured`,
  `totalModules`, `factoryCount` and per-module readiness. At page load the
  console also logs `[hermes-vmsg] vX.Y.Z boot` — check that line to confirm
  which version is actually running (remember: after `git pull` you must
  click the **↻ reload** button on the extension card in `chrome://extensions`,
  otherwise Chrome keeps serving the old files).

## How it works

| File | World | Job |
| --- | --- | --- |
| `manifest.json` | — | MV3, content script on `discord.com` at `document_start` |
| `content.js` | isolated | Mic button UI, toasts, readiness handshake, event bridge |
| `inject.js` | page (MAIN) | Manifest-loaded webpack capture, module lookup, Ogg recorder, waveform, upload + send |
| `ogg-remux.js` | page (MAIN) | Repackages Opus packets into Android-compatible one-second Ogg pages |
| `vendor/opus-media-recorder/` | page + worker | Ogg/Opus encoder, WASM and worker; see the third-party notices |

The page world is required because Discord's webpack globals and the mic
permission live there.

Flow (mirrors Vencord's `voiceMessages` plugin, GPL-3.0):

1. Chrome loads the Ogg encoder and `inject.js` directly in Manifest V3's
   `world: "MAIN"`, avoiding page-DOM script insertion and CSP timing differences.
2. Hook `webpackChunkdiscord_app.push`; wrap module factories; capture the
   webpack `require` from the first factory call (same fallback Vencord uses).
   Discord web is now an **Rspack** build (bundler=rspack): chunks are
   `[chunkIds, modules, executeFn?]`, and the executeFn receives the module
   runtime itself — so we also push a chunk with an empty module map and a
   callback that captures the runtime *immediately*, on any page state (no
   waiting for future chunk loads).
3. Find internals by predicate (Vencord's own predicates):
   `CloudUpload` (`prototype.trackUploadFinished`), `RestAPI`, `Constants`,
   `SnowflakeUtils`, `SelectedChannelStore`.
4. Record: `getUserMedia` → the bundled `opus-media-recorder` encoder, which
   produces a genuine `audio/ogg;codecs=opus` stream in Chrome rather than
   relabelling Chrome's native WebM output as OGG.
5. Remultiplex the Opus packets without re-encoding into standard one-second
   Ogg pages, matching the page cadence emitted by Discord Android and FFmpeg.
6. Waveform: decode → RMS bins (32–256, ~10/s) → normalize → base64.
7. Send: `new CloudUpload({file, isThumbnail: false, platform: 1 /* WEB */}, channelId)`;
   on `complete`, resolve Vencord's canonical `Constants.Endpoints.MESSAGES`
   shape or the directly discovered Endpoints object; if Discord mangles either,
   use the stable API-relative `/channels/{id}/messages` route. Then
   `RestAPI.post` with `flags: 1 << 13`, `waveform`, `duration_secs` and the
   uploaded filename.

## Testing

With Node 22, npm, Xvfb and x11vnc installed, follow the build steps above and run `npm test`.
Dependency installation needs a registry or a populated npm cache. The tests use
mocks, synthetic IDs and local displays; they do not log in to Discord or send a message.

### Optional live harness

All live modes are disabled by default. To use a dedicated test thread you control,
set **both** `DISCORD_VMSG_E2E_LIVE=1` and `DISCORD_VMSG_E2E_THREAD_URL` in your
local environment. Supply the exact `https://discord.com/channels/<guild-id>/<thread-id>`
URL, without a query or fragment. There is no built-in target. Do not put the
values in version control. The extension itself does not read these settings.

For a separately authorized live test, install Playwright Chromium with
`npx playwright-core install chromium` and use `npm run e2e:login` to sign into
a dedicated test profile. `npm run e2e:discard` records and deletes a fake clip;
`npm run e2e:send` posts a real message to the configured thread, checks mic
placement and the native voice marker, then verifies the Ogg attachment header.
Do not run these commands as part of the offline suite or CI.

The default profile and artifacts live under `~/.cache/discord-vmsg-e2e/`.
Keep them private: screenshots, message IDs, attachment URLs and the signed-in
profile may identify people or grant access. Use a trusted local machine:
headless login exposes an unauthenticated VNC listener on loopback.

## Limitations / notes

- **Brittle by design.** This hooks Discord's internal modules. A Discord web
  update can change the module shape and the button will report "not ready"
  instead of misbehaving. Fix = update the predicates in `inject.js` (the
  predicates are the same ones Vencord uses, so a Vencord update is a good
  source of truth).
- No reply support yet (sends without a `message_reference`).
- Only `discord.com` (no canary/ptb subdomains yet).
- Sending in channels without the "Send Voice Messages" permission: Discord
  rejects the request; the toast shows the error.

## License and credits

Original code is GPL-3.0-or-later. The Discord integration adapts Vencord code under the same license. See [LICENSE](LICENSE) and [third-party credits and encoder provenance](THIRD_PARTY.md).
