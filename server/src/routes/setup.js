import { Router } from 'express';
import { auth, requireParent, createSession } from '../auth.js';
import { primaryAdminUser } from '../adminUsers.js';
import { GRADES } from '../subjects.js';
import { deploymentMode, importInitialMath, initialSetup, needsSetup } from '../setup.js';
import { syncAllSources } from '../kb/index.js';

const r = Router();

r.get('/status', (req, res) => {
  res.json({
    needsSetup: needsSetup(),
    mode: deploymentMode(),
    grades: GRADES.map((g) => g.key),
    defaultGrade: '一年级',
  });
});

r.post('/', (req, res) => {
  try {
    const out = initialSetup(req.body || {});
    const primary = primaryAdminUser();
    const token = createSession('parent', null, primary?.id || '');
    res.json({ ...out, token, role: 'parent' });
  } catch (e) {
    res.status(e.status || 400).json({ error: 'setup_failed', message: e.message });
  }
});

/** 首次初始化时可选:从智慧教育平台导入真实的人教版一年级数学上册。 */
r.post('/math', auth, requireParent, async (req, res) => {
  try {
    const out = await importInitialMath();
    setImmediate(() => {
      try {
        const kb = syncAllSources();
        console.log(`[kb] 初始化教材后同步 ${kb.sources} 个来源 / ${kb.chunks} 个块`);
      } catch (e) {
        console.warn(`[kb] 初始化教材后同步失败: ${e.message}`);
      }
    });
    res.json(out);
  } catch (e) {
    res.status(502).json({
      error: 'textbook_import_failed',
      message: e.message || '真实教材导入失败',
    });
  }
});

export default r;
