import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';

// 版本号只在「关于」页展示，直接取服务端 package.json，避免两处手写不同步。
const { version: APP_VERSION } = createRequire(import.meta.url)('../package.json');

import { paths, withEachDb } from './db.js';
import { ensureReadingNotesSchema } from './readingNotesSchema.js';
import { ensureCoReadingSchema } from './coReadingSchema.js';
import { ensureActivitySchema } from './activitySchema.js';
import { ensureAdminUsers } from './adminUsers.js';
import { ensureReadingAccessSchema } from './readingAccessSchema.js';
import { ensureTextbookNotesSchema } from './textbookNotesSchema.js';
import { ensureRewardsSchema } from './rewardsSchema.js';
import { recordHost } from './network.js';
import { requireMode } from './auth.js';
import { isMigrationBusy } from './dataMigration.js';
import { seedRecommended, seedSpecials, seedStatic } from './seed.js';
import { seedAiTeachers } from './aiTeachers.js';
import { backfillLearnerAiTeachers } from './learnerAiTeachers.js';
import { modelStatus } from './llm.js';
import { backfillLearningGuides } from './prep.js';
import { repairGarbledReadingBooks } from './readingRepair.js';
import { syncAllSourcesIfNeeded } from './kb/index.js';
import authRoutes from './routes/auth.js';
import setupRoutes from './routes/setup.js';
import learnerRoutes from './routes/learners.js';
import learnerGroupRoutes from './routes/learnerGroups.js';
import schoolRoutes from './routes/school.js';
import teacherRoutes from './routes/teacher.js';
import studentRoutes from './routes/student.js';
import guardianRoutes from './routes/guardian.js';
import researcherRoutes from './routes/researcher.js';
import evaluationRoutes from './routes/evaluation.js';
import learnRoutes from './routes/learn.js';
import qaRoutes from './routes/qa.js';
import prepRoutes from './routes/prep.js';
import reportRoutes from './routes/reports.js';
import parentRoutes from './routes/parent.js';
import messageRoutes from './routes/messages.js';
import migrationRoutes from './routes/migration.js';
import usageRoutes from './routes/usage.js';
import agentRoutes from './routes/agent.js';
import agentPlatformRoutes from './routes/agentPlatform.js';
import aiActivityRoutes from './routes/aiActivity.js';
import kbRoutes from './routes/kb.js';
import visualRoutes from './routes/visuals.js';
import licenseRoutes from './routes/licenses.js';
import researchRoutes from './routes/research.js';
import partnerRoutes from './routes/partners.js';
import creativeRoutes from './routes/creative.js';
import memoryRoutes from './routes/memory.js';
import { supervisor } from './agent/supervisor.js';
import { startPlanScheduler } from './agentPlatform/plans.js';
import importRoutes from './routes/imports.js';
import textbookPackageRoutes from './routes/textbookPackages.js';
import readingPackageRoutes from './routes/readingPackages.js';
import specialPackageRoutes from './routes/specialPackages.js';
import specialRoutes from './routes/specials.js';
import mediaRoutes from './routes/media.js';
import mcpClientRoutes from './routes/mcpClients.js';
import mcpRoutes from './routes/mcp.js';
import homeworkRoutes from './routes/homework.js';
import semesterRoutes from './routes/semester.js';
import schoolTeacherRoutes from './routes/schoolTeachers.js';
import readingNotesRoutes from './routes/readingNotes.js';
import coReadingRoutes from './routes/coReading.js';
import activityRoutes from './routes/activities.js';
import rewardsRoutes from './routes/rewards.js';
import appCredentialRoutes from './routes/appCredentials.js';
import openRoutes from './routes/open.js';
import aiAppRoutes from './routes/aiApps.js';

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';

// 静态资料写入两个空间库（幂等）：家庭和学校各自有课标、推荐书单与专项训练。
withEachDb(() => {
  const createdStd = seedStatic();
  if (createdStd) console.log(`[seed] 课标条目 ${createdStd} 条`);
  const rec = seedRecommended();
  if (rec) console.log(`[seed] 推荐书单 ${rec} 本`);
  const sp = seedSpecials();
  if (sp) console.log(`[seed] 专项训练 ${sp} 个`);
  try {
    const kb = syncAllSourcesIfNeeded();
    if (!kb.skipped) console.log(`[kb] 初始化索引 ${kb.sources} 个来源 / ${kb.chunks} 个块`);
  } catch (e) {
    console.warn(`[kb] 初始化索引失败: ${e.message}`);
  }
});
// 孩子端阅读自动进度、书签、划线笔记：两个空间库都补齐增量表/列。
withEachDb((conn) => ensureReadingNotesSchema(conn));
// 家庭共读：家长身份、共读房间、共享笔记。
withEachDb((conn) => ensureCoReadingSchema(conn));
withEachDb((conn) => ensureActivitySchema(conn));
// 管理员/家长账号：主管理员与共读署名的账号关联。
ensureAdminUsers();
// 课外书文件夹/书籍授权范围。
withEachDb((conn) => ensureReadingAccessSchema(conn));
// 孩子端教材逐页笔记。
withEachDb((conn) => ensureTextbookNotesSchema(conn));
// 家庭奖励与惩罚：约定、打卡、星星流水、发放、商店。
withEachDb((conn) => ensureRewardsSchema(conn));
seedAiTeachers();
try { backfillLearnerAiTeachers(); } catch (e) { console.warn(`[ai-teachers] 初始化孩子授权失败: ${e.message}`); }

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => { recordHost(req.headers.host); next(); });
app.use(express.json({ limit: '2mb' }));

// 全量导入期间短暂阻止其他业务请求，避免在数据库连接切换时读写。
app.use('/api', (req, res, next) => {
  if (!isMigrationBusy()) return next();
  if (String(req.originalUrl || '').startsWith('/api/migration')) return next();
  return res.status(503).json({ error: 'migration_busy', message: '正在导入数据，请稍后刷新' });
});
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
    version: APP_VERSION,
    node: process.version,
    db: paths.DB_PATH,
    model: modelStatus(),
    time: new Date().toISOString(),
  });
});

// 许可与第三方声明必须公开可读，放在所有带 auth 的 /api 路由之前。
app.use('/api/licenses', licenseRoutes);
app.use('/api/setup', setupRoutes);
app.use('/api/auth', authRoutes);
// AI 应用预览/孩子端托管把登录令牌放在路径里，必须早于带全局 auth 的 /api 路由
app.use('/api/ai-apps', aiAppRoutes);
app.use('/api/learners', learnerRoutes);
app.use('/api/learner-groups', learnerGroupRoutes);
// 学校模式专属系统：学校管理、教师工作台、家长查看、区域教研与评价中心。
// 家庭模式部署挂载时直接 403，两套系统的数据与管理边界由服务端强制。
app.use('/api/school', requireMode('school'), schoolRoutes);
app.use('/api/teacher', requireMode('school'), teacherRoutes);
app.use('/api/student', studentRoutes);
app.use('/api/guardian', requireMode('school'), guardianRoutes);
app.use('/api/researcher', requireMode('school'), researcherRoutes);
app.use('/api/admin', requireMode('school'), evaluationRoutes);
// 媒体库挂载在带全局家长中间件的 /api 路由之前：孩子端文件/封面/我的媒体也走这个路由
app.use('/api/media', mediaRoutes);
// MCP 客户端凭证管理与 MCP 端点（Bearer token 独立鉴权）
app.use('/api/mcp-clients', mcpClientRoutes);
app.use('/mcp', mcpRoutes);
// AppId / AppKey：管理端 + 服务端接口调用（X-App-Id / X-App-Key）
app.use('/api/app-credentials', appCredentialRoutes);
app.use('/api/open', openRoutes);
// 作业与 AI 老师：家庭模式专属，需挂在带全局家长中间件的 /api 路由之前
app.use('/api/messages', messageRoutes);
app.use('/api/migration', migrationRoutes);
// 学期档案、考试成绩与孩子私有错题集：必须早于带全局家长门禁的 /api 路由
app.use('/api', semesterRoutes);
app.use('/api', homeworkRoutes);
app.use('/api', learnRoutes);
app.use('/api', readingNotesRoutes);
app.use('/api', coReadingRoutes);
app.use('/api/activities', activityRoutes);
app.use('/api', rewardsRoutes);
app.use('/api', qaRoutes);
// 知识库同时服务管理员、教师和孩子私库，必须排在带全局家长门禁的 /api 路由之前。
app.use('/api/kb', kbRoutes);
// 真实科任老师与家校沟通：家庭模式专属，自带全局家长门禁；
// 必须排在孩子端路由之后，否则会把孩子端接口一并拦成 parent_only。
app.use('/api', schoolTeacherRoutes);
app.use('/api', prepRoutes);
app.use('/api', reportRoutes);
app.use('/api/parent', parentRoutes);
app.use('/api/parent/usage', usageRoutes);
app.use('/api/agent', agentRoutes);
app.use('/api/agent-platform', agentPlatformRoutes);
app.use('/api/ai-activity', aiActivityRoutes);
app.use('/api/visuals', visualRoutes);
app.use('/api/research', researchRoutes);
app.use('/api/partners', partnerRoutes);
app.use('/api/creative', creativeRoutes);
app.use('/api', memoryRoutes);
app.use('/api', textbookPackageRoutes);
app.use('/api', readingPackageRoutes);
app.use('/api', specialPackageRoutes);
app.use('/api', importRoutes);
app.use('/api/specials', specialRoutes);

app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

// 生产:同容器托管前端构建产物
const dist = path.resolve(paths.ROOT, '..', 'web', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  // index.html 不缓存：升级后旧页面会引用已删除的旧 bundle，导致接口与页面版本错配
  app.get('*', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    res.sendFile(path.join(dist, 'index.html'));
  });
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
  if (err?.status) {
    return res.status(err.status).json({ error: err.code || 'bad_request', message: err.message });
  }
  if (err?.message?.startsWith('LLM')) {
    return res.status(502).json({ error: 'llm_failed', detail: err.message });
  }
  res.status(500).json({ error: 'internal_error' });
});

const server = app.listen(PORT, HOST, () => {
  console.log(`[easy-tutor] http://${HOST}:${PORT}`);
  console.log(`[easy-tutor] db: ${paths.DB_PATH}`);
  const m = modelStatus();
  console.log(`[easy-tutor] model: ${m.model || '(未配置)'} key=${m.hasKey ? 'yes' : 'no'}`);
});
const planScheduler = startPlanScheduler({
  intervalMs: Number(process.env.AGENT_SCHEDULER_INTERVAL_MS) || 30 * 60_000,
});

// 旧数据升级：已有备课卡的课时补生成孩子端学习建议；不阻塞启动。
setTimeout(() => {
  backfillLearningGuides().catch((e) => console.warn('[prep] 学习建议补生成失败:', e.message));
}, 5000);
// 旧版本按 UTF-8 读取 GBK 中文 TXT 会留下乱码章节，启动后按原文件自动修复。
setTimeout(() => {
  repairGarbledReadingBooks().catch((e) => console.warn('[reading] 乱码正文检查失败:', e.message));
}, 3000);
// 全量备份/恢复可能持续很久，关闭 Node 的请求总超时。
server.requestTimeout = 0;
server.headersTimeout = 0;

// 优雅关闭：先停 Agent worker，再停 HTTP；失败也强制退出，避免容器卡住。
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[easy-tutor] ${signal}，正在关闭…`);
  clearInterval(planScheduler);
  try { await supervisor.shutdown(); } catch (e) { console.warn('[agent] 关闭失败:', e.message); }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.once('SIGTERM', () => { shutdown('SIGTERM'); });
process.once('SIGINT', () => { shutdown('SIGINT'); });
