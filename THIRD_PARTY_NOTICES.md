# Third-party notices

## DeepTutor

- Project: [HKUDS/DeepTutor](https://github.com/HKUDS/DeepTutor)
- License: Apache License 2.0 — full text in [`licenses/DeepTutor-APACHE-2.0.txt`](licenses/DeepTutor-APACHE-2.0.txt)
- Copyright: Copyright 2025 Data Intelligence Lab, The University of Hong Kong
- NOTICE: [`licenses/DeepTutor-NOTICE.txt`](licenses/DeepTutor-NOTICE.txt)
- Upstream commit: `a3bbcc70b34bd19d603fd1c702cc40c5936105a7` (2026-12-03)

The 实验室 / visualizer implementation is adapted from DeepTutor's visualization
protocol, prompts, validators and native renderers. Ported files:

- `server/src/visualize/catalog.js` — visualizer manifests and prompts
- `server/src/visualize/validators.js` — payload validation rules
- `server/src/visualize/generate.js` — generation protocol and repair loop
- `server/src/routes/visuals.js` — Express API shape derived from DeepTutor's visualizer router
- `web/src/components/visualize/VisualizationViewer.jsx` — viewer shell
- `web/src/components/visualize/renderers.jsx` — SVG / Mermaid / Chart.js / HTML / GeoGebra renderers
- `web/src/components/visualize/iframeHtml.js` — sandboxed iframe helpers
- `web/src/components/visualize/geogebra.js` — GeoGebra loader and command runner
- `web/src/components/visualize/svg-theme.css` — SVG theme classes
- `web/src/components/visualize/visualize.css` — viewer layout (rewritten with easy-tutor tokens)
- `web/src/pages/VisualLab.jsx` — lab page using the adapted capability

Each adapted file carries an `SPDX-License-Identifier: Apache-2.0` header and a
note that it was adapted from DeepTutor.

### Changes from upstream

The Python/Next.js implementation was ported to Express/React/Vite. The
visualizer protocol, manifests, prompts and validation rules follow DeepTutor;
the UI was rebuilt with easy-tutor's components and design tokens. DeepTutor's
Manim artifact pipeline, plugin package installation and marketplace UI are not
included.

### License compatibility

Apache License 2.0 is compatible with AGPL-3.0. The adapted files remain under
Apache-2.0; the rest of easy-tutor remains under AGPL-3.0. The combined work is
distributed under AGPL-3.0, with the Apache-2.0 copyright notice, license text
and change notices retained. The Apache-2.0 code is not relicensed as AGPL-3.0.

### Third-party components

DeepTutor's own `THIRD_PARTY_NOTICES.md` covers CSSwitch, Hermes Agent and
thinking-orbs. None of those components are present in the adapted visualizer
files. Mermaid, Chart.js, KaTeX and fast-xml-parser are separate dependencies
under their own (MIT) licenses. GeoGebra is loaded at runtime from
`geogebra.org` and is not redistributed with this repository; deployments
should review GeoGebra's terms for commercial use.
