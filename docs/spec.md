# kluen 8: browser synth and audio visual studio

A playful, good-looking synth whose graphs are driven by the real audio signal and are accurate enough to learn from.

## Sources (all can sound together)
- **Keys**: computer keyboard by physical position (A-K white, W E T Y U black, continuing to `;`), Z/X octave, on-screen piano.
- **Sequencer**: 16 steps, 24 rows (C3-B4), chords allowed, BPM, demo pattern included. Uses the same synth voice. No drums.
- **Audio file**: MP3/WAV, own volume, play/pause, seek. Bypasses synth filter and effects. Never leaves the browser.
- **Shared tab** (e.g. YouTube): feeds the graphs only. The tab already plays its own sound, so it is never sent to the speakers.

**Tempo readout**: the audio file and shared tab each show a live bpm (60-200), measured from the sound alone, apart from the synth and volume. First answer after about 6 s. Half or double tempo is possible on some songs.

## Synth
8 voices; two oscillators (sine, square, sawtooth, triangle) with detune, panned left and right; low-pass filter with resonance; one ADSR on loudness; delay; reverb; Width. Width covers delay and reverb too, so Width 0 is true mono. Six presets.

## Graphs (2x2, click to expand)
- **Waveform**: triggered on a rising zero crossing.
- **Envelope**: ADSR curve with one dot per sounding voice, plus measured loudness history.
- **Spectrum**: log frequency 20 Hz-20 kHz, dB, falling peak hold.
- **Vectorscope**: rotated 45 degrees (mono is vertical), trail of about 0.3 s.
- **Full screen** shows all four graphs over the whole display; keys and Space keep working. Esc or the on-screen button leaves.
- **Freeze** stops the picture. Graphs read after the limiter and before master volume.

## Look
Cream hardware body on grey-green, raised keys, orange/blue/green/yellow accents, graphs on a black screen. One viewport on desktop without scrolling. English terms, Thai tooltips.

## Technical
Vite, TypeScript, Web Audio, Canvas 2D. No framework, no backend. Last settings and pattern persist in localStorage. Tab audio needs Chrome or Edge.

## Out of scope for v1
Microphone, MIDI, LFO/FM, drums, spectrogram, export/recording, user presets, dark mode.
