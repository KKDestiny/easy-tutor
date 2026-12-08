import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { ConfirmDialog, GENDER_OPTIONS, LearnerAvatar, Loading, PageHead, Select, useConfirm, useToast } from '../components.jsx';
import AvatarCrop from '../components/AvatarCrop.jsx';
import { GROUPED_GRADE_OPTIONS } from '../semester.js';
import { isPreschoolGrade } from '../aiStages.js';
import { mergeSubjectsForGrade, subjectsForGrade } from '../subjects.js';
import { IconCopy, IconRefresh, IconShield, IconTrash, IconUpload } from '../icons.jsx';

const EDITION_OPTIONS = ['人教版', '北师大版', '苏教版'];

function fmtDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
}

export default function ChildProfile({ learner, onSaved, onDeleted }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState(learner.name || '');
  const [gender, setGender] = useState(learner.gender || '');
  const [birthday, setBirthday] = useState(learner.birthday || '');
  const [nativePlace, setNativePlace] = useState(learner.nativePlace || '');
  const [grade, setGrade] = useState(learner.grade || '一年级');
  const [term, setTerm] = useState(learner.term || '上');
  const [edition, setEdition] = useState(learner.edition || '人教版');
  const [subjects, setSubjects] = useState(learner.subjects || []);
  const [avatar, setAvatar] = useState(learner.avatar || '');
  const [audit, setAudit] = useState([]);
  const [pairCode, setPairCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [cropOpen, setCropOpen] = useState(false);
  const [accountBusy, setAccountBusy] = useState(false);
  const [confirmAccount, setConfirmAccount] = useState(null);
  const [stageChangePrompt, setStageChangePrompt] = useState(null);
  const [stageChangeBusy, setStageChangeBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const auditOut = await api.learnerAudit(learner.id, 30).catch(() => ({ items: [] }));
      setAudit(auditOut?.items || []);
      if (!learner.disabled) {
        try {
          const code = await api.learnerPairCode(learner.id);
          setPairCode(code?.code || '');
        } catch { setPairCode(''); }
      } else {
        setPairCode('');
      }
    } finally {
      setLoading(false);
    }
  }, [learner.id, learner.disabled]);

  useEffect(() => {
    setName(learner.name || '');
    setGender(learner.gender || '');
    setBirthday(learner.birthday || '');
    setNativePlace(learner.nativePlace || '');
    setGrade(learner.grade || '一年级');
    setTerm(learner.term || '上');
    setEdition(learner.edition || '人教版');
    setSubjects(learner.subjects || []);
    setAvatar(learner.avatar || '');
    load();
  }, [learner, load]);

  function chooseGrade(next) {
    const changingStage = isPreschoolGrade(next) !== isPreschoolGrade(grade);
    setGrade(next);
    if (isPreschoolGrade(next)) {
      setSubjects(subjectsForGrade(next).map((key) => ({ key, label: key, on: true })));
    } else {
      setSubjects((current) => mergeSubjectsForGrade(current, next));
    }
    if (changingStage) {
      setEdition(isPreschoolGrade(next) ? '通用' : '人教版');
    }
  }

  async function saveProfile() {
    setBusy(true);
    try {
      const out = await api.patchLearner(learner.id, {
        name: name.trim() || learner.name,
        gender,
        birthday,
        nativePlace: nativePlace.trim(),
        grade,
        term,
        edition,
        subjects,
      });
      await onSaved?.();
      if (out?.stageChange) {
        setStageChangePrompt(out.stageChange);
        toast('孩子学段已变化，请确认是否更换 AI 老师');
      } else {
        toast('孩子资料已保存');
      }
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function saveAvatar(compressed) {
    setAvatarBusy(true);
    try {
      setAvatar(compressed);
      await api.patchLearner(learner.id, { avatar: compressed });
      await onSaved?.();
      setCropOpen(false);
      toast('头像已更新');
    } catch (e) {
      toast(e.message || '头像保存失败');
    } finally {
      setAvatarBusy(false);
    }
  }

  async function removeAvatar() {
    setAvatarBusy(true);
    try {
      setAvatar('');
      await api.patchLearner(learner.id, { avatar: '' });
      await onSaved?.();
      toast('已恢复为姓名首字头像');
    } catch (e) { toast(e.message); }
    finally { setAvatarBusy(false); }
  }

  async function applyAiTeacherStageSwitch(action) {
    setStageChangeBusy(true);
    try {
      await api.switchLearnerAiTeachers(learner.id, action);
      setStageChangePrompt(null);
      await onSaved?.();
      toast(action === 'switch' ? '已更换为对应学段的 AI 老师' : '已保留原来的 AI 老师');
    } catch (e) {
      toast(e.message);
    } finally {
      setStageChangeBusy(false);
    }
  }

  async function copyPair() {
    try {
      await navigator.clipboard.writeText(pairCode);
      toast('配对码已复制');
    } catch { toast(`配对码：${pairCode}`); }
  }

  async function resetPair() {
    if (!(await confirm({
      title: '重置配对码',
      message: '重置配对码？旧码会立即失效，已登录设备不受影响。',
      confirmText: '重置',
    }))) return;
    setBusy(true);
    try {
      const out = await api.resetLearnerPairCode(learner.id);
      setPairCode(out?.code || '');
      toast('配对码已重置');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function applyDisabled(next) {
    setAccountBusy(true);
    try {
      await api.patchLearner(learner.id, { disabled: next });
      setConfirmAccount(null);
      toast(next ? '孩子端账号已禁用' : '孩子端账号已启用');
      await onSaved?.();
    } catch (e) { toast(e.message); }
    finally { setAccountBusy(false); }
  }

  function toggleDisabled() {
    if (learner.disabled) applyDisabled(false);
    else setConfirmAccount('disable');
  }

  async function removeLearner() {
    setAccountBusy(true);
    try {
      await api.deleteLearner(learner.id);
      setConfirmAccount(null);
      toast('孩子已删除');
      await onDeleted?.();
    } catch (e) { toast(e.message); }
    finally { setAccountBusy(false); }
  }

  const lastLogin = audit.find((item) => item.type === 'auth.learner.login');
  const editionOptions = (EDITION_OPTIONS.includes(edition) ? EDITION_OPTIONS : [...EDITION_OPTIONS, edition])
    .filter(Boolean)
    .map((value) => ({ value, label: value }));

  if (loading) return <Loading text="正在读取孩子档案…" />;

  return (
    <>
      <PageHead icon={IconShield} title="账号管理" desc="孩子基本信息与孩子端登录设备。" />

      <section className="profile-group">
        <div className="profile-group-head">
          <h3>基础资料</h3>
          <p>孩子资料与孩子端登录设备</p>
        </div>
        <div className="child-profile-grid">
          <section className="card">
            <div className="card-head"><div><h3>孩子资料</h3><p className="muted">基本信息、学段和教材</p></div><span className={`pill ${learner.disabled ? 'warn' : 'ok'}`}>{learner.disabled ? '已禁用' : '使用中'}</span></div>
            <div className="row" style={{ alignItems: 'center', marginBottom: 10 }}>
              <LearnerAvatar learner={{ ...learner, avatar }} className="xl" />
              <div className="grow" style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                <button type="button" className="btn ghost mini" disabled={avatarBusy} onClick={() => setCropOpen(true)}>
                  <IconUpload size={14} />{avatarBusy ? '处理中…' : avatar ? '更换头像' : '上传头像'}
                </button>
                {avatar ? (
                  <button type="button" className="btn ghost danger mini" disabled={avatarBusy} onClick={removeAvatar}>
                    <IconTrash size={14} />移除
                  </button>
                ) : null}
              </div>
            </div>
            <p className="hint">头像支持 PNG、JPG、WebP、GIF，上传时可拖拽裁剪为正方形，孩子端会同步更新。</p>
            <label className="f"><span>姓名</span><input className="i" value={name} onChange={(e) => setName(e.target.value)} /></label>
            <div className="grid2">
              <label className="f"><span>性别</span><Select value={gender} onChange={setGender} options={GENDER_OPTIONS} ariaLabel="性别" /></label>
              <label className="f"><span>出生日期</span><input className="i" type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} /></label>
            </div>
            <label className="f"><span>籍贯</span><input className="i" value={nativePlace} maxLength={40} placeholder="选填，如：广东梅州" onChange={(e) => setNativePlace(e.target.value)} /></label>
            <p className="hint">性别、出生日期和籍贯均为选填，可随时修改。</p>
            <div className="grid2">
              <label className="f"><span>年级</span><Select value={grade} onChange={chooseGrade} options={GROUPED_GRADE_OPTIONS} ariaLabel="年级" /></label>
              <label className="f"><span>学期</span><Select value={term} onChange={setTerm} options={[{ value: '上', label: '上学期' }, { value: '下', label: '下学期' }]} ariaLabel="学期" /></label>
            </div>
            {isPreschoolGrade(grade) ? (
              <label className="f"><span>教材版本</span><input className="i" value="通用 · 学龄前五大领域" disabled /></label>
            ) : (
              <label className="f"><span>教材版本</span><Select value={edition} onChange={setEdition} options={editionOptions} ariaLabel="教材版本" /></label>
            )}
            <div className="chips" style={{ marginBottom: 10 }}>
              {[...subjectsForGrade(grade)].map((item) => {
                const current = subjects.find((subject) => subject.key === item || subject.label === item);
                const on = current ? current.on !== false : false;
                return <button key={item} className={on ? 'on' : ''} onClick={() => {
                  setSubjects((cur) => {
                    const exists = cur.find((subject) => subject.key === item || subject.label === item);
                    if (exists) return cur.map((subject) => subject === exists ? { ...subject, on: !on } : subject);
                    return [...cur, { key: item, label: item, on: true }];
                  });
                }}>{item}</button>;
              })}
            </div>
            <button className="btn pri mini" onClick={saveProfile} disabled={busy}>{busy ? '保存中…' : '保存资料'}</button>
          </section>

          <section className="card child-profile-side">
            <div className="card-head"><div><h3>账号与设备</h3><p className="muted">孩子端配对登录</p></div></div>
            <div className="muted">长期配对码</div>
            <div className="child-pair-code">{pairCode ? `${pairCode.slice(0, 3)} ${pairCode.slice(3)}` : learner.disabled ? '账号已禁用' : '读取中…'}</div>
            <div className="chips">
              <button className="btn ghost mini" onClick={copyPair} disabled={!pairCode}><IconCopy size={13} />复制</button>
              <button className="btn ghost mini" onClick={resetPair} disabled={busy || learner.disabled}><IconRefresh size={13} />重置</button>
            </div>
            <div className="row"><span className="grow muted">最近登录</span><b>{lastLogin ? fmtDate(lastLogin.createdAt) : '—'}</b></div>

            <div className="child-profile-account">
              <div className="account-card-main">
                <div className="grow">
                  <div className="account-title">
                    <h3>孩子端账号</h3>
                    <span className={`pill ${learner.disabled ? 'warn' : 'ok'}`}>{learner.disabled ? '已禁用' : '使用中'}</span>
                  </div>
                  <p className="hint">
                    {learner.disabled
                      ? '孩子端账号已停用，无法配对或登录。学习记录与配对码仍然保留，启用后原配对码继续有效。'
                      : '禁用后孩子端会立即退出；重新启用后原配对码继续有效。删除会同时移除这个孩子的学习记录。'}
                  </p>
                </div>
                <div className="account-actions">
                  <span className="muted">{learner.disabled ? '启用账号' : '禁用账号'}</span>
                  <button
                    type="button"
                    className={`switch${learner.disabled ? '' : ' on'}`}
                    role="switch"
                    aria-checked={!learner.disabled}
                    aria-label={learner.disabled ? '启用孩子端账号' : '禁用孩子端账号'}
                    disabled={accountBusy}
                    onClick={toggleDisabled}
                  ><span /></button>
                  <button type="button" className="btn ghost danger mini" disabled={accountBusy}
                    onClick={() => setConfirmAccount('delete')}>
                    <IconTrash size={14} />删除
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      </section>

      {confirmAccount ? (
        <ConfirmDialog
          title={confirmAccount === 'delete' ? '删除孩子' : '禁用孩子端账号'}
          message={confirmAccount === 'delete'
            ? `删除「${learner.name}」？学习记录、练习、问答与阅读进度会一并删除，且无法恢复。`
            : `禁用「${learner.name}」后，孩子端会立即退出并且无法再用配对码登录。学习记录会保留。`}
          confirmText={confirmAccount === 'delete' ? '删除' : '禁用'}
          danger
          busy={accountBusy}
          onCancel={() => { if (!accountBusy) setConfirmAccount(null); }}
          onConfirm={confirmAccount === 'delete' ? removeLearner : () => applyDisabled(true)}
        />
      ) : null}

      {stageChangePrompt ? (
        <ConfirmDialog
          title="更换 AI 老师"
          message={`「${learner.name}」的学段从 ${stageChangePrompt.fromGrade || stageChangePrompt.fromStage} 变为 ${stageChangePrompt.toGrade || stageChangePrompt.toStage}。是否把已授权的老师更换为新学段老师？${stageChangePrompt.changes.map((item) => `${item.subject}：${item.from.map((t) => t.name).join('、')} → ${item.to.map((t) => t.name).join('、')}`).join('；')}`}
          confirmText="更换为新学段老师"
          cancelText="保留原来的老师"
          busy={stageChangeBusy}
          onCancel={() => { if (!stageChangeBusy) applyAiTeacherStageSwitch('keep'); }}
          onConfirm={() => applyAiTeacherStageSwitch('switch')}
        />
      ) : null}

      {cropOpen ? (
        <AvatarCrop onClose={() => setCropOpen(false)} onCropped={saveAvatar} />
      ) : null}
    </>
  );
}
