// The teaser figure, made to answer: move over either posture graph and the two hands show the pair under the pointer.
// Data: static/data/teaser/ (teaser.json, teaser.bin, pairs_NN.webp), written by scripts/make_teaser_pairs.py.
(() => {
  'use strict';

  const root = document.getElementById('teaser');
  if (!root) return;
  const fail = () => document.documentElement.classList.add('tz-failed');
  if (!('createImageBitmap' in window) || !('ResizeObserver' in window)) { fail(); return; }

  const q = (s) => root.querySelector(s);
  const grid = q('.tz-grid');
  const canvas = q('canvas');
  const ctx = canvas.getContext('2d');
  const boxes = { hh: q('.tz-b-hh'), gh: q('.tz-b-gh'), gr: q('.tz-b-gr'), hr: q('.tz-b-hr') };
  const chipsEl = q('.tz-chips');
  const said = q('.tz-said');
  const keyBar = q('.tz-key i');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const src = root.dataset.src;

  const INK = '#191919';
  const KEEP = 5;                    // decoded sheets kept at once (16 MB each)
  const TOUR_MS = 3400, IDLE_MS = 9000;

  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    Promise.all([
      fetch(`${src}teaser.json`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
      fetch(`${src}teaser.bin`).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }),
    ]).then(([meta, buf]) => init(meta, buf)).catch(fail);
  };
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: '900px 0px' });
    io.observe(root);
  } else start();

  function init(meta, buf) {
    const NH = meta.nh, NR = meta.nr;
    const view = (name, T) => new T(buf, meta.blocks[name][0], meta.blocks[name][1]);
    const xy = view('xy', Int16Array);                 // N × 2 in 0..32767, y down; human nodes first
    const rank = view('rank', Uint8Array);             // N, finger flexion ranked within each hand
    const edges = [view('edges_h', Uint16Array), view('edges_r', Uint16Array)];
    const nn = view('nn', Uint16Array);                // nearest robot node of every human node
    const back = view('back', Uint16Array);            // robot node -> the human node shown for it (65535: none)
    const sheetOf = view('sheet', Uint8Array), slotOf = view('slot', Uint8Array);
    const lines = view('lines', Uint16Array);          // the figure's sample of pairs, drawn as faint arcs
    const [TW, TH] = meta.tile;
    const COLS = meta.cols;
    const colour = (i) => meta.turbo[Math.min(meta.turbo.length - 1, (rank[i] * meta.turbo.length) >> 8)];
    const named = meta.named;                          // top to bottom
    const nameOf = new Map(named.map((n) => [n.h, n.name]));
    keyBar.style.background = `linear-gradient(90deg, ${meta.turbo.join(',')})`;

    // neighbours of every node, for the edges lit under the pointer
    const adj = [0, 1].map((s) => {
      const n = s ? NR : NH, e = edges[s], deg = new Uint32Array(n + 1);
      for (let k = 0; k < e.length; k++) deg[e[k] + 1]++;
      for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
      const at = deg.slice(0, n), list = new Uint16Array(e.length);
      for (let k = 0; k < e.length; k += 2) { list[at[e[k]]++] = e[k + 1]; list[at[e[k + 1]]++] = e[k]; }
      return { start: deg, list };
    });
    const pairedRobots = [];
    for (let j = 0; j < NR; j++) if (back[j] !== 65535) pairedRobots.push(j);

    // a fixed shuffle, so no colour ends up on top of the others
    const order = [0, 1].map((s) => {
      const n = s ? NR : NH, a = Uint16Array.from({ length: n }, (_, i) => i);
      let seed = 11 + s;
      for (let i = n - 1; i > 0; i--) { seed = (seed * 16807) % 2147483647; const j = seed % (i + 1); const t = a[i]; a[i] = a[j]; a[j] = t; }
      return a;
    });

    // ---------- pictures: fetched per sheet, a few decoded at a time ----------
    const blobs = new Map(), bitmaps = new Map();
    const blob = (s) => {
      if (!blobs.has(s)) {
        const p = fetch(`${src}pairs_${String(s).padStart(3, '0')}.webp`).then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); });
        p.catch(() => setTimeout(() => blobs.delete(s), 8000));      // a sheet that fails is not asked for again at once
        blobs.set(s, p);
      }
      return blobs.get(s);
    };
    let decoding = 0;
    function need(s) {
      const have = bitmaps.get(s);
      if (have) { bitmaps.delete(s); bitmaps.set(s, have); return have.bmp; }      // most recently used last
      if (decoding >= 2) return null;                  // a fast sweep: the redraw asks again when one of them lands
      const entry = { bmp: null };
      bitmaps.set(s, entry);
      decoding++;
      blob(s).then((b) => createImageBitmap(b)).then((bmp) => {
        decoding--;
        if (bitmaps.get(s) === entry) entry.bmp = bmp; else bmp.close();
        draw();
      }).catch(() => { decoding--; if (bitmaps.get(s) === entry) bitmaps.delete(s); });
      for (const [k, e] of bitmaps) {
        if (bitmaps.size <= KEEP) break;
        if (e.bmp && k !== s && k !== sheetOf[shown]) { e.bmp.close(); bitmaps.delete(k); }
      }
      return null;
    }
    // while someone explores, fetch (not decode) the sheets around the one under the pointer
    const around = (() => {
      const c = Array.from({ length: meta.sheets }, () => [0, 0, 0]);
      for (let i = 0; i < NH; i++) { const k = c[sheetOf[i]]; k[0] += xy[2 * i]; k[1] += xy[2 * i + 1]; k[2]++; }
      return c.map((a, s) => c.map((b, t) => [Math.hypot(a[0] / a[2] - b[0] / b[2], a[1] / a[2] - b[1] / b[2]), t])
        .filter((d) => d[1] !== s).sort((x, y) => x[0] - y[0]).slice(0, 5).map((d) => d[1]));
    })();
    const saver = navigator.connection && navigator.connection.saveData;
    function warm() {
      if (!saver) around[sheetOf[sel]].forEach(blob);
    }

    // ---------- geometry ----------
    let W = 0, H = 0, dpr = 1, R = null, base = null;
    const px = (s, i, g) => g.x + xy[2 * (s ? NH + i : i)] / 32767 * g.w;
    const py = (s, i, g) => g.y + xy[2 * (s ? NH + i : i) + 1] / 32767 * g.h;

    // the height at which a pair's line passes the middle between the graphs: lines above the middle of the graphs
    // bow upward and lines below it bow downward, as in the paper's figure
    function bow(ay, by) {
      const mid = R.gh.y + R.gh.h / 2, half = R.gh.h / 2;
      const u = clamp((mid - (ay + by) / 2) / half, -1, 1);
      return mid - half * (u + 0.8 * u * (1 - Math.abs(u)));
    }

    function measure() {
      // layout sizes, not getBoundingClientRect: the figure may still be mid-way through its entrance transform
      W = grid.offsetWidth; H = grid.offsetHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      R = {};
      for (const k in boxes) { const b = boxes[k]; R[k] = { x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight }; }
      R.stacked = R.hh.y + R.hh.h <= R.gh.y + 1;      // narrow screens: the hands sit above the graphs
      R.node = clamp(R.gh.w / 195, 1.05, 2.1);
      canvas.width = W * dpr; canvas.height = H * dpr;
      base = document.createElement('canvas');
      base.width = canvas.width; base.height = canvas.height;
      const c = base.getContext('2d');
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      // the alignment, shown as in the figure: sampled human nodes joined to their robot node by lines that bow away
      // from the middle
      c.lineWidth = 1; c.globalAlpha = 0.16;
      for (const i of lines) {
        const ax = px(0, i, R.gh), ay = py(0, i, R.gh), bx = px(1, nn[i], R.gr), by = py(1, nn[i], R.gr);
        c.strokeStyle = colour(i);
        c.beginPath(); c.moveTo(ax, ay); c.quadraticCurveTo((ax + bx) / 2, 2 * bow(ay, by) - (ay + by) / 2, bx, by); c.stroke();
      }
      c.globalAlpha = 0.34; c.strokeStyle = '#9a9a9a'; c.lineWidth = 0.5;
      [R.gh, R.gr].forEach((g, s) => {
        const e = edges[s];
        c.beginPath();
        for (let k = 0; k < e.length; k += 2) { c.moveTo(px(s, e[k], g), py(s, e[k], g)); c.lineTo(px(s, e[k + 1], g), py(s, e[k + 1], g)); }
        c.stroke();
      });
      c.globalAlpha = 1;
      [R.gh, R.gr].forEach((g, s) => {
        for (const i of order[s]) { c.fillStyle = colour(s ? NH + i : i); c.beginPath(); c.arc(px(s, i, g), py(s, i, g), R.node, 0, 6.2832); c.fill(); }
      });
    }

    // ---------- state ----------
    let sel = named[0].h;              // the human node of the pair asked for
    let shown = -1;                    // the pair whose pictures are on screen (they follow when their sheet arrives)
    let ring = null;                   // where the two rings are drawn; eases towards the selected nodes
    let raf = 0, visible = false, tourTimer = 0, tourAt = 0, exploring = false;

    function target() {
      return [px(0, sel, R.gh), py(0, sel, R.gh), px(1, nn[sel], R.gr), py(1, nn[sel], R.gr)];
    }

    function draw() {
      if (!R) return;
      const t = target();
      if (!ring || reduced) ring = t;
      let moving = false;
      for (let k = 0; k < 4; k++) { const d = t[k] - ring[k]; if (Math.abs(d) > 0.3) { ring[k] += d * 0.42; moving = true; } else ring[k] = t[k]; }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(base, 0, 0, W, H);

      // the selected nodes' own edges
      ctx.strokeStyle = 'rgba(25,25,25,0.5)'; ctx.lineWidth = 0.8;
      [[0, sel, R.gh], [1, nn[sel], R.gr]].forEach(([s, i, g]) => {
        const a = adj[s];
        ctx.beginPath();
        for (let k = a.start[i]; k < a.start[i + 1]; k++) { ctx.moveTo(px(s, i, g), py(s, i, g)); ctx.lineTo(px(s, a.list[k], g), py(s, a.list[k], g)); }
        ctx.stroke();
      });

      // the figure's three examples stay marked
      for (const n of named) {
        if (n.h === sel) continue;
        for (const [x, y] of [[px(0, n.h, R.gh), py(0, n.h, R.gh)], [px(1, n.r, R.gr), py(1, n.r, R.gr)]]) {
          ctx.beginPath(); ctx.arc(x, y, 4.2, 0, 6.2832);
          ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fill();
          ctx.strokeStyle = INK; ctx.lineWidth = 1.1; ctx.stroke();
        }
      }

      // pictures
      const bmp = need(sheetOf[sel]);
      if (bmp && shown !== sel) shown = sel;
      const sb = shown >= 0 ? (bitmaps.get(sheetOf[shown]) || {}).bmp : null;
      const HAND = R.stacked ? 1 : 0.8;                  // side by side, the hands do not fill their column; stacked, the box itself is smaller
      const fit = (b) => { const k = Math.min(b.w / TW, b.h / TH) * HAND; return { x: b.x + (b.w - TW * k) / 2, y: b.y + (b.h - TH * k) / 2, w: TW * k, h: TH * k }; };
      const fh = fit(R.hh), fr = fit(R.hr);
      if (sb) {
        const k = slotOf[shown], sx = (k % COLS) * TW * 2, sy = Math.floor(k / COLS) * TH;
        ctx.globalAlpha = shown === sel ? 1 : 0.45;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(sb, sx, sy, TW, TH, fh.x, fh.y, fh.w, fh.h);
        ctx.drawImage(sb, sx + TW, sy, TW, TH, fr.x, fr.y, fr.w, fr.h);
        ctx.globalAlpha = 1;
      }

      // hand — node ︵ node — hand: the pair's own line of the alignment, lit
      const [hx, hy, rx, ry] = ring;
      const peak = bow(hy, ry), cx = (hx + rx) / 2, cy = 2 * peak - (hy + ry) / 2;
      ctx.lineCap = 'round';
      for (const [style, width] of [['rgba(255,255,255,0.9)', 5.5], [colour(sel), 2.6]]) {
        ctx.strokeStyle = style; ctx.lineWidth = width;
        ctx.beginPath(); ctx.moveTo(hx, hy); ctx.quadraticCurveTo(cx, cy, rx, ry); ctx.stroke();
      }
      ctx.lineCap = 'butt';
      ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = 1;
      ctx.beginPath();
      if (!R.stacked) {                                  // stacked, each hand sits right above its graph: no leaders
        ctx.moveTo(fh.x + fh.w * 0.9, R.hh.y + R.hh.h / 2); ctx.lineTo(hx, hy);
        ctx.moveTo(fr.x + fr.w * 0.1, R.hr.y + R.hr.h / 2); ctx.lineTo(rx, ry);
      }
      ctx.stroke();
      for (const [x, y] of [[hx, hy], [rx, ry]]) {
        ctx.beginPath(); ctx.arc(x, y, 6.5, 0, 6.2832);
        ctx.fillStyle = '#fff'; ctx.fill();
        ctx.strokeStyle = INK; ctx.lineWidth = 1.8; ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, 2.2, 0, 6.2832); ctx.fillStyle = INK; ctx.fill();
      }
      const label = nameOf.get(sel);
      if (label) {
        const gx = cx, gy = peak;                        // the middle of the pair's line
        ctx.font = `500 ${W < 700 ? 11 : 13}px Geist, "Helvetica Neue", Helvetica, Arial, sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const tw = ctx.measureText(label).width + 14;
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(gx - tw / 2, gy - 11, tw, 22, 11); else ctx.rect(gx - tw / 2, gy - 11, tw, 22);
        ctx.fill();
        ctx.fillStyle = '#2b2b2b';
        ctx.fillText(label, gx, gy + 0.5);
      }
      if (moving && !raf) raf = requestAnimationFrame(() => { raf = 0; draw(); });
    }

    function select(i, spoken) {
      if (i === sel && shown === sel) return;
      sel = i;
      for (const b of chipsEl.children) b.setAttribute('aria-pressed', String(Number(b.dataset.h) === sel));
      if (spoken) said.textContent = `${nameOf.get(sel) || 'Pair'}: human node ${sel}, joined to robot node ${nn[sel]}.`;
      draw();
    }

    // ---------- pointer: the nearest node of the graph under it ----------
    function pick(side, e) {
      const g = side ? R.gr : R.gh;
      const o = grid.getBoundingClientRect();
      const k = W / (o.width || W);
      const x = (e.clientX - o.left) * k, y = (e.clientY - o.top) * k;
      let best = -1, bd = Infinity;
      if (side) {
        for (const j of pairedRobots) { const dx = px(1, j, g) - x, dy = py(1, j, g) - y, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = back[j]; } }
      } else {
        for (let i = 0; i < NH; i++) { const dx = px(0, i, g) - x, dy = py(0, i, g) - y, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } }
      }
      if (best >= 0) { explore(); select(best); warm(); }
    }
    function explore() {
      exploring = true;
      clearTimeout(tourTimer);
      root.classList.add('is-used');
    }
    function rest() {
      exploring = false;
      schedule(IDLE_MS);
    }
    [boxes.gh, boxes.gr].forEach((el, side) => {
      el.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch' || e.buttons) pick(side, e); });
      el.addEventListener('pointerdown', (e) => pick(side, e));
      el.addEventListener('pointerleave', rest);
      el.addEventListener('pointercancel', rest);
    });

    // ---------- the three named pairs: buttons, and a slow tour until someone takes over ----------
    named.forEach((n) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tz-chip'; b.dataset.h = n.h; b.textContent = n.name;
      b.addEventListener('click', () => { explore(); select(n.h, true); rest(); });
      chipsEl.append(b);
    });
    function schedule(ms) {
      clearTimeout(tourTimer);
      if (reduced || !visible || exploring || document.hidden) return;
      tourTimer = setTimeout(() => {
        tourAt = (named.findIndex((n) => n.h === sel) + 1) % named.length;
        select(named[tourAt].h);
        schedule(TOUR_MS);
      }, ms);
    }
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => { visible = e.isIntersecting; schedule(TOUR_MS); }, { threshold: 0.35 }).observe(grid);
    }
    document.addEventListener('visibilitychange', () => schedule(TOUR_MS));

    new ResizeObserver(() => { measure(); ring = null; draw(); }).observe(grid);
    named.forEach((n) => blob(sheetOf[n.h]));
    measure();
    root.classList.add('is-ready');
    select(sel);
    draw();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);
  }
})();
