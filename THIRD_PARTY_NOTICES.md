# Third-party notices

## DeepTutor (HKUDS)

- Project: [HKUDS/DeepTutor](https://github.com/HKUDS/DeepTutor)
- License: Apache License 2.0 — full text in [`licenses/DeepTutor-APACHE-2.0.txt`](licenses/DeepTutor-APACHE-2.0.txt)
- Copyright: DeepTutor contributors (HKUDS)
- Upstream reference: commit cloned on 2026-12-06 from `main`.

The 实验室 / visualizer implementation is adapted from DeepTutor's visualization
protocol, prompts, validators and native renderers. Ported files:

- `server/src/visualize/catalog.js` — visualizer manifests and prompts
- `server/src/visualize/validators.js` — payload validation rules
- `server/src/visualize/generate.js` — generation protocol and repair loop
- `web/src/components/visualize/VisualizationViewer.jsx` — viewer shell
- `web/src/components/visualize/renderers.jsx` — SVG / Mermaid / Chart.js / HTML / GeoGebra renderers
- `web/src/components/visualize/iframeHtml.js` — sandboxed iframe helpers
- `web/src/components/visualize/geogebra.js` — GeoGebra loader and command runner
- `web/src/components/visualize/svg-theme.css` — SVG theme classes
- `web/src/components/visualize/visualize.css` — viewer layout (adapted to easy-tutor tokens)

Changes from upstream: the Python/Next.js implementation was ported to
Express/React/Vite. DeepTutor's Manim artifact pipeline, plugin package
installation and marketplace UI are not included.

Apache License 2.0 permits use, reproduction and distribution of the adapted
work provided that this notice and the license text are retained. The full
license text is included at `licenses/DeepTutor-APACHE-2.0.txt`.
