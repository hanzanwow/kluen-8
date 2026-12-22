# Laptop overheats while kluen 8 is open

**Summary.** The page kept Chrome's GPU process at 71-90% of a CPU core and its renderer at 35-53%, even with nothing playing. The dot vectorscope drew about 14,000 dots per picture with separate canvas calls, and the graphs redrew on every screen refresh without ever stopping. Dots are now added up in memory and drawn once, pictures are capped at 30 per second, and drawing and audio stop when nothing changes. Fix: the commit that adds this file.

**Symptom.** Machine very hot. On the affected laptop (Ryzen 9 5900HX, two 144 Hz screens) `ps` showed the Chrome GPU process at 89.7% and two renderers at 53.1% and 34.8%.

**Root cause.**
1. `Displays.drawScope()` called `fillRect` once per dot, over 0.3 s of samples: 15,455 canvas calls per picture in total. Every call is serialised to the GPU process.
2. `frame()` in `main.ts` rescheduled itself unconditionally. Idle, paused and frozen pages did the same work as playing ones; in silence all the dots landed on one spot.
3. It followed `requestAnimationFrame`, so a 144 Hz screen meant up to 144 pictures per second.

**Fix.** `drawDots()` sums dots into a `Float32Array` and draws one image. `Displays.refresh()` replaces the endless loop: it runs at 30 pictures per second while something moves and stops 5.5 s after the sound does. `Engine.wake()` suspends the `AudioContext` after 6 s without a source. `TempoMeter` disconnects its worklet when unused.

**How it was found.** CPU per process was read over the DevTools protocol while hiding one graph at a time. Only the vectorscope stood out (GPU process 73%, others 35-37%), and switching it from dots to lines dropped the total from 71% to 44%. Rejected: the loudness worklet, which costs 1.6% of a core.

**Why it slipped through.** Tests checked that pictures were right, never what they cost. Causes 2 and 3 were there from the first version; dots made them visible.

**Validation** (headless Chrome on the same laptop, 60 Hz, 1880x960; 100% = one core):

| | GPU process | Renderer |
|---|---|---|
| Nothing loaded | 71% -> 1% | 46% -> 10% |
| Playing, dots | 71% -> 15% | 49% -> 23% |
| Playing, lines | 44% -> 16% | 37% -> 24% |
| Frozen | 68% -> 2% | 43% -> 13% |

Canvas calls per picture: 15,455 -> 88. Chrome and Firefox suites pass. Not measured on a visible 144 Hz window, and temperature was not measured.

**Follow-up.** Regression check added: `workload` in `scripts/e2e.mjs` limits calls per picture and pictures per second, and requires zero drawing while idle, frozen or paused. Nothing else is needed.
