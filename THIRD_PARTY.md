# License and source notes

Original code, including the geometric microphone, send and discard icons in `content.js`, is licensed under the GNU General Public License, version 3 or any later version. See [LICENSE](LICENSE). This grant does not relicense third-party works.

## Vencord

`inject.js` credits Vencord for runtime capture, module predicates, waveform
processing and the upload/message payload. In particular, compare the
`trackUploadFinished` lookup, `CloudUpload` construction, nonce, waveform and
`duration_secs` fields with the [VoiceMessages plugin](https://github.com/Vendicated/Vencord/tree/4a96887e7ce14119a5f48b5cf13819fc1908ba3b/src/plugins/voiceMessages).
Also see the [common module lookups](https://github.com/Vendicated/Vencord/tree/4a96887e7ce14119a5f48b5cf13819fc1908ba3b/src/webpack/common) and
[webpack patcher](https://github.com/Vendicated/Vencord/tree/4a96887e7ce14119a5f48b5cf13819fc1908ba3b/src/webpack/patchWebpack.ts). This is a pinned comparison
revision, not evidence that it was the exact revision consulted by the authors.
The standalone UI, cache scanning and packaged Ogg recorder are not the plugin
bundle. Treat adapted portions as GPL-covered; do not claim independent authorship.

VoiceMessages and common lookups: Copyright (c) 2023 Vendicated and contributors.
The plugin lists Ven, Vap and Nickyux as authors. Webpack patcher: Copyright
(c) 2024 Vendicated, Nuckyz, and contributors. The reviewed files specify
GPL version 3 or later and disclaim warranty; see [LICENSE](LICENSE).
The adapted code is supplied as editable JavaScript. The standalone version modifies Vencord's discovery and upload integration for a Chrome content script. See [the upstream notices](vendor/Vencord-notices.txt).

## Encoder for local builds

This repository does not distribute the recorder bundles, WebAssembly or an assembled extension. The local build reads two UMD files, one Ogg/Opus WASM file and the license from the pinned npm package. `npm ci` checks the tarball integrity in `package-lock.json`; `npm run build` checks SHA-256 for each file before writing `dist/`. The build assembles the published bytes, **not** a recompilation from native sources. No encoder is fetched at browser runtime.

The MIT grant covers
Bumsik Kim's recorder and the implementation derived from Christopher Rudmin's
opus-recorder. It is not a blanket license for every byte of compiled output.
Preserve [the original credits](vendor/opus-media-recorder/LICENSE.md), including
the BSD-family notices and Opus patent links, and the [supplemental notices](vendor/opus-media-recorder/notices/).

| Local build input | SHA-256 |
| --- | --- |
| `LICENSE.md` | `d2ce51ad73cb4c65926d8e0c30e90f29725f42d67a315036a4156233ffe1bd29` |
| `OggOpusEncoder.wasm` | `0329f6f157cda633f1a0c2cd021beecb23dc37f1dbc3f91b7eb64e03e7fb95f4` |
| `OpusMediaRecorder.umd.js` | `bcb406a8ed33ae1a2a1236707573efab3b62083823072187738ca8c46ffb3d7e` |
| `encoderWorker.umd.js` | `084c3fe284f45fb35e37652563fd8c72bb7b089c27e2acb72ab46d98008b241b` |

### Source and build inputs

The registry's `gitHead` is `dd2f1d1249f9b7a66678f9833f8c01521eb4a2d9`. Its package metadata still says 0.7.19.
The [0.8.0 version commit](https://github.com/kbumsik/opus-media-recorder/tree/daddd0aa5934ac955e05a2d0c599aab9b73454de) has the npm package metadata byte-for-byte.
The intervening changes do not touch `src/`, native submodule pins, Makefiles
or webpack configs. The published unbundled `OpusMediaRecorder.js`,
`encoderWorker.js`, `commonFunctions.js` and `WaveEncoder.js` match `src/`.
Use the 0.8.0 commit and its `yarn.lock` for build review rather than an unpinned checkout.

| Native build input | Exact source |
| --- | --- |
| `xiph/ogg` | [4380566a44b8d5e85ad511c9c17eb04197863ec5](https://github.com/xiph/ogg/tree/4380566a44b8d5e85ad511c9c17eb04197863ec5) |
| `xiph/opus` | [defbc370ec764d3d0dc43c45911e455b5e483b30](https://github.com/xiph/opus/tree/defbc370ec764d3d0dc43c45911e455b5e483b30) |
| `xiph/speexdsp` | [887ac103dbbd0533ed501fc3dd599c876cc0eec7](https://github.com/xiph/speexdsp/tree/887ac103dbbd0533ed501fc3dd599c876cc0eec7) |
| `webmproject/libwebm` | [82ac5fcdc8525820442faa90847b452113fc9394](https://github.com/webmproject/libwebm/tree/82ac5fcdc8525820442faa90847b452113fc9394) |

The top-level `Makefile`, `lib/Makefile`, WebIDL, C/C++ and JS in `src/`,
webpack configs, and `Dockerfile` are in the version commit above. Populate
`lib/ogg`, `lib/opus`, `lib/speexdsp` and `lib/webm` at the listed revisions.
The build recipe uses Node 12.16.2, [Emscripten 1.39.10](https://github.com/emscripten-core/emscripten/tree/943673813fb121f7c27dce0c2454f9c70588be8b),
the locked JS build dependencies, and `make PRODUCTION=1`. This describes the
upstream build, not a reproduced binary. Its link command lists all four native
archives; that alone does not show which objects survived dead-code elimination.
The build does not copy WebM WASM or an FFmpeg executable.

The upstream JS recorder imports `detect-browser` and `event-target-shim` (MIT). The
lock records 4.8.0 and 3.0.2, respectively; browser `process` shim 0.11.10,
webpack 4.43.0 bootstrap and Babel-generated helpers are also relevant to the
UMDs. Supplemental notices cover these components, Emscripten, musl and the
native libraries. Playwright is a test dependency, not an extension asset.

### Redistribution

The native inputs listed above have BSD-family notices. The libwebm patent grant and individual Speex resampler notice are retained alongside them. The upstream link recipe is not a link map. It does not establish every object or generated runtime component present in the published WASM and UMD files. The SHA checks prove byte identity, not complete corresponding source. Do not treat this source import as clearance to redistribute `dist/`, publish a store package or attach a built archive to a release.
