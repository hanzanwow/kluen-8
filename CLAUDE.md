# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

kluen 8 is a browser audio analyzer: loudness, spectrum, spectrogram, vectorscope, waveform and tempo for an audio file or a shared tab. `docs/spec.md` is the source of truth for behaviour; update it when behaviour changes. The earlier synth version is tagged `synth-v1`.

## Commands

```sh
npm run dev                                   # http://localhost:5173
npm run build                                 # type check, then production build
npm test                                      # unit tests (maths in src/core)
npx vitest run tests/tempo.test.ts -t "name"  # one unit test
node scripts/e2e.mjs chrome                   # browser checks: chromium | chrome | firefox
node scripts/e2e.mjs chrome <folder>          # the same, and saves screenshots there
node scripts/e2e.mjs chromium --built         # measurement checks on the production build (build first)
```

There is no linter. The browser checks start their own server, so a running `npm run dev` can stay up. They have no filter for a single section; comment out calls in the `try` block at the bottom of `scripts/e2e.mjs`.

## Architecture

- `src/core`: pure maths without browser APIs, covered by `tests/`.
- `src/audio`: the Web Audio graph. `engine.ts` owns the one live `AudioContext`; its header comment draws the routing.
- `src/ui`: canvas drawing and the tempo display.
- `src/main.ts`: wires the page together and decides which source is measured. A playing file wins over a shared tab.

**Measurement path.** Sources pass through gates into one forced-stereo `measure` node, before the volume control. From there:
- Two `AnalyserNode`s feed the spectrum and spectrogram only.
- `loudness-worklet.js` posts two kinds of message: a summary every 100 ms (K-weighted power, peak, stereo products), which `core/loudness.ts` turns into LUFS, true peak and correlation; and raw left/right pairs every 256 samples for the waveform and vectorscope.

**Tempo has two paths** sharing `beat-worklet.js` and `core/tempo.ts`: `song-tempo.ts` reads a whole file through an `OfflineAudioContext`, and `tempo-meter.ts` listens live to tabs and to files over 15 minutes.

**Drawing.** `Displays` in `src/ui/displays.ts` has no permanent animation loop. `refresh()` asks for a picture, and drawing continues only while something moves. Any change made outside that loop (a setting, a resize, a pointer move) must call `refresh()` or it will not appear.

## Constraints that are easy to break

- **Idle must cost nothing.** Drawing stops when nothing moves, and `Engine.wake()` suspends the audio context when nothing plays. Vectorscope dots are summed into one image, never drawn one by one. Breaking these once overheated a laptop (`docs/postmortems/2026-12-22-overheating.md`, written when the limit was 30 pictures a second; `FRAME` is now 144). The `workload` section guards this.
- **Left and right must come from the same worklet message.** Reading two `AnalyserNode`s in turn lets them drift apart, and mono flickers as stereo.
- **Never connect tab audio to the speakers.** The tab already plays itself.
- **Worklets are plain `.js`** imported with `?url&no-inline`. They load as separate files and cannot import from `src/core`; pass values through `processorOptions`.
- **The audio context may only start from a click or key press.** Worklets also need https or localhost.

## Browser checks

- Test sounds are generated in the script with known correct readings. Checks reach the app through `window.studio`, which exists only in dev builds.
- Most sections run in parallel. `fullscreen`, `afterglow`, `workload` and `tab` run alone because they are unreliable on a busy machine; keep new timing checks there.
- Headless browsers refresh at 60 Hz, so they cannot show the 144 limit being reached. That needs a visible window on a fast screen.
- Tab capture is checked in Chrome and Chromium only.
- Test sounds must never reach the speakers: every browser launch uses `silent` (`scripts/e2e.mjs`).

## Conventions

Interface labels are in English; tooltips (`data-tip` attributes) and messages are in Thai.
