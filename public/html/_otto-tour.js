/* eslint-disable */
/**
 * Otto Tour — a small spotlight-style guided tour.
 *
 * Loaded as a static script (`<script src="/html/_otto-tour.js"></script>`),
 * usable from both static HTML (profile.html) and React pages (campus, etc.).
 *
 * Usage:
 *   OttoTour.start([
 *     { selector: '#avatar', title: "This is you.", body: "Drop in a photo." },
 *     { selector: '#bio',    title: "A few lines.", body: "Tell people what you're into." },
 *   ], { onDone(), onSkip(), nextLabel?, leg? });
 *
 * The eyebrow counts across the whole tour ("otto · 3 / 13"), not per page:
 * `leg` names the part (else it's read from the page's path); see "One count
 * across the whole tour" below.
 *
 * A step may carry `onShow()`, run once as its bubble opens (before the
 * target is measured), and `endLabel` / `nextLabel` for its button.
 *
 * Visual: a full-screen SVG mask dims the page except for a rounded cutout
 * around each target element. A coral speech bubble floats next to the cutout
 * with the step copy + Next/Skip controls.
 */
(function () {
  if (window.OttoTour) return;

  var ACTIVE_CLASS = 'otto-tour-active';
  var Z_BASE = 9990;

  function injectStyles() {
    if (document.getElementById('otto-tour-styles')) return;
    var css = [
      '.otto-tour-svg { position: fixed; inset: 0; z-index: ' + Z_BASE + '; pointer-events: auto; }',
      '.otto-tour-svg-fill { fill: rgba(10, 10, 20, 0.74); }',
      // Black in the mask is the hole: white here (May to Oct 24, 2026) dimmed
      // the target with everything else, so no tour ever spotlit anything.
      '.otto-tour-spot { fill: black; }',
      '.otto-tour-bubble {',
      '  position: fixed; z-index: ' + (Z_BASE + 2) + '; box-sizing: border-box;',
      '  max-width: 320px; min-width: 240px;',
      '  background: rgba(28, 28, 30, 0.96);',
      '  color: #faf7f2;',
      '  border: 1px solid rgba(255, 255, 255, 0.06);',
      '  border-radius: 18px;',
      '  padding: 18px 18px 14px;',
      '  font-family: "DM Sans", sans-serif;',
      '  box-shadow:',
      '    0 28px 64px rgba(0, 0, 0, 0.5),',
      '    0 0 0 1px rgba(255, 92, 53, 0.18),',
      '    0 0 36px rgba(255, 92, 53, 0.22);',
      '  opacity: 0; transform: translateY(8px);',
      // The app's springs (src/lib/motion/springs.ts), sampled into CSS by
      // spring-curve.ts: SPRING_SOFT for the bubble arriving (Oct 24, 2026;
      // was a fixed 240ms curve). Kept here, not in globals.css: the static
      // profile page loads this file without the app's stylesheet.
      // spring-curve.test.ts pins it. The buttons are the shared set's
      // (vb-btn, Dec 2, 2026), which presses on SPRING_SNAPPY itself.
      '  --otto-tour-soft: cubic-bezier(0.22, 1, 0.36, 1);',
      '  transition: opacity 480ms var(--otto-tour-soft), transform 480ms var(--otto-tour-soft);',
      '}',
      '@supports (transition-timing-function: linear(0, 1)) {',
      '  .otto-tour-bubble {',
      '    --otto-tour-soft: linear(0, 0.026 3%, 0.088 6%, 0.198 10%, 0.319 14%, 0.464 19%, 0.589 24%, 0.71 30%, 0.812 37%, 0.889 45%, 0.945 55%, 0.977 67%, 0.993 82%, 1);',
      '  }',
      '}',
      '.otto-tour-bubble.visible { opacity: 1; transform: translateY(0); }',
      '.otto-tour-eyebrow {',
      '  font-size: 10px; font-weight: 700; letter-spacing: 0.22em; text-transform: uppercase;',
      '  color: #ff5c35; margin-bottom: 6px;',
      '  display: inline-flex; align-items: center; gap: 6px;',
      '}',
      '.otto-tour-eyebrow .dot {',
      '  width: 6px; height: 6px; border-radius: 50%;',
      '  background: #ff5c35; box-shadow: 0 0 6px #ff5c35;',
      '}',
      '.otto-tour-title {',
      '  font-family: "Fraunces", serif; font-size: 18px; font-weight: 700;',
      '  letter-spacing: -0.4px; line-height: 1.2; margin: 0 0 6px;',
      '}',
      '.otto-tour-title .accent { color: #ff5c35; }',
      '.otto-tour-body {',
      '  font-size: 13px; line-height: 1.5;',
      '  color: rgba(250, 247, 242, 0.78); margin: 0 0 14px;',
      '}',
      '.otto-tour-row {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 10px;',
      '}',
      '.otto-tour-progress {',
      '  font-size: 10px; font-weight: 700; letter-spacing: 0.16em;',
      '  color: rgba(250, 247, 242, 0.4);',
      '}',
      // Skip tour (quiet) and Next (the key): the shared set, in its Night
      // look (the bubble is dark in both looks). Its press respects reduced
      // motion on its own.
      '@media (prefers-reduced-motion: reduce) {',
      '  .otto-tour-bubble, .otto-tour-bubble.visible { transition: none !important; transform: none; }',
      '}'
    ].join('\n');
    var style = document.createElement('style');
    style.id = 'otto-tour-styles';
    style.textContent = css;
    document.head.appendChild(style);
  }

  function ensureSvgOverlay() {
    var existing = document.getElementById('otto-tour-svg');
    if (existing) return existing;
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'otto-tour-svg';
    svg.classList.add('otto-tour-svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.width = '100%';
    svg.style.height = '100%';
    svg.innerHTML = ''
      + '<defs>'
      +   '<mask id="otto-tour-mask">'
      +     '<rect class="otto-tour-svg-fill-mask" x="0" y="0" width="100%" height="100%" fill="white" />'
      +     '<rect class="otto-tour-spot" rx="12" ry="12" x="0" y="0" width="0" height="0" />'
      +   '</mask>'
      + '</defs>'
      + '<rect class="otto-tour-svg-fill" x="0" y="0" width="100%" height="100%" mask="url(#otto-tour-mask)" />';
    document.body.appendChild(svg);
    return svg;
  }

  function ensureBubble() {
    var bubble = document.getElementById('otto-tour-bubble');
    if (bubble) return bubble;
    bubble = document.createElement('div');
    bubble.id = 'otto-tour-bubble';
    bubble.className = 'otto-tour-bubble';
    bubble.setAttribute('role', 'dialog');
    document.body.appendChild(bubble);
    return bubble;
  }

  function findTarget(selector) {
    if (!selector) return null;
    try { return document.querySelector(selector); } catch (e) { return null; }
  }

  /**
   * The spot around `el`, padded 10px and clipped to the screen (Oct 24,
   * 2026: a target taller than the screen, like the phone's feed, made a
   * 1,800px spot that the bubble couldn't sit beside). Null when it has no
   * size or nothing of it is on screen.
   */
  function rectFor(el) {
    if (!el) return null;
    var r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;
    var pad = 10;
    var x1 = Math.max(8, r.left - pad);
    var y1 = Math.max(8, r.top - pad);
    var x2 = Math.min(window.innerWidth - 8, r.right + pad);
    var y2 = Math.min(window.innerHeight - 8, r.bottom + pad);
    if (x2 <= x1 || y2 <= y1) return null;
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }

  function prefersReducedMotion() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }

  /**
   * Scrolls only when the target isn't already in view: a fixed or sticky
   * target (the Otto orb, the phone's tab bar and tabs) never moves the page,
   * and a target taller than the screen only needs its top in view. Smooth
   * unless reduced motion is on.
   */
  function bringIntoView(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return;
    var r = el.getBoundingClientRect();
    var vh = window.innerHeight;
    var tall = r.height > vh * 0.6;
    var inView = tall ? (r.top >= 0 && r.top < vh * 0.5) : (r.top >= 0 && r.bottom <= vh);
    if (inView || typeof el.scrollIntoView !== 'function') return;
    // 'instant', not 'auto': a page with `scroll-behavior: smooth` (the static
    // profile) turns 'auto' smooth again.
    el.scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: tall ? 'start' : 'center' });
  }

  /**
   * The part of the screen a person can actually see: the visual viewport
   * where the browser has one. On iOS the on-screen keyboard shrinks it (and
   * a zoom moves it) while fixed elements keep the full layout viewport, so
   * a bubble placed against innerHeight could sit under the keyboard.
   */
  function viewBox() {
    var vv = window.visualViewport;
    if (vv && vv.width > 0 && vv.height > 0) {
      return { x: vv.offsetLeft, y: vv.offsetTop, w: vv.width, h: vv.height };
    }
    return { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight };
  }

  function positionBubble(bubble, spot) {
    var box = viewBox();
    var bw = Math.min(320, Math.max(bubble.offsetWidth, 260));
    var bh = bubble.offsetHeight || 160;
    var gap = 16;
    var minX = box.x + 16, maxX = box.x + box.w - bw - 16;
    var minY = box.y + 16, maxY = box.y + box.h - bh - 16;

    // Prefer below the spot. If not enough room, try above. Otherwise, side.
    // Always inside the visible part of the screen (viewBox).
    var top, left;
    if (spot.y + spot.h + gap + bh < box.y + box.h - 16) {
      top = spot.y + spot.h + gap;
      left = clamp(spot.x + spot.w / 2 - bw / 2, minX, maxX);
    } else if (spot.y - gap - bh > box.y + 16) {
      top = spot.y - gap - bh;
      left = clamp(spot.x + spot.w / 2 - bw / 2, minX, maxX);
    } else if (spot.x + spot.w + gap + bw < box.x + box.w - 16) {
      left = spot.x + spot.w + gap;
      top = clamp(spot.y + spot.h / 2 - bh / 2, minY, maxY);
    } else {
      left = clamp(spot.x - gap - bw, minX, maxX);
      top = clamp(spot.y + spot.h / 2 - bh / 2, minY, maxY);
    }
    bubble.style.left = clamp(left, minX, maxX) + 'px';
    bubble.style.top = clamp(top, minY, maxY) + 'px';
  }
  // When the box is narrower than the bubble, the low edge wins (it stays readable from its start).
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  // ── One count across the whole tour (Dec 11, 2026) ──────────────────────
  // The tour runs over five pages, one part each. Until Dec 11 each part
  // counted on its own ("2 / 3", then "1 / 4"), so no one could tell how long
  // it was. Now the count runs across every part ("3 / 13"): this part's own
  // steps, plus what the parts before really showed (kept for this tab in
  // sessionStorage as each part is done), plus the parts still to come from
  // PLAN. A later page that draws fewer bubbles makes the total smaller then;
  // the last bubble of the tour always reads "N / N". A page that isn't one
  // of the parts counts on its own, as before.
  //
  // ORDER and PLAN copy TOUR_ORDER and tourPlannedSteps() in
  // src/lib/tour/campus-tour-steps.ts (this file can't import);
  // src/lib/tour/tour-progress.test.ts keeps them in step.
  var ORDER = ['campus', 'profile', 'network', 'messages', 'otto'];
  var PLAN = {
    computer: { campus: 4, profile: 3, network: 1, messages: 2, otto: 3 },
    phone: { campus: 5, profile: 3, network: 1, messages: 2, otto: 2 },
  };
  var PROGRESS_KEY = 'vibe_tour_progress';
  // A count older than this is from a tour left part-way: it isn't carried on.
  var PROGRESS_MAX_AGE_MS = 30 * 60 * 1000;

  /** The part a page is, from its path; null on any other page. */
  function legFromPath(path) {
    var p = String(path || '').replace(/\/+$/, '');
    if (p === '/html/profile.html') return 'profile';
    for (var i = 0; i < ORDER.length; i++) {
      if (p === '/' + ORDER[i]) return ORDER[i];
    }
    return null;
  }

  /** The parts before `at` as one count: carried from the last part done, else the plan's. */
  function shownBefore(at, plan, saved, now) {
    var ok = saved && typeof saved === 'object'
      && ORDER.indexOf(saved.after) >= 0 && ORDER.indexOf(saved.after) < at
      && typeof saved.shown === 'number' && saved.shown >= 0 && saved.shown % 1 === 0
      && typeof saved.at === 'number' && now >= saved.at && now - saved.at <= PROGRESS_MAX_AGE_MS;
    if (ok) return saved.shown;
    var n = 0;
    for (var i = 0; i < at; i++) n += plan[ORDER[i]];
    return n;
  }

  /**
   * Where this part sits in the whole tour: `before` (bubbles already shown)
   * and `total`, or null when the leg or device isn't known. The first part
   * always starts the count at 0 (Replay starts there too).
   */
  function count(leg, device, steps, saved, now) {
    var at = ORDER.indexOf(leg);
    var plan = PLAN[device];
    if (at < 0 || !plan || !(steps > 0)) return null;
    var before = at === 0 ? 0 : shownBefore(at, plan, saved, now);
    var total = before + steps;
    for (var i = at + 1; i < ORDER.length; i++) total += plan[ORDER[i]];
    return { before: before, total: total };
  }

  /** What a part done leaves for the next: null after the last part. */
  function savedAfter(leg, before, steps, now) {
    var at = ORDER.indexOf(leg);
    if (at < 0 || at === ORDER.length - 1) return null;
    return { after: leg, shown: before + steps, at: now };
  }

  /** The eyebrow's count: across the tour when known, else this part's own. */
  function countLabel(c, idx, steps) {
    return c ? (c.before + idx + 1) + ' / ' + c.total : (idx + 1) + ' / ' + steps;
  }

  function deviceNow() {
    try { return window.matchMedia('(max-width: 899px)').matches ? 'phone' : 'computer'; } catch (e) { return 'computer'; }
  }
  function readSaved() {
    try { return JSON.parse(window.sessionStorage.getItem(PROGRESS_KEY) || 'null'); } catch (e) { return null; }
  }
  function writeSaved(value) {
    try {
      if (value) window.sessionStorage.setItem(PROGRESS_KEY, JSON.stringify(value));
      else window.sessionStorage.removeItem(PROGRESS_KEY);
    } catch (e) { /* the next part counts from the plan */ }
  }

  function renderBubble(bubble, step, idx, total, handlers, label) {
    var isLast = idx === total - 1;
    var nextLabel = isLast ? (step.endLabel || 'Got it') : (step.nextLabel || 'Next →');
    bubble.innerHTML = ''
      + '<div class="otto-tour-eyebrow"><span class="dot"></span>otto · ' + label + '</div>'
      + '<h3 class="otto-tour-title">' + step.title + '</h3>'
      + '<p class="otto-tour-body">' + step.body + '</p>'
      + '<div class="otto-tour-row">'
      +   '<button type="button" class="vb-btn vb-btn--quiet vb-btn--sm vb-night otto-tour-skip" data-act="skip">Skip tour</button>'
      +   '<button type="button" class="vb-btn vb-btn--primary vb-btn--sm vb-night otto-tour-next" data-act="next">' + nextLabel + '</button>'
      + '</div>';
    bubble.onclick = function (e) {
      var t = e.target;
      if (!t || !t.dataset) return;
      if (t.dataset.act === 'next') handlers.next();
      if (t.dataset.act === 'skip') handlers.skip();
    };
  }

  var _running = false;
  // The last tour's fade-out removal, so a start inside it keeps its nodes.
  var _removeTimer = 0;

  function start(steps, options) {
    if (_running) return;
    if (!steps || !steps.length) return;
    options = options || {};
    _running = true;
    clearTimeout(_removeTimer);
    injectStyles();
    document.body.classList.add(ACTIVE_CLASS);

    var svg = ensureSvgOverlay();
    var bubble = ensureBubble();
    // Where this part sits in the whole tour (`options.leg`, else the page's
    // path); null on a page that isn't a part, which counts on its own.
    var leg = options.leg || legFromPath(window.location && window.location.pathname);
    var progress = count(leg, deviceNow(), steps.length, readSaved(), Date.now());
    var idx = 0;
    var current = null;
    var placeFrame = 0;
    var followFrame = 0;
    // The spot follows its target as it moves or grows (a panel loading in).
    var watcher = typeof ResizeObserver === 'function' ? new ResizeObserver(function () { schedulePlace(); }) : null;
    var vv = window.visualViewport || null;

    /**
     * Scrolling, resizing and the target changing size only MOVE the spot and
     * the bubble. Until Oct 24, 2026 every scroll event re-ran the whole step:
     * it scrolled again and rebuilt the bubble, so on a phone the Next button
     * was replaced under the finger and taps were lost.
     */
    function place() {
      placeFrame = 0;
      if (!_running) return;
      // A target that left the page (a panel remounting) is looked up again.
      if (!current || !current.isConnected) observe(findTarget(steps[idx].selector));
      var spot = rectFor(current);
      if (!spot) {
        // No target (or it left the screen): the bubble still shows its words mid-screen.
        spot = { x: window.innerWidth / 2 - 60, y: window.innerHeight / 2 - 60, w: 120, h: 120 };
      }
      var rect = svg.querySelector('.otto-tour-spot');
      rect.setAttribute('x', spot.x);
      rect.setAttribute('y', spot.y);
      rect.setAttribute('width', spot.w);
      rect.setAttribute('height', spot.h);
      positionBubble(bubble, spot);
      bubble.classList.add('visible');
    }
    function schedulePlace() {
      if (!placeFrame) placeFrame = requestAnimationFrame(place);
    }
    function observe(el) {
      current = el;
      if (watcher) {
        watcher.disconnect();
        if (el) watcher.observe(el);
      }
    }
    /**
     * Every frame for a moment after a step opens: a smooth scroll, late
     * layout and a part bursting in (a transform, which no ResizeObserver
     * reports) all move the target, and the spot moves with it.
     */
    function follow(ms) {
      cancelAnimationFrame(followFrame);
      var until = Date.now() + ms;
      var tick = function () {
        if (!_running) return;
        place();
        if (Date.now() < until) followFrame = requestAnimationFrame(tick);
      };
      followFrame = requestAnimationFrame(tick);
    }

    function teardown(reason) {
      _running = false;
      window.removeEventListener('resize', schedulePlace);
      window.removeEventListener('scroll', schedulePlace, true);
      if (vv) { vv.removeEventListener('resize', schedulePlace); vv.removeEventListener('scroll', schedulePlace); }
      if (watcher) watcher.disconnect();
      if (placeFrame) cancelAnimationFrame(placeFrame);
      cancelAnimationFrame(followFrame);
      document.body.classList.remove(ACTIVE_CLASS);
      // The fading bubble takes no more taps (a double tap on "Got it" would
      // otherwise finish twice).
      bubble.onclick = null;
      bubble.classList.remove('visible');
      _removeTimer = setTimeout(function () {
        if (bubble && bubble.parentNode) bubble.parentNode.removeChild(bubble);
        if (svg && svg.parentNode) svg.parentNode.removeChild(svg);
      }, 260);
      // Done carries this part's count on to the next part; Skip ends the
      // tour, so its count goes too.
      if (progress) writeSaved(reason === 'done' ? savedAfter(leg, progress.before, steps.length, Date.now()) : null);
      if (reason === 'skip' && typeof options.onSkip === 'function') options.onSkip();
      if (reason === 'done' && typeof options.onDone === 'function') options.onDone();
    }

    /** Once per step: the step's own hook, the scroll (if any), the bubble's words. */
    function showStep(i) {
      idx = i;
      var step = steps[i];
      // `onShow` (optional) runs once as its bubble opens, before the target
      // is measured: a page can bring the target into being here.
      if (typeof step.onShow === 'function') {
        try { step.onShow(); } catch (e) { /* the tour goes on */ }
      }
      observe(findTarget(step.selector));
      bringIntoView(current);
      renderBubble(bubble, step, i, steps.length, {
        next: function () {
          if (idx !== i) return;
          if (i + 1 >= steps.length) teardown('done');
          else showStep(i + 1);
        },
        skip: function () { teardown('skip'); },
      }, countLabel(progress, i, steps.length));
      schedulePlace();
      follow(750);
    }

    window.addEventListener('resize', schedulePlace);
    window.addEventListener('scroll', schedulePlace, true);
    if (vv) { vv.addEventListener('resize', schedulePlace); vv.addEventListener('scroll', schedulePlace); }
    // Brief delay so the page can settle (post-warp arrival, fonts, layout).
    setTimeout(function () { if (_running) showStep(0); }, 350);
  }

  window.OttoTour = {
    start: start,
    isRunning: function () { return _running; },
    // The whole-tour count's pure parts, for tour-progress.test.ts.
    progress: {
      ORDER: ORDER, PLAN: PLAN, KEY: PROGRESS_KEY, MAX_AGE_MS: PROGRESS_MAX_AGE_MS,
      legFromPath: legFromPath, count: count, savedAfter: savedAfter, label: countLabel,
    },
  };
})();
