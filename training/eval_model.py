"""Evaluate a trained YOLO model on the DeepDarts-style test split with the scoring metrics."""
import glob, os, json
import pandas as pd
from darts_scoring import evaluate_image, summarize, CLASS_NAMES

def run_eval(weights, labels_pkl, images_dir, split_folders, imgsz=800, conf=0.1, limit=None, device=None):
    from ultralytics import YOLO
    model = YOLO(weights)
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

if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", required=True); ap.add_argument("--labels", required=True)
    ap.add_argument("--images", required=True); ap.add_argument("--limit", type=int)
    a = ap.parse_args()
    from convert_deepdarts import D1_TEST, D2_TEST
    s, _ = run_eval(a.weights, a.labels, a.images, D1_TEST + D2_TEST, limit=a.limit)
    print(json.dumps(s, indent=2))
