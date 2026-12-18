"""Board geometry and scoring for darts, calibrated from four wire points.

Conventions: angles are degrees clockwise from the top of the board, board
coordinates are millimetres with x to the right and y downward, and the board
centre is (0, 0).

The four calibration points sit on the outer edge of the double ring at the
wires between 5|20, 17|3, 8|11 and 13|6 (classes cal1..cal4). Their
positions in the image give a homography to the flat board, and every dart tip
is then scored in board coordinates.

This file has no dependency except numpy, so the same logic can be ported
line by line to JavaScript for the phone app.
"""
from __future__ import annotations

import itertools
import math

import numpy as np

SEG = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]
R_BULL_IN, R_BULL_OUT = 6.35, 15.9
R_TREBLE_IN, R_TREBLE_OUT = 99.0, 107.0
R_DOUBLE_IN, R_DOUBLE_OUT = 162.0, 170.0
RADII = (R_BULL_IN, R_BULL_OUT, R_TREBLE_IN, R_TREBLE_OUT, R_DOUBLE_IN, R_DOUBLE_OUT)
CAL_ANGLES = (351.0, 171.0, 261.0, 81.0)  # cal1..cal4
CLASS_NAMES = ["dart", "cal1", "cal2", "cal3", "cal4"]


def _canon(angle_deg: float, r: float = R_DOUBLE_OUT):
    a = math.radians(angle_deg)
    return (r * math.sin(a), -r * math.cos(a))


CAL_CANON = np.array([_canon(a) for a in CAL_ANGLES], dtype=float)


def homography(src, dst=CAL_CANON):
    """3x3 homography mapping four src points to four dst points."""
    a, b = [], []
    for (x, y), (u, v) in zip(src, dst):
        a.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        b.append(u)
        a.append([0, 0, 0, x, y, 1, -v * x, -v * y])
        b.append(v)
    h = np.linalg.solve(np.array(a, float), np.array(b, float))
    return np.append(h, 1.0).reshape(3, 3)


def apply_h(h, pts):
    pts = np.asarray(pts, float).reshape(-1, 2)
    if len(pts) == 0:
        return np.zeros((0, 2))
    p = np.c_[pts, np.ones(len(pts))] @ h.T
    return p[:, :2] / p[:, 2:3]


def locate(x: float, y: float) -> dict:
    """Score a point given in board millimetres. margin = distance to the nearest wire."""
    r = math.hypot(x, y)
    a = (math.degrees(math.atan2(x, -y)) + 360.0) % 360.0
    num = SEG[int(((a + 9.0) % 360.0) // 18.0)]
    if r <= R_BULL_IN:
        num, mult = 25, 2
    elif r <= R_BULL_OUT:
        num, mult = 25, 1
    elif r > R_DOUBLE_OUT:
        num, mult = 0, 0
    elif R_TREBLE_IN <= r <= R_TREBLE_OUT:
        mult = 3
    elif r >= R_DOUBLE_IN:
        mult = 2
    else:
        mult = 1
    radial = min(abs(r - b) for b in RADII)
    if r > R_BULL_OUT:
        off = a % 18.0
        off = min(off, 18.0 - off)  # 0 at a segment centre, 9 at a wire
        angular = r * math.radians(9.0 - off)
    else:
        angular = math.inf
    return {"num": num, "mult": mult, "score": num * mult, "r": r, "margin": min(radial, angular)}


def label(seg: dict) -> str:
    if seg["num"] == 0:
        return "Miss"
    if seg["num"] == 25:
        return "Bull" if seg["mult"] == 2 else "25"
    return "SDT"[seg["mult"] - 1] + str(seg["num"])


# ----- calibration points from detections -----

def pick_cal(dets):
    """Highest-confidence detection for each calibration class. dets: dicts with cls, conf, x, y."""
    best = [None] * 4
    conf = [-1.0] * 4
    for d in dets:
        if d["cls"] in CLASS_NAMES[1:]:
            k = CLASS_NAMES.index(d["cls"]) - 1
            if d["conf"] > conf[k]:
                conf[k] = d["conf"]
                best[k] = (d["x"], d["y"])
    return best


def fill_missing_cal(cal):
    """If exactly one calibration point is missing, rebuild it from the opposite pair.
    cal1/cal2 and cal3/cal4 are diagonal opposites. Returns 4 points or None."""
    miss = [k for k, p in enumerate(cal) if p is None]
    if not miss:
        return [tuple(p) for p in cal]
    if len(miss) > 1:
        return None
    k = miss[0]
    opp = {0: 1, 1: 0, 2: 3, 3: 2}[k]
    other = (2, 3) if k in (0, 1) else (0, 1)
    c = ((cal[other[0]][0] + cal[other[1]][0]) / 2.0, (cal[other[0]][1] + cal[other[1]][1]) / 2.0)
    out = list(cal)
    out[k] = (2 * c[0] - cal[opp][0], 2 * c[1] - cal[opp][1])
    return [tuple(p) for p in out]


# ----- evaluation of one image -----

def _match(gt_b, pr_b, max_mm=50.0):
    """Pair ground-truth and predicted darts by nearest board position (n <= 3)."""
    if len(gt_b) == 0 or len(pr_b) == 0:
        return []
    best, best_cost = [], None
    n = min(len(gt_b), len(pr_b))
    for gi in itertools.combinations(range(len(gt_b)), n):
        for pi in itertools.permutations(range(len(pr_b)), n):
            d = [float(np.hypot(*(gt_b[g] - pr_b[p]))) for g, p in zip(gi, pi)]
            cost = sum(min(x, max_mm) for x in d)
            if best_cost is None or cost < best_cost:
                best_cost, best = cost, [(g, p, x) for g, p, x in zip(gi, pi, d)]
    return [(g, p, x) for g, p, x in best if x <= max_mm]


def evaluate_image(gt_xy, dets, conf_dart=0.3, max_darts=3):
    """gt_xy: normalised image points, first four calibration then darts.
    dets: detections as dicts (cls, conf, x, y) in the same normalised units."""
    gt = np.asarray(gt_xy, float)
    gt_darts = gt[4:]
    h_gt = homography(gt[:4])
    gt_b = apply_h(h_gt, gt_darts)
    gt_seg = [locate(*p) for p in gt_b]
    out = {"n_gt": len(gt_seg), "cal_ok": False, "records": [], "missed": len(gt_seg),
           "phantom": 0, "gt_total": sum(s["score"] for s in gt_seg), "pred_total": None}
    cal = fill_missing_cal(pick_cal(dets))
    if cal is None:
        return out
    out["cal_ok"] = True
    h_pr = homography(cal)
    pd_ = sorted((d for d in dets if d["cls"] == "dart" and d["conf"] >= conf_dart),
                 key=lambda d: -d["conf"])[:max_darts]
    pr_b = apply_h(h_pr, [(d["x"], d["y"]) for d in pd_])
    pr_seg = [locate(*p) for p in pr_b]
    out["pred_total"] = sum(s["score"] for s in pr_seg)
    pairs = _match(gt_b, pr_b)
    for g, p, dist in pairs:
        out["records"].append({
            "correct": (gt_seg[g]["num"], gt_seg[g]["mult"]) == (pr_seg[p]["num"], pr_seg[p]["mult"]),
            "err_mm": dist, "margin": pr_seg[p]["margin"], "conf": pd_[p]["conf"],
            "gt": label(gt_seg[g]), "pred": label(pr_seg[p]),
        })
    out["missed"] = len(gt_seg) - len(pairs)
    out["phantom"] = len(pd_) - len(pairs)
    return out


def summarize(results, margins=(0.5, 1.0, 2.0, 3.0, 5.0)):
    """Aggregate evaluate_image results into the metrics used by the roadmap."""
    n_img = len(results)
    n_gt = sum(r["n_gt"] for r in results)
    recs = [rec for r in results for rec in r["records"]]
    correct = sum(rec["correct"] for rec in recs)
    exact = sum(1 for r in results if r["cal_ok"] and r["missed"] == 0 and r["phantom"] == 0
                and all(x["correct"] for x in r["records"]))
    total_ok = sum(1 for r in results if r["cal_ok"] and r["pred_total"] == r["gt_total"])
    s = {
        "images": n_img, "gt_darts": n_gt,
        "calibration_ok": sum(r["cal_ok"] for r in results) / max(n_img, 1),
        "per_dart_accuracy": correct / max(n_gt, 1),
        "image_exact": exact / max(n_img, 1),
        "image_total_score": total_ok / max(n_img, 1),
        "missed_per_dart": sum(r["missed"] for r in results) / max(n_gt, 1),
        "phantom_per_image": sum(r["phantom"] for r in results) / max(n_img, 1),
        "flag_table": [],
    }
    for m in margins:
        flagged = [x for x in recs if x["margin"] < m]
        unflagged = [x for x in recs if x["margin"] >= m]
        s["flag_table"].append({
            "flag_if_margin_mm_below": m,
            "flag_rate": len(flagged) / max(n_gt, 1),
            "silent_error_rate": sum(not x["correct"] for x in unflagged) / max(n_gt, 1),
            "errors_caught": sum(not x["correct"] for x in flagged) / max(sum(not x["correct"] for x in recs), 1),
        })
    return s
