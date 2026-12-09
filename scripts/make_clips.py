"""Cut the task clips for the project page from the original recordings.

    python3 scripts/make_clips.py --src /path/to/originals [--only anyteleop] [--task 06] [--framing zoom|full]

The originals (HDR phone recordings, 4K or 1080p) are not part of the repository. --src is a folder with one
subfolder per method, holding the files named in SOURCES, e.g. <src>/anyteleop/IMG_8208.MOV.

Each clip is written to static/videos/tasks/<NN>_<task>/<method>.mp4, where the page looks for it. A clip is one or
more segments (file, start, end) in seconds of the original; several segments are joined with a short fade and are
used when more than one attempt is worth showing. A fourth value, (file, start, end, hold), keeps the segment's last
frame on screen for that many extra seconds.

Every clip is re-encoded without audio and without the phone's metadata (which includes the GPS position), converted
from HDR to SDR, and by default reframed: the robot hand fills the picture and the operator's glove is an inset.
"""
import argparse
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "static" / "videos" / "tasks"

SOURCES = {
    "anyteleop": {"A": "IMG_8205.MOV", "B": "IMG_8208.MOV", "C": "IMG_8209.MOV"},
    "opt_tuned": {"A": "IMG_8210.MOV", "B": "IMG_7925.MOV", "C": "IMG_7926.MOV"},
    # A: day 1, all tasks. B, C, D: day 2 retakes (foam die; foam die; foam die and tennis ball).
    "geort": {"A": "IMG_7930.MOV", "B": "IMG_8216.MOV", "C": "IMG_8217.MOV", "D": "IMG_8218.MOV"},
    # A, B: day 1 (touches, fists, lid, pens, carrot; carrot, ball, die, cherry, tennis ball). C to H: day 2 retakes
    # (carrot; carrot; foam die; tennis ball; egg; thin lid).
    "graphhands": {"A": "IMG_7932.MOV", "B": "IMG_7933.MOV", "C": "IMG_8226.MOV", "D": "IMG_8227.MOV",
                   "E": "IMG_8228.MOV", "F": "IMG_8230.MOV", "G": "IMG_8231.MOV", "H": "IMG_8234.MOV"},
}

# method -> task folder -> segments (source key, start s, end s). Outcome shown, as claimed in the paper, in the comment.
CLIPS = {
    "anyteleop": {
        "01_finger_touches": [("A", 15.3, 24.8)],            # failure: thumb never reaches any of the four fingertips
        "02_fists_thumb": [("A", 24.8, 32.3)],               # failure: thumb stays out for both the thumb-out and the thumb-in fist
        "03_thin_lid_hold": [("B", 23.6, 29.3)],             # failure: cannot take the lid; it is withdrawn
        "04_pen_pinch": [("B", 46.2, 52.5)],                 # failure: fingers curl, thumb does not close on the pen
        "05_pen_five_finger_grip": [("B", 77.5, 84.2)],      # failure: pen slides out of the closed hand after release
        "06_carrot_flip": [("B", 120.7, 124.3), ("B", 130.6, 138.5)],   # failure: dropped in two attempts
        "07_plastic_ball_spin": [("B", 184.0, 194.5)],       # success
        "08_foam_die_roll": [("B", 242.5, 252.8)],           # failure: die never turns to a new face, then drops
        "09_cherry_roll": [("B", 271.3, 273.7), ("B", 282.7, 285.3), ("B", 296.7, 300.9)],  # failure: dropped in all three attempts
        "10_tennis_ball_spin": [("C", 35.5, 46.0)],          # success: the logo turns by about half a revolution
        "11_egg_spin": [("C", 61.9, 66.3), ("C", 72.6, 80.5)],  # failure: dropped in two attempts
    },
    "opt_tuned": {
        "01_finger_touches": [("A", 13.6, 22.9)],            # failure: the only pass; thumb and fingertips do not meet cleanly
        "02_fists_thumb": [("A", 22.9, 31.0)],               # success (rescored from the video): the only trial, thumb-out fist then thumb-in fist
        "03_thin_lid_hold": [("A", 42.4, 50.4)],             # success: lid held unaided for about 2.5 s
        "04_pen_pinch": [("A", 59.9, 69.6)],                 # success: pen held unaided for about 3 s
        "05_pen_five_finger_grip": [("A", 84.8, 95.8)],      # failure claimed; the only trial keeps the pen, which swings upright at 92 s
        "06_carrot_flip": [("B", 32.0, 43.4)],               # success: the carrot turns end over end (it is dropped later, at 46 s)
        "07_plastic_ball_spin": [("B", 95.5, 106.5)],        # success: second trial, ball held and worked for 26 s
        "08_foam_die_roll": [("B", 128.4, 134.5), ("B", 153.4, 159.3)],   # failure: dropped in both attempts
        "09_cherry_roll": [("B", 176.8, 185.8)],             # failure: the only attempt, dropped after 6 s
        "10_tennis_ball_spin": [("C", 20.0, 24.8), ("C", 35.4, 43.4)],    # failure: dropped in both attempts
        "11_egg_spin": [("C", 61.6, 67.9), ("C", 89.0, 95.3)],            # failure: dropped in both attempts
    },
    "geort": {
        "01_finger_touches": [("A", 10.6, 19.4)],            # failure: only pass
        "02_fists_thumb": [("A", 19.6, 26.6)],               # failure (rescored from the video): only trial
        "03_thin_lid_hold": [("A", 50.0, 55.6)],             # failure: never held unaided
        "04_pen_pinch": [("A", 75.0, 77.8), ("A", 86.2, 92.6)],   # failure
        "05_pen_five_finger_grip": [("A", 108.9, 115.0)],    # failure
        "06_carrot_flip": [("A", 157.4, 163.6)],             # success claimed; dropped at 165 s
        "07_plastic_ball_spin": [("A", 195.5, 206.5)],       # success
        "08_foam_die_roll": [("C", 10.6, 19.0), ("C", 27.4, 34.0)],   # failure (day 2)
        "09_cherry_roll": [("A", 326.6, 330.8), ("A", 339.4, 343.2), ("A", 354.8, 358.2)],   # failure
        "10_tennis_ball_spin": [("D", 104.2, 111.55), ("D", 122.5, 128.95)],   # failure (day 2)
        "11_egg_spin": [("A", 434.0, 445.0)],                # success claimed; dropped at 453 s
    },
    "graphhands": {
        "01_finger_touches": [("A", 7.6, 16.4)],             # success: thumb meets index, middle, ring and little finger in turn
        "02_fists_thumb": [("A", 16.4, 22.7)],               # success: thumb-out fist, then thumb-in fist; ends on the open hand
        "03_thin_lid_hold": [("H", 33.6, 41.6), ("A", 49.1, 55.0)],   # success, on both days: lid held unaided for 4 s, then taken back
        "04_pen_pinch": [("A", 66.8, 73.0)],                 # success: pen held unaided for about 2.5 s, then taken back
        "05_pen_five_finger_grip": [("A", 81.2, 85.4)],      # success: pen held unaided; cut before the hand leaves the pose
        "06_carrot_flip": [("C", 84.7, 96.5)],               # success (day 2): the carrot turns end over end in the hand, once
        "07_plastic_ball_spin": [("B", 203.6, 211.1), ("B", 162.8, 174.5)],   # success, two trials: the seam turns; each ends on a steady hold
        "08_foam_die_roll": [("E", 91.9, 96.7, 0.6), ("E", 105.6, 109.9)],   # success (day 2), two trials: the 6 and the 4 turned in place by a quarter turn
        "09_cherry_roll": [("B", 433.6, 441.0), ("B", 469.5, 478.9)],   # failure: dropped after 6 s and after 16 s
        "10_tennis_ball_spin": [("F", 451.0, 477.0)],        # success (day 2): the logo turns upside down, half a revolution
        "11_egg_spin": [("G", 188.0, 199.3)],                # success (day 2): the egg turns between lying and upright, three times
    },
}

# Framing windows (w, h, x, y), in pixels of a 3840x2160 frame; 1080p originals are scaled to match. The camera and
# the operator sat differently in each recording, so a window is looked up for (method, task, source key), then for
# (method, task), then for (method, source key), then for the method.
MAIN = {                           # robot hand, with room below it for a dropped object
    "anyteleop": (2112, 1188, 220, 200),
    ("opt_tuned", "A"): (2112, 1188, 60, 440),
    "opt_tuned": (2112, 1188, 200, 380),
    ("geort", "A"): (2112, 1188, 80, 300),
    "geort": (2112, 1188, 80, 400),
    "graphhands": (2112, 1188, 40, 420),
}
GLOVE = {                          # operator's glove
    "anyteleop": (1728, 1080, 2080, 960),
    ("anyteleop", "05_pen_five_finger_grip"): (1280, 800, 2560, 1360),
    ("anyteleop", "07_plastic_ball_spin"): (1280, 800, 2560, 1360),
    ("opt_tuned", "A"): (1728, 1080, 2000, 1020),
    ("opt_tuned", "B"): (1728, 1080, 2000, 960),
    ("opt_tuned", "C"): (1728, 1080, 2000, 1080),
    ("opt_tuned", "09_cherry_roll"): (1728, 1080, 1800, 1080),
    "geort": (1728, 1080, 2112, 1080),
    ("geort", "07_plastic_ball_spin"): (1280, 800, 2560, 1360),
    "graphhands": (1728, 1080, 2112, 1000),
    ("graphhands", "01_finger_touches"): (1856, 1160, 1984, 860),
    ("graphhands", "03_thin_lid_hold"): (1728, 1080, 1800, 800),
    ("graphhands", "03_thin_lid_hold", "A"): (1856, 1160, 1984, 760),
    ("graphhands", "04_pen_pinch"): (1728, 1080, 2112, 880),
    ("graphhands", "05_pen_five_finger_grip"): (1728, 1080, 2112, 960),
    ("graphhands", "06_carrot_flip"): (1280, 800, 2560, 1100),
    ("graphhands", "07_plastic_ball_spin"): (1536, 960, 1960, 1100),
    ("graphhands", "08_foam_die_roll"): (1536, 960, 2300, 1200),
    ("graphhands", "09_cherry_roll"): (1536, 960, 2100, 1080),
    ("graphhands", "10_tennis_ball_spin"): (1536, 960, 2200, 1080),
    ("graphhands", "11_egg_spin"): (1280, 800, 2560, 1200),
}

W, H, FPS = 1280, 720, 30
INSET_W, INSET_H, BORDER, MARGIN = 400, 250, 3, 14
FADE = 0.2
# The recordings are HLG; reading the transfer as BT.709 and converting only the primaries gives the SDR picture.
SDR = "in_transfer=bt709:out_transfer=bt709:out_primaries=bt709:out_color_matrix=bt709"


def window(table, method, task, key, width):
    """The window for this clip, in pixels of an original that is `width` wide."""
    w = table.get((method, task, key)) or table.get((method, task)) or table.get((method, key)) or table[method]
    return tuple(2 * round(v * width / 3840 / 2) for v in w)


def source_width(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width",
                          "-of", "csv=p=0", str(path)], capture_output=True, text=True, check=True).stdout
    return int(out.strip().split(",")[0])


def chain(i, n, dur, hold, framing, main, glove):
    """Filter chain for input i of n: reframe, convert to SDR, hold the last frame, fade at the joins."""
    if framing == "full":
        f = f"[{i}:v]fps={FPS},scale={W}:{H}:flags=lanczos:{SDR}[s{i}]"
    else:
        mw, mh, mx, my = main
        gw, gh, gx, gy = glove
        f = (f"[{i}:v]fps={FPS},split[m{i}][g{i}];"
             f"[m{i}]crop={mw}:{mh}:{mx}:{my},scale={W}:{H}:flags=lanczos:{SDR}[mm{i}];"
             f"[g{i}]crop={gw}:{gh}:{gx}:{gy},scale={INSET_W}:{INSET_H}:flags=lanczos:{SDR},"
             f"pad={INSET_W + 2 * BORDER}:{INSET_H + 2 * BORDER}:{BORDER}:{BORDER}:white[gg{i}];"
             f"[mm{i}][gg{i}]overlay=W-w-{MARGIN}:H-h-{MARGIN}[s{i}]")
    fades = []
    if hold:
        fades.append(f"tpad=stop_mode=clone:stop_duration={hold:.3f}")
    if i > 0:
        fades.append(f"fade=t=in:st=0:d={FADE}")
    if i < n - 1:
        fades.append(f"fade=t=out:st={dur + hold - FADE:.3f}:d={FADE}")
    return f + ";" + f"[s{i}]{','.join(fades) or 'null'}[v{i}]"


def make(method, task, segments, src, framing):
    out = OUT / task / f"{method}.mp4"
    out.parent.mkdir(parents=True, exist_ok=True)
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
    chains = []
    for i, (key, start, end, *hold) in enumerate(segments):
        hold = hold[0] if hold else 0
        path = src / method / SOURCES[method][key]
        if not path.is_file():
            sys.exit(f"missing original: {path}")
        cmd += ["-ss", f"{start}", "-t", f"{end - start:.3f}", "-i", str(path)]
        width = source_width(path)
        chains.append(chain(i, len(segments), end - start, hold, framing,
                            window(MAIN, method, task, key, width), window(GLOVE, method, task, key, width)))
    n = len(segments)
    graph = ";".join(chains) + ";" + "".join(f"[v{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=0,format=yuv420p[v]"
    cmd += ["-filter_complex", graph, "-map", "[v]", "-an", "-map_metadata", "-1", "-map_chapters", "-1",
            "-c:v", "libx264", "-preset", "slow", "-crf", "23", "-profile:v", "high", "-pix_fmt", "yuv420p",
            "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
            "-movflags", "+faststart", str(out)]
    subprocess.run(cmd, check=True)
    total = sum(e - s + sum(hold) for _, s, e, *hold in segments)
    print(f"{out.relative_to(ROOT)}  {total:.1f} s, {n} segment{'s' if n > 1 else ''}, {out.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--src", required=True, type=Path, help="folder with the original recordings, one subfolder per method")
    ap.add_argument("--only", help="one method, e.g. anyteleop")
    ap.add_argument("--task", help="only tasks whose folder name starts with this, e.g. 06")
    ap.add_argument("--framing", choices=["zoom", "full"], default="zoom",
                    help="zoom: robot hand with the glove as an inset (default); full: the whole camera frame")
    a = ap.parse_args()
    for method, tasks in CLIPS.items():
        if a.only and method != a.only:
            continue
        for task, segments in tasks.items():
            if a.task and not task.startswith(a.task):
                continue
            make(method, task, segments, a.src, a.framing)
