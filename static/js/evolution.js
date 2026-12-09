// "The two graphs through training": a pinned scene that trains the teacher as the page scrolls.
// Data: static/data/graph_evolution.{json,bin}, written by scripts/make_graph_evolution.py.
(() => {
  'use strict';

  const root = document.getElementById('evo');
  if (!root) return;
  const $ = (id) => document.getElementById(id);
  const stage = root.querySelector('.evo-stage');
  const canvas = $('evo-canvas');
  const ctx = canvas.getContext('2d');
  const range = $('evo-range');
  const SVG = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs, parent) => {
    const n = document.createElementNS(SVG, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.append(n);
    return n;
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // series colours of the four measures on the dark surface (validated: lightness band, CVD and normal-vision separation)
  const LINE = ['#4c9bf5', '#f47230', '#00b894', '#c98a00'];
  const HOLD_IN = 0.05, HOLD_OUT = 0.9;      // share of the scroll before training starts / after it ends
  const BINS = 40;

  // turbo colour map (polynomial fit, Google AI), as in the paper's figures
  const turbo = (x) => {
    const r = 0.13572138 + x * (4.6153926 + x * (-42.66032258 + x * (132.13108234 + x * (-152.94239396 + x * 59.28637943))));
    const g = 0.09140261 + x * (2.19418839 + x * (4.84296658 + x * (-14.18503333 + x * (4.27729857 + x * 2.82956604))));
    const b = 0.1066733 + x * (12.64194608 + x * (-60.58204836 + x * (110.36276771 + x * (-89.90310912 + x * 27.34824973))));
    const c = (v) => Math.round(clamp(v, 0, 1) * 255);
    return `rgb(${c(r)},${c(g)},${c(b)})`;
  };
  const RAMP = Array.from({ length: BINS }, (_, i) => turbo(0.03 + 0.94 * (i + 0.5) / BINS));

  const fail = () => document.documentElement.classList.add('evo-failed');
  const src = root.dataset.src;
  Promise.all([
    fetch(`${src}.json`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
    fetch(`${src}.bin`).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }),
  ]).then(([meta, buf]) => init(meta, buf)).catch(fail);

  function init(meta, buf) {
    const L = meta.layout;
    const E = meta.epochs.length;
    const NH = meta.n_human, N = NH + meta.n_robot;
    const view = (name, T) => new T(buf, L[name].offset, L[name].shape.reduce((a, b) => a * b, 1));
    const pos = view('pos', Int16Array);          // E × N × 2, in (-32767, 32767)
    const rank = view('rank', Uint8Array);        // M × N
    const edges = [view('edges_h', Uint16Array), view('edges_o', Uint16Array)];
    const M = meta.measures.length;
    const logE = meta.epochs.map(Math.log);

    // nodes of each colour bin, per measure: 40 fills per frame instead of one per node
    const bins = meta.measures.map((_, m) => {
      const out = Array.from({ length: BINS }, () => []);
      for (let i = 0; i < N; i++) out[Math.min(BINS - 1, (rank[m * N + i] * BINS) >> 8)].push(i);
      return out.map((a) => Uint16Array.from(a));
    });

    $('evo-nh').textContent = `${meta.n_human.toLocaleString('en')} nodes`;
    $('evo-no').textContent = `${meta.n_robot.toLocaleString('en')} nodes`;
    const nsnap = $('evo-nsnap');
    if (nsnap) nsnap.textContent = ` (${E} snapshots of the node embeddings, blended in between)`;

    let measure = 0;
    let target = 0, shown = -1;                   // position along the snapshots, 0 … E-1
    let W = 0, H = 0, dpr = 1, raf = 0, stacked = false;
    const GAP = 14;                               // between the two frames, as in the stylesheet
    const px = new Float32Array(N), py = new Float32Array(N);

    // ----- measure buttons (also the chart's legend and its live readout) -----
    const measuresEl = $('evo-measures');
    const buttons = meta.measures.map((ms, m) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'evo-measure';
      b.setAttribute('role', 'radio');
      b.style.setProperty('--c', LINE[m]);
      const key = document.createElement('i');
      const name = document.createElement('span');
      name.className = 'evo-measure-name';
      name.textContent = ms.name;
      const val = document.createElement('span');
      val.className = 'evo-measure-val';
      b.append(key, name, val);
      b.addEventListener('click', () => setMeasure(m));
      measuresEl.append(b);
      return { b, val };
    });
    measuresEl.addEventListener('keydown', (e) => {
      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      setMeasure((measure + step + M) % M);
      buttons[measure].b.focus();
    });

    function setMeasure(m) {
      measure = m;
      buttons.forEach((k, i) => {
        k.b.setAttribute('aria-checked', String(i === m));
        k.b.tabIndex = i === m ? 0 : -1;
      });
      lines.forEach((l, i) => l.g.classList.toggle('is-on', i === m));
      $('evo-key-name').textContent = meta.measures[m].name.toLowerCase();
      shown = -1;
      schedule();
    }

    // ----- agreement chart -----
    const chart = $('evo-chart');
    const CW = 340, CH = 190, PL = 30, PR = 12, PT = 10, PB = 26;
    const Y0 = -0.3, Y1 = 1;
    const cx = (le) => PL + (le - logE[0]) / (logE[E - 1] - logE[0]) * (CW - PL - PR);
    const cy = (v) => PT + (Y1 - v) / (Y1 - Y0) * (CH - PT - PB);
    [0, 0.5, 1].forEach((v) => {
      svgEl('line', { x1: PL, x2: CW - PR, y1: cy(v), y2: cy(v), class: v === 0 ? 'evo-axis' : 'evo-grid' }, chart);
      svgEl('text', { x: PL - 8, y: cy(v) + 3.5, class: 'evo-tick', 'text-anchor': 'end' }, chart).textContent = v.toFixed(1);
    });
    const tickEpochs = [1, 10, 40, 120, 400].filter((e) => e >= meta.epochs[0] && e <= meta.epochs[E - 1]);
    tickEpochs.forEach((e) => {
      svgEl('text', { x: cx(Math.log(e)), y: CH - 8, class: 'evo-tick', 'text-anchor': 'middle' }, chart).textContent = e;
    });
    const cursor = svgEl('line', { y1: PT, y2: CH - PB, class: 'evo-cursor' }, chart);
    const lines = meta.measures.map((ms, m) => {
      const g = svgEl('g', { class: 'evo-line' }, chart);
      g.style.setProperty('--c', LINE[m]);
      const path = svgEl('path', {}, g);
      const dot = svgEl('circle', { r: 4 }, g);
      return { g, path, dot, rho: ms.rho };
    });

    // ----- timeline -----
    const ticksEl = $('evo-ticks');
    tickEpochs.forEach((e) => {
      const t = document.createElement('span');
      t.textContent = e;
      // position along the snapshots, as the slider runs
      let k = meta.epochs.findIndex((x) => x >= e);
      if (k < 0) k = E - 1;
      t.style.left = `${k / (E - 1) * 100}%`;
      ticksEl.append(t);
    });

    // ----- drawing -----
    function resize() {
      const r = canvas.parentElement.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = Math.max(1, Math.round(r.width));
      H = Math.max(1, Math.round(r.height));
      stacked = W < 560;
      canvas.parentElement.classList.toggle('is-stacked', stacked);
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      shown = -1;
      schedule();
    }

    function draw(u) {
      const i0 = Math.min(E - 2, Math.floor(u));
      const f = clamp(u - i0, 0, 1);
      const a = i0 * N * 2, b = (i0 + 1) * N * 2;
      // two frames in one canvas: side by side, or human above robot when narrow (CSS draws the frames)
      const pw = stacked ? W : (W - GAP) / 2, ph = stacked ? (H - GAP) / 2 : H;
      const ox = stacked ? 0 : pw + GAP, oy = stacked ? ph + GAP : 0;
      const pad = Math.max(10, Math.min(pw, ph) * 0.05), top = 26;          // room for the frame's label
      const dw = pw - 2 * pad, dh = Math.min(ph - 2 * pad - top, dw * 1.15);      // never much taller than wide
      const sx = dw / 2 / 32767, sy = dh / 2 / 32767;
      for (let i = 0; i < N; i++) {
        const x = pos[a + 2 * i] + (pos[b + 2 * i] - pos[a + 2 * i]) * f;
        const y = pos[a + 2 * i + 1] + (pos[b + 2 * i + 1] - pos[a + 2 * i + 1]) * f;
        const h = i < NH ? 0 : 1;
        px[i] = h * ox + pw / 2 + x * sx;
        py[i] = h * oy + top + (ph - top) / 2 - y * sy;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      ctx.lineWidth = 0.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.085)';
      edges.forEach((ed, h) => {
        const off = h ? NH : 0;
        ctx.beginPath();
        for (let k = 0; k < ed.length; k += 2) {
          ctx.moveTo(px[ed[k] + off], py[ed[k] + off]);
          ctx.lineTo(px[ed[k + 1] + off], py[ed[k + 1] + off]);
        }
        ctx.stroke();
      });

      const r = clamp(Math.min(pw, ph * 1.6) / 250, 1.1, 2.1);
      const TAU = Math.PI * 2;
      ctx.globalAlpha = 0.92;
      const bm = bins[measure];
      for (let k = 0; k < BINS; k++) {
        const idx = bm[k];
        ctx.fillStyle = RAMP[k];
        ctx.beginPath();
        for (let j = 0; j < idx.length; j++) {
          const i = idx[j];
          ctx.moveTo(px[i] + r, py[i]);
          ctx.arc(px[i], py[i], r, 0, TAU);
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // readouts
      const le = logE[i0] + (logE[i0 + 1] - logE[i0]) * f;
      $('evo-epoch').textContent = Math.round(Math.exp(le));
      const xNow = cx(le);
      cursor.setAttribute('x1', xNow);
      cursor.setAttribute('x2', xNow);
      lines.forEach((l, m) => {
        const v = l.rho[i0] + (l.rho[i0 + 1] - l.rho[i0]) * f;
        let d = '';
        for (let k = 0; k <= i0; k++) d += `${k ? 'L' : 'M'}${cx(logE[k]).toFixed(1)} ${cy(l.rho[k]).toFixed(1)}`;
        d += `L${xNow.toFixed(1)} ${cy(v).toFixed(1)}`;
        l.path.setAttribute('d', d);
        l.dot.setAttribute('cx', xNow);
        l.dot.setAttribute('cy', cy(v));
        buttons[m].val.textContent = v.toFixed(2).replace('-', '−');
      });
      const s = u / (E - 1);
      if (document.activeElement !== range) range.value = Math.round(s * 1000);
      range.style.setProperty('--p', s);
      range.setAttribute('aria-valuetext', `epoch ${Math.round(Math.exp(le))}`);
      root.classList.toggle('is-running', s > 0.004);
      root.classList.toggle('is-done', s > 0.996);
    }

    function frame() {
      raf = 0;
      if (shown < 0) shown = target;
      const d = target - shown;
      shown = Math.abs(d) < 0.002 ? target : shown + d * 0.16;      // ease towards the scroll position
      draw(shown);
      if (shown !== target) schedule();
    }
    function schedule() { if (!raf) raf = requestAnimationFrame(frame); }

    // ----- scroll: the scene is pinned while its tall container scrolls past -----
    let pinned = false;
    const navH = () => parseFloat(getComputedStyle(stage).top) || 0;
    const travel = () => root.offsetHeight - stage.offsetHeight;
    function onScroll() {
      if (!pinned) return;
      const p = clamp((navH() - root.getBoundingClientRect().top) / Math.max(1, travel()), 0, 1);
      target = clamp((p - HOLD_IN) / (HOLD_OUT - HOLD_IN), 0, 1) * (E - 1);
      schedule();
    }
    function setMode() {
      const want = !reduced && window.innerHeight >= 540;
      if (want === pinned && root.classList.contains('is-ready')) return;
      pinned = want;
      root.classList.toggle('evo-pinned', pinned);
      root.classList.toggle('evo-static', !pinned);
      if (pinned) onScroll();
      else { target = E - 1; schedule(); }      // no pinning: show the trained graphs, the slider scrubs back
    }

    range.addEventListener('input', () => {
      const s = range.value / 1000;
      if (pinned) {
        const p = HOLD_IN + s * (HOLD_OUT - HOLD_IN);
        const top = root.getBoundingClientRect().top + window.scrollY - navH();
        window.scrollTo({ top: top + p * travel(), behavior: 'instant' });
      } else {
        target = s * (E - 1);
        schedule();
      }
    });

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', () => { setMode(); onScroll(); });
    new ResizeObserver(resize).observe(canvas.parentElement);

    setMeasure(0);
    setMode();
    root.classList.add('is-ready');
    resize();
  }
})();
