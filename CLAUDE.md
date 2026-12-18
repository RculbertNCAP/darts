# Darts app: handoff notes

Personal project (not Northbridge/NCAP: never use NCAP repos, Supabase or accounts). Goal: a free camera-scoring darts app with custom games, modelled on DartsOn, later possibly sold on the App Store using free guerrilla marketing. Later idea: a fixed multi-camera ring for higher accuracy.

## Decide, don't ask
For key decisions, weigh the options and pick the best one for the end goal. Ask only when blocked.

## Requirements
Camera-first scoring from a single phone (25-35 degrees off the board normal, 0.6-1.0 m, bull height, tripod), a very simple Fix button for misreads, up to 6 players, TV casting, custom fun games (Around the World built), recalibration (phone is set up fresh each time), session logging for improving the model. Career mode and workouts: deferred.

## Done
- training/darts_scoring.py: 4-point homography (cal1..4 at 351/171/261/81 degrees on the outer double wire, radius 170 mm), scoring, wire margin, evaluation metrics. Tests in training/tests.
- training/convert_deepdarts.py: DeepDarts labels.pkl to YOLO labels with the official folder splits (no leakage).
- training/make_notebook.py builds darts_phase1.ipynb (Colab baseline: YOLOv8s at 800, no flips/mosaic, eval, ONNX export). Smoke-tested on CPU.
- web/index.html: Around the World game (event-sourced; Undo and Fix edit a log). Entry point for any scorer: window.submitDart({num, mult}); num 25 = bull, 0 = miss.
- web/scoring.js: JS port of the scoring, tested with `node web/test_scoring.js`.
- Camera screen V1 (web/camera.js, vision.js, zip.js; tests `node web/test_camera.js`):
  - live preview, 4-point calibration by dragging (relative drag + 4x loupe, projected wire overlay), saved per video size
  - tracker state machine on a 128 px board ROI (frame differencing, exposure-compensated): dart lands -> score; darts pulled -> fill misses to 3, next player (only if the game's turn did not change meanwhile)
  - model path: ONNX Runtime Web 1.20.1 from jsDelivr, WebGPU then WASM; model picked from a file, kept in IndexedDB; crop sized like DeepDarts (outer double = 0.74 of crop), input 800; new dart = highest-confidence detection >= 12 mm from this turn's darts; flag if wire margin < 2 mm or conf < 0.5, with one-tap alternatives
  - no-model path: frame freezes on a zoomed crop, one tap on the tip scores it (and is an exact label)
  - drift: 8 patches at 200 mm radius, SAD search, warn at >= 4 px, one-tap Re-align shifts the calibration; model cal points also trigger it
  - logging: every dart to IndexedDB (before/after crops <= 1024 px, calibration, detections, timings, diag); confident uncorrected model darts keep images 1 in 5; Fix/Undo/Remove/alternatives update the record via DartsGame.onChange
  - export zip: README, session.json, shots/NNNN_before|after.jpg, labels/NNNN_after.txt (YOLO, same classes and box as training)
  - game API: window.DartsGame {submit -> log idx, next, replace(idx,d), state, onChange}; Camera buttons on setup and game screens
  - simulator: index.html?sim=1 draws an angled board with Throw / T20 / Pull darts / Bump board (DartsSim.truth = true positions). Verified end to end in a browser: tap scoring within 0.1 mm, turn handover, drift 8,5 px found and re-aligned exactly, export, stand-in model with flag + one-tap T1 fix.
  - PWA manifest and icons. Script tags carry ?v=N: bump N on every change so phones do not run stale code.
- Not yet verified: a real phone camera (needs the HTTPS host), iOS Safari, a real trained ONNX model, tracker thresholds on real darts (tune from exported diag values).

## Next
1. Create the public GitHub repo, push, enable GitHub Pages from /web (via a Pages workflow or by moving web to /docs), so the camera gets HTTPS. Then try it on the phone.
2. Run the Colab notebook for the baseline; load darts_phase1.onnx on the camera screen. Target gates are in the roadmap doc.
3. Test mode for the developer test run (shows the target, "Throw at T20", one-tap Correct/Fix on every dart), then tune tracker thresholds from the first exported session.
4. Service worker for offline use; more custom games.

## Rules and licences
- DeepDarts GitHub code has no licence: do not copy it. The dataset is CC BY 4.0 (credit McNally et al., 2021).
- Ultralytics is AGPL-3.0: baseline only. The shipped model must be retrained with a permissive detector (e.g. YOLOX, Apache-2.0).
- Never commit videos, session exports, weights or secrets.
- Version filenames of deliverables (V1, V2...), never reuse a version number.

Roadmap doc: https://claude.ai/artifact/JMZW1yBEQzKYprdokwtw22
