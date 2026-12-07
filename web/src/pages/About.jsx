import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { PageHead } from '../components.jsx';
import { BrandLockup } from '../brand/BrandLogo.jsx';
import { IconArrowUpRight, IconInfo } from '../icons.jsx';

const REPO_URL = 'https://github.com/KKDestiny/easy-tutor';
const SITE_URL = 'https://linxiaozhou.com';
const DEVELOPER = '林晓州';

const MODE_LABEL = { family: '家庭模式', school: '学校模式' };

/**
 * 关于：品牌信息、版本与开发者入口。
 * 版本与运行环境取自 /api/health，避免前端另写一份；读取失败时显示占位而不报错。
 */
export default function About({ mode = 'family' }) {
  const [health, setHealth] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    api.health()
      .then((out) => { if (alive) setHealth(out || {}); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);

  const version = health?.version ? `v${health.version}` : (failed ? '读取失败' : '读取中…');
  const runtime = health?.node || (failed ? '读取失败' : '读取中…');

  return (
    <>
      <PageHead icon={IconInfo} title="关于" desc="品牌、版本与开发者信息。" />

      <section className="about-hero">
        <BrandLockup tone="ink" size={56} showEnglish sub="本机部署的 AI 书院" />
        <p className="about-hero-desc">
          家庭私有化 AI 家教，同时支持学校「老师-学生」模式。
          教材、作业、问答与学习记录都留在这台电脑上，AI 只在需要时按你配置的模型调用。
        </p>
        <div className="about-hero-meta">
          <span className="pill">{MODE_LABEL[mode] || '家庭模式'}</span>
        </div>
      </section>

      <div className="about-grid">
        <section className="card about-card">
          <h3>运行信息</h3>
          <dl className="about-kv">
            <dt>版本</dt><dd>{version}</dd>
            <dt>运行环境</dt><dd>{runtime}</dd>
            <dt>当前模式</dt><dd>{MODE_LABEL[mode] || '家庭模式'}</dd>
            <dt>数据位置</dt><dd className="about-path" title={health?.db || ''}>{health?.db || '读取中…'}</dd>
          </dl>
        </section>

        <section className="card about-card">
          <h3>开发者</h3>
          <p className="about-dev">{DEVELOPER}<span>全栈工程师</span></p>
          <p className="hint">个人项目，代码开源。使用中遇到问题、或想要某个功能，可以在 GitHub 上提 Issue。</p>
          <div className="about-links">
            <a className="btn ghost mini" href={REPO_URL} target="_blank" rel="noreferrer">
              GitHub 仓库
              <IconArrowUpRight size={13} />
            </a>
            <a className="btn ghost mini" href={SITE_URL} target="_blank" rel="noreferrer">
              个人网站
              <IconArrowUpRight size={13} />
            </a>
          </div>
        </section>

        <section className="card about-card">
          <h3>开源许可</h3>
          <p className="hint">本项目以 AGPL-3.0 分发；可视化模块包含改编自 Apache-2.0 开源项目的代码，完整第三方声明见下方链接。</p>
          <div className="about-links">
            <a className="btn ghost mini" href="/api/licenses/third-party" target="_blank" rel="noreferrer">
              第三方声明
              <IconArrowUpRight size={13} />
            </a>
            <a className="btn ghost mini" href="/api/licenses/apache-2.0" target="_blank" rel="noreferrer">
              Apache-2.0
              <IconArrowUpRight size={13} />
            </a>
            <a className="btn ghost mini" href="/api/licenses/agpl-3.0" target="_blank" rel="noreferrer">
              AGPL-3.0
              <IconArrowUpRight size={13} />
            </a>
          </div>
        </section>
      </div>

      <p className="about-foot">
        易生花 EasyTutor · 开源项目，数据与模型都由部署者自己掌握。
      </p>
    </>
  );
}
