# Drift design notes

December 11, 2026

The console combines matte blue-black equipment with a slow study in folded light. The artwork is the focal point. Playback and time live below it. Visual and audio controls sit together to the right and stack below on small screens.

- Godly's [Apps and Websites gallery](https://godly.design/) informed the art-first composition with a short setup path. Drift keeps controls visible inside the same screen.
- The [OB–4](https://teenage.engineering/products/ob-4) uses a few tactile controls and makes its audio role apparent. Drift applies that restraint to the volume, mute, and transport grouping.
- [Ableton Push](https://www.ableton.com/en/push/) separates the instrument's real-time display from the input positions. Drift puts the timer at the scene's edge and keeps controls stationary.
- [Magic UI's background catalog](https://magicui.design/docs/components/noise-texture) surfaced the idea of texture without extra content. Drift draws a seeded, stationary grain and star field without importing the demonstrated effects.

Palette: chassis `#0c1020`, controls `#141a2e`, scene `#10182d`, text `#eeedf9`, secondary `#aab4ca`, control accent `#c8c6ff`. Use the system sans for controls, Georgia for the display title, and tabular timer numbers. The art uses restrained teal, slate blue and lavender, rim lighting, and a stationary point of view. No autonomous UI motion. The canvas begins moving only after a deliberate start, and Still respects reduced-motion preferences.

The Three.js Skills workflow from Antigravity Awesome Skills informs the fixed camera, layered field, directional lighting and pixel budget. This prototype draws those layers in Canvas 2D so its renderer runs in the offline HTML and can be reused on a world-locked Quest panel as a canvas texture.
