# Space starts the hidden audio file

**Summary.** With an audio file loaded and the **share tab** view open, pressing Space started the file, though its play button was hidden. If a tab was being shared, the graphs switched to the file and the loudness numbers restarted. The page-wide Space handler never checked which view was open. It now ignores Space in the share tab view unless a file is playing, in which case it pauses it. Issue #1. Fix: the commit that adds this file.

**Symptom.** On `66ff52f`, in Chrome: load a file, leave it paused, click **share tab**, press Space. `player.paused` becomes `false`. This happens with or without a shared tab. If the file was already playing, Space paused it.

**Root cause.** The `keydown` listener in `src/main.ts` is attached to the window and called `togglePlay()` for any Space press outside a button, select or file input. `togglePlay()` has one guard, `$('file-play').disabled`, which means "no playable file". `openTab()` switches views by setting `hidden` on `#view-file` and `#view-share`, and never changes `disabled`. A loaded file therefore stayed playable from the keyboard while its view was hidden.

**Why it produced the symptom.** After a mouse click on **share tab**, the page's `click` listener blurs the button, so the next Space goes to the page and passes the `closest('button, ...')` filter. `player.play()` then fires `onplay`, which calls `chooseSource()`. A playing file wins over a shared tab, so `measured` changes from `tab` to `file` and `restartMeasuring()` clears the loudness. Opening the view with the arrow keys hid the bug, because the focused tab button caught Space.

**Fix.** The handler returns before `togglePlay()` when `$('view-file').hidden && player.paused`. This adds the missing view check where the key is handled, leaving the play button's own path unchanged. Pausing still works because switching views does not stop a playing file, and ignoring Space completely would leave no way to stop it from that view. The rule also applies in full screen opened from the share tab view. `docs/spec.md` and `README.md` now describe it.

**How it was found.** Issue #1 already named the handler. New browser checks reproduced the bug before any change to the app: four failed, two of them because the wrong start had flipped the play state. Two other explanations were rejected by reading the code: a focused play button (the filter returns early for buttons) and view switching starting playback (`openTab()` never touches the player). Adding only the guard turned all four checks green.

**Why it slipped through.** Test gap. The page-wide Space handler dates from the synth version (`f79605c`), where it toggled the sequencer. `41f266c` turned the app into an analyzer and pointed Space at the audio file, without a view check. The browser checks pressed Space only in the audio file view and in full screen opened from it. The spec did not say what Space does in the share tab view.

**Validation.** In Chrome on Windows the full browser suite passes (102 checks), including the four that failed. All 55 unit tests and the production build pass. Not validated in Firefox: Playwright's Firefox was not installed on the machine used. Space in full screen opened from the share tab view has no check.

**Follow-up.** Regression checks added in `scripts/e2e.mjs`: the `Space in each view` section and one in `tab`; `fullscreen` now also checks that Space resumes playback. Still open: run `node scripts/e2e.mjs firefox`.
