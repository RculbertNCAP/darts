"""Builds darts_phase1.ipynb. Modules are inlined with %%writefile so the notebook is self-contained."""
import nbformat as nbf, pathlib
here = pathlib.Path(__file__).parent
nb = nbf.v4.new_notebook(); C = nb.cells
md = lambda s: C.append(nbf.v4.new_markdown_cell(s)); code = lambda s: C.append(nbf.v4.new_code_cell(s))

md("# Darts scoring: Phase 1 baseline\nTrains a YOLO detector on the DeepDarts dataset (CC BY 4.0, McNally et al. 2021) and scores it with the project metrics.\n\n"
   "**Use a GPU runtime** (Runtime > Change runtime type > T4). Set `QUICK = False` for the full run.\n\n"
   "Licence note: Ultralytics is AGPL-3.0. This notebook is for the baseline only; the shipped model is retrained with a permissive detector.")
code("QUICK = True   # True: ~15 epochs, every 3rd training frame. False: full run\nEPOCHS = 15 if QUICK else 60\nSTRIDE = 3 if QUICK else 1\nIMGSZ = 800\nMODEL = 'yolov8s.pt'")
code("!pip -q install ultralytics onnx onnxruntime gdown pandas\nfrom google.colab import drive\ndrive.mount('/content/drive')\n!mkdir -p /content/drive/MyDrive/darts")
for f in ["darts_scoring.py", "convert_deepdarts.py", "eval_model.py", "sessions_to_yolo.py"]:
    code(f"%%writefile {f}\n" + (here / f).read_text())
code("# DeepDarts labels and the authors' cropped images (800x800)\n!git clone -q --depth 1 https://github.com/wmcnally/deep-darts /content/dd\n"
     "!gdown --fuzzy 'https://drive.google.com/file/d/1eB-ITZHsygXwIyIaTiiR58A_p76yBIxI/view?usp=sharing' -O /content/cropped.zip\n"
     "!unzip -q -o /content/cropped.zip -d /content/cropped\n!find /content/cropped -maxdepth 3 -type d | head -20")
code("# Set IMAGES to the folder that directly contains d1_02_06_2020 etc.\nIMAGES = '/content/cropped'\nimport os\nfor root, dirs, _ in os.walk('/content/cropped'):\n    if 'd1_02_06_2020' in dirs: IMAGES = root; break\nprint(IMAGES)\nfrom convert_deepdarts import convert\nprint(convert('/content/dd/dataset/labels.pkl', IMAGES, '/content/data', stride=STRIDE))")
code("from ultralytics import YOLO\nmodel = YOLO(MODEL)\nmodel.train(data='/content/data/data.yaml', epochs=EPOCHS, imgsz=IMGSZ, batch=16, project='/content/drive/MyDrive/darts/runs', name='phase1', exist_ok=True,\n            fliplr=0.0, flipud=0.0, mosaic=0.0, mixup=0.0, degrees=5, translate=0.05, scale=0.1, hsv_h=0.01, hsv_s=0.4, hsv_v=0.3, patience=10)")
code("from eval_model import run_eval\nfrom convert_deepdarts import D1_TEST, D2_TEST\nimport json\nW = '/content/drive/MyDrive/darts/runs/phase1/weights/best.pt'\nfor name, folders in [('D1 test (face-on)', D1_TEST), ('D2 test (varied angles)', D2_TEST)]:\n    s, _ = run_eval(W, '/content/dd/dataset/labels.pkl', IMAGES, folders)\n    print(name); print(json.dumps(s, indent=2))")
md("The `flag_table` shows, for each wire-margin threshold, what share of darts would be flagged for confirmation and what share of darts would still be wrong without a flag. That is the confidence-flag test from the roadmap.")
code("import onnxruntime as ort, numpy as np, time\nm = YOLO(W); p = m.export(format='onnx', imgsz=IMGSZ, simplify=True)\nsess = ort.InferenceSession(p); x = np.random.rand(1,3,IMGSZ,IMGSZ).astype('float32')\nt=time.time(); [sess.run(None, {sess.get_inputs()[0].name: x}) for _ in range(5)]; print('ms per image', (time.time()-t)/5*1000)\n!cp {p} /content/drive/MyDrive/darts/darts_phase1.onnx")
import sys; sys.path.insert(0, str(here)); import phase3_cells; phase3_cells.add(md, code)
nbf.write(nb, here / "darts_phase1.ipynb"); print("wrote notebook,", len(C), "cells")
