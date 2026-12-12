# Drift for monitors and Quest

Open the deployed site in desktop Chrome, or run `node build.mjs` and open the generated `Drift.html` to play offline. Choose **Preview 10s** to hear a short sample, or **Start Drift** for the three-minute session. Check **Loop** to repeat the full session until you stop or turn Loop off. Use **Still** for a stationary scene or **Audio only** to take the artwork off the screen. **Full screen** displays only the artwork. Press **Space** to pause or resume and **Escape** to return to the controls.

## Try the Quest build

Open `/quest/` on the deployed HTTPS site in Quest Browser. It is a self-contained page with no production CDN or package dependency. Sit facing forward before choosing **Enter VR**, then aim at **Start Drift** and press the trigger. Entering VR is silent until Start is selected. The virtual screen is fixed in place about two meters from the initial seated position.

| Control | Action |
| --- | --- |
| Panel **Pause / Resume** or Touch **A / X** | Pause or resume the current run. Resume keeps elapsed time. |
| Panel **Stop** or Touch **B / Y** | Silence audio, reset the three-minute session, and stay in VR. |
| Panel **Still / Motion** | Freeze or resume the artwork independently of the soundtrack. |
| Panel **Mute / Unmute** | Toggle the soundtrack without stopping the timer. |
| Panel **Loop off / Loop on** | Toggle the automatic three-minute repeat. |
| Panel **Exit VR** | Stop and return to the launcher. The headset's system controls provide an independent exit. |

If Quest Browser reports that the session is obscured or tracking is lost, Drift pauses and waits for a deliberate Resume. If the headset ends the immersive session, the next entry starts from a silent setup. The browser requires a secure context for immersive WebXR. [Meta Quest Browser documentation](https://developers.meta.com/vr/documentation/web/webxr-overview/)

## Shared session

- `src/drift-core.mjs` exports the versioned `DRIFT` score, a deterministic phrase sampler, an injectable-clock transport, and `DriftScene`. The scene takes elapsed session time, visual strength and a canvas. It has no desktop UI assumptions.
- `src/drift-audio.mjs` takes the same phrase data into a stereo Web Audio worklet. Its foreground heartbeat expires independently of the browser UI, and its absolute duration bounds each run.
- `src/drift-player.mjs` is the monitor adapter. The Quest adapter in `src/quest-*.mjs` renders the same canvas as a texture for both eyes and reuses the audio engine and transport. The immersive frame loop owns the audio heartbeat.

The art and audio are generated from the source here. [Design notes](design.md)

## Build and verify

Run `node build.mjs` from this directory to regenerate the standalone player. Run `node --test verify-core.mjs` to verify the session boundaries, pause position, and audio timeout. The browser checks use a separately launched Chrome test profile. Run `node verify-browser.mjs "<Chrome executable>" --controls` for desktop, keyboard and fullscreen checks, or replace `--controls` with `--full-only` for one real three-minute run or `--loop` to verify a repeat. These commands require Node and Chrome.

Run `node build-quest.mjs` to regenerate the Quest page. Run `node --test verify-quest-core.mjs` for spatial hit targets, shortcut edges and playback interruption. Run `node verify-quest-browser.mjs "<Chrome executable>"` for the Quest 3 emulator. Add `--full` to verify a real three-minute playback. The browser test loads a pinned IWER bundle in its own temporary loopback server. On the actual headset, verify text and seating comfort, controller Pause/Stop, headset removal and return, system-menu interruption, and sound on a complete three-minute run.

## Deploy

`node build-site.mjs` builds the static site under `dist/`, with the monitor at `/` and the headset launcher at `/quest/`. For a manual Vercel release, build from the reviewed Git commit with `node build-site.mjs --vercel` and deploy the prebuilt output from the linked Vercel project. The static release contains the two generated HTML pages.
