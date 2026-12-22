# Darts app: handoff notes

Personal project (not Northbridge/NCAP: never use NCAP repos, orgs or Supabase). The Supabase MCP connected in Claude is Northbridge's (org "Industrio", project "Northbridge Tools"): never use it for this app. Exception agreed with Ryan on 2026-12-18: the code lives under his own GitHub user RculbertNCAP (public repo RculbertNCAP/darts, never a Northbridge organization, no collaborators). Live app: https://rculbertncap.github.io/darts/ (GitHub Pages via .github/workflows/pages.yml, deploys web/ on every push to main). Commit author: RculbertNCAP <294198054+RculbertNCAP@users.noreply.github.com>. Goal: a free camera-scoring darts app with custom games, modelled on DartsOn, later possibly sold on the App Store using free guerrilla marketing. Later idea: a fixed multi-camera ring for higher accuracy.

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
  - Rotate dots (calibration): the cal points are 90 degrees apart, so a quarter turn is just a permutation (vision.rotateCal), exact even at an angle. For a phone on its side.
  - Straightened tap view (default, toggle "Camera view", saved in localStorage darts-straight): the frozen frame is warped through the calibration (vision.rectify, bilinear, 640 px) so the board is flat, round and 20 is at the top; taps map canvas -> board mm -> image. Zoom: about the dart's change box (45-110 mm half-size), Zoom out = whole board. Verified in the simulator with ?sim=1&rot=90: one Rotate press brings the dots from ~500 px to 17-73 px of their wires; a click on the straightened view scored T20 at 0.1 mm.
  - Built-in scorer V2 (no model needed, camera V2), in vision.js:
    - findBoard: colour classes (red/green/light/dark), outermost red/green along 240 rays -> RANSAC ellipse = outer double; red/green alternation in double+treble gives rotation mod 36 deg; number ring NCC against a drawn template (white bold digits at r 196 mm, upright) picks which red segment is 20; then pattern search on the 4 cal points against ~1000 template samples straddling every wire and ring edge. Runs 0.9 s after Start camera and on Recalibrate; "Find board" button; manual dots under "Adjust by hand".
    - findTip: before/after full frames (C.beforeFrame kept at calibration, each dart, cleared, rebase), gain-compensated diff on a ~360 px grid over the board, pieces within 45 mm (a shaft) joined, PCA axis, narrow end = tip (flight end is wide), full-res refine of the extreme point. conf >= 0.45 scores automatically (source 'auto'), flags like the model (margin < 2 mm or conf < 0.5); otherwise falls back to the tap view.
    - Verified: synthetic test in test_camera.js (perspective board, two-piece dart); simulator rot=90: board found within 2 px, number ring picked 20, 30/30 darts right (mean 0.9 mm); rot=-35: 12/12. NOT verified on a real board: real lighting, shadows, glare, fonts and dart shapes will be harder. First real session export will tell.
  - PWA manifest and icons. Script tags carry ?v=N: bump N on every change so phones do not run stale code.
- Test mode V1 (web/testmode.js): developer test run, 173 targets in the roadmap's blocks, one-tap Correct/Fix per dart, "Camera missed a dart", "Not a dart" (target re-queued), report per block (accuracy, missed, phantom, silent errors); stands in for the game via the same interface, no miss filling; test darts keep all images; report goes into the export's session.json. Progress survives a refresh (localStorage).
- Games V2: rules in web/games.js (pure, `node web/test_games.js`): Around the World, 501/301 (double out/in, bust restores the turn, checkout suggestions), Cricket (standard and cut-throat), Killer (numbers dealt at start and stored in S.nums, lives, knocked-out players skipped), Shanghai, Halve-it, Bob's 27 (round games end on the last Next player). index.html renders any game from GAMES[id]: setup game picker and options, aim card, quick buttons, "Enter a dart" pad, player cards, TV view, win sheet. Setup choices saved in localStorage.
- Fine-tune loop: training/sessions_to_yolo.py turns exported session zips into a YOLO set (split by session; ids in frozen_test_sessions.txt are test only; a corrected model dart whose Fix tap is > 20 mm from the model is listed for review and its turn dropped; only labelExact labels used). Notebook Phase 3 (cells in phase3_cells.py) trains on DeepDarts + own sessions, compares current vs fine-tuned on the frozen sessions (eval_model.run_eval_dir), exports darts_ft_V{n}.onnx. Python tests: 10 pass (pandas import is lazy because Windows Application Control blocks its DLL on Ryan's PC).
- Practice mode (games.js 'practice', first in the picker): free throwing, no winner; the game screen shows "Your darts" (every dart newest first, tap any to correct) with "N darts · N corrected · camera right N%". Corrections go through DartsGame fix events, so the camera record is marked corrected (training label). S.fixed = log indexes changed by a fix (saved with the live game).
- Correction pad (all games: Fix last dart, Enter a dart, Practice list): two taps, Single/Double/Treble (preset to what was read) then the number (buttons read S7/D7/T7); 25, Bull and Miss buttons; "Tap the board" is the second tab. Remove only offered for the last dart (removing mid-log would shift camera indexes).
- Audit (Fable 5.2, 2026-12-22) found 8 bugs, all fixed and re-tested in the simulator: stale before-frame after "Darts are out"/realign; chip fixes not counted in Practice; S.fixed stale after Undo (now S.read = first reading of each changed dart, corrected = differs); "Not a dart: remove" did not uncount the dart in the camera tracker; dart->camera-record links lost on reload (C.index now in localStorage darts-camidx, no longer cleared per session); stale fixImg after a pad fix; failed Find board overwrote the dots; Practice filled misses (state().noFill). Also: number ring tried in two styles (upright and centre-facing, sim ?radial=1), tip finder rejects blobs shorter than 2x their width and has a lower confidence floor, video element attached to the page for iOS.
- Automatic upload (web/cloud.js, tested by web/test_cloud.js; NOT yet loaded by index.html): IndexedDB outbox 'darts-cloud', sends images then an insert-only row to Supabase events table, retries, offline-safe. training/cloud_setup.sql creates the table, insert-only RLS, private 'shots' bucket, latest_shots view. Waiting for Ryan's PERSONAL Supabase project; then fill CLOUD.url/key in cloud.js, add the script tag + SW entry, and call DartsCloud.shot(...) from camera putShot / finishTurn and DartsCloud.queue('game', ...) from recordResult.
- Live game auto-saved to localStorage (darts-live) on every render and restored after a reload (12 h limit); finished games go to darts-history (upsert by gameId, so Undo after a win removes it), shown as "Recent games" with win counts on the setup screen. gameId is Date.now() at start.
- Pages deploy: two early runs failed with a transient "No artifacts named github-pages"; actions bumped to checkout@v5 / upload-pages-artifact@v4, deploy retried once after 30 s, and the workflow only runs when web/ or the workflow changes.
- Tracker re-baselines after 4 'blocked' settles in a row (lasting light or scene change).
- Offline: sw.js (network-first page, cache-first versioned scripts and ONNX Runtime files). test_camera.js checks that index.html ?v= tags, the SW list and the cache name agree.
- Not yet verified: a real phone camera (needs the HTTPS host), iOS Safari, a real trained ONNX model, tracker thresholds on real darts (tune from exported diag values).

## Next
1. Ryan tries the live app on the phone: built-in scorer finds the board and scores; export a session so the real-world misses can be tuned.
1b. Automatic upload of every game's darts and corrections to a personal cloud database (Ryan wants no manual export). Needs Ryan to sign up for a personal account (not Northbridge); Claude cannot create accounts.
2. Run the Colab notebook for the baseline; load darts_phase1.onnx on the camera screen. Target gates are in the roadmap doc. After the first developer test run, put its session id in MyDrive/darts/frozen_test_sessions.txt, then use Phase 3 to fine-tune.
3. Developer test run with the model loaded, then tune tracker thresholds from the exported diag values.
4. More games if wanted; TV casting (second screen showing the TV view); stats across games.

## Rules and licences
- DeepDarts GitHub code has no licence: do not copy it. The dataset is CC BY 4.0 (credit McNally et al., 2021).
- Ultralytics is AGPL-3.0: baseline only. The shipped model must be retrained with a permissive detector (e.g. YOLOX, Apache-2.0).
- Never commit videos, session exports, weights or secrets.
- Version filenames of deliverables (V1, V2...), never reuse a version number.

Roadmap doc: https://claude.ai/artifact/JMZW1yBEQzKYprdokwtw22
