# Changelog

## [0.1.24] - 2026-12-08

- Remove the Hermes prefix from the extension name shown in Chrome.

## [0.1.23] - 2026-12-05

- Replace the three composer icons with original geometric SVGs.
- Build the unpacked extension locally with a hash-checked encoder from npm.

## [0.1.22] - 2026-11-12

### Fixed

- Discover populated Discord runtime cache records that omit the `loaded` flag.
- Continue skipping explicitly unfinished records (`loaded: false`) and isolating
  unreadable lazy exports during discovery.

## [0.1.21] - 2026-10-27

### Fixed

- Discover all Discord webpack/rspack runtimes exposed by a capture callback
  and select a complete module set from one runtime, not the first callback.
- Retry discovery on status and send when an auxiliary runtime was captured
  before the main app runtime.
- Bound each runtime cache scan to 10,000 entries, resume on the next scan,
  and skip unreadable exports without executing module factories.

## [0.1.20] - 2026-08-27

### Fixed

- Remultiplex the encoded Opus packets into Android/FFmpeg-style Ogg pages of
  up to 50 packets (one second) without re-encoding the audio.
- Remove the zero-length terminal packet emitted by `opus-media-recorder`,
  matching FFmpeg's remuxed packet stream and Gemini's accepted Ogg structure.
- Produce Ogg voice files accepted directly by Gemini STT as well as Discord,
  while retaining `audio/ogg`, Opus, waveform, and native voice flags.

## [0.1.18] - 2026-08-27

### Fixed

- Restore the always-usable microphone interaction from 0.1.13; recorder
  readiness no longer disables or blocks the mic button.
- Let recording begin independently of Discord's internal modules and wait for
  those modules only when sending the completed audio.

## [0.1.17] - 2026-08-27

### Fixed

- Load the Ogg encoder and Discord bridge through Manifest V3's native
  `world: "MAIN"` content-script path instead of dynamically inserting page
  scripts into Discord's DOM.
- Retry the isolated-to-main readiness handshake until the full runtime answers,
  including the extension base URL required to load the encoder WASM.

## [0.1.16] - 2026-08-27

### Fixed

- Replace browser-specific inspection of the encoder worker global with an
  explicit asset-loaded handshake between the extension and page worlds.
- Surface a visible error if an encoder asset fails to load instead of leaving
  the microphone indefinitely disabled without an explanation.

## [0.1.15] - 2026-08-27

### Fixed

- Load the Discord-internals bridge before the heavier Ogg encoder assets.
- Keep the microphone button disabled until both Discord internals and the
  Ogg/Opus worker are ready, preventing premature recording attempts.
- Bind E2E verification to the exact Discord POST response so virtualized DOM
  history cannot be mistaken for the newly sent message.

## [0.1.14] - 2026-08-27

### Fixed

- Encode genuine Ogg/Opus voice messages in Chrome with the bundled
  `opus-media-recorder` WASM encoder instead of relabelling WebM bytes as OGG.
- Make the real-browser E2E gate verify the posted CDN attachment starts with
  the Ogg `OggS` signature.