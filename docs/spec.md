# kluen 8: browser audio analyzer

Shows what a song really looks like: how loud, which frequencies, how wide. Good-looking, and accurate enough to trust the numbers. (The earlier synth version is tagged `synth-v1`.)

## Sources (one is measured at a time)
- **Audio file**: MP3/WAV, play/pause (Space), seek, volume. Never leaves the browser.
- **Shared tab** (e.g. YouTube): Chrome or Edge only. Graphs only; the tab already plays its own sound, so it is never sent to the speakers.
- A playing file wins over a shared tab. Pausing the file returns to the tab. Changing source restarts loudness.
- **Space** plays and pauses the file in the audio file view, also in full screen. In the share tab view it only pauses a file that is still playing and never starts one, also in full screen.
- Measuring happens before the volume control.
- **Tempo**: a file is read whole as soon as it is chosen and shows one steady bpm, the value most sections agree on. A shared tab, or a file over 15 minutes, is measured live and answers after about 6 s. Half or double tempo is possible on some songs. Shown on a seven-segment display.

## Graphs (click to expand)
- **Loudness**: integrated, short-term (3 s) and momentary (0.4 s) LUFS per ITU-R BS.1770 / EBU Tech 3341; highest true peak (4x interpolated, red above -1 dBTP); L/R peak bars; a line at -14 LUFS. Restarts on a new file, a new share, replay from the end, or the reset button. Pausing keeps it.
- **Spectrum**: log frequency 20 Hz-20 kHz, 0 dB = full-scale sine, both channels averaged as power, falling peak hold, selectable FFT size, pointer readout of the live and average levels. The blue **average** is each frequency's mean power over roughly the last 15 s (older sound fades out), right from the first picture; the thin line labelled `avg` is the mean height of that curve in dB. It restarts with loudness and when the FFT size changes, holds while paused, and misses sound played while frozen or while the page is hidden.
- **Spectrogram**: last 12 s, 1536 columns wide, newest at the top, same frequency axis and cursor as the spectrum. Stops while paused.
- **Vectorscope** with **phase correlation** (-1 to +1) below it. Dots (default) follow a smooth curve between samples, fade over 0.1 s and lighten where the sound stays longest. Where the sound has left, a grey trace fades to nothing over 4 s; it holds while frozen and follows size and gain. The line is only the newest 20 ms. **Color** draws low (below 250 Hz, red), middle (green) and high (above 4 kHz, blue) as separate dots without a trace, at their true level, so quiet treble stays near the centre; crossing colours add up like light. The scale never follows the level: at gain 1x full scale touches the frame, and 2x-8x magnify quiet sound. Dots are sharp up to 960 screen pixels per side and stretched beyond that.
- **Waveform**: 20 ms, triggered on a rising zero crossing, magnified up to 5x when quiet.
- **Freeze** holds picture and numbers while measuring continues. **Full screen** shows all graphs.

## Look
Cream hardware body on grey-green, raised keys, orange accent, large black screen. One viewport on desktop without scrolling. English terms, Thai tooltips.

## Technical
Vite, TypeScript, Web Audio (AudioWorklet for loudness and tempo), Canvas 2D. No framework, no backend.

`npm test` checks the maths and `npm run test:e2e` checks the app in a browser.

Graphs draw at most 144 times a second (`FRAME` in `src/ui/displays.ts`) and stop, along with audio processing, when nothing changes.
