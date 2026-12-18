"""Evaluate a trained YOLO model on the DeepDarts-style test split with the scoring metrics."""
import glob, os, json
from darts_scoring import evaluate_image, summarize, CLASS_NAMES

def run_eval(weights, labels_pkl, images_dir, split_folders, imgsz=800, conf=0.1, limit=None, device=None):
    from ultralytics import YOLO
    model = YOLO(weights)
    import pandas as pd  # only needed for the DeepDarts labels
    df = pd.read_pickle(labels_pkl)
    df = df[df.img_folder.isin(split_folders)].sort_values(["img_folder", "img_name"])
    if limit: df = df.iloc[:: max(1, len(df) // limit)]
    results = []
    for _, r in df.iterrows():
        p = os.path.join(images_dir, r.img_folder, r.img_name)
        if not os.path.exists(p): continue
        out = model.predict(p, imgsz=imgsz, conf=conf, verbose=False, device=device)[0]
        dets = []
        for b in out.boxes:
            x, y, _, _ = b.xywhn[0].tolist()
            dets.append(dict(cls=CLASS_NAMES[int(b.cls)], conf=float(b.conf), x=x, y=y))
        results.append(evaluate_image(r.xy, dets))
    return summarize(results), results

def gt_from_label(path):
    """Ground truth from one of our YOLO label files (classes cal1..cal4 = 1..4, dart = 0):
    the four calibration points then the darts, as evaluate_image expects. None if a cal point is missing."""
    cal, darts = [None] * 4, []
    with open(path, encoding="utf-8") as f:
        for ln in f:
            p = ln.split()
            if len(p) < 3:
                continue
            c, x, y = int(p[0]), float(p[1]), float(p[2])
            if c == 0:
                darts.append((x, y))
            elif 1 <= c <= 4:
                cal[c - 1] = (x, y)
    return None if any(v is None for v in cal) else cal + darts


def run_eval_dir(weights, images_dir, labels_dir, imgsz=800, conf=0.1, device=None):
    """Evaluate on a folder of our own session images (e.g. the frozen test split from sessions_to_yolo)."""
    from ultralytics import YOLO
    model = YOLO(weights)
    results = []
    for img in sorted(glob.glob(os.path.join(images_dir, "*.jpg"))):
        gt = gt_from_label(os.path.join(labels_dir, os.path.basename(img)[:-4] + ".txt"))
        if gt is None:
            continue
        out = model.predict(img, imgsz=imgsz, conf=conf, verbose=False, device=device)[0]
        dets = [dict(cls=CLASS_NAMES[int(b.cls)], conf=float(b.conf), x=b.xywhn[0][0].item(), y=b.xywhn[0][1].item()) for b in out.boxes]
        results.append(evaluate_image(gt, dets))
    return summarize(results), results


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", required=True); ap.add_argument("--labels", required=True)
    ap.add_argument("--images", required=True); ap.add_argument("--limit", type=int)
    a = ap.parse_args()
    from convert_deepdarts import D1_TEST, D2_TEST
    s, _ = run_eval(a.weights, a.labels, a.images, D1_TEST + D2_TEST, limit=a.limit)
    print(json.dumps(s, indent=2))
