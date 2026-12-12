# Drift

**Three minutes of slowly changing light and stereo sound.**

![Violet folds and fine fractal branches from the middle of Drift](docs/assets/drift-bloom.webp)

[Play Drift](https://drift-session.vercel.app/) · [Open on Quest](https://drift-session.vercel.app/quest/) · [Landing page](https://adventurewave-labs.github.io/drift/)

## What you’ll see and hear

Teal ribbons give way to violet blooms with branching fractals, then settle into layered copper arcs. Pitch bends, soft chimes, and echoes move across the stereo field. The same three-minute session runs on a regular monitor and on a fixed, seated screen in Quest Browser.

| Control | What it does |
| --- | --- |
| **Preview 10s** | Sample the opening and check your volume. |
| **Full screen** | Give the artwork the entire screen. Press **Space** to pause or resume and **Escape** to exit. |
| **Still / Audio only** | Hold the image steady or listen with the artwork hidden. |
| **Loop** | Repeat the three-minute session until you stop or turn Loop off. |
| **Quest controls** | Aim and press the trigger to select. Touch **A / X** pauses or resumes, and **B / Y** stops. |

Drift starts on request. The monitor respects the browser’s reduced-motion preference, and audio is generated locally in the browser.

## Play offline

Download the [v0.1.0 offline player](https://github.com/adventurewave-labs/drift/releases/download/v0.1.0/drift-v0.1.0-offline.zip), unzip it, and open `Drift.html` in desktop Chrome. The archive contains the complete monitor player and its license. The [SHA-256 manifest](https://github.com/adventurewave-labs/drift/releases/download/v0.1.0/SHA256SUMS) lists the checksums for the release files.

Quest requires an HTTPS host. Open the [Quest page](https://drift-session.vercel.app/quest/) in Quest Browser, sit facing forward, and choose **Enter VR**.

## Build from source

Use Node.js to build the web pages. The player has no runtime package dependencies.

```sh
git clone https://github.com/adventurewave-labs/drift.git
cd drift
node build-site.mjs
node --test verify-core.mjs verify-quest-core.mjs
```

Open `dist/index.html` for monitor playback. Deploy `dist/` to an HTTPS static host to try Quest. The project landing page lives in [docs/](docs/).

Run `node verify-browser.mjs "<Chrome executable>" --controls` to test desktop playback, keyboard shortcuts, and fullscreen. Use `--art` for the visual timeline or `--loop` for an unaccelerated repeat. Run `node verify-quest-browser.mjs "<Chrome executable>"` for the Quest emulator checks.

The [shared session](src/drift-core.mjs) defines the timeline and Canvas renderer. The [audio worklet](src/drift-audio.mjs) synthesizes the stereo score. [Design notes](design.md) explain the visual choices.

## License

[MIT](LICENSE) © Adventure Wave Labs.
