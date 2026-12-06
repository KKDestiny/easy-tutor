import React, { useEffect, useMemo, useState } from 'react';
import { rewardsApi, rewardPhotoUrl } from '../rewardsApi.js';
import { stageOfGrade } from '../aiStages.js';
import { LearnerAvatar, Loading, useToast } from '../components.jsx';
import { ReadAloudButton } from '../readAloud.jsx';
import {
  IconAlert, IconArrowRight, IconCalendar, IconCheck, IconCheckCircle, IconChevronLeft,
  IconGift, IconMedal, IconSparkles, IconStar, IconTarget, IconTrophy,
} from '../icons.jsx';
import '../rewards.css';

const COPY = {
  pre_k: {
    page: '我的小星星',
    sub: '完成一个小任务，就多一颗小星星',
    balance: '我的小星星',
    current: '正在进行的小任务',
    pending: '等爸爸妈妈发放',
    empty: '还没有小星星任务。和家长一起定一个小目标吧。',
    complete: '我做到啦',
    listen: '听一听',
    reward: '完成后可以得到',
    consequence: '需要补上的约定',
    history: '我的小记录',
    store: '小星星商店',
  },
  primary_low: {
    page: '我的奖励',
    sub: '每完成一次，就离礼物更近一点',
    balance: '我的星星',
    current: '正在进行的约定',
    pending: '已完成，等发放',
    empty: '还没有奖励约定。先定一个 5 天小目标吧。',
    complete: '我完成了',
    listen: '听一听',
    reward: '约定奖励',
    consequence: '需要补上的约定',
    history: '我的记录',
    store: '星星商店',
  },
  primary_high: {
    page: '奖励与约定',
    sub: '把目标拆小，每天完成一点',
    balance: '我的星星',
    current: '本周挑战',
    pending: '待领取奖励',
    empty: '还没有进行中的挑战。选一个小目标开始吧。',
    complete: '提交完成',
    listen: '朗读约定',
    reward: '挑战奖励',
    consequence: '约定后果',
    history: '历史记录',
    store: '奖励商店',
  },
  junior: {
    page: '我的奖励',
    sub: '目标、进度和每一次做到',
    balance: '星星余额',
    current: '进行中的目标',
    pending: '待发放',
    empty: '还没有进行中的目标。和家长一起定一个本周目标。',
    complete: '提交完成',
    listen: '朗读',
    reward: '约定奖励',
    consequence: '约定后果',
    history: '历史记录',
    store: '奖励商店',
  },
  senior: {
    page: '奖励与约定',
    sub: '记录每一次按约定完成',
    balance: '星星余额',
    current: '进行中的约定',
    pending: '待发放',
    empty: '还没有进行中的约定。',
    complete: '提交完成',
    listen: '朗读',
    reward: '约定奖励',
    consequence: '约定后果',
    history: '历史记录',
    store: '奖励商店',
  },
};

const STATUS_LABELS = {
  active: '进行中', achieved: '待发放', fulfilled: '已发放', ended: '已结束', cancelled: '已取消', expired: '已过期',
};

const RESULT_LABELS = { done: '完成', missed: '未完成', excused: '请假' };

function todayDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtDate(value, withTime = false) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric', day: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(d);
}

function money(cents) {
  if (!cents) return '';
  return `¥${(Number(cents) / 100).toFixed(2).replace(/\.00$/, '')}`;
}

function isYoung(stage) {
  return stage === 'pre_k' || stage === 'primary_low';
}

function stageMark(stage) {
  const young = isYoung(stage);
  if (stage === 'pre_k' || stage === 'primary_low') {
    return <IconStar size={young ? 21 : 18} strokeWidth={young ? 2.3 : 1.8} fill={young ? 'currentColor' : 'none'} />;
  }
  if (stage === 'primary_high') return <IconTrophy size={18} strokeWidth={1.8} />;
  return <IconTarget size={stage === 'senior' ? 17 : 18} strokeWidth={stage === 'senior' ? 1.4 : 1.7} />;
}

function Progress({ stage, value, target, penalty = false }) {
  const pct = target ? Math.min(100, Math.round((value / target) * 100)) : 0;
  if (isYoung(stage) && target <= 7) {
    return (
      <div className={`kid-rw-stars${penalty ? ' penalty' : ''}`} aria-label={`进度 ${value}/${target}`}>
        {Array.from({ length: target }).map((_, index) => (
          <span key={index} className={index < value ? 'on' : ''}>
            <IconStar size={16} strokeWidth={2.2} fill={index < value ? 'currentColor' : 'none'} />
          </span>
        ))}
        <em>{value}/{target}</em>
      </div>
    );
  }
  if (stage === 'junior') {
    const size = 84;
    const stroke = 6;
    const radius = (size - stroke) / 2;
    const circumference = 2 * Math.PI * radius;
    return (
      <div className={`kid-rw-ring${penalty ? ' penalty' : ''}`} style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="currentColor" strokeWidth={stroke} className="track" />
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="currentColor" strokeWidth={stroke}
            strokeLinecap="round" strokeDasharray={circumference}
            strokeDashoffset={circumference - (circumference * pct) / 100}
            transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        </svg>
        <span><b>{value}/{target}</b><small>{pct}%</small></span>
      </div>
    );
  }
  return (
    <div className={`kid-rw-bar${penalty ? ' penalty' : ''}`} aria-label={`进度 ${value}/${target}`}>
      <span><i style={{ width: `${pct}%` }} /></span>
      <em>{value}/{target}</em>
    </div>
  );
}

function StatusPill({ status, kind, upcoming = false }) {
  return (
    <span className={`kid-rw-status ${upcoming ? 'status-upcoming' : `status-${status}`}${kind === 'penalty' ? ' penalty' : ''}`}>
      {upcoming ? '未开始' : (STATUS_LABELS[status] || status)}
    </span>
  );
}

function GiftArt({ contract, stage = 'primary_high', large = false }) {
  const image = contract.reward?.image;
  const young = isYoung(stage);
  const stroke = young ? 2.2 : stage === 'senior' ? 1.4 : 1.7;
  return (
    <span className={`kid-rw-gift${large ? ' large' : ''}${contract.kind === 'penalty' ? ' penalty' : ''}`}>
      {image ? <img src={rewardPhotoUrl(image)} alt="" /> : contract.kind === 'penalty'
        ? <IconAlert size={large ? 34 : 24} strokeWidth={stroke} />
        : <IconGift size={large ? 40 : 26} strokeWidth={stroke} />}
    </span>
  );
}

function ContractCard({ contract, stage, onOpen }) {
  const copy = COPY[stage] || COPY.primary_high;
  const penalty = contract.kind === 'penalty';
  const today = contract.progress?.today;
  const todayPending = today?.status === 'pending';
  const todayRejected = today?.status === 'rejected';
  const upcoming = contract.status === 'active' && contract.startDate && contract.startDate > todayDate();
  function open() {
    onOpen(contract.id);
  }
  return (
    <article
      className={`kid-rw-contract${penalty ? ' penalty' : ''}${contract.status === 'achieved' ? ' achieved' : ''}`}
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      }}
    >
      <div className="kid-rw-contract-main">
        <GiftArt contract={contract} stage={stage} />
        <span className="kid-rw-contract-copy">
          <span className="kid-rw-contract-top">
            <b>{contract.title}</b>
            <StatusPill status={contract.status} kind={contract.kind} upcoming={upcoming} />
          </span>
          <span className="kid-rw-contract-sub">
            {penalty ? (contract.penalty?.childMessage || copy.consequence) : contract.description || copy.reward}
          </span>
          {penalty && contract.penalty?.type !== 'repair' ? (
            <span className="kid-rw-consequence">
              <IconAlert size={13} />
              {contract.penalty?.type === 'points' ? `扣 ${contract.penalty.amount} 颗星` : contract.penalty?.durationDays ? `暂停 ${contract.penalty.durationDays} 天` : '约定后果'}
            </span>
          ) : (
            <Progress stage={stage} value={contract.progress?.value || 0} target={contract.targetCount} penalty={penalty} />
          )}
        </span>
        <span className="kid-rw-contract-arrow"><IconArrowRight size={16} /></span>
      </div>
      {contract.status === 'active' && !penalty ? (
        <div className="kid-rw-contract-foot">
          <span>{contract.reward?.name ? `${copy.reward}：${contract.reward.name}` : copy.reward}</span>
          {upcoming ? <span className="kid-rw-await">{contract.startDate} 开始</span> : todayPending ? <span className="kid-rw-await">等家长确认</span> : todayRejected ? <span className="kid-rw-await">今天被退回了</span> : today ? <span className="kid-rw-done"><IconCheck size={13} />今天已完成</span> : <span className="kid-rw-await">可以提交完成</span>}
        </div>
      ) : null}
      {contract.status === 'achieved' ? (
        <div className="kid-rw-contract-foot achieved">
          <span><IconTrophy size={14} />{copy.pending}</span>
          <span>还差最后一步</span>
        </div>
      ) : null}
    </article>
  );
}

function ContractDetail({ learner, stage, contractId, onBack, toast }) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const copy = COPY[stage] || COPY.primary_high;

  const load = async () => {
    setLoading(true);
    try {
      const out = await rewardsApi.childContract(learner.id, contractId);
      setDetail(out);
    } catch (e) {
      toast(e.message || '读取失败');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [learner.id, contractId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !detail) return <Loading text="正在读取约定…" />;
  if (!detail?.contract) return <div className="card muted">没有找到这条约定。</div>;
  const contract = detail.contract;
  const penalty = contract.kind === 'penalty';
  const today = contract.progress?.today;
  const upcoming = contract.status === 'active' && contract.startDate && contract.startDate > todayDate();
  const canSubmit = contract.status === 'active' && !upcoming && !today?.id;

  async function requestDone() {
    setBusy(true);
    try {
      await rewardsApi.childRequestCheckin(learner.id, contract.id, note);
      setNote('');
      toast('已提交，等家长确认');
      await load();
    } catch (e) {
      toast(e.message || '提交失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`kid-rw-detail${penalty ? ' penalty' : ''}`}>
      <button type="button" className="kid-rw-back" onClick={onBack}><IconChevronLeft size={16} />返回</button>
      <header className="kid-rw-detail-head">
        <div>
          <span className="kid-rw-eyebrow">{penalty ? copy.consequence : copy.reward}</span>
          <h2>{contract.title}</h2>
          <span className="kid-rw-detail-meta">
            {contract.startDate}{contract.endDate ? ` – ${contract.endDate}` : ''}
            {contract.createdByName ? ` · ${contract.createdByName}` : ''}
          </span>
        </div>
        <StatusPill status={contract.status} kind={contract.kind} upcoming={upcoming} />
      </header>

      {upcoming ? (
        <div className="kid-rw-upcoming-banner">
          <IconCalendar size={17} />
          <div><b>还没有开始</b><span>这个约定从 {contract.startDate} 开始，到时候再来看看。</span></div>
        </div>
      ) : null}

      <section className="kid-rw-detail-hero">
        <GiftArt contract={contract} stage={stage} large />
        <div className="kid-rw-detail-copy">
          <span>{penalty ? '这次需要做到' : copy.reward}</span>
          <b>{penalty ? (contract.penalty?.childMessage || '需要补上的约定') : (contract.reward?.name || '约定奖励')}</b>
          {contract.description ? <p>{contract.description}</p> : null}
          {!penalty && contract.reward?.priceCents ? <small>{contract.reward.priceVisible ? money(contract.reward.priceCents) : '礼物价值由家长记录'}</small> : null}
          {isYoung(stage) ? (
            <ReadAloudButton
              id={`kid-reward:${contract.id}`}
              text={`${contract.title}。${contract.description || ''}。${penalty ? contract.penalty?.childMessage || '' : `完成后可以得到${contract.reward?.name || '奖励'}。`}`}
              label={copy.listen}
              ttsMode="plain"
              title="听一听这条约定"
            />
          ) : null}
        </div>
      </section>

      {contract.status === 'achieved' ? (
        <div className="kid-rw-pending-banner"><IconTrophy size={18} /><b>{copy.pending}</b><span>等家长发放，不需要再做什么。</span></div>
      ) : null}

      {penalty && contract.penalty?.type !== 'repair' ? (
        <div className="kid-rw-consequence-card">
          <IconAlert size={18} />
          <div>
            <b>{contract.penalty?.type === 'points' ? `扣 ${contract.penalty.amount} 颗星星` : contract.penalty?.durationDays ? `暂停 ${contract.penalty.durationDays} 天` : '约定后果'}</b>
            <p>{contract.penalty?.childMessage || '这是和家长约定好的后果。'}</p>
          </div>
        </div>
      ) : (
        <section className="kid-rw-progress-card">
          <div className="kid-rw-progress-head">
            <span>{contract.goalMode === 'consecutive' ? '连续完成' : '累计完成'}</span>
            <b>{contract.progress?.value || 0} / {contract.targetCount}</b>
          </div>
          <Progress stage={stage} value={contract.progress?.value || 0} target={contract.targetCount} penalty={penalty} />
          <div className="kid-rw-progress-foot">
            <span>连续 {contract.progress?.streak || 0} 天</span>
            {penalty ? <span>完成后约定结束</span> : <span>每次 +{contract.pointsPerCheckin || 0} 星</span>}
            {contract.progress?.pendingCount ? <span className="pending">{contract.progress.pendingCount} 条等家长确认</span> : null}
          </div>
        </section>
      )}

      {canSubmit && (!penalty || contract.penalty?.type === 'repair') ? (
        <section className="kid-rw-submit">
          <div>
            <b>{copy.complete}</b>
            <span>提交后家长会收到确认，不会自动加星。</span>
          </div>
          <div className="kid-rw-submit-actions">
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="想说的话（可选）" maxLength={300} />
            <button type="button" className="btn pri mini" onClick={requestDone} disabled={busy}>{busy ? '提交中…' : copy.complete}</button>
          </div>
        </section>
      ) : null}

      {today ? (
        <div className={`kid-rw-today-note${today.status === 'rejected' ? ' rejected' : ''}`}>
          <IconCheckCircle size={16} />今天已经记录：{RESULT_LABELS[today.result] || today.result}
          {today.status === 'pending' ? '，等家长确认' : today.status === 'rejected' ? '，被家长退回了，请和家长确认' : ''}
        </div>
      ) : null}

      {contract.fulfillment ? (
        <section className="kid-rw-fulfilled">
          <div><IconGift size={18} /><b>奖励已发放</b><span>{fmtDate(contract.fulfillment.fulfilledAt, true)}</span></div>
          {contract.fulfillment.note ? <p>{contract.fulfillment.note}</p> : null}
          <div className="kid-rw-photos">
            {(contract.fulfillment.photos || []).map((photo) => (
              <a key={photo} href={rewardPhotoUrl(photo)} target="_blank" rel="noreferrer"><img src={rewardPhotoUrl(photo)} alt="" /></a>
            ))}
          </div>
        </section>
      ) : null}

      <section className="kid-rw-history">
        <header><b>{copy.history}</b><span>{detail.checkins?.length || 0} 条</span></header>
        {(detail.checkins || []).map((item) => (
          <div className={`kid-rw-history-row${item.status === 'pending' ? ' pending' : ''}`} key={item.id}>
            <span className={`kid-rw-history-mark ${item.result}`}><IconCheck size={13} /></span>
            <div>
              <b>{item.date} · {RESULT_LABELS[item.result] || item.result}</b>
              <small>{item.status === 'pending' ? '等家长确认' : item.note || (item.source === 'auto' ? '系统检测' : '家长记录')}</small>
              {item.photos?.length ? (
                <span className="kid-rw-history-photos">
                  {item.photos.slice(0, 3).map((photo) => (
                    <a key={photo} href={rewardPhotoUrl(photo)} target="_blank" rel="noreferrer">
                      <img src={rewardPhotoUrl(photo)} alt="" />
                    </a>
                  ))}
                </span>
              ) : null}
            </div>
          </div>
        ))}
        {!detail.checkins?.length ? <p className="kid-rw-muted">还没有记录。</p> : null}
      </section>
    </div>
  );
}

export default function KidRewards({ learner }) {
  const toast = useToast();
  const stage = stageOfGrade(learner?.grade);
  const copy = COPY[stage] || COPY.primary_high;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('home');
  const [contractId, setContractId] = useState('');
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    if (!learner?.id) return;
    setLoading(true);
    setError('');
    try {
      const out = await rewardsApi.childHome(learner.id);
      setData(out);
    } catch (e) {
      setError(e.message || '读取奖励失败');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [learner?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const contracts = data?.contracts || [];
  const activeRewards = contracts.filter((item) => item.kind === 'reward' && ['active', 'achieved'].includes(item.status));
  const activePenalties = contracts.filter((item) => item.kind === 'penalty' && item.status === 'active');
  const history = contracts.filter((item) => !activeRewards.includes(item) && !activePenalties.includes(item)).slice(0, 8);
  const pendingRedemptions = (data?.redemptions || []).filter((item) => ['requested', 'approved'].includes(item.status));

  async function redeem(item) {
    setBusyId(item.id);
    try {
      await rewardsApi.childRedeem(learner.id, item.id);
      toast('已提交兑换申请，等家长确认');
      await load();
    } catch (e) {
      toast(e.message || '兑换失败');
    } finally {
      setBusyId('');
    }
  }

  if (loading && !data) return <Loading text="正在准备你的奖励…" />;
  if (error) return <div className="card empty-state"><b>奖励读取失败</b><p className="muted">{error}</p><button className="btn ghost mini" onClick={load}>重试</button></div>;

  const balance = data?.balance || 0;
  const today = todayDate();
  const topReward = activeRewards.find((item) => item.status === 'achieved' || !item.startDate || item.startDate <= today) || null;
  const listedRewards = isYoung(stage) && topReward
    ? activeRewards.filter((item) => item.id !== topReward.id)
    : activeRewards;
  const className = `kid-rw stage-${stage}`;

  if (view === 'contract' && contractId) {
    return (
      <div className={className}>
        <ContractDetail learner={learner} stage={stage} contractId={contractId} onBack={() => { setView('home'); setContractId(''); load(); }} toast={toast} />
      </div>
    );
  }

  return (
    <div className={className}>
      <header className="kid-rw-head">
        <div>
          <span className="kid-rw-kicker">{stageMark(stage)} {stage === 'senior' ? '约定' : '我的奖励'}</span>
          <h1>{copy.page}</h1>
          <p>{copy.sub}</p>
        </div>
        <div className={`kid-rw-balance${stage === 'junior' || stage === 'senior' ? ' focus' : ''}`}>
          <span>{copy.balance}</span>
          <b>{balance}<IconStar size={16} fill={isYoung(stage) ? 'currentColor' : 'none'} strokeWidth={isYoung(stage) ? 2.2 : 1.6} /></b>
          <small>本周继续攒</small>
        </div>
      </header>

      <div className="kid-rw-tabs" role="tablist" aria-label="奖励分区">
        <button type="button" className={view === 'home' ? 'on' : ''} onClick={() => setView('home')}>约定</button>
        <button type="button" className={view === 'store' ? 'on' : ''} onClick={() => setView('store')}>{copy.store}<span>{data?.items?.length || 0}</span></button>
        <button type="button" className={view === 'ledger' ? 'on' : ''} onClick={() => setView('ledger')}>星星</button>
      </div>

      {view === 'home' ? (
        <>
          {topReward && isYoung(stage) ? (
            <section
              className={`kid-rw-hero-card${topReward.status === 'achieved' ? ' achieved' : ''}`}
              role="button"
              tabIndex={0}
              aria-label={`查看 ${topReward.title} 的详情`}
              onClick={() => { setContractId(topReward.id); setView('contract'); }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setContractId(topReward.id);
                  setView('contract');
                }
              }}
            >
              <GiftArt contract={topReward} stage={stage} large />
              <div>
                <span className="kid-rw-kicker"><IconSparkles size={14} />{topReward.status === 'achieved' ? copy.pending : copy.current}</span>
                <h2>{topReward.title}</h2>
                <Progress stage={stage} value={topReward.progress?.value || 0} target={topReward.targetCount} />
                <p>{topReward.status === 'achieved' ? '已经完成啦，等家长发放。' : `还差 ${Math.max(0, topReward.targetCount - (topReward.progress?.value || 0))} ${topReward.goalMode === 'consecutive' ? '天' : '次'}`}</p>
                <span className="kid-rw-hero-hint">点开看打卡记录 <IconArrowRight size={13} /></span>
              </div>
            </section>
          ) : null}

          {listedRewards.length ? (
            <section className="kid-rw-section">
              <header><h2>{copy.current}</h2><span>{listedRewards.length}</span></header>
              <div className="kid-rw-contracts">
                {listedRewards.map((contract) => (
                  <ContractCard key={contract.id} contract={contract} stage={stage} onOpen={(id) => { setContractId(id); setView('contract'); }} />
                ))}
              </div>
            </section>
          ) : null}

          {activePenalties.length ? (
            <section className="kid-rw-section">
              <header><h2>{copy.consequence}</h2><span>{activePenalties.length}</span></header>
              <div className="kid-rw-contracts">
                {activePenalties.map((contract) => (
                  <ContractCard key={contract.id} contract={contract} stage={stage} onOpen={(id) => { setContractId(id); setView('contract'); }} />
                ))}
              </div>
            </section>
          ) : null}

          {pendingRedemptions.length ? (
            <section className="kid-rw-section">
              <header><h2>兑换进度</h2><span>{pendingRedemptions.length}</span></header>
              <div className="kid-rw-redemption-list">
                {pendingRedemptions.map((item) => (
                  <div key={item.id} className="kid-rw-redemption">
                    {item.image ? <img src={rewardPhotoUrl(item.image)} alt="" /> : <span><IconGift size={18} /></span>}
                    <div><b>{item.itemName}</b><small>{item.status === 'requested' ? '等家长确认' : '已通过，等发放'} · {item.priceStars} 星</small></div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {!activeRewards.length && !activePenalties.length && !pendingRedemptions.length ? (
            <div className="kid-rw-empty">
              <span>{stageMark(stage)}</span>
              <b>{copy.empty}</b>
              <p>完成约定后，礼物和星星会在这里出现。</p>
            </div>
          ) : null}

          {history.length ? (
            <section className="kid-rw-section history">
              <header><h2>{copy.history}</h2><span>{history.length}</span></header>
              <div className="kid-rw-history-cards">
                {history.map((contract) => (
                  <button key={contract.id} type="button" className="kid-rw-history-card" onClick={() => { setContractId(contract.id); setView('contract'); }}>
                    <span>{contract.kind === 'penalty' ? <IconAlert size={15} /> : <IconMedal size={15} />}</span>
                    <div><b>{contract.title}</b><small>{STATUS_LABELS[contract.status]} · {fmtDate(contract.updatedAt)}</small></div>
                    <IconArrowRight size={14} />
                  </button>
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : null}

      {view === 'store' ? (
        <section className="kid-rw-section kid-rw-store">
          <header><h2>{copy.store}</h2><span>{balance} 星</span></header>
          <div className="kid-rw-store-grid">
            {(data?.items || []).map((item) => (
              <article className="kid-rw-store-card" key={item.id}>
                {item.image ? <img src={rewardPhotoUrl(item.image)} alt="" /> : <span><IconGift size={24} /></span>}
                <b>{item.name}</b>
                <small>{item.description || '家庭奖励'}</small>
                <div>
                  <strong><IconStar size={13} />{item.priceStars}</strong>
                  <button type="button" className="btn pri mini" disabled={busyId === item.id || balance < item.priceStars || !item.stock}
                    onClick={() => redeem(item)}>
                    {busyId === item.id ? '提交中…' : balance < item.priceStars ? '星星不够' : !item.stock ? '已兑完' : '兑换'}
                  </button>
                </div>
              </article>
            ))}
            {!data?.items?.length ? <p className="kid-rw-muted">商店还没有上架奖励。</p> : null}
          </div>
        </section>
      ) : null}

      {view === 'ledger' ? (
        <section className="kid-rw-section kid-rw-ledger">
          <header><h2>星星记录</h2><span>{balance} 星</span></header>
          <div className="kid-rw-ledger-list">
            {(data?.ledger || []).map((item) => (
              <div className="kid-rw-ledger-row" key={item.id}>
                <span className={item.delta < 0 ? 'minus' : ''}>{item.delta > 0 ? '+' : '−'}</span>
                <div><b>{item.reason}</b><small>{fmtDate(item.createdAt, true)}</small></div>
                <strong className={item.delta < 0 ? 'minus' : ''}>{item.delta > 0 ? `+${item.delta}` : item.delta}</strong>
              </div>
            ))}
            {!data?.ledger?.length ? <p className="kid-rw-muted">还没有星星记录。</p> : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
