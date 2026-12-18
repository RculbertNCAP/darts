"""Convert DeepDarts labels.pkl into YOLO detection labels with the official folder splits.

Classes: dart=0, cal1..cal4=1..4. Every point becomes a square box of BOX (fraction of image).
Usage: python convert_deepdarts.py --labels labels.pkl --images CROPPED_DIR --out DATA_DIR [--stride 3]
"""
import argparse, os, shutil
import pandas as pd

BOX = 0.025
D1_VAL = ["d1_02_06_2020", "d1_02_16_2020", "d1_02_22_2020"]
D1_TEST = ["d1_03_03_2020", "d1_03_19_2020", "d1_03_23_2020", "d1_03_27_2020",
           "d1_03_28_2020", "d1_03_30_2020", "d1_03_31_2020"]
D2_VAL = ["d2_02_03_2021", "d2_02_05_2021"]
D2_TEST = ["d2_03_03_2020", "d2_02_10_2021", "d2_02_03_2021_2"]


def split_of(folder):
    if folder in D1_VAL + D2_VAL: return "val"
    if folder in D1_TEST + D2_TEST: return "test"
    return "train"


def yolo_lines(xy):
    out = []
    for i, (x, y) in enumerate(xy):
        cls = i + 1 if i < 4 else 0
        out.append(f"{cls} {x:.6f} {y:.6f} {BOX:.4f} {BOX:.4f}")
    return out


def convert(labels, images, out, stride=1, link=True, limit=None):
    df = pd.read_pickle(labels)
    counts = {"train": 0, "val": 0, "test": 0}
    for (folder), g in df.groupby("img_folder", sort=True):
        sp = split_of(folder)
        g = g.sort_values("img_name")
        if sp == "train" and stride > 1:
            g = g.iloc[::stride]
        for _, r in g.iterrows():
            if limit and counts[sp] >= limit: break
            src = os.path.join(images, folder, r.img_name)
            stem = f"{folder}__{os.path.splitext(r.img_name)[0]}"
            os.makedirs(f"{out}/images/{sp}", exist_ok=True)
            os.makedirs(f"{out}/labels/{sp}", exist_ok=True)
            dst = f"{out}/images/{sp}/{stem}{os.path.splitext(r.img_name)[1]}"
            if os.path.exists(src) and not os.path.exists(dst):
                (os.symlink if link else shutil.copy)(src, dst)
            with open(f"{out}/labels/{sp}/{stem}.txt", "w") as f:
                f.write("\n".join(yolo_lines(r.xy)) + "\n")
            counts[sp] += 1
    with open(f"{out}/data.yaml", "w") as f:
        f.write(f"path: {os.path.abspath(out)}\ntrain: images/train\nval: images/val\ntest: images/test\n"
                "names:\n  0: dart\n  1: cal1\n  2: cal2\n  3: cal3\n  4: cal4\n")
    return counts


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--labels", required=True); ap.add_argument("--images", required=True)
    ap.add_argument("--out", required=True); ap.add_argument("--stride", type=int, default=1)
    ap.add_argument("--limit", type=int, default=None)
    a = ap.parse_args()
    print(convert(a.labels, a.images, a.out, a.stride, limit=a.limit))
