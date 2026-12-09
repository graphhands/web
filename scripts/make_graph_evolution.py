"""Data for the "two graphs through training" scroll scene: the human and the robot posture graph in the
teacher's shared latent at every epoch the teacher dumped (GH_SNAP_EPOCHS), in the layout of the paper's figure
(visualization: model_architectures.distilled_gnn.viz_graph_measures, paper: RSS_graphhands/scripts/make_figures.py).

Run with the graph-hands environment, from the graph-hands checkout:

    cd ../graph-hands && .venv/bin/python ../GraphHands/scripts/make_graph_evolution.py <teacher dir> ../GraphHands/static/data

Writes
    graph_evolution.json   epochs, node counts, the four measures and their agreement rho per epoch, byte layout
    graph_evolution.bin    int16 node positions per epoch, uint8 node colour ranks per measure, uint16 edges

Layout: the last epoch in the first two principal directions of BOTH graphs' latents together, as in the paper; each
earlier epoch in the flat view of its own four leading principal directions closest to the view of the epoch after it
(orthogonal Procrustes, so consecutive epochs are seen from the same side); every epoch scaled per axis so the two
graphs together fill the frame. rho: each human node is matched to its nearest robot node in that epoch's latent; Spearman
rank correlation of the two nodes' values of the measure.
"""
import glob
import json
import sys
from pathlib import Path

import numpy as np
import torch
from scipy.spatial import cKDTree
from scipy.stats import spearmanr

from hand_utils.posture_classification import heuristic as heur
from model_architectures.distilled_gnn import viz_graph_measures as V

TEACHER, OUT = Path(sys.argv[1]), Path(sys.argv[2])
MEASURES = [("flex", "Finger flexion"), ("closure", "Thumb–index closure"), ("thumb", "Thumb flexion"),
            ("splay", "Finger splay")]
MAX_EDGES = 9000          # drawn per hand; the graphs have ~21k and ~25k
VIEW_DIMS = 4             # principal directions an epoch's 2-D view is chosen from


def main():
    ck = torch.load(TEACHER / "gnn_teacher.pt", map_location="cpu", weights_only=False)
    snaps = [(int(Path(s).stem[-4:]), np.load(s)) for s in sorted(glob.glob(str(TEACHER / "snap_ep*.npz")))]
    epochs = [e for e, _ in snaps]
    hands = {}
    for k in ("human", "orca"):
        fr = np.load(TEACHER / f"frames_{k}.npz")
        kp = heur.as_keypoints(fr["poses"])
        ids = fr["node_ids"].astype(np.int64)
        n = len(ck[f"node_poses_{k}"])
        cal = heur.calibrate(kp)
        hands[k] = dict(n=n, frames=len(ids), vals={m: V.node_mean(v, ids, n) for m, v in V.frame_measures(kp, cal).items()},
                        edges=np.stack(V.edges(ck[f"adjacency_{k}"]), 1))
    n_h, n_o = hands["human"]["n"], hands["orca"]["n"]

    rho = {m: [] for m, _ in MEASURES}
    for _, z in snaps:
        assert z["z_h"].shape[0] == n_h and z["z_o"].shape[0] == n_o
        nn = cKDTree(z["z_o"]).query(z["z_h"])[1]
        for m, _ in MEASURES:
            rho[m].append(round(float(spearmanr(hands["human"]["vals"][m], hands["orca"]["vals"][m][nn]).statistic), 4))

    # layouts. Last epoch: the first two principal directions of both graphs' latents together (the paper's view).
    # Every earlier epoch: the flat view of its own VIEW_DIMS leading principal directions that is closest to the
    # view of the epoch after it (orthogonal Procrustes). Plain per-epoch 2-D PCA flips between epochs whenever
    # the second and third direction change places, which reads as the graph collapsing and unfolding.
    pcs = []
    for _, z in snaps:
        Z = np.vstack([z["z_h"], z["z_o"]]).astype(np.float64)
        Z -= Z.mean(0)
        pcs.append(Z @ np.linalg.svd(Z, full_matrices=False)[2][:VIEW_DIMS].T)
    unit = lambda Y: Y / np.sqrt((Y ** 2).sum(1).mean())
    lay = [None] * len(snaps)
    lay[-1] = unit(pcs[-1][:, :2])
    for k in range(len(snaps) - 2, -1, -1):
        u, _, vt = np.linalg.svd(pcs[k].T @ lay[k + 1], full_matrices=False)
        lay[k] = unit(pcs[k] @ (u @ vt))
    pos = np.stack([Y / (np.abs(Y).max(0) * 1.06) for Y in lay])                 # (E, N, 2) in (-1, 1)
    pos = np.round(pos * 32767).astype("<i2")

    rank = np.stack([np.concatenate([V.rank01(hands["human"]["vals"][m]), V.rank01(hands["orca"]["vals"][m])])
                     for m, _ in MEASURES])
    rank = np.round(rank * 255).astype(np.uint8)                                 # (M, N)

    rng = np.random.default_rng(0)
    edges = {}
    for k in ("human", "orca"):
        e = hands[k]["edges"]
        if len(e) > MAX_EDGES:
            e = e[np.sort(rng.choice(len(e), MAX_EDGES, replace=False))]
        edges[k] = e.astype("<u2")

    parts, layout, off = [], {}, 0
    for name, arr in [("pos", pos), ("rank", rank), ("edges_h", edges["human"]), ("edges_o", edges["orca"])]:
        b = arr.tobytes()
        b += b"\0" * (-len(b) % 2)                                              # keep every block 2-byte aligned
        layout[name] = dict(offset=off, shape=list(arr.shape), dtype=str(arr.dtype))
        parts.append(b)
        off += len(b)

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "graph_evolution.bin").write_bytes(b"".join(parts))
    meta = dict(epochs=epochs, n_human=n_h, n_robot=n_o,
                frames_human=hands["human"]["frames"], frames_robot=hands["orca"]["frames"],
                edges_human=int(len(hands["human"]["edges"])), edges_robot=int(len(hands["orca"]["edges"])),
                measures=[dict(key=m, name=t, rho=rho[m]) for m, t in MEASURES], layout=layout)
    (OUT / "graph_evolution.json").write_text(json.dumps(meta, separators=(",", ":")))
    print(f"{len(epochs)} epochs, {n_h} + {n_o} nodes, {off / 1e3:.0f} kB")
    for m, t in MEASURES:
        print(f"  {t:22s}", "  ".join(f"ep{e}: {v:.2f}" for e, v in zip(epochs, rho[m])))


if __name__ == "__main__":
    main()
