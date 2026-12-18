"""Turn exported camera sessions (darts-session-*.zip) into a YOLO dataset for fine-tuning.

Rules from the roadmap ("Rules that keep the loop honest"):
- Split by session, never by frame, so near-identical frames cannot sit on both sides.
- Sessions listed in frozen_test_sessions.txt are test only, never training.
- A Fix tap far from the model's guess is set aside for review, since a mistaken tap becomes a wrong label.
- Only labels whose dart positions are all known exactly are used (labelExact in session.json).

Standard library only. Usage:
  python sessions_to_yolo.py --sessions DIR_WITH_ZIPS --out DATA_DIR [--val-every 5] [--review-mm 20]
"""
from __future__ import annotations

import argparse
import json
import math
import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
NAMES = "names:\n  0: dart\n  1: cal1\n  2: cal2\n  3: cal3\n  4: cal4\n"


def frozen_sessions(path=os.path.join(HERE, "frozen_test_sessions.txt")):
    if not os.path.exists(path):
        return set()
    with open(path, encoding="utf-8") as f:
        return {ln.strip() for ln in f if ln.strip() and not ln.startswith("#")}


def needs_review(shot: dict, review_mm: float) -> bool:
    """A corrected dart whose Fix tap lands far from where the model put it."""
    if not shot.get("corrected") or shot.get("source") != "model":
        return False
    fb, b = shot.get("fixBoard"), shot.get("board")
    if not fb or not b:
        return False
    return math.hypot(fb["x"] - b["x"], fb["y"] - b["y"]) > review_mm


def split_for(session_id: str, order: int, frozen: set, val_every: int) -> str:
    if session_id in frozen:
        return "test"
    return "val" if val_every and order % val_every == val_every - 1 else "train"


def convert(sessions_dir: str, out: str, val_every: int = 5, review_mm: float = 20.0, frozen=None) -> dict:
    frozen = frozen_sessions() if frozen is None else set(frozen)
    zips = sorted(f for f in os.listdir(sessions_dir) if f.endswith(".zip"))
    report = {"sessions": [], "images": {"train": 0, "val": 0, "test": 0}, "review": [], "skipped_inexact": 0}
    for order, name in enumerate(zips):
        with zipfile.ZipFile(os.path.join(sessions_dir, name)) as z:
            meta = json.loads(z.read("session.json"))
            sid = meta["session"]["id"]
            sp = split_for(sid, order, frozen, val_every)
            report["sessions"].append({"file": name, "id": sid, "split": sp, "shots": len(meta["shots"])})
            os.makedirs(f"{out}/images/{sp}", exist_ok=True)
            os.makedirs(f"{out}/labels/{sp}", exist_ok=True)
            bad_turns = {s["turn"] for s in meta["shots"] if needs_review(s, review_mm)}
            for s in meta["shots"]:
                if needs_review(s, review_mm):
                    report["review"].append({"session": sid, "n": s["n"], "pred": s["pred"]["label"], "final": s["final"]["label"], "file": s.get("afterFile")})
                img, lab = s.get("afterFile"), s.get("afterFile", "").replace("shots/", "labels/").replace(".jpg", ".txt")
                if not img or lab not in z.namelist():
                    continue
                if not s.get("labelExact") or s["turn"] in bad_turns:
                    report["skipped_inexact"] += 1
                    continue
                stem = f"{sid}__{os.path.basename(img)[:-4]}"
                with open(f"{out}/images/{sp}/{stem}.jpg", "wb") as f:
                    f.write(z.read(img))
                with open(f"{out}/labels/{sp}/{stem}.txt", "wb") as f:
                    f.write(z.read(lab))
                report["images"][sp] += 1
    with open(f"{out}/data.yaml", "w", encoding="utf-8") as f:
        f.write(f"path: {os.path.abspath(out)}\ntrain: images/train\nval: images/val\ntest: images/test\n{NAMES}")
    with open(f"{out}/report.json", "w", encoding="utf-8") as f:
        json.dump(report, f, indent=1)
    return report


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--sessions", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--val-every", type=int, default=5)
    ap.add_argument("--review-mm", type=float, default=20.0)
    a = ap.parse_args()
    r = convert(a.sessions, a.out, a.val_every, a.review_mm)
    print(json.dumps({k: r[k] for k in ("images", "skipped_inexact")}, indent=1), f"\n{len(r['review'])} darts to review (see report.json)")
