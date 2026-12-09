"""Data for the interactive teaser: both posture graphs of the paper's teaser figure, and for every human node the
human hand and the robot hand GraphHands outputs for it, drawn the way the figure draws its three examples.

Run with the graph-hands environment, from the graph-hands checkout, with the hand models available to it (the
human hand template and the robot hand's URDF meshes; that code's own configuration says where it looks for them):

    cd ../graph-hands && PYTHONPATH=$PWD/src .venv/bin/python \
        ../GraphHands/scripts/make_teaser_pairs.py ../GraphHands/static/data/teaser [--probe DIR | --graphs-only]

Uses the figure's own code (RSS_graphhands/scripts/make_teaser.py) for the graph layout, the pairing and the hand
models, so the page and the paper show the same thing.

A pair is a human node, its nearest robot node in the trained latent, and two pictures: the node's human posture
(the recorded glove frame of that node closest to the node's pose) and the robot posture the distilled network
outputs for that frame. The figure's three named examples keep the frames and the drawing choices of the figure.

Written: teaser.json + teaser.bin (graphs, pairing, where each picture is) and pairs_NN.webp (pictures, in sheets of
neighbouring nodes so that the page only fetches the part of the graph being looked at).
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(sys.argv[1])
PROBE = Path(sys.argv[sys.argv.index("--probe") + 1]) if "--probe" in sys.argv else None
GRAPHS_ONLY = "--graphs-only" in sys.argv             # rewrite teaser.json and teaser.bin, keep the pictures
PAPER = Path(__file__).resolve().parents[2] / "RSS_graphhands" / "scripts"
sys.path.insert(0, str(PAPER))
sys.argv = [sys.argv[0], str(OUT)]                    # make_teaser reads its output folder on import
import make_teaser as T                               # noqa: E402
from matplotlib import colormaps                      # noqa: E402

TILE_W, TILE_H = 320, 400                             # one hand, in picture pixels
SS = 3                                                # supersampling per axis
COLS, ROWS = 4, 4                                     # pairs per sheet: 16 (a decoded sheet is 16 MB in the browser)
QUALITY = 80


# ------------------------------------------------------------------ renderer
def view_matrix(rx, ry, rz=0.0):
    a, b, c = np.deg2rad([rx, ry, rz])
    Rx = np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])
    Ry = np.array([[np.cos(b), 0, np.sin(b)], [0, 1, 0], [-np.sin(b), 0, np.cos(b)]])
    Rz = np.array([[np.cos(c), -np.sin(c), 0], [np.sin(c), np.cos(c), 0], [0, 0, 1]])
    return Rz @ Rx @ Ry


_bary = {}


def bary(k):
    """Barycentric grid on a triangle, k steps per edge, corners and edges included."""
    if k not in _bary:
        i, j = np.meshgrid(np.arange(k + 1), np.arange(k + 1), indexing="ij")
        m = i + j <= k
        u, v = i[m] / k, j[m] / k
        _bary[k] = np.stack([1 - u - v, u, v], 1)
    return _bary[k]


KEY = np.array([-0.45, 0.55, 0.70]); KEY /= np.linalg.norm(KEY)
FILL = np.array([0.60, -0.10, 0.50]); FILL /= np.linalg.norm(FILL)
HALF = KEY + np.array([0, 0, 1.0]); HALF /= np.linalg.norm(HALF)


def render(parts, R, centre, px_per_m):
    """Shaded orthographic picture of mesh parts, with the lighting of the paper's figure. Surfaces are sampled
    densely (closer than one supersampled pixel) and the nearest sample of every pixel is kept. RGBA, uint8."""
    Wp, Hp = TILE_W * SS, TILE_H * SS
    s = px_per_m * SS
    P, Cc, Z = [], [], []
    for Vx, F, C, smooth in parts:
        Vr = Vx @ R.T
        tri = Vr[F]
        fn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
        fn /= np.linalg.norm(fn, axis=1, keepdims=True) + 1e-12
        keep = fn[:, 2] > -0.02
        tri, fn_k, Fk = tri[keep], fn[keep], F[keep]
        base = C[Fk]                                          # (n, 3, 3) vertex colours
        vn = T.vertex_normals(Vr, F)[Fk] if smooth else None
        edge = np.max([np.linalg.norm(tri[:, a, :2] - tri[:, b, :2], axis=1) for a, b in ((0, 1), (1, 2), (2, 0))], 0)
        k_need = np.maximum(1.0, edge * s / 0.7)           # grid steps per edge: samples closer than a pixel
        k_lvl = np.minimum(np.ceil(2 ** (np.ceil(np.log2(k_need) * 4) / 4)).astype(int), 724)   # in steps of 19 %
        for k in np.unique(k_lvl):
            m = k_lvl == k
            B = bary(int(k))                                   # (b, 3)
            pts = np.einsum("bk,nkd->nbd", B, tri[m]).reshape(-1, 3)
            col = np.einsum("bk,nkd->nbd", B, base[m]).reshape(-1, 3)
            if smooth:
                n = np.einsum("bk,nkd->nbd", B, vn[m]).reshape(-1, 3)
                n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
            else:
                n = np.repeat(fn_k[m], len(B), 0)
            lam = 0.30 + 0.62 * np.clip(n @ KEY, 0, 1) + 0.20 * np.clip(n @ FILL, 0, 1)
            spec = 0.18 * np.clip(n @ HALF, 0, 1) ** 24
            rim = 0.10 * (1 - np.clip(n[:, 2], 0, 1)) ** 3
            P.append(pts[:, :2]); Z.append(pts[:, 2])
            Cc.append(np.clip(col * lam[:, None] + spec[:, None] + rim[:, None], 0, 1))
    P, Z, Cc = np.concatenate(P), np.concatenate(Z), np.concatenate(Cc)
    ix = np.floor((P[:, 0] - centre[0]) * s + Wp / 2).astype(int)
    iy = np.floor(Hp / 2 - (P[:, 1] - centre[1]) * s).astype(int)
    ok = (ix >= 0) & (ix < Wp) & (iy >= 0) & (iy < Hp)
    clipped = int((~ok).sum())
    idx, Z, Cc = (iy * Wp + ix)[ok], Z[ok], Cc[ok]
    o = np.argsort(Z, kind="stable")                           # nearest last: it is the one that stays
    img = np.zeros((Hp * Wp, 4), np.float32)
    img[idx[o], :3] = Cc[o]
    img[idx[o], 3] = 1.0
    img = img.reshape(Hp, Wp, 4)
    img[..., :3] *= img[..., 3:]                               # average premultiplied, so edges do not darken
    img = img.reshape(TILE_H, SS, TILE_W, SS, 4).mean((1, 3))
    a = img[..., 3:]
    img[..., :3] = np.where(a > 0, img[..., :3] / np.maximum(a, 1e-6), 0)
    return (np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8), clipped


def human_parts(kp63):
    Vx, F = T.M.mano_mesh(kp63)
    Vx = Vx.astype(np.float64)
    return [(Vx, np.asarray(F), np.repeat(T.SKIN[None], len(Vx), 0), True)]


def bounds(parts, R):
    xy = np.concatenate([p[0] @ R.T for p in parts])[:, :2]
    return np.r_[xy.min(0), xy.max(0)]


def pair_bounds(p):
    hp, Rh, rp, Rr = p
    return np.stack([bounds(hp, Rh), bounds(rp, Rr)])


# ------------------------------------------------------------------ data
def main():
    hands, lay, nn = T.load()
    h, r = hands["human"], hands["orca"]
    n_h, n_r = h["n"], r["n"]
    ck = T.torch.load(T.TEACHER / "gnn_teacher.pt", map_location="cpu", weights_only=False)
    rt = T.MLPRetargeter(str(T.STUDENT))

    # the frame of each node: the recorded frame closest to the node's pose
    node_pose = np.asarray(ck["node_poses_human"], np.float64)
    frame = np.full(n_h, -1)
    best = np.full(n_h, np.inf)
    d = np.linalg.norm(h["poses"] - node_pose[h["ids"]], axis=1)
    for f, (i, di) in enumerate(zip(h["ids"], d)):
        if di < best[i]:
            best[i], frame[i] = di, f
    assert (frame >= 0).all(), "a human node without a recorded frame"
    named = {}
    for name, f in T.FRAMES.items():
        i = int(h["ids"][f])
        frame[i] = f
        named[i] = name

    R_all, R_open = view_matrix(*T.VIEW), view_matrix(*T.VIEW_OPEN_H)
    f_open = T.FRAMES["open"]
    q_of = lambda kp: np.asarray(rt.retarget(kp.reshape(21, 3), canonicalize=False)).reshape(-1)[:17]
    r_scale = T.robot_scale(q_of(h["poses"][f_open]), h["poses"][f_open])   # robot size fixed by the open hand

    q_all = {}                                         # robot output of every node's frame (computed here: workers
    def pair(i):                                       # only do geometry)
        kp = h["poses"][frame[i]]
        name = named.get(i)
        if i not in q_all:
            q_all[i] = q_of(kp)
        hp = human_parts(T.natural_finger(kp) if name == "pinch" else kp)
        rp = T.robot_parts(q_all[i], kp, r_scale, all_joints=name == "open")
        return hp, R_open if name == "open" else R_all, rp, R_all

    if PROBE:
        import time
        sel = np.r_[sorted(named), np.random.default_rng(1).choice(n_h, 21, replace=False)]
        centre, px_per_m = picture_frame(np.stack([pair_bounds(pair(int(i))) for i in sel]))
        PROBE.mkdir(parents=True, exist_ok=True)
        t0 = time.time()
        sheet = Image.new("RGBA", (TILE_W * 2 * 6, TILE_H * 4), (255, 255, 255, 255))
        for k, i in enumerate(sel):
            sheet.alpha_composite(Image.fromarray(tile(pair(i), centre, px_per_m)[0]),
                                  ((k % 6) * TILE_W * 2, (k // 6) * TILE_H))
        print(f"{(time.time() - t0) / len(sel):.2f} s per pair")
        sheet.convert("RGB").save(PROBE / "probe.png")
        return

    for i in range(n_h):
        q_all[i] = q_of(h["poses"][frame[i]])

    # ---- graphs, in the frame of the figure (both graphs share one frame, padded by 3 %)
    lo, hi = lay.min(0), lay.max(0)                     # (named apart from the picture frame below)
    pad = (hi - lo) * 0.03
    unit = (lay - (lo - pad)) / (hi - lo + 2 * pad)
    unit[:, 1] = 1 - unit[:, 1]                         # screen coordinates: y down
    xy = np.round(unit * 32767).astype("<i2")
    xy_h = unit[:n_h]

    # ---- sheets of neighbouring nodes: split the human graph along x and y in turn until a sheet holds <= 48
    per = COLS * ROWS
    sheets = []

    def split(ids, axis):
        if len(ids) <= per:
            sheets.append(ids)
            return
        ids = ids[np.argsort(xy_h[ids, axis], kind="stable")]
        half = int(np.ceil(len(ids) / per / 2)) * per     # keep the left part a whole number of sheets
        split(ids[:half], 1 - axis)
        split(ids[half:], 1 - axis)
    split(np.arange(n_h), 0)
    sheet_of, slot_of = np.zeros(n_h, np.uint8), np.zeros(n_h, np.uint8)
    for s, ids in enumerate(sheets):
        sheet_of[ids], slot_of[ids] = s, np.arange(len(ids))
    print(len(sheets), "sheets", flush=True)

    import multiprocessing as mp
    T.torch.set_num_threads(1)
    T.robot_link_parts()                                # load the meshes once, before the workers are forked
    global _job
    ctx = mp.get_context("fork")

    _job = lambda i: pair_bounds(pair(i))
    with ctx.Pool(WORKERS) as pool:
        boxes = np.stack(pool.map(_call, range(n_h), chunksize=8))
    centre, px_per_m = picture_frame(boxes)

    OUT.mkdir(parents=True, exist_ok=True)
    for old in [] if GRAPHS_ONLY else OUT.glob("pairs_*.webp"):
        old.unlink()

    def make_sheet(s):
        ids = sheets[s]
        img = Image.new("RGBA", (TILE_W * 2 * COLS, TILE_H * int(np.ceil(len(ids) / COLS))), (0, 0, 0, 0))
        clipped = 0
        for k, i in enumerate(ids):
            t, c = tile(pair(int(i)), centre, px_per_m)
            clipped += c
            img.paste(Image.fromarray(t), ((k % COLS) * TILE_W * 2, (k // COLS) * TILE_H))
        img.save(OUT / f"pairs_{s:03d}.webp", quality=QUALITY, method=6)
        return clipped
    _job = make_sheet
    if not GRAPHS_ONLY:
        with ctx.Pool(WORKERS) as pool:
            clipped = sum(pool.map(_call, range(len(sheets)), chunksize=1))
        print("samples outside the picture frame:", clipped)

    # ---- binary: positions, colours, edges, pairing
    cmap = colormaps[T.CMAP]
    rank = np.r_[T.V.rank01(h["flex"]), T.V.rank01(r["flex"])]
    eh, er = (np.stack(hand["edges"], 1).astype("<u2") for hand in (h, r))
    # robot node -> the human node shown when it is pointed at: of the human nodes it is nearest to, the closest
    z = np.load(sorted(T.glob.glob(str(T.TEACHER / "snap_ep*.npz")))[-1])
    dist = np.linalg.norm(z["z_h"] - z["z_o"][nn], axis=1)
    back = np.full(n_r, 65535, "<u2")
    for i in np.argsort(-dist):
        back[nn[i]] = i
    print("robot nodes that are some human node's nearest:", int((back != 65535).sum()), "of", n_r)
    lines = np.random.default_rng(3).choice(n_h, 170, replace=False).astype("<u2")   # the figure's sample of pairs
    blocks = [("xy", xy), ("rank", np.round(rank * 255).astype(np.uint8)), ("edges_h", eh), ("edges_r", er),
              ("nn", nn.astype("<u2")), ("back", back), ("sheet", sheet_of), ("slot", slot_of), ("lines", lines)]
    meta, buf = {}, b""
    for name, arr in blocks:
        buf += b"\0" * (-len(buf) % 2)
        meta[name] = [len(buf), int(arr.size)]
        buf += arr.tobytes()
    (OUT / "teaser.bin").write_bytes(buf)
    order = sorted(named, key=lambda i: xy_h[i, 1])
    info = dict(nh=int(n_h), nr=int(n_r), blocks=meta, tile=[TILE_W, TILE_H], cols=COLS, sheets=len(sheets),
                turbo=["#%02x%02x%02x" % tuple(int(round(c * 255)) for c in cmap(k / 39)[:3]) for k in range(40)],
                named=[dict(name=T.NAMES[named[i]], h=int(i), r=int(nn[i])) for i in order])
    (OUT / "teaser.json").write_text(json.dumps(info, separators=(",", ":")))
    total = sum(p.stat().st_size for p in OUT.glob("pairs_*.webp"))
    print("pictures", round(total / 1e6, 2), "MB | bin", len(buf), "bytes | named", info["named"])


_job = None
WORKERS = 14


def _call(x):
    return _job(x)


def picture_frame(boxes):
    """Where the pictures look: one frame for the human hands and one for the robot hands, each wide enough for
    every posture, both at the same scale. boxes: (n, 2, 4) lo and hi of the human and the robot hand of each pair."""
    lo, hi = boxes[:, :, :2].min(0), boxes[:, :, 2:].max(0)
    for k, name in enumerate(("human", "robot")):
        print(name, "hands extend from", lo[k], "to", hi[k], "| 1st/99th percentile",
              np.percentile(boxes[:, k, :2], 1, axis=0), np.percentile(boxes[:, k, 2:], 99, axis=0))
    size = (hi - lo).max(0)
    return (lo + hi) / 2, min(TILE_W / size[0], TILE_H / size[1]) / 1.03


def tile(p, centre, px_per_m):
    hp, Rh, rp, Rr = p
    a, ca = render(hp, Rh, centre[0], px_per_m)
    b, cb = render(rp, Rr, centre[1], px_per_m)
    return np.concatenate([a, b], 1), ca + cb


if __name__ == "__main__":
    main()
