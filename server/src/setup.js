import {
  applyModeDb, getSchoolDb, getSystemDb, getSystemSetting, logEvent, setSystemSetting, uid,
} from './db.js';
import { db } from './db.js';
import { hashPassword } from './passwords.js';
import { GRADES, SUBJECTS, applies } from './subjects.js';
import { ensureAdminUsers } from './adminUsers.js';
import { resolveSmeduLink } from './smedu.js';
import { extractPages, parseTextbookToc } from './ingest.js';
import { saveBookPdf } from './files.js';
import { normalizeUsageLimits } from './screenTime.js';

/** 空库（或从未完成初始化）才需要走初始化流程。 */
export function needsSetup() {
  return getSystemSetting('setup_complete', false) !== true;
}

/** 部署模式在初始化时确定：family / school。旧库默认 family。 */
export function deploymentMode() {
  return getSystemSetting('mode', 'family') === 'school' ? 'school' : 'family';
}

function publicLearner(l) {
  return {
    id: l.id,
    name: l.name,
    initial: l.initial,
    grade: l.grade,
    term: l.term,
    edition: l.edition,
    avatar: l.avatar || '',
    disabled: Boolean(l.disabled),
    dailyLimit: l.daily_limit,
    usedMinutes: l.used_minutes,
    usageLimits: normalizeUsageLimits(l.usage_limits, l.daily_limit),
    hours: JSON.parse(l.hours || '[]'),
    flags: JSON.parse(l.flags || '{}'),
    subjects: JSON.parse(l.subjects || '[]'),
  };
}

function validUsername(value) {
  const name = String(value || '').trim();
  if (name.length < 2 || name.length > 40) return null;
  return name;
}

/**
 * 首次初始化只做一次:选择部署模式 + 设置管理员账号密码。
 * 界面不再要求填孩子档案；旧调用方仍可传孩子字段，传了才建档案。
 */
export function initialSetup({ username, password, mode, childName, grade, term, edition, schoolName } = {}) {
  if (!needsSetup()) {
    throw Object.assign(new Error('系统已经初始化过了'), { status: 409 });
  }
  const admin = validUsername(username);
  if (!admin) throw Object.assign(new Error('管理员账号需为 2 至 40 位字符'), { status: 400 });
  const pw = String(password || '');
  if (pw.length < 6) throw Object.assign(new Error('管理员密码至少 6 位'), { status: 400 });
  if (pw.length > 100) throw Object.assign(new Error('管理员密码过长'), { status: 400 });

  const deployMode = mode === 'school' ? 'school' : 'family';
  let learnerRow = null;
  let importAvailable = false;

  try {
    db.exec('BEGIN');

    if (deployMode === 'family') {
      // 孩子档案可选：初始化界面只收集模式与管理员账号，孩子进后台再建。
      const hasChildProfile = [childName, grade, term, edition]
        .some((v) => String(v ?? '').trim() !== '');
      if (hasChildProfile) {
        const g = GRADES.find((x) => x.key === grade);
        if (!g) throw Object.assign(new Error('请选择有效年级'), { status: 400 });
        const t = term === '下' ? '下' : '上';
        const ed = g.n === 0 ? '通用' : (String(edition || '人教版').trim().slice(0, 20) || '人教版');
        const existing = db.prepare('SELECT COUNT(*) AS c FROM learners').get();
        if (Number(existing.c) > 0) {
          throw Object.assign(new Error('已经存在学习者,不能重复初始化'), { status: 409 });
        }
        const name = String(childName || '').trim().slice(0, 20) || '小朋友';
        const initial = Array.from(name)[0] || '学';
        const subjects = SUBJECTS
          .filter((s) => applies(s, g.n))
          .map((s) => ({ key: s.key, label: s.label, icon: '', on: true }));

        const id = uid('learner_');
        getSystemDb().prepare(
          `INSERT INTO learners(id,name,initial,grade,term,edition,daily_limit,used_minutes,hours,flags,subjects,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          id, name, initial, g.key, t, ed,
          30, 0,
          JSON.stringify(['16:30', '20:30']),
          JSON.stringify({ search: false, approve: true, hours: true, im: false }),
          JSON.stringify(subjects),
          new Date().toISOString(),
        );
        learnerRow = getSystemDb().prepare('SELECT * FROM learners WHERE id=?').get(id);
        importAvailable = g.key === '一年级' && t === '上';
      }
    } else {
      // 学校模式：不建孩子档案，把内置学校改成管理员命名的学校，班级学生进后台再建。
      const school = getSchoolDb().prepare("SELECT * FROM schools WHERE id='school_default'").get();
      if (school) {
        const name = String(schoolName || '').trim().slice(0, 80) || '本校';
        getSchoolDb().prepare('UPDATE schools SET name=? WHERE id=?').run(name, 'school_default');
      }
    }

    setSystemSetting('admin_username', admin);
    setSystemSetting('admin_password', hashPassword(pw));
    setSystemSetting('mode', deployMode);
    setSystemSetting('setup_complete', true);
    db.exec('COMMIT');
    ensureAdminUsers();
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }

  // 事务提交后再切换活动库（事务不能跨连接）。
  applyModeDb(deployMode);
  if (learnerRow) {
    try { ensureLearnerAiTeachers(learnerRow); } catch (e) { console.warn(`[ai-teachers] 初始孩子授权失败: ${e.message}`); }
  }

  logEvent({
    actor: 'parent',
    type: 'system.setup',
    payload: {
      mode: deployMode,
      username: admin,
      learnerId: learnerRow?.id || null,
      learnerCount: learnerRow ? 1 : 0,
    },
  });

  return {
    ok: true,
    mode: deployMode,
    learner: learnerRow ? publicLearner(learnerRow) : null,
    importAvailable,
  };
}

/* ---------- 初始真实教材:人教版一年级数学上册 ---------- */
const MATH_CID = 'c3e06fe4-c6b3-49cb-8727-4f8ff69bbfbc';
const MATH_PAGE = `https://basic.smartedu.cn/tchMaterial/detail?contentType=assets_document&contentId=${MATH_CID}&catalogType=tchMaterial&subCatalog=tchMaterial`;
const MATH_GRADE = '一年级';
const MATH_TERM = '上';
const MATH_SUBJECT = '数学';
const MATH_EDITION = '人教版';
const MATH_TITLE = '义务教育教科书·数学 一年级上册';

/**
 * 这本官方教材的目录页是多栏排版,纯文本顺序会被打乱。
 * 这里按官方目录页还原 7 个单元及其 PDF 页范围(印刷页 + 封面/版权/目录共 5 页偏移)。
 */
const MATH_UNITS = [
  { title: '一 数学游戏', p: 'P6-16' },
  { title: '二 5以内数的认识和加、减法', p: 'P17-38' },
  { title: '三 6～10的认识和加、减法', p: 'P39-71' },
  { title: '四 认识立体图形', p: 'P72-77' },
  { title: '五 11～20的认识', p: 'P78-92' },
  { title: '六 20以内的进位加法', p: 'P93-107' },
  { title: '复习与关联', p: 'P108-117' },
];

function initialMathToc() {
  return [{
    u: '课本目录',
    ls: MATH_UNITS.map((u, i) => ({ no: String(i + 1), t: u.title, p: u.p })),
  }];
}

export async function importInitialMath({ timeoutMs = 180000 } = {}) {
  const existing = db.prepare(
    'SELECT * FROM textbooks WHERE grade=? AND term=? AND subject=? AND edition=?',
  ).get(MATH_GRADE, MATH_TERM, MATH_SUBJECT, MATH_EDITION);
  if (existing) {
    return {
      ok: true, existed: true, bookId: existing.id, title: existing.title,
      totalLessons: existing.total_lessons, source: existing.source,
    };
  }

  const resolved = await resolveSmeduLink(MATH_PAGE);
  if (!resolved?.pdfUrl) throw new Error('没有解析到教材 PDF 地址');
  const res = await fetch(resolved.pdfUrl, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`教材下载失败 HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > 60 * 1024 * 1024) throw new Error('教材文件超过 60MB');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > 60 * 1024 * 1024) throw new Error('教材文件超过 60MB');

  const extracted = await extractPages(buf, 'math-grade1.pdf');
  if (!extracted.pages.some((p) => p.trim())) {
    throw new Error('教材 PDF 没有可提取文字(可能是扫描版)');
  }
  // 官方版目录是多栏排版;页数对得上时用还原后的真实目录,否则退回通用识别。
  const parsed = parseTextbookToc(extracted.pages);
  const useOfficial = extracted.pages.length >= 108;
  const toc = useOfficial ? initialMathToc() : parsed.toc;
  const method = useOfficial ? 'official-toc' : parsed.method;
  const totalLessons = toc.reduce((a, u) => a + u.ls.length, 0);
  if (!totalLessons) throw new Error('没有识别出教材课时');

  const bookId = uid('tb_');
  try {
    db.exec('BEGIN');
    db.prepare(
      `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,source_url,pdf_url,status,imported_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      bookId, MATH_GRADE, MATH_TERM, MATH_SUBJECT, MATH_EDITION, MATH_TITLE, MATH_EDITION,
      totalLessons, JSON.stringify(toc),
      JSON.stringify(Object.fromEntries(extracted.pages.map((text, i) => [`P${i + 1}`, text]))),
      'smartedu', MATH_PAGE, resolved.pdfUrl, 'ready', new Date().toISOString(),
    );
    let seq = 0;
    for (const unit of toc) {
      for (const lesson of unit.ls) {
        seq += 1;
        const [from, to] = String(lesson.p).split('-');
        db.prepare(
          'INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)',
        ).run(`${bookId}-${seq}`, bookId, unit.u, lesson.no, lesson.t, from, to, seq);
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    try {
      db.prepare('DELETE FROM lessons WHERE textbook_id=?').run(bookId);
      db.prepare('DELETE FROM textbooks WHERE id=?').run(bookId);
    } catch { /* ignore */ }
    throw e;
  }

  let pdfPath = '';
  try {
    pdfPath = saveBookPdf(bookId, buf);
    db.prepare('UPDATE textbooks SET pdf_path=? WHERE id=?').run(pdfPath, bookId);
  } catch (e) {
    console.warn('[setup] 原始数学教材 PDF 保存失败:', e.message);
  }

  logEvent({
    actor: 'parent',
    type: 'textbook.import',
    payload: {
      bookId, grade: MATH_GRADE, term: MATH_TERM, subject: MATH_SUBJECT,
      edition: MATH_EDITION, lessons: totalLessons, pages: extracted.pages.length,
      source: 'smartedu', initial: true,
    },
  });

  return {
    ok: true,
    existed: false,
    bookId,
    title: MATH_TITLE,
    totalLessons,
    totalPages: extracted.pages.length,
    method,
    source: 'smartedu',
    hasPdf: Boolean(pdfPath),
  };
}
