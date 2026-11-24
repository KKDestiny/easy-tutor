import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

import { paths } from './db.js';
import { seedRecommended, seedStatic } from './seed.js';
import { modelStatus } from './llm.js';
import authRoutes from './routes/auth.js';
import setupRoutes from './routes/setup.js';
import learnerRoutes from './routes/learners.js';
import learnRoutes from './routes/learn.js';
import qaRoutes from './routes/qa.js';
import prepRoutes from './routes/prep.js';
import reportRoutes from './routes/reports.js';
import parentRoutes from './routes/parent.js';
import usageRoutes from './routes/usage.js';
import importRoutes from './routes/imports.js';

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';

const createdStd = seedStatic();
if (createdStd) console.log(`[seed] 课标条目 ${createdStd} 条`);
const rec = seedRecommended();
if (rec) console.log(`[seed] 推荐书单 ${rec} 本`);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // 开发时 vite 在 5173,生产同源;这里允许局域网内跨端口调试
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    node: process.version,
    db: paths.DB_PATH,
    model: modelStatus(),
    time: new Date().toISOString(),
  });
});

app.use('/api/setup', setupRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/learners', learnerRoutes);
app.use('/api', learnRoutes);
app.use('/api', qaRoutes);
app.use('/api', prepRoutes);
app.use('/api', reportRoutes);
app.use('/api/parent', parentRoutes);
app.use('/api/parent/usage', usageRoutes);
app.use('/api', importRoutes);

app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

// 生产:同容器托管前端构建产物
const dist = path.resolve(paths.ROOT, '..', 'web', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
} else {
  app.get('/', (req, res) => {
    res.type('html').send(
      '<h1>EasyTutor API</h1><p>前端尚未构建。开发请运行 <code>cd web && npm run dev</code>,生产请先 <code>npm run build</code>。</p>',
    );
  });
}

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[error]', err?.message || err);
  if (err?.message?.startsWith('LLM')) {
    return res.status(502).json({ error: 'llm_failed', detail: err.message });
  }
  res.status(500).json({ error: 'internal_error' });
});

app.listen(PORT, HOST, () => {
  console.log(`[easy-tutor] http://${HOST}:${PORT}`);
  console.log(`[easy-tutor] db: ${paths.DB_PATH}`);
  const m = modelStatus();
  console.log(`[easy-tutor] model: ${m.model || '(未配置)'} key=${m.hasKey ? 'yes' : 'no'}`);
});
