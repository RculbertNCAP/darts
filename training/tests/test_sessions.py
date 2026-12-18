import json, os, sys, zipfile
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from sessions_to_yolo import convert, needs_review


def make_session(path, sid, shots):
    meta = {"session": {"id": sid}, "summary": {}, "shots": []}
    with zipfile.ZipFile(path, "w") as z:
        for s in shots:
            n = f"{s['n']:04d}"
            s = dict(s, afterFile=f"shots/{n}_after.jpg")
            z.writestr(s["afterFile"], b"\xff\xd8jpeg")
            z.writestr(f"labels/{n}_after.txt", "1 0.4 0.1 0.025 0.025\n0 0.5 0.3 0.025 0.025\n")
            meta["shots"].append(s)
        z.writestr("session.json", json.dumps(meta))


def shot(n, turn=1, exact=True, corrected=False, board=(0, -103), fix=None):
    s = {"n": n, "turn": turn, "source": "model", "labelExact": exact, "corrected": corrected,
         "board": {"x": board[0], "y": board[1]}, "pred": {"label": "T20"}, "final": {"label": "T20"}}
    if fix:
        s["fixBoard"] = {"x": fix[0], "y": fix[1]}
    return s


def test_split_by_session_and_frozen(tmp_path):
    d = tmp_path / "s"; d.mkdir()
    make_session(d / "a.zip", "A", [shot(1), shot(2)])
    make_session(d / "b.zip", "B", [shot(1)])
    make_session(d / "c.zip", "C", [shot(1)])
    r = convert(str(d), str(tmp_path / "out"), val_every=2, frozen={"C"})
    splits = {s["id"]: s["split"] for s in r["sessions"]}
    assert splits == {"A": "train", "B": "val", "C": "test"}
    assert r["images"] == {"train": 2, "val": 1, "test": 1}
    assert (tmp_path / "out" / "labels" / "train" / "A__0001_after.txt").exists()
    assert "names:" in (tmp_path / "out" / "data.yaml").read_text()


def test_inexact_and_review(tmp_path):
    d = tmp_path / "s"; d.mkdir()
    far = shot(2, turn=2, corrected=True, fix=(60, -60))      # Fix 60 mm from the model: review, drop its turn
    same_turn = shot(3, turn=2)
    make_session(d / "a.zip", "A", [shot(1, exact=False), far, same_turn, shot(4, turn=3, corrected=True, fix=(2, -101))])
    r = convert(str(d), str(tmp_path / "out"), val_every=0, frozen=set())
    assert r["images"]["train"] == 1  # only shot 4: shot 1 inexact, shots 2 and 3 in the turn under review
    assert r["skipped_inexact"] == 3
    assert [x["n"] for x in r["review"]] == [2]
    assert not needs_review(shot(5, corrected=True, fix=(5, -100)), 20)
