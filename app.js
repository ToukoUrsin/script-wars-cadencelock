// CadenceLock — keystroke rhythm authenticator (vanilla JS, no libraries)
// Timing: performance.now() at keydown. Storage: localStorage. Scoring: see scoreAttempt().

const KEYS = { profile: 'cadencelock.profile.v1', settings: 'cadencelock.settings.v1', history: 'cadencelock.history.v1' };
const SAMPLES_NEEDED = 3;
const MIN_PHRASE = 4;

const $ = (id) => document.getElementById(id);
const el = {
  phrase: $('phrase'), phraseLock: $('phraseLock'), phraseForm: $('phraseForm'),
  typing: $('typing'), typingForm: $('typingForm'), targetEcho: $('targetEcho'), ghost: $('ghost'),
  note: $('fieldNote'), clearBtn: $('clearBtn'), submitBtn: $('submitBtn'),
  bars: $('bars'), barsEmpty: $('barsEmpty'), dots: $('dots'),
  eyebrow: $('stageEyebrow'), title: $('stageTitle'), hint: $('stageHint'), modePill: $('modePill'),
  result: $('result'), resultIcon: $('resultIcon'), resultTitle: $('resultTitle'), resultSub: $('resultSub'), resultScore: $('resultScore'),
  tol: $('tolerance'), tolOut: $('tolOut'), needOut: $('needOut'), modeNote: $('modeNote'),
  history: $('history'), histEmpty: $('histEmpty'), profileInfo: $('profileInfo'), resetBtn: $('resetBtn'),
};

// ---------- storage (never throws: private mode / quota just disables persistence) ----------
function load(key, fallback) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable: keep working in memory */ }
}
function isValidProfile(p) {
  return p && typeof p.phrase === 'string' && Array.isArray(p.mean) && p.mean.length === p.phrase.length - 1 && p.mean.every((n) => Number.isFinite(n) && n >= 0);
}

// ---------- state ----------
let profile = load(KEYS.profile, null);
if (!isValidProfile(profile)) profile = null;
const settings = Object.assign({ tolerance: 30, mode: 'normalized' }, load(KEYS.settings, {}));
let history = load(KEYS.history, []);
if (!Array.isArray(history)) history = [];

let enrolSamples = [];      // arrays of intervals collected during enrolment
let stamps = [];            // stamps[i] = performance.now() of the keydown that produced typing.value[i]
let prevValue = '';         // value at the last 'input' event, used to resync stamps
let pendingKeyTime = null;  // time of the last printable keydown, consumed by the next 'input' event
let corrected = false;      // this attempt used Backspace (its rhythm then contains the correction pause)
let lastResult = null;      // last scored attempt, kept on screen until typing starts again

// ---------- pure helpers (also used in README answers) ----------
function getIntervals(timestamps) {
  const deltas = [];
  for (let i = 1; i < timestamps.length; i++) deltas.push(timestamps[i] - timestamps[i - 1]);
  return deltas;
}

function averageProfile(samples) {
  const n = samples[0].length;
  const mean = new Array(n).fill(0);
  for (const s of samples) for (let i = 0; i < n; i++) mean[i] += s[i] / samples.length;
  return mean;
}

// Score one attempt against the saved rhythm.
// Each gap: deviation = |actual - expected| / max(expected, 60 ms), gap score = max(0, 1 - deviation).
// Similarity = average gap score x 100. A gap is "off beat" when its deviation > tolerance.
// Unlock needs BOTH: similarity >= 100 - tolerance, and at most 20% of the gaps off beat
// (so typing at an even, rhythm-free speed cannot sneak through on the average).
// Normalized mode first rescales the attempt by the median per-gap speed ratio.
function median(values) {
  const s = values.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const MAX_OFF_BEAT_SHARE = 0.2;   // at most 1 in 5 gaps may be off beat
const MIN_GAP_MS = 60;   // deviation is measured against at least 60 ms, so key-rollover gaps of 2-10 ms are not hypersensitive

function scoreAttempt(expected, actual, mode, tolerancePct) {
  let adjusted = actual.slice();
  if (mode === 'normalized') {
    // Rescale by the MEDIAN per-gap speed ratio: typing everything 20% faster is forgiven,
    // but one long hesitation does not drag every other gap off beat.
    const ratios = expected.map((e, i) => (actual[i] > 0 ? Math.max(e, MIN_GAP_MS) / Math.max(actual[i], MIN_GAP_MS) : 1));
    const scale = ratios.length ? median(ratios) : 1;
    adjusted = actual.map((a) => a * scale);
  }
  const tol = tolerancePct / 100;
  const gaps = expected.map((e, i) => {
    const exp = Math.max(e, MIN_GAP_MS);
    const deviation = Math.abs(adjusted[i] - exp) / exp;
    const score = Math.max(0, 1 - deviation);
    return { expected: e, actual: actual[i], adjusted: adjusted[i], deviation, score, onBeat: deviation <= tol };
  });
  const similarity = gaps.length ? (gaps.reduce((a, g) => a + g.score, 0) / gaps.length) * 100 : 0;
  const required = 100 - tolerancePct;
  const offBeat = gaps.filter((g) => !g.onBeat).length;
  const maxOffBeat = gaps.length ? Math.max(1, Math.floor(gaps.length * MAX_OFF_BEAT_SHARE)) : 0;   // short phrases still allow 1
  return { similarity, required, offBeat, maxOffBeat, unlocked: similarity >= required && offBeat <= maxOffBeat, gaps };
}

// ---------- input hygiene ----------
function caretToEnd() {
  const n = el.typing.value.length;
  if (el.typing.selectionStart !== n || el.typing.selectionEnd !== n) el.typing.setSelectionRange(n, n);
}

function setNote(text, tone) {
  el.note.textContent = text;
  el.note.dataset.tone = tone || '';
}
const DEFAULT_NOTE = 'Pasting is blocked. Held keys are ignored. Backspace is fine.';

el.typing.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if (e.repeat) {                                 // held-down key: no extra characters, no extra timestamps, no re-submit
    e.preventDefault();
    setNote('Held key ignored: press each key once.', 'warn');
    return;
  }
  const mod = (e.ctrlKey || e.metaKey) && !e.getModifierState('AltGraph');   // AltGr characters are normal typing
  if (mod && ['v', 'V', 'z', 'Z', 'y', 'Y', 'x', 'X'].includes(e.key)) {   // paste / undo / redo / cut shortcuts
    e.preventDefault();
    setNote(e.key.toLowerCase() === 'v' ? 'Pasting is blocked: type it.' : 'Use Backspace to correct.', 'warn');
    return;
  }
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Delete', 'PageUp', 'PageDown'].includes(e.key)) {
    e.preventDefault();                           // typing only happens at the end, so stamps stay aligned
    return;
  }
  if (e.key.length === 1 && !mod) {               // printable character (Shift, Alt, Caps are not)
    caretToEnd();
    pendingKeyTime = performance.now();
    if (lastResult || el.modePill.dataset.kind === 'open') { lastResult = null; hideResult(); if (profile) setPill('locked'); }
  }
});

el.typing.addEventListener('beforeinput', (e) => {
  if (/^insertFrom(Paste|Drop|Yank)|insertReplacementText|historyUndo|historyRedo/.test(e.inputType)) {
    e.preventDefault();
    setNote('Only typed keys count: paste, drop, autocorrect and undo are blocked.', 'warn');
  }
});
['paste', 'drop', 'cut'].forEach((type) => el.typing.addEventListener(type, (e) => {
  e.preventDefault();
  setNote(type === 'cut' ? 'Use Backspace to correct.' : 'Pasting is blocked: type it.', 'warn');
}));
['pointerup', 'select', 'focus'].forEach((type) => el.typing.addEventListener(type, () => requestAnimationFrame(caretToEnd)));

// Keep stamps[] exactly as long as the text, whatever edit happened.
el.typing.addEventListener('input', () => {
  const value = el.typing.value;
  let prefix = 0;
  const max = Math.min(prevValue.length, value.length);
  while (prefix < max && prevValue[prefix] === value[prefix]) prefix++;
  if (stamps.length > prefix) { stamps.length = prefix; corrected = true; }   // Backspace / deleted selection: pop the removed stamps
  const added = value.length - prefix;
  if (added === 1) {
    stamps.push(pendingKeyTime !== null ? pendingKeyTime : performance.now());
  } else if (added > 1) {                                        // bulk insert (autofill, IME, dictation): not a keystroke rhythm
    el.typing.value = value.slice(0, prefix);
    setNote('Only single keystrokes count. That insert was removed.', 'warn');
  }
  pendingKeyTime = null;
  prevValue = el.typing.value;
  if (stamps.length !== prevValue.length) { stamps = []; el.typing.value = ''; prevValue = ''; }  // safety net, should never happen
  if (el.note.dataset.tone === 'warn' && added === 1) setNote(DEFAULT_NOTE);
  renderLive();
});

function clearTyping() {
  corrected = false;
  el.typing.value = '';
  prevValue = '';
  stamps = [];
  pendingKeyTime = null;
}

function setPill(kind) {
  el.modePill.textContent = kind === 'open' ? 'Unlocked' : 'Locked';
  el.modePill.dataset.kind = kind;
}
el.clearBtn.addEventListener('click', () => {
  clearTyping();
  lastResult = null;
  hideResult();
  if (profile) setPill('locked');
  setNote(DEFAULT_NOTE);
  renderLive();
  el.typing.focus();
});

// ---------- phrase ----------
function currentPhrase() { return profile ? profile.phrase : el.phrase.value; }

['paste', 'drop'].forEach((type) => el.phrase.addEventListener(type, (e) => {
  e.preventDefault();
  setNote('Type the passphrase, do not paste it.', 'warn');
}));
el.phrase.addEventListener('beforeinput', (e) => {
  if (/^insertFrom(Paste|Drop|Yank)/.test(e.inputType)) e.preventDefault();
});
el.phrase.addEventListener('input', () => {
  enrolSamples = [];
  clearTyping();
  lastResult = null;
  hideResult();
  renderAll();
});
el.phraseForm.addEventListener('submit', (e) => { e.preventDefault(); el.typing.focus(); });

// ---------- submit ----------
el.typingForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const phrase = currentPhrase();
  const value = el.typing.value;
  if (!profile && phrase.trim().length < MIN_PHRASE) {
    setNote('Pick a passphrase of at least ' + MIN_PHRASE + ' characters (not only spaces).', 'bad');
    el.phrase.focus();
    return;
  }
  if (!value) { setNote('Type the passphrase first.', 'warn'); return; }
  if (value !== phrase) {
    flash('bad');
    if (profile) {
      addHistory({ ok: false, score: 0, mode: settings.mode, wrongText: true });
      showResult({ kind: 'denied', title: 'Access denied', sub: 'Those are not the right characters.', score: 0 });
      clearTyping();
      renderLive();
      setNote(DEFAULT_NOTE);
      return;
    } else {
      const had = enrolSamples.length;
      enrolSamples = [];             // the 3 samples must be 3 consecutive correct entries
      lastResult = null;
      clearTyping();
      renderAll();
      setNote(had ? 'Typo: the 3 samples must be in a row, so enrolment starts again (0 of 3).' : 'That did not match the passphrase. Try again.', 'bad');
      return;
    }
    clearTyping();
    renderLive();
    return;
  }
  const intervals = getIntervals(stamps);
  const wasCorrected = corrected;
  clearTyping();
  if (!profile && wasCorrected) {
    // a corrected sample would save the pause spent fixing the typo as part of your rhythm
    setNote('That sample had a correction, so it was not used: type it once more without Backspace.', 'warn');
    flash('bad');
    renderLive();
    return;
  }
  if (!profile) enrol(intervals, phrase); else verify(intervals);
});

function enrol(intervals, phrase) {
  enrolSamples.push(intervals);
  if (enrolSamples.length === SAMPLES_NEEDED) {
    // consistency check: each sample must look like the average of the other two
    const worst = enrolSamples.map((s, k) => {
      const others = averageProfile(enrolSamples.filter((_, j) => j !== k));
      return { k, sim: scoreAttempt(others, s, 'strict', 50).similarity };
    }).sort((a, b) => a.sim - b.sim)[0];
    if (worst.sim < 45) {
      enrolSamples.splice(worst.k, 1);
      setNote('Sample ' + (worst.k + 1) + ' was much slower or faster than the others (' + Math.round(worst.sim) + '% alike), so it was dropped. Type it once more.', 'warn');
      flash('bad');
      renderAll();
      return;
    }
  }
  if (enrolSamples.length < SAMPLES_NEEDED) {
    setNote('Sample ' + enrolSamples.length + ' of ' + SAMPLES_NEEDED + ' saved. Again, same pace.', 'good');
    lastResult = { gaps: intervals.map((a, i) => ({ expected: averageProfile(enrolSamples)[i], actual: a, onBeat: true })) };
    flash('good');
    renderAll();
    return;
  }
  profile = { phrase, mean: averageProfile(enrolSamples), samples: enrolSamples, createdAt: Date.now() };
  save(KEYS.profile, profile);
  enrolSamples = [];
  lastResult = null;
  flash('good');
  showResult({ kind: 'saved', title: 'Rhythm saved', sub: 'Now type it again to unlock.', score: null });
  setNote(DEFAULT_NOTE);
  renderAll();
}

function verify(intervals) {
  const r = scoreAttempt(profile.mean, intervals, settings.mode, settings.tolerance);
  lastResult = r;
  const pct = Math.round(r.similarity);
  const off = r.gaps.filter((g) => !g.onBeat).length;
  addHistory({ ok: r.unlocked, score: pct, mode: settings.mode });
  flash(r.unlocked ? 'good' : 'bad');
  setPill(r.unlocked ? 'open' : 'locked');
  showResult(r.unlocked
    ? { kind: 'unlocked', title: 'Unlocked', sub: 'Rhythm matches. ' + (off ? off + ' gap' + (off > 1 ? 's' : '') + ' off beat, still within tolerance.' : 'Every gap on beat.'), score: pct }
    : { kind: 'denied', title: 'Access denied', sub: denyReason(r), score: pct });
  setNote(DEFAULT_NOTE);
  renderLive();
}

function denyReason(r) {
  const low = r.similarity < r.required;
  const many = r.offBeat > r.maxOffBeat;
  return 'Right text, wrong rhythm: ' + (low ? Math.round(r.similarity) + '% < ' + r.required + '% needed' : '') + (low && many ? ', and ' : '') +
    (many ? r.offBeat + ' of ' + r.gaps.length + ' gaps off beat (max ' + r.maxOffBeat + ')' : '') + '.';
}

// ---------- history ----------
function addHistory(entry) {
  history.unshift(Object.assign({ t: Date.now() }, entry));
  history = history.slice(0, 5);
  save(KEYS.history, history);
  renderHistory();
}

// ---------- settings ----------
el.tol.value = String(settings.tolerance);
document.querySelectorAll('input[name="mode"]').forEach((r) => {
  r.checked = r.value === settings.mode;
  r.addEventListener('change', () => {
    if (!r.checked) return;
    settings.mode = r.value;
    save(KEYS.settings, settings);
    rescoreLast();
    renderSettings();
  });
});
el.tol.addEventListener('input', () => {
  settings.tolerance = Number(el.tol.value);
  save(KEYS.settings, settings);
  rescoreLast();
  renderSettings();
});

// Moving the slider re-judges the attempt on screen, so the effect is visible at once.
function rescoreLast() {
  if (!profile || !lastResult || !lastResult.gaps || lastResult.similarity === undefined) return;
  const actual = lastResult.gaps.map((g) => g.actual);
  const r = scoreAttempt(profile.mean, actual, settings.mode, settings.tolerance);
  lastResult = r;
  const pct = Math.round(r.similarity);
  const off = r.gaps.filter((g) => !g.onBeat).length;
  setPill(r.unlocked ? 'open' : 'locked');
  showResult(r.unlocked
    ? { kind: 'unlocked', title: 'Would unlock', sub: 'Same attempt, new setting: ' + off + ' gap' + (off === 1 ? '' : 's') + ' off beat.', score: pct }
    : { kind: 'denied', title: 'Would be denied', sub: 'Same attempt, new setting. ' + denyReason(r), score: pct });
  renderLive();
}

// ---------- reset ----------
let resetArmed = 0;
el.resetBtn.addEventListener('click', () => {
  if (!profile && !enrolSamples.length) return;
  if (Date.now() - resetArmed > 3000) {
    resetArmed = Date.now();
    el.resetBtn.textContent = 'Click again to delete';
    el.resetBtn.classList.add('danger');
    setTimeout(() => { if (Date.now() - resetArmed >= 3000) { el.resetBtn.textContent = 'Reset profile'; el.resetBtn.classList.remove('danger'); } }, 3100);
    return;
  }
  resetArmed = 0;
  profile = null;
  enrolSamples = [];
  history = [];
  lastResult = null;
  try { localStorage.removeItem(KEYS.profile); localStorage.removeItem(KEYS.history); } catch { /* ignore */ }
  el.resetBtn.textContent = 'Reset profile';
  el.resetBtn.classList.remove('danger');
  clearTyping();
  hideResult();
  setNote(DEFAULT_NOTE);
  renderAll();
  el.phrase.focus();
});

// ---------- rendering ----------
function showResult({ kind, title, sub, score }) {
  const wasHidden = el.result.hidden;
  el.result.hidden = false;
  if (wasHidden) requestAnimationFrame(() => { const r = el.result.getBoundingClientRect(); if (r.bottom > window.innerHeight) el.result.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
  el.result.dataset.kind = kind;
  el.resultIcon.textContent = kind === 'unlocked' ? '✓' : kind === 'saved' ? '●' : '✕';
  el.resultTitle.textContent = title;
  el.resultSub.textContent = sub;
  el.resultScore.parentElement.hidden = score === null;
  if (score !== null) el.resultScore.textContent = String(score);
}
function hideResult() { el.result.hidden = true; }

function flash(kind) {
  const f = el.typing.parentElement;
  f.classList.remove('flash-good', 'flash-bad');
  void f.offsetWidth;
  f.classList.add(kind === 'good' ? 'flash-good' : 'flash-bad');
}

function showChar(c) { return c === ' ' ? '␣' : c; }

function renderGhost() {
  const phrase = currentPhrase();
  const typed = el.typing.value;
  el.ghost.textContent = '';
  let wrong = false;
  for (let i = 0; i < phrase.length; i++) {
    const span = document.createElement('span');
    span.textContent = phrase[i];
    if (i < typed.length) {
      if (typed[i] !== phrase[i]) wrong = true;
      span.className = 'typed';
    }
    el.ghost.appendChild(span);
  }
  if (typed.length > phrase.length) wrong = true;
  el.typing.parentElement.classList.toggle('wrong', wrong);
  if (wrong) setNote('Not the passphrase: Backspace to fix.', 'bad');
  else if (el.note.dataset.tone === 'bad' && typed.length) setNote(DEFAULT_NOTE);
}

function expectedGaps() {
  if (profile) return profile.mean;
  if (enrolSamples.length) return averageProfile(enrolSamples);
  return null;
}

function renderLive() {
  renderGhost();
  const phrase = currentPhrase();
  const exp = expectedGaps();
  let gaps;
  if (lastResult && lastResult.gaps && !el.typing.value) {
    // after an attempt, Normalized mode plots the rescaled gaps (what was actually compared)
    gaps = lastResult.gaps.map((g) => ({ expected: g.expected, actual: settings.mode === 'normalized' && g.adjusted !== undefined ? g.adjusted : g.actual, onBeat: g.onBeat }));
  } else {
    // Live bars use the same scorer as the verdict (same mode, same 60 ms floor), on the gaps typed so far.
    const live = getIntervals(stamps);
    const n = Math.max(phrase.length - 1, 0);
    let okCount = 0;
    while (okCount < live.length && el.typing.value[okCount + 1] === phrase[okCount + 1] && el.typing.value[okCount] === phrase[okCount]) okCount++;
    const scored = exp && okCount ? scoreAttempt(exp.slice(0, okCount), live.slice(0, okCount), settings.mode, settings.tolerance).gaps : [];
    gaps = [];
    for (let i = 0; i < n; i++) {
      const e = exp ? exp[i] : null;
      const s = scored[i];
      const a = i < okCount ? (s && settings.mode === 'normalized' ? s.adjusted : live[i]) : null;
      gaps.push({ expected: e, actual: a, onBeat: !s || s.onBeat });
    }
  }
  drawBars(gaps, phrase);
}

function drawBars(gaps, phrase) {
  el.bars.textContent = '';
  const hasData = gaps.some((g) => g.expected !== null || g.actual !== null);
  el.barsEmpty.hidden = hasData;
  el.bars.hidden = !hasData;
  if (!hasData) return;
  const vals = [];
  gaps.forEach((g) => { if (g.expected !== null) vals.push(g.expected); if (g.actual !== null) vals.push(g.actual); });
  const ref = Math.max(120, ...vals.filter((v) => v !== null).map((v) => Math.min(v, 1500)));
  const frag = document.createDocumentFragment();
  gaps.forEach((g, i) => {
    const col = document.createElement('div');
    col.className = 'gap';
    const pair = document.createElement('div');
    pair.className = 'pair';
    const be = document.createElement('span');
    be.className = 'bar exp';
    be.style.setProperty('--h', g.expected === null ? '0' : String(Math.min(g.expected, 1500) / ref));
    const ba = document.createElement('span');
    ba.className = 'bar act' + (g.actual !== null && !g.onBeat ? ' bad' : '') + (g.actual === null ? ' none' : '');
    ba.style.setProperty('--h', g.actual === null ? '0' : String(Math.min(g.actual, 1500) / ref));
    pair.append(be, ba);
    const lab = document.createElement('span');
    lab.className = 'lab';
    lab.textContent = showChar(phrase[i] || '') + showChar(phrase[i + 1] || '');
    col.title = (phrase[i] || '') + ' → ' + (phrase[i + 1] || '') + ': expected ' + (g.expected === null ? '–' : Math.round(g.expected) + ' ms') + ', you ' + (g.actual === null ? '–' : Math.round(g.actual) + ' ms');
    col.append(pair, lab);
    frag.appendChild(col);
  });
  el.bars.appendChild(frag);
  el.bars.setAttribute('aria-label', 'Gaps between keys: ' + gaps.map((g, i) => (phrase[i] === ' ' ? 'space' : phrase[i]) + ' to ' + (phrase[i + 1] === ' ' ? 'space' : phrase[i + 1]) + ' expected ' + (g.expected === null ? 'none' : Math.round(g.expected)) + ', actual ' + (g.actual === null ? 'none' : Math.round(g.actual)) + ' milliseconds').join('; '));
}

function renderStage() {
  const phrase = currentPhrase();
  el.targetEcho.textContent = phrase || '…';
  el.phrase.disabled = !!profile || enrolSamples.length > 0;
  el.phraseLock.hidden = !el.phrase.disabled;
  if (profile) el.phrase.value = profile.phrase;
  const dots = el.dots.querySelectorAll('li');
  dots.forEach((d, i) => d.classList.toggle('on', profile ? true : i < enrolSamples.length));
  el.dots.setAttribute('aria-label', 'Enrolment samples: ' + (profile ? SAMPLES_NEEDED : enrolSamples.length) + ' of ' + SAMPLES_NEEDED);
  if (profile) {
    el.eyebrow.textContent = 'Step 2 of 2';
    el.title.textContent = 'Unlock with your rhythm';
    el.hint.textContent = 'Type the passphrase and press Enter. Right letters with the wrong rhythm stay locked.';
    el.modePill.textContent = 'Locked';
    el.modePill.dataset.kind = 'locked';
    el.submitBtn.textContent = 'Unlock';
  } else {
    el.eyebrow.textContent = 'Step 1 of 2';
    el.title.textContent = 'Teach it your rhythm';
    el.hint.textContent = 'Type the passphrase ' + SAMPLES_NEEDED + ' times at your natural pace. Press Enter after each one.';
    el.modePill.textContent = 'Enrolment ' + enrolSamples.length + '/' + SAMPLES_NEEDED;
    el.modePill.dataset.kind = 'enrol';
    el.submitBtn.textContent = 'Save sample';
  }
}

function renderSettings() {
  el.tolOut.textContent = settings.tolerance + '%';
  el.needOut.textContent = (100 - settings.tolerance) + '%';
  el.modeNote.textContent = settings.mode === 'normalized'
    ? 'Normalized compares the shape of your rhythm, so typing the whole phrase a bit faster or slower is fine.'
    : 'Strict compares raw milliseconds: every gap has to match its saved length.';
}

function renderHistory() {
  el.history.textContent = '';
  el.histEmpty.hidden = history.length > 0;
  for (const h of history) {
    const li = document.createElement('li');
    li.className = h.ok ? 'ok' : 'no';
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = h.ok ? 'Unlocked' : 'Denied';
    const sc = document.createElement('span');
    sc.className = 'sc';
    sc.textContent = h.wrongText ? 'wrong text' : h.score + '%';
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = new Date(h.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' · ' + (h.mode === 'strict' ? 'strict' : 'normalized');
    li.append(badge, sc, meta);
    el.history.appendChild(li);
  }
}

function renderProfile() {
  if (!profile) {
    el.profileInfo.textContent = enrolSamples.length ? enrolSamples.length + ' of ' + SAMPLES_NEEDED + ' samples collected.' : 'No rhythm saved yet.';
    el.resetBtn.disabled = !enrolSamples.length;
    return;
  }
  const total = profile.mean.reduce((a, b) => a + b, 0);
  el.profileInfo.textContent = '"' + profile.phrase + '" · ' + profile.mean.length + ' gaps · average ' + Math.round(total / Math.max(profile.mean.length, 1)) + ' ms per gap · saved in this browser.';
  el.resetBtn.disabled = false;
}

function renderAll() {
  renderStage();
  renderSettings();
  renderHistory();
  renderProfile();
  renderLive();
}

renderAll();
setNote(DEFAULT_NOTE);

// exposed for quick checks in the console / README examples
window.CadenceLock = { getIntervals, scoreAttempt, averageProfile };
