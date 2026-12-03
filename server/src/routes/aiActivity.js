import { Router } from 'express';
import { auth } from '../auth.js';
import { snapshotAiActivity } from '../aiActivity.js';
import { tenantOf } from '../tenant.js';

const r = Router();
r.use(auth);

/** 当前租户正在运行/刚结束的 AI 活动，用于导航入口的 AI 标识。 */
r.get('/', (req, res) => {
  res.json(snapshotAiActivity(tenantOf(req)));
});

export default r;
