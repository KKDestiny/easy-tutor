import React, { useMemo, useState } from 'react';
import { api, auth } from '../api.js';
import { Select, ThemeToggle } from '../components.jsx';
import { IconLamp, IconSchool } from '../icons.jsx';
import { BrandLockup } from '../brand/BrandLogo.jsx';
import { isPreschoolGrade } from '../aiStages.js';

const EDITIONS = ['人教版', '北师大版', '苏教版', '沪教版'];
const EDITION_OPTIONS = EDITIONS.map((v) => ({ value: v, label: v }));
const TERM_OPTIONS = [{ value: '上', label: '上学期' }, { value: '下', label: '下学期' }];

const MODE_CARDS = [
  {
    key: 'family',
    icon: IconLamp,
    title: '家庭模式',
    desc: '家长管理自己孩子的学习：备课、问答、统计报告、教材与 AI。',
  },
  {
    key: 'school',
    icon: IconSchool,
    title: '学校模式',
    desc: '学校管理班级、学生、教师、学期评语、评教与教研。',
  },
];

export default function Setup({ status, onRetryStatus }) {
  const grades = status?.grades?.length ? status.grades : ['一年级'];
  const [form, setForm] = useState({
    username: '',
    password: '',
    confirm: '',
    mode: 'family',
    schoolName: '',
    childName: '',
    grade: status?.defaultGrade || '一年级',
    term: '上',
    edition: '人教版',
    importMath: true,
  });
  const [phase, setPhase] = useState('form'); // form | creating | importing | failed | done
  const [error, setError] = useState('');
  const [book, setBook] = useState(null);

  const isFamily = form.mode === 'family';
  const canImportMath = isFamily && form.grade === '一年级' && form.term === '上';
  const busy = phase === 'creating' || phase === 'importing';

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const summary = useMemo(() => {
    if (!isFamily) return '初始化后进入学校模式后台，先建班级和学生，再创建教师并分配任课。';
    return canImportMath && form.importMath
      ? '会同时从国家中小学智慧教育平台下载并解析真实的人教版一年级数学上册（约 23MB）。'
      : '暂时不导入教材。进入后台后可在「教材管理」粘贴平台教材页链接或上传 PDF。';
  }, [isFamily, canImportMath, form.importMath]);

  async function submit(e) {
    e?.preventDefault();
    setError('');
    if (form.username.trim().length < 2) return setError('管理员账号至少 2 位');
    if (form.password.length < 6) return setError('管理员密码至少 6 位');
    if (form.password !== form.confirm) return setError('两次输入的密码不一致');

    setPhase('creating');
    let out;
    try {
      out = await api.setup({
        username: form.username.trim(),
        password: form.password,
        mode: form.mode,
        ...(isFamily ? {
          childName: form.childName.trim(),
          grade: form.grade,
          term: form.term,
          edition: form.edition,
        } : { schoolName: form.schoolName.trim() }),
      });
      auth.set({ token: out.token, role: 'parent' });
    } catch (e2) {
      setPhase('form');
      setError(e2.message || '初始化失败');
      return;
    }

    if (!out.importAvailable || !form.importMath) {
      setPhase('done');
      window.setTimeout(() => window.location.assign('/parent'), 600);
      return;
    }

    setPhase('importing');
    try {
      const imported = await api.setupMath();
      setBook(imported);
      setPhase('done');
      window.setTimeout(() => window.location.assign('/parent'), 1000);
    } catch (e2) {
      setPhase('failed');
      setError(e2.message || '真实教材导入失败，可以稍后在教材管理导入');
    }
  }

  async function retryImport() {
    setError('');
    setPhase('importing');
    try {
      const imported = await api.setupMath();
      setBook(imported);
      setPhase('done');
      window.setTimeout(() => window.location.assign('/parent'), 1000);
    } catch (e2) {
      setPhase('failed');
      setError(e2.message || '导入失败');
    }
  }

  return (
    <div className="center setup-wrap">
      <div style={{ position: 'fixed', top: 14, right: 14 }}><ThemeToggle /></div>
      <form className="gatecard setupcard" onSubmit={submit}>
        <div className="logo" style={{ justifyContent: 'center' }}><BrandLockup size={34} /></div>
        <h1>初始化你的学习台</h1>
        <p className="setup-lead">
          第一次使用，请选择使用模式，并设置管理员账号和密码。
          完成后用这个账号进入管理后台。
        </p>

        {phase === 'importing' ? (
          <div className="setup-progress">
            <b>正在准备真实教材…</b>
            <p>从国家中小学智慧教育平台下载人教版一年级数学上册，并识别目录与页码。文件约 23MB，通常需要 30-60 秒。</p>
            <div className="setup-spinner" aria-hidden="true" />
          </div>
        ) : null}

        {phase === 'failed' ? (
          <div className="setup-warn">
            <b>学习台已经创建好了</b>
            <p>{error}</p>
            <p>可以重试下载，或先进入后台，在「教材管理」里用平台链接/PDF 导入教材。</p>
            <div className="setup-actions">
              <button type="button" className="btn pri mini" onClick={retryImport}>重试导入</button>
              <button type="button" className="btn ghost mini" onClick={() => window.location.assign('/parent')}>先进入后台</button>
            </div>
          </div>
        ) : null}

        {phase === 'done' ? (
          <div className="setup-ok">
            <b>初始化完成</b>
            <p>
              {isFamily
                ? (book
                  ? `已导入「${book.title}」，共 ${book.totalLessons} 课 / ${book.totalPages || '未知'} 页。`
                  : '家庭学习台已创建。')
                : '学校空间已创建，进入后台后先建班级和学生。'}
              正在进入管理后台…
            </p>
          </div>
        ) : null}

        {phase === 'form' || busy ? (
          <>
            <div className="setup-section">使用模式（初始化后固定）</div>
            <div className="setup-modes">
              {MODE_CARDS.map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.key} type="button"
                    className={`setup-mode${form.mode === m.key ? ' on' : ''}`}
                    disabled={busy} aria-pressed={form.mode === m.key}
                    onClick={() => set({ mode: m.key })}
                  >
                    <span className="setup-mode-icon"><Icon size={18} /></span>
                    <b>{m.title}</b>
                    <em>{m.desc}</em>
                  </button>
                );
              })}
            </div>

            <div className="setup-section">管理员账号</div>
            <label className="mp-field">
              <span>账号</span>
              <input
                className="i" value={form.username} disabled={busy}
                autoComplete="username" maxLength={40}
                placeholder="登录管理后台用，至少 2 位"
                onChange={(e) => set({ username: e.target.value })}
              />
            </label>
            <label className="mp-field">
              <span>密码</span>
              <input
                className="i" type="password" autoComplete="new-password"
                value={form.password} disabled={busy}
                placeholder="至少 6 位"
                onChange={(e) => set({ password: e.target.value })}
              />
            </label>
            <label className="mp-field">
              <span>确认密码</span>
              <input
                className="i" type="password" autoComplete="new-password"
                value={form.confirm} disabled={busy}
                placeholder="再输一次"
                onChange={(e) => set({ confirm: e.target.value })}
              />
            </label>

            {isFamily ? (
              <>
                <div className="setup-section">孩子档案（只创建一个）</div>
                <label className="mp-field">
                  <span>称呼</span>
                  <input
                    className="i" value={form.childName} disabled={busy}
                    maxLength={20}
                    placeholder="如：小满（留空则用「小朋友」）"
                    onChange={(e) => set({ childName: e.target.value })}
                  />
                </label>
                <label className="mp-field">
                  <span>年级</span>
                  <Select
                    value={form.grade} disabled={busy}
                    onChange={(v) => set({ grade: v, edition: isPreschoolGrade(v) ? '通用' : (form.edition === '通用' ? '人教版' : form.edition) })}
                    options={grades.map((g) => ({ value: g, label: g }))}
                    ariaLabel="年级"
                  />
                </label>
                <label className="mp-field">
                  <span>学期</span>
                  <Select
                    value={form.term} disabled={busy}
                    onChange={(v) => set({ term: v })}
                    options={TERM_OPTIONS}
                    ariaLabel="学期"
                  />
                </label>
                {isPreschoolGrade(form.grade) ? (
                  <label className="mp-field">
                    <span>教材版本</span>
                    <input className="i" value="通用 · 学龄前五大领域" disabled />
                  </label>
                ) : (
                  <label className="mp-field">
                    <span>教材版本</span>
                    <Select
                      value={form.edition} disabled={busy}
                      onChange={(v) => set({ edition: v })}
                      options={EDITION_OPTIONS}
                      ariaLabel="教材版本"
                    />
                  </label>
                )}

                {canImportMath ? (
                  <label className="setup-check">
                    <input
                      type="checkbox"
                      checked={form.importMath}
                      disabled={busy}
                      onChange={(e) => set({ importMath: e.target.checked })}
                    />
                    <span>
                      <b>同时导入真实教材</b>
                      <em>人教版一年级数学上册（官方平台下载，约 23MB）</em>
                    </span>
                  </label>
                ) : (
                  <p className="setup-hint">初始真实教材目前只提供人教版一年级数学上册；其他年级可在后台「教材管理」导入。</p>
                )}
              </>
            ) : (
              <>
                <div className="setup-section">学校名称</div>
                <label className="mp-field">
                  <span>学校</span>
                  <input
                    className="i" value={form.schoolName} disabled={busy}
                    maxLength={80}
                    placeholder="如：梅州市实验小学（留空则用「本校」）"
                    onChange={(e) => set({ schoolName: e.target.value })}
                  />
                </label>
                <p className="setup-hint">学校模式不预设孩子档案。初始化后请在后台「学生」里建班级和学生，在「教师」里创建教师并分配任课。</p>
              </>
            )}

            <p className="setup-hint">{summary}</p>
            {error ? <div className="err">{error}</div> : null}

            <button className="btn pri" style={{ width: '100%', marginTop: 6 }} disabled={busy}>
              {phase === 'creating' ? '正在创建…' : phase === 'importing' ? '正在导入教材…' : '创建学习台 →'}
            </button>
            {onRetryStatus ? (
              <button type="button" className="btn ghost" style={{ width: '100%', marginTop: 8 }} onClick={onRetryStatus}>
                重新检查初始化状态
              </button>
            ) : null}
          </>
        ) : null}

        <p className="setup-foot">
          孩子设备使用 6 位配对码进入；配对码由管理员在后台生成，10 分钟内有效。
        </p>
      </form>
    </div>
  );
}
