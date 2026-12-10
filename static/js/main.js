(() => {
  'use strict';

  // Clips are looked up by convention, no manifest to edit:
  //   static/videos/tasks/<NN>_<slug>/<method id>.mp4      e.g. static/videos/tasks/06_carrot_flip/geort.mp4
  // A clip that is not there yet shows as "coming soon".
  const VIDEO_ROOT = 'static/videos/tasks';

  const METHODS = [
    { id: 'graphhands', name: 'GraphHands', ours: true },
    { id: 'opt_tuned', name: 'Opt-tuned' },
    { id: 'anyteleop', name: 'AnyTeleop' },
    { id: 'geort', name: 'GeoRT' },
  ];

  // ok: success per method, in the order of METHODS (Table "Dexterous tasks in live teleoperation")
  // corrected: differs from the submitted paper; marked with a dagger that the footnote under the videos explains
  const TASKS = [
    { slug: 'finger_touches', name: 'Finger touches', ok: [1, 0, 0, 0] },
    { slug: 'fists_thumb', name: 'Fists, thumb in and out', ok: [1, 1, 0, 0], corrected: true },
    { slug: 'thin_lid_hold', name: 'Thin lid hold', ok: [1, 1, 0, 0] },
    { slug: 'pen_pinch', name: 'Pen pinch', ok: [1, 1, 0, 0] },
    { slug: 'pen_five_finger_grip', name: 'Pen five-finger grip', ok: [1, 0, 0, 0] },
    { slug: 'carrot_flip', name: 'Carrot flip', ok: [1, 1, 0, 1] },
    { slug: 'plastic_ball_spin', name: 'Plastic ball spin', ok: [1, 1, 1, 1] },
    { slug: 'foam_die_roll', name: 'Foam die roll', ok: [1, 0, 0, 0] },
    { slug: 'cherry_roll', name: 'Cherry roll', ok: [0, 0, 0, 0] },
    { slug: 'tennis_ball_spin', name: 'Tennis ball spin', ok: [1, 0, 1, 0] },
    { slug: 'egg_spin', name: 'Egg spin', ok: [1, 0, 0, 1] },
  ];

  const SPEEDS = [1, 0.5, 0.25];
  const isLocal = ['localhost', '127.0.0.1', '', '[::1]'].includes(location.hostname);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const pad = (n) => String(n).padStart(2, '0');
  const clipPath = (t, m) => `${VIDEO_ROOT}/${pad(t + 1)}_${TASKS[t].slug}/${m.id}.mp4`;

  const list = $('tasklist');
  const tilesEl = $('tiles');
  if (!list || !tilesEl) return;

  let current = 0;
  let wantPlay = !reducedMotion;
  let inView = false;
  let speed = 0;
  let loopTimer = 0;

  // ----- task list (doubles as the results table) -----
  const head = el('div', 'trow head');
  head.append(el('span'), el('span', null, 'Task'));
  METHODS.forEach((m) => {
    const h = el('span', 'mhead');
    const s = el('span');
    const d = el('i', 'dot');
    d.style.setProperty('--c', `var(--m-${m.id})`);
    s.append(d, m.name);
    h.append(s);
    head.append(h);
  });
  list.append(head);

  const rows = TASKS.map((t, i) => {
    const b = el('button', 'trow');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    const name = el('span', 'name', t.name);
    if (t.corrected) name.append(el('sup', 'dagger', '†'));
    b.append(el('span', 'num', i + 1), name);
    t.ok.forEach((ok, k) => {
      const mk = el('span', `mark ${ok ? 'ok' : 'no'}`, ok ? '✓' : '×');
      mk.title = `${METHODS[k].name}: ${ok ? 'success' : 'failure'}`;
      b.append(mk);
    });
    b.addEventListener('click', () => {
      select(i);
      if (matchMedia('(max-width: 960px)').matches) document.querySelector('.stage').scrollIntoView({ block: 'start' });
    });
    list.append(b);
    return b;
  });

  const foot = el('div', 'trow foot');
  foot.append(el('span'), el('span', null, `Successes of ${TASKS.length}`));
  METHODS.forEach((_, k) => foot.append(el('span', 'mark', TASKS.reduce((s, t) => s + t.ok[k], 0))));
  list.append(foot);

  // ----- video tiles -----
  const tiles = METHODS.map((m) => {
    const tile = el('figure', `tile${m.ours ? ' ours' : ''}`);
    const headEl = el('div', 'tile-head');
    const name = el('span', 'tile-name');
    const d = el('i', 'dot');
    d.style.setProperty('--c', `var(--m-${m.id})`);
    name.append(d, m.name);
    const badge = el('span', 'badge');
    headEl.append(name, badge);

    const clip = el('div', 'clip');
    const video = el('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.setAttribute('aria-label', `${m.name} clip`);
    const pending = el('div', 'pending');
    const pendingText = el('span', null, 'Clip coming soon');
    const pendingPath = el('code');
    pending.append(pendingText);
    if (isLocal) pending.append(pendingPath);
    const full = el('button', 'full', '⤢');
    full.type = 'button';
    full.title = 'Full screen';
    full.setAttribute('aria-label', `${m.name}: full screen`);
    full.addEventListener('click', () => {
      if (video.requestFullscreen) video.requestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
    });
    clip.append(video, pending, full);
    tile.append(headEl, clip);
    tilesEl.append(tile);

    video.addEventListener('loadeddata', () => {
      clip.dataset.state = 'ready';
      video.playbackRate = SPEEDS[speed];
      sync();
    });
    video.addEventListener('error', () => { clip.dataset.state = 'missing'; });
    video.addEventListener('ended', onEnded);
    video.addEventListener('click', () => setPlay(!wantPlay));
    return { m, clip, video, badge, pendingPath };
  });

  const ready = () => tiles.filter((t) => t.clip.dataset.state === 'ready').map((t) => t.video);

  function select(i, push = true) {
    current = (i + TASKS.length) % TASKS.length;
    const task = TASKS[current];
    clearTimeout(loopTimer);
    rows.forEach((r, k) => {
      r.setAttribute('aria-selected', k === current ? 'true' : 'false');
      r.tabIndex = k === current ? 0 : -1;
    });
    $('task-title').textContent = task.name;
    tiles.forEach((t, k) => {
      const ok = task.ok[k];
      t.badge.className = `badge ${ok ? 'ok' : 'no'}`;
      t.badge.replaceChildren(el('span', null, ok ? '✓' : '×'), el('span', 'badge-text', ok ? ' Success' : ' Failure'));
      t.clip.dataset.state = 'loading';
      const src = clipPath(current, t.m);
      t.pendingPath.textContent = src;
      t.video.src = src;
      t.video.load();
    });
    if (push) {
      const url = new URL(location.href);
      url.searchParams.set('task', current + 1);
      history.replaceState(null, '', url);
    }
  }

  // Clips of one task can differ in length: each plays through once, then all restart together.
  function onEnded() {
    const vs = ready();
    if (!vs.length || !vs.every((v) => v.ended)) return;
    clearTimeout(loopTimer);
    loopTimer = setTimeout(restart, 700);
  }

  function restart() {
    clearTimeout(loopTimer);
    ready().forEach((v) => { v.currentTime = 0; });
    sync();
  }

  function sync() {
    const play = wantPlay && inView;
    ready().forEach((v) => {
      if (play && !v.ended) v.play().catch(() => {});
      else v.pause();
    });
  }

  function setPlay(on) {
    wantPlay = on;
    const b = $('btn-play');
    b.textContent = on ? 'Pause' : 'Play';
    b.setAttribute('aria-pressed', String(on));
    if (on && ready().length && ready().every((v) => v.ended)) restart();
    else sync();
  }

  $('btn-play').addEventListener('click', () => setPlay(!wantPlay));
  $('btn-restart').addEventListener('click', () => { restart(); if (!wantPlay) setPlay(true); });
  $('btn-prev').addEventListener('click', () => select(current - 1));
  $('btn-next').addEventListener('click', () => select(current + 1));
  $('btn-speed').addEventListener('click', (e) => {
    speed = (speed + 1) % SPEEDS.length;
    e.currentTarget.textContent = `${SPEEDS[speed]}×`;
    tiles.forEach((t) => { t.video.playbackRate = SPEEDS[speed]; });
  });

  list.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    select(current + step);
    rows[current].focus();
  });

  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    sync();
  }, { threshold: 0.25 }).observe(tilesEl);

  setPlay(wantPlay);
  const fromUrl = parseInt(new URL(location.href).searchParams.get('task'), 10);
  select(fromUrl >= 1 && fromUrl <= TASKS.length ? fromUrl - 1 : 0, false);

  // ----- hero reel: a few GraphHands clips, one after the other -----
  // task: index into TASKS; from: where in the clip the reel starts (the task comparison below always plays the
  // whole clip); secs: how long it stays on screen (to the end of the clip if that comes first)
  const REEL = [
    // tennis ball first: the clip with the most movement. From 16.3 s: the thumb lets go, the ball rolls across the
    // hand and is pushed back up, and the logo ends upside down (16.7 to 19.5 s); then the ball is rolled once more
    // until the logo faces the camera, fully upside down (22 to 24.5 s). Not earlier than 16.3 s: the ball drops a
    // little inside the hand at 15.8 to 16.0 s, and before that turns and tries that fall back alternate (turns at 1 to
    // 2 s and 6.8 to 8.6 s, tries at 4 to 5.5 s and 13 to 15 s). The camera loses focus at 20.4 s, so the second half
    // is a little soft; stop at 24.7 s, before the focus starts to hunt back and forth
    { task: 9, from: 5.4, secs: 5.1 },
    { task: 10, from: 7.7, secs: 5.5 },     // egg: from the last attempt through the turn upright; stop at 10.1 s, before the egg sags a little at 10.2 s
    { task: 5, from: 1.4, secs: 10.4 },     // carrot flip: skip the first 1.4 s, where it is held and only shifts slightly; then to the end of the clip
    { task: 6, from: 2.1, secs: 4.4 },      // plastic ball: from its second turn (the first ends at 2.2 s); stop before the fade to the second take at 7.3 s
    // foam die: the first take only, from just before the thumb opens until the six stands turned by a quarter; stop
    // at 4.8 s, where the take freezes and then fades into the second take
    { task: 7, from: 1.5, secs: 3.6 },
    { task: 3, secs: 6.2 },
  ];
  const reel = $('reel-video');
  const ticksEl = $('reel-ticks');
  const reelTask = $('reel-task');
  if (reel && ticksEl && reelTask) {
    let at = -1;
    let reelInView = false;
    const ticks = REEL.map((r, i) => {
      const b = el('button');
      b.type = 'button';
      b.tabIndex = -1;
      const track = el('i');
      const fill = el('b');
      track.append(fill);
      b.append(track);
      b.addEventListener('click', () => show(i));
      ticksEl.append(b);
      return { b, fill };
    });

    const reelSync = () => {
      if (reelInView && !reducedMotion) reel.play().catch(() => {});
      else reel.pause();
    };

    function show(i) {
      at = (i + REEL.length) % REEL.length;
      const t = REEL[at].task;
      ticks.forEach((k, n) => {
        k.b.classList.toggle('done', n < at);
        k.fill.style.setProperty('--p', 0);
      });
      reelTask.textContent = TASKS[t].name;
      reelTask.dataset.task = t;
      reel.classList.add('is-out');
      const from = REEL[at].from || 0;
      reel.src = clipPath(t, METHODS[0]) + (from ? `#t=${from}` : '');
      reel.load();
    }

    reel.addEventListener('loadeddata', () => { reel.classList.remove('is-out'); reelSync(); });
    reel.addEventListener('loadedmetadata', () => {
      const from = REEL[at].from || 0;
      if (from && reel.currentTime < from - 0.1) reel.currentTime = from;      // where the #t fragment is not honoured
    });
    // The bar follows the clip's clock on every frame drawn: 'timeupdate' alone fires only about four times a
    // second, which made it advance in steps. 'timeupdate' still moves the reel on when the tab is in the background.
    const progress = () => {
      const from = REEL[at].from || 0;
      const len = Math.min(REEL[at].secs, (reel.duration || from + REEL[at].secs) - from);
      const t = reel.currentTime - from;
      ticks[at].fill.style.setProperty('--p', Math.min(1, Math.max(0, t) / len).toFixed(4));
      if (t >= len) show(at + 1);
    };
    let frame = 0;
    const follow = () => {
      frame = 0;
      if (reel.paused || reel.ended) return;
      if (!reel.classList.contains('is-out')) progress();
      frame = requestAnimationFrame(follow);
    };
    reel.addEventListener('playing', () => { if (!frame) frame = requestAnimationFrame(follow); });
    reel.addEventListener('timeupdate', progress);
    reel.addEventListener('ended', () => show(at + 1));
    reel.addEventListener('error', () => { if (REEL.length > 1) setTimeout(() => show(at + 1), 800); });
    reelTask.addEventListener('click', () => select(Number(reelTask.dataset.task)));

    new IntersectionObserver(([entry]) => {
      reelInView = entry.isIntersecting;
      reelSync();
    }, { threshold: 0.2 }).observe(reel);

    if (reducedMotion) reel.preload = 'auto';
    show(0);
  }

  // ----- clips that play by themselves -----
  // such a clip plays while it is in view and rests on its last frame for a moment, where the outcome shows, before it
  // starts again; a click pauses it. With reduced motion it stays an ordinary video with controls
  const HOLD = 1100;      // ms on the last frame
  const liveClip = video => {
    const c = { video, inView: false, paused: false, timer: 0 };
    c.rest = () => {
      clearTimeout(c.timer);
      c.timer = 0;
    };
    c.sync = () => {
      if (c.inView && !c.paused && !reducedMotion) {
        if (!c.timer) video.play().catch(() => {});
      } else {
        c.rest();
        video.pause();
      }
    };
    if (!reducedMotion) {
      video.controls = false;
      video.loop = false;
      video.addEventListener('ended', () => {
        c.timer = setTimeout(() => {
          c.timer = 0;
          video.currentTime = 0;
          c.sync();
        }, HOLD);
      });
      video.addEventListener('click', () => {
        c.paused = !c.paused;
        c.sync();
      });
    }
    new IntersectionObserver(([entry]) => {
      c.inView = entry.isIntersecting;
      c.sync();
    }, { threshold: 0.4 }).observe(video);
    return c;
  };

  const replayDemo = $('replay-demo');
  if (replayDemo) {
    liveClip(replayDemo);
    if (!reducedMotion) replayDemo.parentElement.classList.add('is-live');
  }

  // ----- simulation clips -----
  // each clip is one video of five views; narrow screens get the file with the views stacked in two rows
  const simclips = $('simclips');
  if (simclips) {
    const narrow = matchMedia('(max-width: 760px)');
    const clips = [...simclips.querySelectorAll('video')].map(liveClip);
    const layout = () => {
      simclips.classList.toggle('tall', narrow.matches);
      for (const c of clips) {
        const src = `static/videos/sim/${c.video.dataset.clip}_${narrow.matches ? 'tall' : 'wide'}.mp4`;
        if (c.video.getAttribute('src') !== src) {
          c.rest();
          c.video.src = src;
        }
        c.sync();
      }
    };
    if (!reducedMotion) simclips.classList.add('is-live');
    narrow.addEventListener('change', layout);
    layout();
  }

  // ----- BibTeX -----
  const copy = $('btn-copy');
  if (copy) {
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('bib-text').textContent);
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Select and copy';
      }
      setTimeout(() => { copy.textContent = 'Copy'; }, 1600);
    });
  }
})();
