"""Phase 3 cells for darts_phase1.ipynb: fine-tune on Ryan's own exported sessions. Used by make_notebook.py."""

MD = (
    "## Phase 3: fine-tune on your own sessions\n"
    "Put exported `darts-session-*.zip` files in `MyDrive/darts/sessions`. Sessions named in `frozen_test_sessions.txt` "
    "(the first developer test run) are only ever used for testing. A dart whose Fix tap lands far from the model's guess "
    "is listed for review, and its turn is not trained on.\n\n"
    "Set `FT_VERSION` to the next free number: model files are versioned and never overwritten."
)

PREPARE = '''FT_VERSION = 2
SESS = '/content/drive/MyDrive/darts/sessions'
os.makedirs(SESS, exist_ok=True)
# One session id per line, e.g. 20261220-191500. Keep the file in MyDrive/darts so it survives between runs.
FROZEN = '/content/drive/MyDrive/darts/frozen_test_sessions.txt'
open(FROZEN, 'a').close()
from sessions_to_yolo import convert, frozen_sessions
r = convert(SESS, '/content/own', val_every=5, frozen=frozen_sessions(FROZEN))
print(json.dumps(r['images']), r['skipped_inexact'], 'skipped as inexact')
for x in r['review']:
    print('REVIEW', x)'''

TRAIN = '''# Own sessions plus the DeepDarts training set, so the model adapts to this board without forgetting the rest
own_val = '/content/own/images/val'
val = own_val if os.path.isdir(own_val) and os.listdir(own_val) else '/content/data/images/val'
with open('/content/ft.yaml', 'w') as f:
    f.write(f"train: [/content/data/images/train, /content/own/images/train]\\nval: {val}\\n"
            "names:\\n  0: dart\\n  1: cal1\\n  2: cal2\\n  3: cal3\\n  4: cal4\\n")
ft = YOLO(W)
ft.train(data='/content/ft.yaml', epochs=5 if QUICK else 20, imgsz=IMGSZ, batch=16, lr0=0.002,
         project='/content/drive/MyDrive/darts/runs', name=f'ft_V{FT_VERSION}', exist_ok=True,
         fliplr=0.0, flipud=0.0, mosaic=0.0, mixup=0.0, degrees=5, translate=0.05, scale=0.1, hsv_h=0.01, hsv_s=0.4, hsv_v=0.3)'''

COMPARE = '''# Current model against the fine-tuned one, on your frozen test sessions only
from eval_model import run_eval_dir
WFT = f'/content/drive/MyDrive/darts/runs/ft_V{FT_VERSION}/weights/best.pt'
test_dir = '/content/own/images/test'
if os.path.isdir(test_dir) and os.listdir(test_dir):
    for name, w in [('current', W), ('fine-tuned', WFT)]:
        s, _ = run_eval_dir(w, test_dir, '/content/own/labels/test')
        print(name, json.dumps({k: s.get(k) for k in ('per_dart_accuracy', 'image_exact', 'missed_per_dart', 'phantom_per_image')}))
else:
    print('No frozen test session yet: add its id to', FROZEN)'''

EXPORT = '''p = YOLO(WFT).export(format='onnx', imgsz=IMGSZ, simplify=True)
!cp {p} /content/drive/MyDrive/darts/darts_ft_V{FT_VERSION}.onnx
print(f'Load darts_ft_V{FT_VERSION}.onnx on the camera screen (Change model). Use it only if it beats the current model above.')'''


def add(md, code):
    md(MD)
    for c in (PREPARE, TRAIN, COMPARE, EXPORT):
        code(c)
