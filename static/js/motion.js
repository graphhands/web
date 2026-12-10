// Page motion: reveals on scroll, counting numbers, the nav's progress line, the pipeline building up, and the
// simulation charts drawn from their data.
// Everything here is decoration on top of content that is complete without it; with reduced motion nothing moves.
(() => {
  'use strict';

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const SVG = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs, parent) => {
    const n = document.createElementNS(SVG, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.append(n);
    return n;
  };
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  buildSimCharts();

  // ---------- reveal on scroll ----------
  // [selector of the elements, stagger in ms between siblings matched under one parent]
  const REVEAL = [
    ['.sec-head > *', 110], ['.teaser', 0],
    ['.tasklist', 0], ['.stage-head', 0], ['.tile', 90], ['.stage .fineprint', 0],
    ['.steps li', 140], ['.evo-caption', 0],
    ['.fig-plain', 0], ['.card', 0], ['#bibtex .wrap > *', 100],
  ];
  const WATCH = ['.pipeline', '.steps', '.sim-panel', '.stats'];       // get .in when seen, no fade of their own

  if (!reduced && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        e.target.classList.add('in');
        io.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.08 });

    REVEAL.forEach(([sel, stagger]) => {
      const seen = new Map();
      document.querySelectorAll(sel).forEach((n) => {
        const k = seen.get(n.parentElement) || 0;
        seen.set(n.parentElement, k + 1);
        n.setAttribute('data-reveal', '');
        if (stagger) n.style.setProperty('--d', `${k * stagger}ms`);
        io.observe(n);
      });
    });
    WATCH.forEach((sel) => document.querySelectorAll(sel).forEach((n) => { n.setAttribute('data-watch', ''); io.observe(n); }));
    stagePipeline();
    document.querySelectorAll('.stats').forEach((s) => new MutationObserver(() => countUp(s)).observe(s, { attributes: true, attributeFilter: ['class'] }));
  } else {
    document.querySelectorAll(WATCH.join(',')).forEach((n) => n.classList.add('in'));
  }

  // ---------- numbers that count up ----------
  function countUp(scope) {
    if (scope.dataset.counted) return;
    scope.dataset.counted = '1';
    scope.querySelectorAll('[data-count]').forEach((n, i) => {
      const to = parseFloat(n.dataset.count);
      const dec = (n.dataset.count.split('.')[1] || '').length;
      const t0 = performance.now() + i * 120, dur = 1500;
      // the number keeps the width of its final value while it counts, so the words after it do not shift or re-wrap
      n.style.display = 'inline-block';
      n.style.minWidth = `${n.getBoundingClientRect().width}px`;
      n.textContent = (0).toFixed(dec);
      const tick = (now) => {
        const t = clamp((now - t0) / dur, 0, 1);
        n.textContent = (to * (1 - Math.pow(1 - t, 4))).toFixed(dec);
        if (t < 1) requestAnimationFrame(tick);
        else { n.textContent = n.dataset.count; n.style.display = ''; n.style.minWidth = ''; }
      };
      requestAnimationFrame(tick);
    });
  }

  // ---------- pipeline: its parts arrive from left to right ----------
  function stagePipeline() {
    const svg = document.querySelector('.pipe-svg');
    if (!svg) return;
    const parts = [...svg.children].filter((n) => !['defs', 'title'].includes(n.tagName));
    let boxes;
    try { boxes = parts.map((n) => n.getBBox()); } catch { return; }
    const xs = boxes.map((b) => b.x + b.width / 2);
    const lo = Math.min(...xs), hi = Math.max(...xs);
    parts.forEach((n, i) => {
      n.classList.add('p-el');
      n.style.setProperty('--d', `${Math.round((xs[i] - lo) / (hi - lo) * 1300)}ms`);
    });

    // Once the figure has built up, one wave of pulses runs along the arrows from the recordings to the motors,
    // and again only every CYCLE seconds, so that the figure is still while it is being read.
    const CYCLE = 24, FIRST = 1.8, SPAN = 2.6, RUN = 0.5, FADE = 0.05;      // seconds
    const fig = svg.closest('.pipeline');
    const k = (sec) => (sec / CYCLE).toFixed(4);
    const startFlow = () => {
      if (!fig.classList.contains('in') || svg.querySelector('.p-flow')) return;
      const begin = `${(svg.getCurrentTime() + FIRST).toFixed(2)}s`;
      const flow = svgEl('g', { class: 'p-flow', 'aria-hidden': 'true' }, svg);
      parts.forEach((n, i) => {
        if (!n.classList.contains('p-arrow') || n.classList.contains('p-dash')) return;
        const d = n.tagName === 'line' ? `M${n.getAttribute('x1')} ${n.getAttribute('y1')}L${n.getAttribute('x2')} ${n.getAttribute('y2')}` : n.getAttribute('d');
        const t0 = 0.1 + (xs[i] - lo) / (hi - lo) * SPAN, t1 = t0 + RUN;
        const cls = n.classList.contains('p-ah') ? 'p-fh' : n.classList.contains('p-ar') ? 'p-fr' : '';
        const dot = svgEl('circle', { r: 4.5, class: `p-pulse ${cls}`, opacity: 0 }, flow);
        svgEl('animateMotion', { begin, dur: `${CYCLE}s`, repeatCount: 'indefinite', path: d, calcMode: 'linear', keyPoints: '0;0;1;1', keyTimes: `0;${k(t0)};${k(t1)};1` }, dot);
        svgEl('animate', { attributeName: 'opacity', begin, dur: `${CYCLE}s`, repeatCount: 'indefinite', values: '0;0;1;1;0;0', keyTimes: `0;${k(t0)};${k(t0 + FADE)};${k(t1 - FADE)};${k(t1)};1` }, dot);
      });
    };
    new MutationObserver(startFlow).observe(fig, { attributes: true, attributeFilter: ['class'] });
    startFlow();
  }

  // ---------- nav: progress line and current section ----------
  const bar = $('nav-progress');
  const hero = document.querySelector('.hero-grid');
  let ticking = false;
  function onScroll() {
    ticking = false;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    if (bar) bar.style.setProperty('--p', (max > 0 ? clamp(window.scrollY / max, 0, 1) : 0).toFixed(4));
    if (hero && !reduced) {
      const k = clamp(window.scrollY / (window.innerHeight * 0.9), 0, 1);      // the hero drifts back as it leaves
      hero.style.setProperty('--out', k.toFixed(3));
    }
  }
  window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();

  if ('IntersectionObserver' in window) {
    const links = new Map([...document.querySelectorAll('.nav nav a')].map((a) => [a.getAttribute('href').slice(1), a]));
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        links.forEach((a, id) => { if (id === e.target.id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    links.forEach((_, id) => { const s = $(id); if (s) spy.observe(s); });
    const top = document.querySelector('.hero');
    if (top) new IntersectionObserver(([e]) => { if (e.isIntersecting) links.forEach((a) => a.removeAttribute('aria-current')); }, { rootMargin: '-45% 0px -50% 0px' }).observe(top);
  }

  // ---------- simulation: object tracking error against spring strength ----------
  // Plotted values of the paper's figure (means and 95 % bootstrap intervals over 8 repeats).
  function buildSimCharts() {
    const host = $('simchart');
    if (!host) return;
    const F = [0, 1, 2, 3, 4, 6];
    const SERIES = [
      { id: 'graphhands', name: 'GraphHands' }, { id: 'opt_tuned', name: 'Opt-tuned' },
      { id: 'anyteleop', name: 'AnyTeleop' }, { id: 'geort', name: 'GeoRT' },
    ];
    const PANELS = [
      {
        title: '12 objects: 6 seen in training, 6 not',
        graphhands: { m: [8.57, 8.43, 6.66, 4.76, 3.88, 3.1], lo: [8.41, 8.21, 6.38, 4.57, 3.72, 2.97], hi: [8.75, 8.65, 6.96, 4.96, 4.06, 3.24] },
        geort: { m: [9.28, 9.18, 7.66, 5.63, 4.75, 3.96], lo: [9.22, 9.08, 7.35, 5.19, 4.33, 3.56], hi: [9.33, 9.27, 7.97, 6.05, 5.16, 4.36] },
        opt_tuned: { m: [8.76, 8.62, 7.15, 5.42, 4.57, 3.89], lo: [8.6, 8.41, 6.79, 5.06, 4.28, 3.55], hi: [8.93, 8.81, 7.5, 5.77, 4.83, 4.16] },
        anyteleop: { m: [8.82, 8.71, 7.15, 5.15, 4.29, 3.59], lo: [8.69, 8.57, 6.96, 4.98, 4.11, 3.41], hi: [8.97, 8.87, 7.31, 5.32, 4.51, 3.81] },
      },
      {
        title: '6 objects not seen in training',
        graphhands: { m: [8.3, 8.13, 6.84, 5.25, 4.46, 3.59], lo: [8.05, 7.91, 6.61, 5.15, 4.37, 3.54], hi: [8.5, 8.36, 7.06, 5.33, 4.53, 3.64] },
        geort: { m: [8.92, 8.82, 7.85, 6.32, 5.55, 4.71], lo: [8.9, 8.76, 7.71, 6.09, 5.28, 4.47], hi: [8.94, 8.86, 7.94, 6.48, 5.73, 4.91] },
        opt_tuned: { m: [8.32, 8.25, 7.34, 5.97, 5.28, 4.56], lo: [8.19, 8.17, 7.17, 5.67, 4.94, 4.23], hi: [8.44, 8.34, 7.5, 6.22, 5.55, 4.87] },
        anyteleop: { m: [8.75, 8.66, 7.56, 5.94, 5.24, 4.45], lo: [8.58, 8.5, 7.28, 5.51, 4.8, 3.98], hi: [8.86, 8.79, 7.79, 6.3, 5.61, 4.84] },
      },
    ];
    const W = 520, H = 232, PL = 36, PR = 14, PT = 16, PB = 30;
    const X = (f) => PL + f / 6 * (W - PL - PR);
    const Y = (v) => PT + (10.4 - v) / 10.4 * (H - PT - PB);

    host.append(el('p', 'sim-kicker', 'Object tracking error [cm], lower is better'));
    const legend = el('div', 'sim-legend');
    SERIES.forEach((s) => {
      const item = el('span');
      const key = el('i');
      key.style.setProperty('--c', `var(--m-${s.id})`);
      item.append(key, s.name);
      legend.append(item);
    });
    host.append(legend);

    PANELS.forEach((panel, pi) => {
      const box = el('div', 'sim-panel');
      box.append(el('p', 'sim-title', panel.title));
      const plot = el('div', 'sim-plot');
      const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: 0, 'aria-label': `${panel.title}: object tracking error against spring strength. Use the arrow keys to read the values.` }, plot);
      [0, 2, 4, 6, 8, 10].forEach((v) => {
        svgEl('line', { x1: PL, x2: W - PR, y1: Y(v), y2: Y(v), class: v === 0 ? 'sim-axis' : 'sim-grid' }, svg);
        svgEl('text', { x: PL - 9, y: Y(v) + 3.5, class: 'sim-tick', 'text-anchor': 'end' }, svg).textContent = v;
      });
      svgEl('text', { x: W - PR, y: Y(10) + 14, class: 'sim-note', 'text-anchor': 'end' }, svg).textContent = 'object lost (on the table or ≥ 10 cm away)';
      [0, 1, 2, 3, 4, 5, 6].forEach((f) => {
        svgEl('text', { x: X(f), y: H - 10, class: 'sim-tick', 'text-anchor': 'middle' }, svg).textContent = f;
      });
      const cross = svgEl('line', { y1: PT, y2: H - PB, class: 'sim-cross' }, svg);
      // GraphHands is drawn last, on top
      [...SERIES].reverse().forEach((s, k) => {
        const d = panel[s.id];
        const g = svgEl('g', { class: `sim-series${s.id === 'graphhands' ? ' ours' : ''}` }, svg);
        g.style.setProperty('--c', `var(--m-${s.id})`);
        g.style.setProperty('--k', SERIES.length - 1 - k);
        const band = F.map((f, i) => `${X(f).toFixed(1)},${Y(d.hi[i]).toFixed(1)}`).concat(F.map((f, i) => `${X(f).toFixed(1)},${Y(d.lo[i]).toFixed(1)}`).reverse());
        svgEl('polygon', { points: band.join(' '), class: 'sim-band' }, g);
        svgEl('path', { d: F.map((f, i) => `${i ? 'L' : 'M'}${X(f).toFixed(1)} ${Y(d.m[i]).toFixed(1)}`).join(''), pathLength: 1, class: 'sim-line' }, g);
        F.forEach((f, i) => {
          const c = svgEl('circle', { cx: X(f), cy: Y(d.m[i]), r: 4, class: 'sim-dot' }, g);
          c.style.setProperty('--i', i);
        });
      });
      const tip = el('div', 'sim-tip');
      tip.hidden = true;
      plot.append(tip);
      box.append(plot);
      host.append(box);

      // crosshair and one tooltip for every series, by pointer or arrow keys
      let at = -1;
      const show = (i) => {
        at = i;
        cross.setAttribute('x1', X(F[i])); cross.setAttribute('x2', X(F[i]));
        svg.classList.add('is-hover');
        tip.replaceChildren(el('p', 'sim-tip-head', F[i] === 0 ? 'No spring' : `Spring strength ${F[i]} Hz`));
        SERIES.forEach((s) => {
          const d = panel[s.id];
          const row = el('p', 'sim-tip-row');
          const key = el('i');
          key.style.setProperty('--c', `var(--m-${s.id})`);
          row.append(key, el('b', null, `${d.m[i].toFixed(2)} cm`), el('span', null, s.name), el('small', null, `${d.lo[i].toFixed(2)}–${d.hi[i].toFixed(2)}`));
          tip.append(row);
        });
        tip.hidden = false;
        const frac = X(F[i]) / W;
        tip.style.left = `${frac * 100}%`;
        tip.classList.toggle('flip', frac > 0.55);
      };
      const hide = () => { at = -1; svg.classList.remove('is-hover'); tip.hidden = true; };
      svg.addEventListener('pointermove', (e) => {
        const r = svg.getBoundingClientRect();
        const f = ((e.clientX - r.left) / r.width * W - PL) / (W - PL - PR) * 6;
        let best = 0;
        F.forEach((v, i) => { if (Math.abs(v - f) < Math.abs(F[best] - f)) best = i; });
        if (best !== at) show(best);
      });
      svg.addEventListener('pointerleave', hide);
      svg.addEventListener('blur', hide);
      svg.addEventListener('focus', () => { if (svg.matches(':focus-visible')) show(at < 0 ? 0 : at); });
      svg.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (e.key === 'Escape') hide();
        if (!step) return;
        e.preventDefault();
        show(clamp((at < 0 ? 0 : at) + step, 0, F.length - 1));
      });
      if (pi === PANELS.length - 1) host.append(el('p', 'sim-xlabel', 'Spring strength f [Hz]  (0 = no spring)'));
    });

    // the same numbers as a table
    const det = el('details', 'defs sim-values');
    det.append(el('summary', null, 'Values'));
    const scroll = el('div', 'scroll-x');
    PANELS.forEach((panel) => {
      const table = el('table', 'data');
      const head = el('tr');
      head.append(el('th', null, `${panel.title}, error in cm`));
      F.forEach((f) => head.append(el('th', null, `${f} Hz`)));
      const thead = el('thead');
      thead.append(head);
      const body = el('tbody');
      SERIES.forEach((s) => {
        const tr = el('tr');
        tr.append(el('td', null, s.name));
        panel[s.id].m.forEach((v) => tr.append(el('td', null, v.toFixed(2))));
        body.append(tr);
      });
      table.append(thead, body);
      scroll.append(table);
    });
    det.append(scroll);
    host.append(det);
    document.documentElement.classList.add('sim-ready');
  }
})();
