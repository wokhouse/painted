# /// script
# dependencies = ["playwright==1.66.1", "pillow==13.0.0"]
# ///
"""Run from the repo root: uv run tests/browser.py [--webkit] [--shots DIR].

Use CH=/path/to/chrome-headless-shell as in smoke.sh, or install matching
browsers with `uvx playwright@1.66.1 install chromium webkit`. WebKit runs
separately; a mobile viewport on Linux is not an iPhone or Safari test.
"""

import argparse
import io
import os
import platform
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from PIL import Image, ImageChops, ImageColor
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ADDRESS = ('127.0.0.1', int(os.getenv('WET_PAINT_TEST_PORT', '8666')))
URL = f'http://{ADDRESS[0]}:{ADDRESS[1]}/'
YELLOW = '[data-pid="cadyellow"]'
BLUE = '[data-pid="cobaltblue"]'


class Static(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


def state(page):
    return page.evaluate('WETPAINT.state()')


def check_mix(page, masses):
    game = state(page)
    if not masses:
        assert page.evaluate('WETPAINT.debug.material() === null'), 'paint left on empty board'
    assert game['masses'] == masses, game
    assert game['used'] == game['drops'] == sum(masses.values()), game
    assert game['canUndo'] == bool(masses) == page.locator('#undo').is_enabled(), game
    assert game['result'] is None and page.locator('#submit').is_enabled() == bool(masses), game
    assert page.locator('#hint').is_visible() == (not masses), f'wrong hint visibility: {game}'


def check_meta(page, number, best):
    game = state(page)
    assert (game['round'], game['best']) == (number, best), game
    assert page.locator('#round').inner_text() == str(number)
    assert page.locator('#best').inner_text() == f'{best}%'
    saved = page.evaluate("JSON.parse(localStorage.getItem('wetpaint.v1'))")
    assert (saved['round'], saved['best']) == (number, best), saved


def first_drop(page, touch):
    check_mix(page, {})
    # Observe the actual click as it bubbles, before an animation can hide
    # a late UI update. A touch must generate just one committed drop.
    page.evaluate('''() => {
      window.taps = [];
      const dock = document.querySelector('#bottles');
      dock.addEventListener('pointerdown', e => {
        if (e.isTrusted) taps.push(e.pointerType);
      });
      dock.addEventListener('click', e => {
        if (e.isTrusted) taps.push([WETPAINT.state().used,
          document.querySelector('#hint').getClientRects().length]);
      });
    }''')
    press = page.tap if touch else page.click
    press(YELLOW)
    page.wait_for_function('taps.length >= 2')
    events = page.evaluate('taps.splice(0)')
    assert events == ['touch' if touch else 'mouse', [1, 0]], events
    check_mix(page, {'cadyellow': 1})
    press('#undo')
    page.locator('#hint').wait_for()
    check_mix(page, {})
    print(f'first drop + undo: {events}')


def check_preview(page):
    # The fresh skin contains the actual five-band GLSL output before lighting
    # or auto-settle. Compare a fully covered cell to each scoring swatch.
    errors = page.evaluate("""async () => {
      const { PAINTS, paintColor } = await import('./engine.js');
      return PAINTS.map(({id, hex}) => {
        WETPAINT.squeeze(id);
        const {skin} = WETPAINT.debug.snapshot().fields;
        const end = skin.findIndex((v,i) => i%4 === 3 && v >= .49);
        if (end < 0) throw Error(`Missing film for ${id}`);
        const rgb = paintColor(hex).lRGB;
        const error = Math.max(...rgb.map((v,i) => 255*Math.abs(v - skin[end-3+i]/skin[end])));
        document.querySelector('#undo').click();
        return error;
      });
    }""")
    assert len(errors) == 14 and max(errors) < 8, errors
    check_mix(page, {})
    print(f'fresh shader film vs scoring swatches: max linear channel error {max(errors):.2f}/255')


def round_trip(page):
    # Only fixture setup uses setTarget. A near match catches a hard-coded
    # perfect score and guarantees a nonzero best for reset testing.
    page.evaluate("WETPAINT.setTarget([['cadyellow',1],['cobaltblue',1]])")
    # Precompute coordinates: no locator stability checks, frame waits or
    # sleeps between taps. Include consecutive taps on the same daub.
    points = page.evaluate('''selectors => selectors.map(selector => {
      const r = document.querySelector(selector).getBoundingClientRect();
      return [r.left+r.width/2, r.top+r.height/2];
    })''', [YELLOW, YELLOW, BLUE, YELLOW, BLUE])
    for point in points:
        page.touchscreen.tap(*point)
    page.wait_for_function('n => taps.length >= n', arg=2 * len(points))
    events = page.evaluate('taps')
    print(f'burst: {events}')
    assert events == [event for i in range(1, 6) for event in ('touch', [i, 0])], events
    check_mix(page, {'cadyellow': 3, 'cobaltblue': 2})
    page.tap('#submit')
    page.locator('#judgment[open]').wait_for(timeout=120_000)
    result = state(page)['result']
    assert result['score'] == 90 and result['hex'] == '#6A9E59', result
    assert page.locator('#score').inner_text() == '90'
    assert page.locator('#goal').get_attribute('aria-label') == '#589964'
    assert page.locator('#match').get_attribute('aria-label') == '#6A9E59'
    assert page.locator('#newColor').is_disabled()
    check_meta(page, 1, 90)
    page.tap('#next')
    page.locator('#hint').wait_for()
    check_meta(page, 2, 90)
    check_mix(page, {})

    # Skip with a nonzero best and paint on the board. It must clear the
    # history, not advance the round, record a score or erase the best.
    previous = state(page)['target']
    page.tap(YELLOW)
    check_mix(page, {'cadyellow': 1})
    page.tap('#newColor')
    page.locator('#hint').wait_for()
    target = state(page)['target']
    assert target['hex'] != previous['hex'] and target['name'] != previous['name']
    card = page.locator('#targetCard')
    check_target_card(page, 'Free Play target color')
    bg = card.evaluate('card=>getComputedStyle(card).backgroundColor')
    assert bg == 'rgb({}, {}, {})'.format(*ImageColor.getrgb(target['hex'])), bg
    check_meta(page, 2, 90)
    check_mix(page, {})

    page.tap(YELLOW)
    page.tap(BLUE)
    check_mix(page, {'cadyellow': 1, 'cobaltblue': 1})
    before = state(page)
    page.tap('#help')
    page.tap('#resetBest')
    page.locator('#info').wait_for(state='hidden')
    assert state(page) == {**before, 'best': 0}, state(page)
    check_meta(page, 2, 0)
    page.tap('#undo')
    check_mix(page, {'cadyellow': 1})
    assert page.evaluate('WETPAINT.debug.material() !== null'), 'undo lost the first ribbon'
    page.tap('#undo')
    page.locator('#hint').wait_for()
    check_mix(page, {})
    print(f'submit + next + skip + reset: {result}')


def undo_preserves_blend(page):
    progress = page.evaluate('''async () => {
      WETPAINT.squeeze('ivoryblack'); WETPAINT.squeeze('titaniumwhite');
      WETPAINT.mix();
      for(let i=0;i<25;i++) await new Promise(requestAnimationFrame);
      const g=WETPAINT, d=g.debug, read=()=>d.samplePaintPixels();
      // No paint frame can advance between the sample and the restored blend.
      const before=read(), wasSettling=g.state().settling;
      document.querySelector('#clear').click(); document.querySelector('#undo').click();
      return {before, after:read(), wasSettling, settling:g.state().settling};
    }''')
    assert progress['wasSettling'] and progress['settling'] and progress['before'] == progress['after'], progress
    page.wait_for_function('!WETPAINT.state().settling', timeout=120_000)
    sample = '''() => {
      const g=WETPAINT, d=g.debug;
      const points=Array.from({length:441},(_,i)=>[.3+.02*(i%21),.3+.02*Math.floor(i/21)]);
      return {state:g.state(), hex:g.currentMixHex(), pixels:d.samplePaintPixels(points),
        field:[...d.material()]};
    }'''
    before = page.evaluate(sample)
    assert before['hex'] == '#44474C' and before['state']['mixed']
    assert any(any(rgb) for rgb in before['pixels']), 'empty settled surface'
    for action in ('clear', 'another drop', 'animated drop', 'halve'):
        if action == 'another drop':
            page.evaluate("WETPAINT.squeeze('cadyellow')")
        elif action == 'animated drop':
            page.click(YELLOW)
        else:
            page.click('#' + action)
        if action == 'halve':
            assert page.evaluate('WETPAINT.debug.snapshot().settle') == 1
            cut = page.evaluate(sample)
            assert cut['hex'] == before['hex']
            retained = [i for i, rgb in enumerate(cut['pixels']) if any(rgb)]
            assert 0 < len(retained) < sum(any(rgb) for rgb in before['pixels'])
            assert all(cut['pixels'][i] == before['pixels'][i] for i in retained)
        page.click('#undo')
        after = page.evaluate(sample)
        assert before['state'] == after['state'] and before['hex'] == after['hex']
        field_delta = max(abs(a-b) for a, b in zip(before['field'], after['field'], strict=True))
        pixel_delta = max(abs(v-w) for a, b in zip(before['pixels'], after['pixels'], strict=True)
                          for v, w in zip(a, b, strict=True))
        assert field_delta <= 1e-6 and pixel_delta <= 1, (action, field_delta, pixel_delta)
    page.click('#newColor')
    print('undo preserves active and settled blends; halve keeps settled color')


def undo_after_resize(page):
    page.evaluate('''() => {
      const g=WETPAINT;
      g.squeeze('cadyellow');
      g.debug.deposit({id:'cadyellow', hex:g.currentMixHex(), x:.13, y:.13});
      window.priorPaint=g.debug.snapshot();
    }''')
    page.click('#clear')
    page.set_viewport_size({'width':390,'height':844})
    page.wait_for_function('!WETPAINT.debug.inside(.13,.13)')
    page.click('#undo')
    counts = page.evaluate('''() => {
      const d=WETPAINT.debug, current=d.snapshot();
      let clipped=0, lost=0;
      for(const [key, cells] of Object.entries(priorPaint.fields)) {
        for(let p=0;p<cells.length;p+=4) {
          const i=p/4;
          const inside=d.inside((i%64+.5)/64,(Math.floor(i/64)+.5)/64);
          for(let c=0;c<4;c++) {
            if(!inside && cells[p+c]!==0) clipped++;
            if(current.fields[key][p+c] !== (inside ? cells[p+c] : 0)) lost++;
          }
        }
      }
      return [clipped,lost];
    }''')
    assert counts[0] > 0 and counts[1] == 0, counts
    page.click('#newColor')
    print(f'undo across resize: {counts[0]} samples clipped by the new domain; valid paint retained')


def check_keyboard(page, engine):
    page.set_viewport_size({'width':844,'height':390})
    if engine == 'chromium':
        cdp = page.context.new_cdp_session(page)
        cdp.send('Emulation.setSafeAreaInsetsOverride', {
            'insets': {'top':0,'bottom':21,'left':47,'right':47}})
        cdp.detach()
    yellow = page.locator(YELLOW)
    yellow.focus()
    page.keyboard.press('Space')
    page.locator('#clear').focus()
    page.keyboard.press('Enter')
    assert yellow.evaluate('el => el === document.activeElement'), 'clear lost keyboard focus'
    page.evaluate("WETPAINT.setTarget([['cadyellow',1],['cobaltblue',1],['rose',1],['ivoryblack',1]])")
    page.keyboard.press('Space')
    page.locator('#submit').focus()
    page.keyboard.press('Enter')
    dialog = page.locator('#judgment[open]')
    dialog.wait_for(timeout=120_000)
    score = dialog.evaluate('''dialog => {
      const sheet=dialog.getBoundingClientRect(), b=document.querySelector('#score').getBoundingClientRect();
      return [document.activeElement.id, dialog.scrollTop, b.top >= sheet.top && b.bottom <= sheet.bottom];
    }''')
    assert score == ['score', 0, True], score
    page.keyboard.press('Tab')
    assert page.locator('#next').evaluate('el => el === document.activeElement')
    page.keyboard.press('Enter')
    assert yellow.evaluate('el => el === document.activeElement'), 'next round lost keyboard focus'
    print('short landscape keyboard: score visible; focus restored after clear and next')


def screenshot(page, shots, name):
    data = page.screenshot(path=shots / f'{name}.png' if shots else None)
    return Image.open(io.BytesIO(data)).convert('RGB')


def check_chip(page, shots):
    # Screen pixels prove the DOM face is visible. Read the canvas in the
    # draw frame too: a hole instead of frosted glass would also change RGB.
    covered = []
    for pigment in ('ivoryblack', 'titaniumwhite'):
        sample = page.evaluate('''async id => {
          WETPAINT.setTarget([[id, 1]]);
          await new Promise(requestAnimationFrame);
          const rect = document.querySelector('#targetCard').getBoundingClientRect();
          const gl = document.querySelector('#palette').getContext('webgl2');
          const x = Math.floor(rect.left + rect.width/2);
          const y = Math.floor(rect.top + 6), bottom = Math.floor(rect.bottom);
          const pixel = row => {
            const p = new Uint8Array(4);
            gl.readPixels(x, gl.drawingBufferHeight-1-row, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p);
            return [...p];
          };
          return {x, y, bottom, exposed:pixel(y), glass:pixel(bottom-12),
            premultiplied:gl.getContextAttributes().premultipliedAlpha};
        }''', pigment)
        image = screenshot(page, shots, pigment)
        x, y, bottom = (sample[k] for k in ('x', 'y', 'bottom'))
        face = image.getpixel((x, y))
        glass = image.getpixel((x, bottom-12))
        print(f'{pigment}: {sample} screen={face}/{glass}')
        assert sample['premultiplied'] and sample['exposed'] == [0, 0, 0, 0], sample
        assert face == ImageColor.getrgb(state(page)['target']['hex']), face
        assert sample['glass'][3] == 255 and list(glass) == sample['glass'][:3], sample
        covered.append(glass[1])
    assert covered[1] - covered[0] > 80, covered
    edge = [image.getpixel((x, row))[1] for row in range(bottom-2, bottom+21)]
    print(f'white edge contrast: {edge[-1] - min(edge)}')
    assert edge[-1] - min(edge) >= 15, edge


def layout(page, shots, width, height, min_width, min_height):
    page.set_viewport_size({'width': width, 'height': height})
    page.evaluate('''async () => {
      await document.fonts.ready;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }''')
    name = f'{width}x{height}'
    if shots:
        screenshot(page, shots, name)
    assert page.evaluate('[innerWidth, innerHeight]') == [width, height], name
    boxes = page.evaluate('''() => Object.fromEntries(
      [...document.querySelectorAll('#area,#targetCard,main button')].map(el => {
        const {left, top, width, height} = el.getBoundingClientRect();
        return [el.id || el.dataset.pid, [left, top, width, height]];
      }))''')
    left, top, w, h = boxes.pop('area')
    x, y, size, card_height = boxes.pop('targetCard')
    print(f'{name}: area={w}x{h} card={size}x{card_height} center offset={x+size/2-left-w/2}')
    assert w >= min_width and h >= min_height, name
    assert 0 <= left and left+w <= width and top+h <= height, name
    if (width, height) == (390, 844):
        assert abs(w-h) < 1, name
    assert abs(size-card_height) < 1 and abs(x+size/2-left-w/2) < 1, name
    assert 0 <= y < top < y+size < top+h and 0 <= x < x+size <= width, name
    assert len(boxes) == 21, boxes  # mode, help, five controls, fourteen pigments
    for key, (x, y, w, h) in boxes.items():
        assert min(w, h) >= 44, (name, key, boxes[key])
        assert x >= 0 and y >= 0 and x+w <= width and y+h <= height, (name, key, boxes[key])


def knife_contact(page, shots, touch):
    page.click('#newColor')
    page.evaluate("WETPAINT.squeeze('cadyellow')")
    box = page.locator('#area').bounding_box()
    y = round(box['y']+.49*box['height'])
    def x(fraction):
        return round(box['x']+fraction*box['width'])

    sampler = '''() => [WETPAINT.debug.events.applied, WETPAINT.state().progress,
                          Array.from(WETPAINT.debug.material())]'''
    before = page.evaluate(sampler)
    if touch:
        cdp = page.context.new_cdp_session(page)
        def drag(event, at=None):
            points = [] if at is None else [{'x':x(at), 'y':y}]
            cdp.send('Input.dispatchTouchEvent', {'type':event, 'touchPoints':points})
        drag('touchStart', .17)
        drag('touchMove', .23)
        assert page.evaluate(sampler) == before, 'dry touch moved the paint'
        drag('touchMove', .57)
        drag('touchEnd')
        cdp.detach()
    else:
        page.mouse.move(x(.17), y)
        page.mouse.down()
        page.mouse.move(x(.23), y, steps=4)
        assert page.evaluate(sampler) == before, 'dry drag moved the paint'
        page.mouse.move(x(.57), y, steps=10)
        if shots:
            screenshot(page, shots, 'glass-knife-contact')
        page.mouse.up()

    applied, progress, material = page.evaluate(sampler)
    assert applied > before[0] and progress > before[1] and material != before[2]
    page.click('#newColor')
    print(f"{'touch' if touch else 'mouse'}: dry start is inert; the same drag stirs once it reaches paint")


def blade_footprint(page, shots, touch):
    page.emulate_media(reduced_motion='reduce')
    try:
        # Try the shoulder and the grip in isolation so paint pushed by
        # the blade can't spill into the measurement for the grip.
        # The pointer crosses only bare glass, well away from both daubs.
        fixture = '''underGrip => {
          const {deposit,tilt} = WETPAINT.debug;
          document.querySelector('#newColor').click();
          const r=document.querySelector('#area').getBoundingClientRect();
          const w=100,h=100/Math.min(1.55,Math.max(.86,r.width/r.height));
          if(underGrip) deposit({hex:'#FFB522',x:.81,y:.5+26/h,angle:-Math.PI/4,curl:0});
          else deposit({hex:'#7143BD',x:.63,y:.626,angle:0,curl:0});
          const unit=Math.min(r.width/(w+12),r.height/(h+14));
          const {x,y,z}=tilt();
          const point=u=>{
            const a=(u-.5)*w;
            return {x:Math.round(r.x+r.width/2+unit*(a*Math.cos(z)*Math.cos(y)+3.3*Math.sin(y))),
                    y:Math.round(r.y+r.height/2-unit*(a*(Math.sin(z)*Math.cos(x)+Math.cos(z)*Math.sin(y)*Math.sin(x))-3.3*Math.cos(y)*Math.sin(x)))};
          };
          return [point(.47),point(.515)];
        }'''
        sample = '''() => {
          const {material,events}=WETPAINT.debug;
          return [events.applied,Array.from(material()).filter((_,i)=>i%4===3)];
        }'''
        for under_grip in (False, True):
            a, b = page.evaluate(fixture, under_grip)
            start, before = page.evaluate(sample)
            assert sum(before) > 1, 'the test must deposit paint'
            if touch:
                cdp = page.context.new_cdp_session(page)
                try:
                    for event, points in [('touchStart',[a]),('touchMove',[b]),('touchEnd',[])]:
                        cdp.send('Input.dispatchTouchEvent', {'type':event, 'touchPoints':points})
                finally:
                    cdp.detach()
            else:
                page.mouse.move(a['x'],a['y'])
                page.mouse.down()
                page.mouse.move(b['x'],b['y'],steps=4)
                if shots:
                    screenshot(page, shots, 'grip-clearance' if under_grip else 'blade-footprint')
                page.mouse.up()
            applied, after = page.evaluate(sample)
            delta = sum(abs(v-after[i]) for i,v in enumerate(before))
            film = page.evaluate('Array.from(WETPAINT.debug.snapshot().film).some(Boolean)')
            if under_grip:
                assert applied == start and after == before, f'lifted handle moved paint: {delta:.4f}'
                assert not film, 'the grip picked up paint without blade contact'
            else:
                assert applied > start and delta > .15, f'blade shoulder missed paint beside dry tip: {delta:.4f}'
                assert abs(sum(before)-sum(after)) < .001*sum(before), 'the blade changed paint volume'
                assert film, 'the blade did not pick up paint on contact'
        print(f"{'touch' if touch else 'mouse'}: blade shoulder moved paint beside a dry tip; grip did not; volume conserved")
    finally:
        page.emulate_media(reduced_motion='no-preference')
        page.click('#newColor')


def blade_sweep_and_pickup_batch(page):
    checks = page.evaluate('''async () => {
      const {createPaint}=await import('./paint.js');
      const paint=createPaint();
      const tip=new Float32Array([-1,-1,1,-1,1,0,1,1,-1,1]);
      function reset(){
        paint.reset();
        paint.add({id:'cadred',hex:'#EF1818',x:.5,y:.5,angle:0,curl:0});
      }
      reset();
      const isolated = !paint.touchesPaint(.2,.5,tip) && !paint.touchesPaint(.8,.5,tip);
      const swept = paint.touchesPaint(.8,.5,tip,.6,0);
      const miss = !paint.touchesPaint(.8,.78,tip,.6,0);
      function apply(y) {
        reset();
        const before=paint.material();
        paint.stir(.8,y,.6,0,tip);
        return paint.material().reduce((change,v,i)=> i%4===3 ? change+Math.abs(v-before[i]) : change,0);
      }
      const crossingMoved=apply(.5)>.15, missUnchanged=apply(.78)<1e-4;
      function sample(flush,second=true) {
        reset();
        paint.add({id:'processcyan',hex:'#16A5CF',x:.73,y:.56,angle:0,curl:0});
        // Stir away from both daubs; each projection sees a different one.
        paint.stir(.18,.5,.025,0,tip,[.30,0,.04,0,0,.04]);
        if(flush) paint.snapshot();
        if(second) paint.stir(.21,.5,.03,0,tip,[.50,.04,.04,0,0,.04]);
        return paint.snapshot().film;
      }
      const first=sample(true,false), separate=sample(true), batch=sample(false);
      return {isolated,swept,miss,crossingMoved,missUnchanged,painted:first.some(Boolean),
              secondPickedUp:separate.some((v,i)=>v!==first[i]),same:batch.every((v,i)=>v===separate[i])};
    }''')
    assert checks and all(checks.values()), checks


def knife_picks_up_paint(page, shots):
    page.emulate_media(reduced_motion='reduce')
    box = page.locator('#area').bounding_box()
    x = lambda f: round(box['x']+f*box['width'])
    y = lambda f: round(box['y']+f*box['height'])
    dry = (x(.22),y(.79))
    window = (dry[0]-6,dry[1]-125,dry[0]+122,dry[1]+6)
    frames = '''async () => { for(let i=0;i<4;i++) await new Promise(requestAnimationFrame); }'''

    def capture(position, name=None):
        page.mouse.move(*position)
        page.evaluate(frames)
        if position == dry:
            assert page.locator('#palette').evaluate("el=>el.style.cursor === 'none'"), 'dry control did not display the knife'
        png = page.screenshot()
        if shots and name:
            (shots/f'knife-film-{name}.png').write_bytes(png)
        return Image.open(io.BytesIO(png)).convert('RGB').crop(window)

    def opposite_colors(a,b,warm):
        return sum((p[0]-p[2]-q[0]+q[2])*warm>23 for p,q in
                   zip(a.get_flattened_data(),b.get_flattened_data(),strict=True))

    try:
        for pigment,warm in [('cadred',1),('processcyan',-1)]:
            page.click('#newColor')
            page.evaluate('id=>WETPAINT.squeeze(id)',pigment)
            backdrop = capture((1,1))
            clean = capture(dry,f'{pigment}-clean')
            page.mouse.move(x(.22),y(.51))
            page.mouse.down()
            page.mouse.move(x(.65),y(.51),steps=16)
            page.mouse.up()
            assert ImageChops.difference(backdrop,capture((1,1))).getbbox() is None, 'paint moved into the knife-only crop'
            loaded = capture(dry,f'{pigment}-loaded')
            count = opposite_colors(loaded,clean,warm)
            assert count > 70, f'{pigment} did not leave its color on the knife: {count} pixels'
            page.click('#clear')
            wiped = capture(dry,f'{pigment}-wiped')
            assert opposite_colors(wiped,clean,warm) < 8, 'Clear did not remove the pigment tint'
            page.click('#undo')
            restored = capture(dry,f'{pigment}-undo')
            assert ImageChops.difference(loaded,restored).getbbox() is None, 'undo did not restore the knife film'
            page.click('#clear')
            assert page.evaluate('''() => {
              const {deposit,snapshot}=WETPAINT.debug;
              // Snapshot needs paint on the board; deposit adds no blade film.
              deposit({hex:'#FFFFFF',x:.5,y:.5,angle:0,curl:0});
              return snapshot().film.every(v=>v===0);
            }'''), 'Clear left paint on the knife'
            print(f'{pigment}: {count} visibly tinted knife pixels; release, clear and undo passed')
    finally:
        page.emulate_media(reduced_motion='no-preference')
        page.click('#newColor')


def knife_direction(page, shots):
    page.evaluate("WETPAINT.debug.deposit({hex:'#ffcb00',x:.79,y:.31,angle:0,curl:0})")
    box = page.locator('#area').bounding_box()
    x, y = round(box['x']+.31*box['width']), round(box['y']+.72*box['height'])
    frames = '''async () => { for (let i=0; i<16; i++) await new Promise(requestAnimationFrame); }'''
    start = page.evaluate('WETPAINT.debug.events.applied')

    def approach(side, name):
        page.mouse.move(x+side*24, y)
        page.mouse.down()
        # Fine pointer packets should build the same lean as a quick swipe.
        page.mouse.move(x,y,steps=24)
        page.evaluate(frames)
        raw = page.screenshot()
        page.mouse.up()
        page.evaluate(frames)
        if shots:
            (shots/f'knife-{name}.png').write_bytes(raw)
        return Image.open(io.BytesIO(raw)).convert('RGB')

    right = approach(-1,'right')
    left = approach(1,'left')
    assert page.evaluate('WETPAINT.debug.events.applied') == start, 'the dry fixture disturbed paint'
    # Both frames end at the same tip before release. No paint or slab
    # moved; the difference comes from the active knife's rotation.
    region = (x-16,y-210,x+215,y+16)
    delta = ImageChops.difference(right.crop(region),left.crop(region))
    changed = sum(isinstance(p, tuple) and max(p)>8 for p in delta.get_flattened_data())
    assert changed > 100, f'knife pose did not follow direction: {changed} pixels changed'
    chroma = sum(isinstance(a, tuple) and isinstance(b, tuple) and
                 abs((a[0]-a[2])-(b[0]-b[2]))>20
                 for a,b in zip(right.crop(region).get_flattened_data(),
                                left.crop(region).get_flattened_data(),strict=True))
    assert chroma > 3300, f'slow drag did not shift enough red–blue contrast: {chroma} pixels'
    away = ImageChops.difference(right.crop((0,y+20,right.width,right.height)),
                                 left.crop((0,y+20,left.width,left.height)))
    assert away.getbbox() is None, 'stroke direction altered something below the knife'

    page.emulate_media(reduced_motion='reduce')
    try:
        a = approach(-1,'reduced-right')
        b = approach(1,'reduced-left')
        assert ImageChops.difference(a,b).getbbox() is None, 'reduced motion should keep the knife angle fixed'
    finally:
        page.emulate_media(reduced_motion='no-preference')
    assert not page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"), 'reduced motion leaked into later checks'
    page.click('#newColor')
    print(f'opposite slow strokes at the same tip: {chroma} pixels changed red–blue contrast; reduced motion stayed fixed')


def knife_direction_without_slab_motion(browser, viewport, shots, errors):
    page = browser.new_page(viewport=viewport)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    try:
        def pin_slab(route):
            response = route.fetch()
            source = response.text()
            assert source.count('const limit=7*Math.PI/180;') == 1
            route.fulfill(response=response, body=source.replace('const limit=7*Math.PI/180;', 'const limit=0;'))

        # Isolate the knife's optics from the independently tested board
        # spring. Otherwise its settling pose depends on the approach too.
        page.route('**/tilt.js*',pin_slab)
        page.goto(URL)
        page.wait_for_function('!!window.WETPAINT')
        knife_direction(page,shots)
    finally:
        page.close()


def empty_palette_press(page, touch):
    box = page.locator('#area').bounding_box()
    x = round(box['x']+.69*box['width'])
    y = round(box['y']+.37*box['height'])
    start = page.evaluate('WETPAINT.debug.events.applied')
    cdp = page.context.new_cdp_session(page) if touch else None
    if not touch:
        page.mouse.move(x,y)
    base = page.evaluate('WETPAINT.debug.tilt()')
    if cdp is not None:
        cdp.send('Input.dispatchTouchEvent', {'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
    else:
        page.mouse.down()
    try:
        page.wait_for_function('base => WETPAINT.debug.tilt().y > base.y+.009', arg=base, timeout=5_000)
        assert page.evaluate('WETPAINT.debug.events.applied') == start
        assert state(page)['progress'] == 0
        assert page.evaluate('WETPAINT.debug.snapshot() === null')
    finally:
        if cdp is not None:
            cdp.send('Input.dispatchTouchEvent', {'type':'touchEnd','touchPoints':[]})
            cdp.detach()
        else:
            page.mouse.up()
    page.wait_for_function('base => Math.abs(WETPAINT.debug.tilt().y-base.y)<.001 && Math.abs(WETPAINT.debug.tilt().x-base.x)<.001', arg=base)
    hint = page.locator('#hint')
    assert hint.is_visible() and hint.locator('strong').inner_text() == 'Mix this color'
    assert hint.locator('svg').count() == 0
    assert hint.locator('[aria-hidden="true"]').inner_text() == '↑'
    print(f"{'touch' if touch else 'mouse'}: empty palette leans on press and returns without mixing")


def run(browser, shots, touch):
    viewport = {'width': 390, 'height': 844} if touch else {'width': 1200, 'height': 800}
    page = browser.new_page(is_mobile=touch, has_touch=touch, device_scale_factor=1, viewport=viewport)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    try:
        page.goto(URL)
        page.wait_for_function('!!window.WETPAINT')
        if touch:
            for dims in [(320, 568, 210, 160), (449, 667, 370, 240),
                         (844, 390, 480, 160), (390, 844, 350, 350)]:
                layout(page, shots, *dims)
        else:
            layout(page, shots, 1200, 800, 850, 450)
        if not touch or browser.browser_type.name == 'chromium':
            empty_palette_press(page, touch)
        first_drop(page, touch)
        if touch:
            if browser.browser_type.name == 'chromium':
                knife_contact(page, shots, True)
                blade_footprint(page, shots, True)
            round_trip(page)
            check_chip(page, shots)
        else:
            knife_contact(page, shots, False)
            blade_footprint(page, shots, False)
            blade_sweep_and_pickup_batch(page)
            knife_picks_up_paint(page, shots)
            knife_direction_without_slab_motion(browser, viewport, shots, errors)
            check_preview(page)
            undo_preserves_blend(page)
            undo_after_resize(page)
            check_keyboard(page, browser.browser_type.name)
    finally:
        page.close()
        assert not errors, errors


def check_daily_copy(page):
    share = page.locator('#share')
    expected = 'I painted 100/100 on 12/22/2026!\nhttps://painted.fungj.net/?mode=daily'
    page.evaluate('''() => {
      Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true});
      document.execCommand = command => {
        const field = document.querySelector('#shareValue:not([hidden])');
        if (command !== 'copy' || !(field instanceof HTMLTextAreaElement)) return false;
        window.fallbackCopy = field.value.slice(field.selectionStart,field.selectionEnd);
        return true;
      };
    }''')
    share.click()
    observed = page.evaluate('''() => ({copy:window.fallbackCopy, status:document.querySelector('#shareText').textContent,
      value:document.querySelector('#shareValue').value, focused:document.activeElement.id})''')
    assert observed.get('copy') == expected, f'no clipboard fallback copied the Daily score: {observed}'
    assert page.locator('#shareText').inner_text() == 'Score copied'
    assert page.locator('#shareValue').is_hidden()
    page.evaluate('''() => {
      Object.defineProperty(navigator,'clipboard',{value:{
        writeText:()=>Promise.reject(new DOMException('Denied','NotAllowedError'))},configurable:true});
      document.execCommand = () => false;
    }''')
    share.click()
    field = page.locator('#shareValue')
    field.wait_for()
    assert field.input_value() == expected
    assert page.locator('#shareText').inner_text() == 'Select and copy your score.'
    assert field.evaluate('el => el === document.activeElement && el.selectionStart === 0 && el.selectionEnd === el.value.length')


def check_target_card(page, accessible):
    card = page.locator('#targetCard')
    assert card.get_attribute('aria-label') == accessible
    assert not card.inner_text().strip(), 'target chip shows text'


def check_mode_button(page, label, icon):
    mode = page.get_by_role('button', name=label, exact=True)
    mark = mode.locator('[aria-hidden="true"]')
    use = mark.locator('use')
    assert mark.is_visible() and use.get_attribute('href') == f'#mode-{icon}'
    assert use.evaluate('el => el.getBBox().width > 0 && el.getBBox().height > 0')
    assert mode.evaluate('''button => {
      const css = getComputedStyle(button);
      const narrow = innerWidth <= 340;
      return parseFloat(css.fontSize) >= (narrow ? 13 : 15) &&
        parseFloat(css.paddingLeft) >= (narrow ? 10 : 14) &&
        parseFloat(css.paddingRight) === parseFloat(css.paddingLeft) &&
        button.getBoundingClientRect().height >= 48 && css.backgroundColor !== 'rgba(0, 0, 0, 0)';
    }'''), 'the mode button needs a larger label, padded sides and a visible background'
    layout = mode.evaluate('''button => {
      const header = button.closest('header');
      const {left,right} = button.getBoundingClientRect();
      const bounds = header.getBoundingClientRect();
      const stats = header.querySelector('.stats');
      const neighbor = stats.hidden ? header.querySelector('#help') : stats;
      return {width: innerWidth, center: (left+right-bounds.left-bounds.right)/2,
        logoGap: left-header.querySelector('h1').getBoundingClientRect().right,
        toolGap: neighbor.getBoundingClientRect().left-right,
        room: bounds.right-header.querySelector('.header-tools').getBoundingClientRect().right};
    }''')
    assert abs(layout['center']) < .5 and min(layout['logoGap'],layout['toolGap'],layout['room']+1) >= 0, layout


def check_daily_mode_navigation(browser):
    page = browser.new_page(viewport={'width': 320, 'height': 568})
    try:
        page.add_init_script('localStorage.setItem("wetpaint.v1", JSON.stringify({round: 100, best:100}))')
        page.clock.set_fixed_time('2026-12-21T23:59:59Z')
        page.goto(URL+'?build=fixture#game')
        page.wait_for_function('!!window.WETPAINT')
        assert page.get_by_role('button', name='Free Play', exact=True).is_visible(), 'the button must show the current mode'
        check_mode_button(page, 'Free Play', 'infinity')
        page.click('#mode')
        page.wait_for_url(URL+'?build=fixture&mode=daily#game')
        check_mode_button(page, 'Daily', 'calendar')
        page.reload()
        page.get_by_role('img', name='Daily target color, 2026-12-21 UTC', exact=True).wait_for()
        check_mode_button(page, 'Daily', 'calendar')

        page.click('#mode')
        page.wait_for_url(URL+'?build=fixture&mode=free-play#game')
        check_mode_button(page, 'Free Play', 'infinity')
        page.reload()
        page.wait_for_function('!!window.WETPAINT')
        check_target_card(page, 'Free Play target color')
        check_mode_button(page, 'Free Play', 'infinity')
        for width in (341, 361, 375, 390, 401, 449, 1200):
            page.set_viewport_size({'width': width, 'height': 800})
            check_mode_button(page, 'Free Play', 'infinity')
    finally:
        page.close()
    invalid = browser.new_page()
    try:
        invalid.clock.set_fixed_time('2026-12-20T23:59:59Z')
        invalid.goto(URL+'?build=fixture&mode=daily#game')
        invalid.locator('#dailyError[open]').wait_for()
        assert invalid.url == URL+'?build=fixture&mode=free-play#game'
        invalid.locator('#dailyError button').click()
        check_target_card(invalid, 'Free Play target color')
    finally:
        invalid.close()
    print('mode button shows the active mode; both modes survive reload from the URL')


def check_daily(browser, shots):
    check_daily_mode_navigation(browser)
    context = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True,
                                  timezone_id='America/Los_Angeles')
    errors = []
    context.on('page', lambda tab: tab.on('pageerror', lambda e: errors.append(str(e))))
    context.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    page = context.new_page()
    page.add_init_script('''(() => {
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function(...args) {
        if(document.documentElement.hasAttribute('data-test-deny-storage')) throw Error('denied');
        return open.apply(this,args);
      };
    })()''')
    page.clock.set_fixed_time('2026-12-21T23:59:59Z')
    page.goto(URL)
    page.wait_for_function('!!window.WETPAINT')
    # Competing transactions can only claim once. A malformed record must
    # neither be rendered nor get clobbered by the next submission.
    checks = page.evaluate('''async () => {
      const {dailyResult, dailyAt} = await import('./daily.js');
      if (!dailyResult) return 'no Daily claim store';
      const {day, target} = dailyAt(Date.parse('2027-01-01'));
      const submit = hex => dailyResult(day, target.hex, hex);
      const results = await Promise.all([submit('#123456'), submit('#ABCDEF')]);
      const stored = await dailyResult(day, target.hex);
      if (!results.every(r => r.hex === stored.hex)) return 'two winners';
      const open = indexedDB.open('painted.daily');
      await new Promise((resolve,reject) => {
        open.onsuccess = () => {
          const tx = open.result.transaction('scores','readwrite');
          tx.objectStore('scores').put({hex:'not a color',score:120},day);
          tx.oncomplete = resolve;
          tx.onabort = reject;
          open.result.close();
        };
        open.onerror = reject;
      });
      for (const hex of [undefined, '#000000', undefined]) {
        try { await submit(hex); return 'accepted corrupt record'; } catch {}
      }
      return 'ok';
    }''')
    assert checks == 'ok', checks
    assert page.get_by_role('button', name='Free Play', exact=True).is_visible(), 'missing mode button'
    check_target_card(page, 'Free Play target color')
    check_mode_button(page, 'Free Play', 'infinity')
    page.tap(YELLOW)
    free = state(page)
    page.locator('#mode').press('Enter')
    page.get_by_role('button', name='Daily', exact=True).wait_for()
    assert page.locator(YELLOW).evaluate('el => document.activeElement === el')
    assert page.locator('#newColor').is_hidden() and page.locator('#newColor').is_disabled()
    check_target_card(page, 'Daily target color, 2026-12-21 UTC')
    check_mode_button(page, 'Daily', 'calendar')
    check_mix(page, {})
    target = state(page)['target']
    assert target['hex'] == '#DF9B8E' and not target.get('name')
    page.evaluate("WETPAINT.setTarget({rose:1}); document.querySelector('#newColor').click()")
    assert state(page)['target'] == target
    if shots:
        screenshot(page, shots, 'daily')
    page.tap(BLUE)
    check_mix(page, {'cobaltblue': 1})
    # Storage denied mid-mix: no score or recipe reveal and no lost paint.
    page.evaluate("document.documentElement.setAttribute('data-test-deny-storage','')")
    page.tap('#submit')
    page.locator('#dailyError[open]').wait_for()
    assert page.locator('#judgment').is_hidden()
    page.locator('#dailyError button').press('Enter')
    check_mix(page, {'cobaltblue': 1})
    page.evaluate("document.documentElement.removeAttribute('data-test-deny-storage')")
    page.tap('#clear')
    page.tap('#undo')
    check_mix(page, {'cobaltblue': 1})
    page.tap('#mode')
    assert state(page) == free
    check_target_card(page, 'Free Play target color')
    assert page.evaluate('WETPAINT.debug.material() !== null')
    page.tap('#undo')
    check_mix(page, {})
    print('Daily: keyboard entry, no reroll, touch clear/undo, Free Play restored')
    # Selecting a date pins it, even if midnight passes before submission.
    page.tap('#mode')
    page.get_by_role('img', name='Daily target color, 2026-12-21 UTC', exact=True).wait_for()
    page.tap(YELLOW)
    page.clock.set_fixed_time('2026-12-22T00:00:01Z')
    check_target_card(page, 'Daily target color, 2026-12-21 UTC')
    check_mix(page, {'cadyellow': 1})
    assert state(page)['target'] == target

    # A second tab can claim the new date before the first finishes.
    today = context.new_page()
    today.clock.set_fixed_time('2026-12-22T00:00:01Z')
    today.goto(URL+'?mode=daily')
    today.wait_for_function('!!window.WETPAINT')
    today.get_by_role('img', name='Daily target color, 2026-12-22 UTC', exact=True).wait_for()
    check_target_card(today, 'Daily target color, 2026-12-22 UTC')
    assert state(today)['target']['hex'] == '#279B69'
    today.evaluate("for (const [id, n] of WETPAINT.state().target.recipe) for (let i=0;i<n;i++) WETPAINT.squeeze(id)")
    today.tap('#submit')
    today.locator('#judgment[open]').wait_for(timeout=120_000)
    assert today.locator('#score').inner_text() == '100'
    assert today.locator('#next').inner_text() == 'Free Play'
    assert today.evaluate("localStorage.getItem('wetpaint.v1')") is None
    assert today.evaluate('document.activeElement.id') == 'score'
    today.keyboard.press('Tab')
    assert today.evaluate('document.activeElement.id') == 'share'
    check_daily_copy(today)
    today.close()
    page.tap('#submit')
    page.locator('#judgment[open]').wait_for(timeout=120_000)
    old = state(page)['result']
    assert old['score'] != 100
    assert '2026-12-21' in page.locator('#resultDay').inner_text()
    page.evaluate('''Object.defineProperty(navigator,'clipboard',{
      value:{writeText(text){window.copied = text;}}
    })''')
    page.tap('#share')
    assert page.evaluate('window.copied') == (
        f"I painted {old['score']}/100 on 12/21/2026!\nhttps://painted.fungj.net/?mode=daily"
    )
    assert page.evaluate("localStorage.getItem('wetpaint.v1')") is None
    page.locator('#next').press('Enter')
    assert page.locator(YELLOW).evaluate('el => document.activeElement === el')
    check_mix(page, {})
    page.tap('#mode')
    page.locator('#judgment[open]').wait_for()
    assert state(page)['result']['score'] == 100
    assert page.locator('#submit').is_disabled()
    page.reload()
    page.locator('#judgment[open]').wait_for()
    assert state(page)['result']['score'] == 100
    page.tap('#next')
    page.clock.set_fixed_time('2026-12-21T12:00:00Z')
    page.tap('#mode')
    page.locator('#judgment[open]').wait_for()
    assert state(page)['result'] == old
    print('Daily: UTC midnight, stale submission, locked reload, spoiler-free share, score focus')
    context.close()
    assert not errors, errors

    # Same instant as the first selection, but already the 22nd locally.
    other = browser.new_page(timezone_id='Pacific/Kiritimati', viewport={'width': 320, 'height': 568})
    other.clock.set_fixed_time('2026-12-21T23:59:59Z')
    other.goto(URL)
    other.wait_for_function('!!window.WETPAINT')
    other.click('#mode')
    other.get_by_role('img', name='Daily target color, 2026-12-21 UTC', exact=True).wait_for()
    assert state(other)['target'] == target
    check_target_card(other, 'Daily target color, 2026-12-21 UTC')
    for width in (320, 361, 375, 390, 449):
        other.set_viewport_size({'width': width, 'height': 667})
        check_mode_button(other, 'Daily', 'calendar')
    other.click('#help')
    assert other.locator('#resetBest').is_hidden()
    rules = other.locator('#info').inner_text()
    assert 'midnight UTC' in rules and 'this browser' in rules and 'device clock' in rules, rules
    other.close()
    print('Daily: same target in Kiritimati and Los Angeles; storage denial preserves mix')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--webkit', action='store_true')
    parser.add_argument('--shots', type=Path)
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError('Run without -O: assertions are required')
    with ThreadingHTTPServer(ADDRESS, partial(Static, directory=ROOT)) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            browser = pw.webkit.launch() if args.webkit else pw.chromium.launch(
                executable_path=os.getenv('CH'), args=['--enable-unsafe-swiftshader'])
            print(f'{platform.system()} {browser.browser_type.name} {browser.version} {URL}')
            try:
                check_daily(browser, args.shots)
                run(browser, args.shots, True)
                run(browser, args.shots, False)
            finally:
                browser.close()
        finally:
            server.shutdown()
    print('browser interaction checks passed; console/page errors=0')


if __name__ == '__main__':
    main()
