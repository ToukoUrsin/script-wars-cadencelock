# End-to-end test of this app in headless Chromium (Python Playwright). Development only: the page itself
# loads no library and never loads this file.
# Run:  pip install playwright && playwright install chromium
#       python3 tests/e2e.py . /tmp/out            (serves this folder on localhost)
#       python3 tests/e2e.py . /tmp/out https://toukoursin.github.io/script-wars-cadencelock/   (tests the live site)
# Prints a JSON report; "errors" lists every console error/warning and page error seen.
import sys, json, subprocess, time, os
from playwright.sync_api import sync_playwright
root, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
url = sys.argv[3] if len(sys.argv) > 3 else None
srv = None
if not url:
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8701', '-d', root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1); url = 'http://127.0.0.1:8701/'
errs = []; res = {}
def typ(pg, text, gaps):
    for i, ch in enumerate(text):
        pg.keyboard.press(ch if ch != ' ' else 'Space') if ch == ' ' else pg.keyboard.type(ch)
        if i < len(text) - 1: pg.wait_for_timeout(gaps[i % len(gaps)])
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1440, 'height': 900})
    pg.on('console', lambda m: errs.append(m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.goto(url); pg.wait_for_timeout(500)
    pg.screenshot(path=out + '/c0-start.png')
    pg.click('#typing')
    rhythm = [120, 180, 90, 250, 140, 110, 200, 160, 130, 220, 100, 170, 150, 190, 120]
    for k in range(3):
        typ(pg, 'script wars 2026', rhythm)
        if k == 1:
            pg.screenshot(path=out + '/c1-enrol.png')
        pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
    res['after_enrol_pill'] = pg.inner_text('#modePill')
    prof = pg.evaluate("JSON.parse(localStorage.getItem('cadencelock.profile.v1'))")
    res['profile_gaps'] = [round(x) for x in prof['mean']]
    # backspace mid-way: type 'script w', backspace 2, retype
    typ(pg, 'script w', rhythm)
    pg.keyboard.press('Backspace'); pg.keyboard.press('Backspace')
    res['stamps_after_bs'] = pg.evaluate("document.getElementById('typing').value")
    pg.wait_for_timeout(rhythm[5])
    typ(pg, ' wars 2026', rhythm[6:] + rhythm)
    pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
    res['attempt1'] = pg.inner_text('#result')
    pg.screenshot(path=out + '/c2-unlock.png')
    # wrong rhythm
    typ(pg, 'script wars 2026', [40, 400, 40, 400])
    pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
    res['attempt2'] = pg.inner_text('#result')
    pg.screenshot(path=out + '/c3-denied.png', full_page=True)
    typ(pg, 'script wars 2026', [80]); pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
    res['flat_80ms'] = pg.inner_text('#result')
    typ(pg, 'script wars 2026', [150]); pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
    res['flat_150ms'] = pg.inner_text('#result')
    fast = [int(x * 0.75) for x in rhythm]
    typ(pg, 'script wars 2026', fast); pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
    res['same_rhythm_25pct_faster'] = pg.inner_text('#result')
    res['pill_after'] = pg.inner_text('#modePill')
    pg.click('#clearBtn'); res['pill_after_clear'] = pg.inner_text('#modePill')
    # paste blocked
    pg.evaluate("navigator.clipboard && 0")
    pg.dispatch_event('#typing', 'paste')
    pg.evaluate("""() => { const i = document.getElementById('typing'); const dt = new DataTransfer(); dt.setData('text/plain', 'script wars 2026'); i.dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true})); }""")
    res['after_paste_value'] = pg.evaluate("document.getElementById('typing').value")
    # held key repeat
    pg.keyboard.down('s'); pg.evaluate("""() => { const i = document.getElementById('typing'); const ev = new KeyboardEvent('keydown', {key: 's', repeat: true, bubbles: true, cancelable: true}); i.dispatchEvent(ev); window.__rep = ev.defaultPrevented; }""")
    pg.keyboard.up('s')
    res['repeat_prevented'] = pg.evaluate("window.__rep")
    res['note'] = pg.inner_text('#fieldNote')
    pg.click('#clearBtn')
    # tolerance slider effect
    pg.fill('#tolerance', '80'); pg.wait_for_timeout(200)
    res['slider80'] = pg.inner_text('#tolOut') + ' ' + pg.inner_text('#needOut')
    res['history'] = pg.inner_text('#history')
    res['score_example'] = pg.evaluate("(() => { const r = CadenceLock.scoreAttempt([200], [300], 'strict', 30); const r2 = CadenceLock.scoreAttempt([200], [300], 'strict', 50); return [r.similarity, r.required, r.unlocked, r.gaps[0].onBeat, r2.unlocked, r2.gaps[0].onBeat]; })()")
    pg.reload(); pg.wait_for_timeout(400)
    res['after_reload_pill'] = pg.inner_text('#modePill')
    m = b.new_page(viewport={'width': 390, 'height': 844})
    m.on('console', lambda x: errs.append('m ' + x.type + ': ' + x.text) if x.type in ('error', 'warning') else None)
    m.goto(url); m.wait_for_timeout(500)
    res['mobile_overflow'] = m.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    m.screenshot(path=out + '/c4-mobile.png', full_page=True)
    b.close()
if srv: srv.terminate()
res['errors'] = errs
json.dump(res, open(out + '/result.json', 'w'), indent=1)
print(json.dumps(res, indent=1))
