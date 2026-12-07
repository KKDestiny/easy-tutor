/**
 * SPDX-License-Identifier: Apache-2.0
 * Visualization API routes.
 * Adapted from HKUDS/DeepTutor (Apache-2.0), deeptutor/api/routers/visualizers.py
 */

import { Router } from 'express';
import { auth } from '../auth.js';
import { publicCatalog } from '../visualize/catalog.js';
import { generateVisualization } from '../visualize/generate.js';

const r = Router();
r.use(auth);

/** Installed visualization types for the lab's selector. */
r.get('/catalog', (req, res) => {
  res.json({ visualizers: publicCatalog() });
});

/** Generate + validate one visualization envelope. */
r.post('/generate', async (req, res) => {
  try {
    res.json(await generateVisualization(req.body || {}));
  } catch (e) {
    const status = e.status || (e.code === 'text_required' ? 400 : 502);
    res.status(status).json({
      error: e.code || 'visual_generate_failed',
      message: e.message || '可视化生成失败',
    });
  }
});

export default r;
