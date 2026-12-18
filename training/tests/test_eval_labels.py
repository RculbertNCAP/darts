import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from eval_model import gt_from_label


def test_gt_from_label(tmp_path):
    p = tmp_path / "a.txt"
    p.write_text("1 0.4 0.1 0.025 0.025\n2 0.6 0.9 0.025 0.025\n3 0.1 0.6 0.025 0.025\n4 0.9 0.4 0.025 0.025\n0 0.5 0.3 0.025 0.025\n")
    gt = gt_from_label(str(p))
    assert gt[:4] == [(0.4, 0.1), (0.6, 0.9), (0.1, 0.6), (0.9, 0.4)] and gt[4] == (0.5, 0.3)
    p.write_text("1 0.4 0.1 0.025 0.025\n0 0.5 0.3 0.025 0.025\n")
    assert gt_from_label(str(p)) is None
