import math, os, sys
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from darts_scoring import *

def test_basic_segments():
    assert locate(0, -103)["num"] == 20 and locate(0, -103)["mult"] == 3
    assert (locate(0, -166)["num"], locate(0, -166)["mult"]) == (20, 2)
    assert (locate(0, -134)["num"], locate(0, -134)["mult"]) == (20, 1)
    assert (locate(103, 0)["num"], locate(103, 0)["mult"]) == (6, 3)
    assert (locate(0, 103)["num"], locate(0, 103)["mult"]) == (3, 3)
    assert (locate(-103, 0)["num"], locate(-103, 0)["mult"]) == (11, 3)
    assert (locate(0, 0)["num"], locate(0, 0)["mult"]) == (25, 2)
    assert (locate(0, -10)["num"], locate(0, -10)["mult"]) == (25, 1)
    assert locate(0, -180)["score"] == 0

def test_every_segment_centre():
    for i, n in enumerate(SEG):
        a = math.radians(i * 18)
        for r, m in ((130, 1), (103, 3), (166, 2)):
            s = locate(r * math.sin(a), -r * math.cos(a))
            assert (s["num"], s["mult"]) == (n, m), (n, r)

def test_margin():
    # on a wire between 20 and 1 (9 degrees) the margin is ~0
    a = math.radians(9)
    assert locate(130 * math.sin(a), -130 * math.cos(a))["margin"] < 1e-6
    assert locate(0, -134)["margin"] > 20  # middle of the 107..162 single band is 27 from both

def test_homography_roundtrip_with_perspective():
    # a made-up camera: project board points, then recover them from the 4 calibration points
    src = np.array([(math.sin(math.radians(t)) * 170, -math.cos(math.radians(t)) * 170) for t in CAL_ANGLES])
    P = np.array([[0.9, 0.2, 400], [-0.15, 0.7, 380], [0.0004, 0.0009, 1.0]])
    def proj(p): 
        v = P @ np.array([p[0], p[1], 1.0]); return v[:2] / v[2]
    cal_img = [proj(p) for p in src]
    H = homography(cal_img)
    for i, n in enumerate(SEG):
        for r, m in ((130, 1), (103, 3), (166, 2)):
            a = math.radians(i * 18)
            b = (r * math.sin(a), -r * math.cos(a))
            back = apply_h(H, [proj(b)])[0]
            s = locate(*back)
            assert (s["num"], s["mult"]) == (n, m)

def test_fill_missing_cal():
    cal = [(0.435, 0.129), (0.565, 0.871), (0.129, 0.565), (0.871, 0.435)]
    for k in range(4):
        c = list(cal); c[k] = None
        f = fill_missing_cal(c)
        assert np.allclose(f[k], cal[k], atol=1e-3)
    assert fill_missing_cal([None, None, cal[2], cal[3]]) is None

def test_evaluate_image_perfect():
    cal = [(0.435, 0.129), (0.565, 0.871), (0.129, 0.565), (0.871, 0.435)]
    dart = (0.527, 0.199)
    gt = cal + [dart]
    dets = [dict(cls=CLASS_NAMES[i + 1], conf=0.9, x=p[0], y=p[1]) for i, p in enumerate(cal)]
    dets.append(dict(cls="dart", conf=0.8, x=dart[0], y=dart[1]))
    r = evaluate_image(gt, dets)
    assert r["cal_ok"] and r["missed"] == 0 and r["phantom"] == 0 and r["records"][0]["correct"]
    s = summarize([r])
    assert s["per_dart_accuracy"] == 1.0 and s["image_exact"] == 1.0

def test_missed_and_phantom():
    cal = [(0.435, 0.129), (0.565, 0.871), (0.129, 0.565), (0.871, 0.435)]
    gt = cal + [(0.527, 0.199), (0.423, 0.434)]
    dets = [dict(cls=CLASS_NAMES[i + 1], conf=0.9, x=p[0], y=p[1]) for i, p in enumerate(cal)]
    dets.append(dict(cls="dart", conf=0.8, x=0.527, y=0.199))
    dets.append(dict(cls="dart", conf=0.7, x=0.6, y=0.7))  # phantom
    r = evaluate_image(gt, dets)
    assert r["missed"] == 1 and r["phantom"] == 1

if __name__ == "__main__":
    for k, v in list(globals().items()):
        if k.startswith("test_"):
            v(); print("ok", k)
