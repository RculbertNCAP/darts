# Darts

Personal project: free camera-scoring darts app with custom games (Around the World, 501/301, Cricket, Killer, Shanghai, Halve-it, Bob's 27).

Live: https://rculbertncap.github.io/darts/

- `training/` detector training, scoring geometry, evaluation (Colab notebook `darts_phase1.ipynb`)
- `web/` the game app (PWA, hosted on GitHub Pages) with camera scoring (`camera.js`). Try it on a desktop with `index.html?sim=1`.
- Tests: `node web/test_scoring.js`, `node web/test_camera.js`, `node web/test_games.js`, `python -m pytest training/tests`

Training data: DeepDarts (McNally et al. 2021), CC BY 4.0. Never commit videos or session exports.
