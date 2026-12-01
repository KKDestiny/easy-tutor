import { Router } from 'express';
import { auth } from '../auth.js';
import { planVisual } from '../learning/index.js';

const r = Router();
r.use(auth);

r.post('/plan', (req, res) => {
  try {
    res.json(planVisual({
      text: req.body?.text,
      subject: req.body?.subject,
      grade: req.body?.grade,
    }));
  } catch (e) {
    res.status(e.code === 'text_required' ? 400 : 500).json({ error: e.code || 'visual_plan_failed', message: e.message });
  }
});

export default r;
