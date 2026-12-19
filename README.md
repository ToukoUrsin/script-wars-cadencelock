# CadenceLock (Lite) — keystroke rhythm authenticator

**Live:** https://toukoursin.github.io/script-wars-cadencelock/

![Enrol 3 times, unlock with the same rhythm, then the same words typed at an even speed are denied.](docs/demo.gif)

*Enrol 3 times, unlock with the same rhythm, then the same words typed at an even speed are denied. (recorded from the live site.)*

A lock that checks *how* you type a passphrase, not only *what* you type. You type the passphrase 3 times to teach it your rhythm; after that the same words typed with a different rhythm stay locked.

Script Wars 2026, Task 01 (Easy). Pure vanilla HTML, CSS and JavaScript: no frameworks, no libraries, no build step.

| Enrolment | Unlocked | Denied (right text, wrong rhythm) | Phone |
|---|---|---|---|
| ![enrolment](docs/enrol.png) | ![unlocked](docs/unlocked.png) | ![denied](docs/denied.png) | ![phone](docs/mobile.png) |

## How to use
1. Keep the default passphrase `script wars 2026` or type your own (4–40 characters).
2. Type it 3 times at your natural pace, pressing **Enter** after each. The 3 dots fill up; the average rhythm is saved in `localStorage`.
3. Type it again and press **Enter** to unlock. You get **Unlocked** or **Access denied** with a similarity percentage, and the cadence chart shows each gap: grey = your saved rhythm, blue = this attempt, pink = off beat.
4. Move the **Tolerance** slider: the attempt on screen is re-judged at once. Switch **Normalized rhythm / Strict ms**. The last 5 attempts are listed on the right. **Reset profile** (click twice) starts over.

Run locally: open `index.html` through any static server (for example `python3 -m http.server`), because `app.js` is an ES module.

## User stories
- [x] Enrol a custom passphrase across 3 successful repetitions in a row (a typo starts enrolment again, and a sample fixed with Backspace is not used, because the correction pause would become part of your rhythm); the rhythm profile (average of each gap) is saved in `localStorage` (`cadencelock.profile.v1`). If one of the 3 samples is far off the other two (under 45% alike) it is dropped and you type it once more.
- [x] Inter-key latencies come from `performance.now()` taken at `keydown`; `event.repeat` keydowns are cancelled, so a held key adds neither a character nor a timestamp.
- [x] Pasting is blocked in both inputs: in the typing field (used for enrolment and for unlocking) `paste`, `drop`, `cut`, Ctrl/Cmd+V and `beforeinput` paste/drop/autocorrect/undo are cancelled; the passphrase box also refuses paste and drop, and is locked once enrolment starts.
- [x] Backspace and Clear keep the timestamp array exactly as long as the text (see Q1).
- [x] Tolerance slider (5–80%, default 30%) changes how strict verification is, and re-judges the last attempt live.
- [x] Cadence chart: expected vs actual bar for every gap, drawn live while typing and after each attempt; off-beat gaps turn pink. The live bars use the same scoring function as the verdict, and in Normalized mode they show the rescaled gaps that were actually compared.
- [x] Clear Unlocked / Access denied banner (`role="status"`, `aria-live`) with the numeric similarity percentage.
- [x] Responsive (desktop two-column, phone single column, no page-level horizontal scroll at 390 px, also after enrolment when the cadence chart is drawn) and keyboard-accessible: skip link, labelled controls, visible focus rings, radio group for the mode, Enter submits.
- [x] Optional: Normalized Rhythm Mode vs Strict Millisecond Mode toggle.
- [x] Optional: Attempt History of the last 5 unlock attempts with their match scores (persisted).
- [x] `index.html` and `style.css` pass the W3C Nu validator with 0 errors and 0 warnings (checked 19.12.2026; reproduce with `curl -s -H "Content-Type: text/html; charset=utf-8" --data-binary @index.html "https://validator.w3.org/nu/?out=json"`, and the same with `text/css` for `style.css`: both return an empty `messages` list).
- [x] Zero console errors (checked with Playwright: enrol, unlock, deny, paste, held key, slider, reload, phone width).
- [x] This README: algorithm, screenshots, live deploy.

## The similarity algorithm (`scoreAttempt` in [app.js](app.js#L73))
- A profile stores, for each gap between two consecutive characters, the **average** of the 3 enrolment samples (`averageProfile`).
- An attempt gives its own gaps with `getIntervals` ([app.js](app.js#L46)).
- For each gap: `deviation = |actual − expected| / max(expected, 60 ms)` and `gapScore = max(0, 1 − deviation)`. The 60 ms floor keeps very short saved gaps (key rollover, 2–10 ms) from making every attempt fail.
- **Similarity** = average gap score × 100. A gap is **off beat** when `deviation > tolerance`.
- **Unlock** needs both: `similarity ≥ 100 − tolerance` **and** at most 1 in 5 gaps off beat (at least 1 allowed, so short phrases are not all-or-nothing). The second rule stops an even, rhythm-free typing speed from passing on the average: in our test (a saved rhythm with gaps from 95 to 256 ms), typing the phrase at a flat 80 ms or 150 ms per key scored 76% but had 4–5 of 15 gaps off beat, so it was denied, while the same rhythm typed 25% faster scored 99% and unlocked. The exact numbers depend on your own saved rhythm.
- **Normalized mode** first rescales the attempt by the **median** of the per-gap speed ratios (`expected / actual`). Typing everything 20% faster is forgiven, while one long hesitation stays one bad gap instead of dragging every other gap off beat. **Strict mode** compares raw milliseconds.
- It is deterministic: the same inputs always give the same score (`window.CadenceLock.scoreAttempt` can be called from the console).

## README questions

### Q1. 5 letters, Backspace twice, then Shift for a capital letter: how do the timestamps stay in sync with the text?
`stamps[i]` is always the keydown time of the character `typing.value[i]`, and the two arrays always have the same length.
- The **keydown handler** ([app.js](app.js#L108)) only records a time for printable keys: `if (e.key.length === 1 && !mod) { caretToEnd(); pendingKeyTime = performance.now(); }`. `Shift` has `e.key === 'Shift'` (length 5), so pressing and holding it records nothing. The capital letter itself (`e.key === 'A'`) is one printable keydown, so it records exactly one time. Held keys (`e.repeat`) are `preventDefault()`-ed before that line.
- The **input handler** ([app.js](app.js#L145)) then reconciles: it finds the common prefix of the previous value and the new one, truncates `stamps` to that prefix (`if (stamps.length > prefix) stamps.length = prefix;`), and pushes `pendingKeyTime` if exactly one character was added. More than one added character (autofill, IME, dictation) is removed.
- Walk-through: 5 letters → 5 stamps. Backspace → value has 4 characters, prefix 4, `stamps.length = 4`. Backspace → 3 and 3. Shift down → nothing. `A` → keydown sets `pendingKeyTime`, the input event pushes it → 4 characters, 4 stamps. No off-by-one, because the array is cut to the text rather than popped by counting key presses.
- Caret moves (arrows, Home/End, Delete, mouse selection) are blocked or snapped back to the end, so characters can only be added or removed at the end.

### Q2. Saved gap 200 ms, typed in 300 ms: what exact score, and what does the tolerance slider change?
In `scoreAttempt` ([app.js](app.js#L73)), Strict ms mode:
- `deviation = |300 − 200| / 200 = 0.5`, `gapScore = max(0, 1 − 0.5) = 0.5` → that gap scores **50%**. Calling the scorer on just that gap (`window.CadenceLock.scoreAttempt([200], [300], 'strict', 30)` in the console; the UI itself needs a passphrase of 4+ characters) gives similarity 50.
- At the default tolerance 30%, unlock needs `100 − 30 = 70%` → **Access denied**, and the gap is off beat because `0.5 > 0.30`. Checked in the browser: `CadenceLock.scoreAttempt([200],[300],'strict',30)` returns similarity 50, required 70, unlocked false.
- The slider **does not change the score**; it changes the bar the score must clear and which gaps count as off beat. At tolerance 50% the requirement drops to 50%, the gap is no longer off beat (`0.5 ≤ 0.5`), and the same attempt unlocks (checked: `scoreAttempt([200],[300],'strict',50).unlocked === true`). Moving the slider re-judges the attempt on screen (`rescoreLast`, [app.js](app.js#L331)).
- In Normalized mode the attempt is first scaled by the median of `expected / actual` over all gaps. For a one-gap phrase that ratio is 200/300, the gap becomes 200 ms and scores 100%. In a longer phrase typed at the saved pace, the median ratio stays about 1, so the one slow gap still scores 50% and the other gaps are not affected.

## Files
- `index.html` — semantic structure (`<main>`, `<section>`, `<form>`, `<output>`).
- `style.css` — custom properties for match / mismatch states, transitions on the cadence bars.
- `app.js` — input hygiene, enrolment, scoring, rendering, persistence.

## Tests
`tests/e2e.py` drives the app in headless Chromium and prints a JSON report (every user story above plus the console log). Development only, the page never loads it: `pip install playwright && playwright install chromium`, then `python3 tests/e2e.py . /tmp/out` (or add the live URL as a third argument).

## Limits
- The profile lives in this browser only (`localStorage`); it is a typing-rhythm demo, not real security.
- 3 samples make a small profile; a very nervous first enrolment makes later unlocks harder (Reset profile and enrol again).

Built by Touko Ursin with AI agents (Claude).
