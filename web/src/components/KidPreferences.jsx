import React, { useEffect, useState } from 'react';
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors,
} from '@dnd-kit/core';
import {
  SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Modal } from '../components.jsx';
import {
  IconCheck, IconEye, IconEyeOff, IconGrip, IconLock,
} from '../icons.jsx';
import { stageLabel } from '../aiStages.js';

/**
 * 10 套孩子端配色。低年级只解锁童趣风格，初中起全部 10 种可选。
 * stages 必须与服务端 server/src/routes/learn.js 的 KID_STYLE_STAGES 一致，
 * 否则会出现「这里没有锁、保存时却被拒」的情况。
 */
export const KID_STYLES = [
  {
    id: 'sunny', name: '阳光橙', desc: '暖暖的橙，圆润活泼',
    swatch: ['#f3b26a', '#b85f24'],
    stages: ['pre_k', 'primary_low', 'primary_high', 'junior', 'senior'],
  },
  {
    id: 'candy', name: '糖果粉', desc: '轻盈可爱，像糖果纸',
    swatch: ['#f5a7bb', '#c45377'],
    stages: ['pre_k', 'primary_low', 'junior', 'senior'],
  },
  {
    id: 'grape', name: '葡萄紫', desc: '柔和的紫，安静一点',
    swatch: ['#b49be0', '#7257ad'],
    stages: ['pre_k', 'primary_low', 'junior', 'senior'],
  },
  {
    id: 'ocean', name: '海洋蓝', desc: '清爽干净，专注不刺眼',
    swatch: ['#7ac2e4', '#2f7fae'],
    stages: ['pre_k', 'primary_low', 'primary_high', 'junior', 'senior'],
  },
  {
    id: 'mint', name: '薄荷青', desc: '清新的青绿，适合每天用',
    swatch: ['#83d4bb', '#2f8f76'],
    stages: ['primary_high', 'junior', 'senior'],
  },
  {
    id: 'forest', name: '森林绿', desc: '安静沉稳，像在树下读书',
    swatch: ['#9fc4a9', '#4c7358'],
    stages: ['primary_high', 'junior', 'senior'],
  },
  {
    id: 'sand', name: '沙丘棕', desc: '温和耐看，不抢注意力',
    swatch: ['#d9b78d', '#9a6d42'],
    stages: ['primary_high', 'junior', 'senior'],
  },
  {
    id: 'indigo', name: '靛蓝', desc: '专注有条理，适合初高中',
    swatch: ['#9fb2ef', '#4659a8'],
    stages: ['junior', 'senior'],
  },
  {
    id: 'ink', name: '墨色', desc: '克制沉静，阅读时更稳',
    swatch: ['#a9bfd0', '#3f566b'],
    stages: ['junior', 'senior'],
  },
  {
    id: 'midnight', name: '星夜', desc: '深一点的紫蓝，适合晚上用',
    swatch: ['#b7b3f0', '#55538f'],
    stages: ['junior', 'senior'],
  },
];

export const STAGE_DEFAULT_STYLE = {
  pre_k: 'candy',
  primary_low: 'sunny',
  primary_high: 'mint',
  junior: 'indigo',
  senior: 'ink',
};

export function stylesForStage(stage) {
  return KID_STYLES.filter((style) => style.stages.includes(stage));
}

export function styleName(id) {
  return KID_STYLES.find((style) => style.id === id)?.name || '阳光橙';
}

/** 兼容旧数据：丢弃失效的风格/入口，并保证至少有一个入口可见。 */
export function normalizeKidPrefs(flags, stage, tabKeys) {
  const raw = flags && typeof flags === 'object' ? flags : {};
  const allowed = stylesForStage(stage).map((style) => style.id);
  const fallback = STAGE_DEFAULT_STYLE[stage] || 'sunny';
  const uiStyle = allowed.includes(raw.uiStyle) ? raw.uiStyle : (allowed.includes(fallback) ? fallback : allowed[0]);
  const savedOrder = Array.isArray(raw.navOrder) ? raw.navOrder : [];
  const navOrder = [...new Set([
    ...savedOrder.filter((key) => tabKeys.includes(key)),
    ...tabKeys,
  ])];
  const hidden = Array.isArray(raw.navHidden)
    ? raw.navHidden.filter((key) => tabKeys.includes(key))
    : [];
  if (tabKeys.length && hidden.length >= tabKeys.length) hidden.splice(0, hidden.length - tabKeys.length + 1);
  return { uiStyle, navOrder, navHidden: hidden };
}

export function KidStyleModal({ open, stage, uiStyle, saving, onChoose, onClose }) {
  if (!open) return null;
  const available = stylesForStage(stage).length;
  const locked = KID_STYLES.length - available;
  return (
    <Modal
      wide
      title="界面风格"
      onClose={onClose}
      footer={<button type="button" className="btn pri" onClick={onClose}>完成</button>}
    >
      <p className="kid-style-intro">
        选一个你喜欢的学习台配色，会保存到你的账号。现在是 <b>{stageLabel(stage)}</b>。
      </p>
      <div className="kid-style-grid">
        {KID_STYLES.map((style) => {
          const allowed = style.stages.includes(stage);
          const current = style.id === uiStyle;
          return (
            <button
              type="button"
              key={style.id}
              className={`kid-style-card${current ? ' on' : ''}${allowed ? '' : ' locked'}`}
              disabled={!allowed || saving}
              onClick={() => onChoose(style.id)}
              title={allowed ? `换成${style.name}` : '这个风格在更高学段解锁'}
            >
              <span
                className="kid-style-swatch"
                style={{ background: `linear-gradient(135deg, ${style.swatch[0]}, ${style.swatch[1]})` }}
              />
              <span className="kid-style-copy">
                <b>{style.name}</b>
                <small>{style.desc}</small>
              </span>
              {current ? <IconCheck size={15} /> : null}
              {!allowed ? <IconLock size={13} /> : null}
            </button>
          );
        })}
      </div>
      {locked > 0 ? (
        <p className="kid-style-note">
          还有 {locked} 种风格会在更高学段解锁；初中起可以使用全部 10 种配色。
        </p>
      ) : null}
    </Modal>
  );
}

function SortableNavRow({ tab, hidden, saving, canHide, onToggle }) {
  const {
    attributes, listeners, setNodeRef, transform, transition, isDragging,
  } = useSortable({ id: tab.key, disabled: saving });
  const Icon = tab.icon;
  const style = { transform: CSS.Transform.toString(transform), transition };
  return (
    <div ref={setNodeRef} style={style} data-key={tab.key}
      className={`kid-nav-row${hidden ? ' hidden' : ''}${isDragging ? ' is-dragging' : ''}`}>
      <span className="kid-nav-row-icon"><Icon size={16} /></span>
      <span className="kid-nav-row-label">{tab.label}</span>
      {hidden ? <span className="pill">已隐藏</span> : null}
      <button type="button" className="kid-nav-eye" onClick={() => onToggle(tab.key)}
        disabled={saving || (!hidden && !canHide)}
        aria-label={hidden ? `显示${tab.label}` : `隐藏${tab.label}`}
        title={hidden ? '恢复显示' : (!canHide ? '至少保留一个入口' : '隐藏入口')}>
        {hidden ? <IconEyeOff size={15} /> : <IconEye size={15} />}
      </button>
      <button type="button" className="kid-nav-drag" {...attributes} {...listeners}
        aria-label={`拖动${tab.label}排序`} title="按住拖动排序">
        <IconGrip size={15} />
      </button>
    </div>
  );
}

export function KidNavModal({ open, tabs, prefs, saving, onSave, onClose }) {
  const [order, setOrder] = useState([]);
  const [hidden, setHidden] = useState([]);
  const [activeKey, setActiveKey] = useState('');
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (!open) return;
    const keys = tabs.map((tab) => tab.key);
    const saved = prefs.navOrder.filter((key) => keys.includes(key));
    setOrder([...new Set([...saved, ...keys])]);
    setHidden(prefs.navHidden.filter((key) => keys.includes(key)));
    setActiveKey('');
  }, [open]); // 只在打开时取一次草稿，编辑过程中不被父组件刷新覆盖

  if (!open) return null;
  const byKey = Object.fromEntries(tabs.map((tab) => [tab.key, tab]));
  const rows = order.map((key) => byKey[key]).filter(Boolean);
  const visibleCount = rows.filter((tab) => !hidden.includes(tab.key)).length;
  const activeTab = activeKey ? byKey[activeKey] : null;
  const activeHidden = activeTab ? hidden.includes(activeTab.key) : false;
  const ActiveIcon = activeTab?.icon;

  function toggle(key) {
    if (hidden.includes(key)) {
      setHidden((current) => current.filter((item) => item !== key));
      return;
    }
    if (visibleCount <= 1) return;
    setHidden((current) => [...current, key]);
  }

  function reset() {
    setOrder(tabs.map((tab) => tab.key));
    setHidden([]);
  }

  function handleDragEnd({ active, over }) {
    setActiveKey('');
    if (!over || active.id === over.id) return;
    setOrder((current) => {
      const from = current.indexOf(String(active.id));
      const to = current.indexOf(String(over.id));
      if (from < 0 || to < 0) return current;
      return arrayMove(current, from, to);
    });
  }

  return (
    <Modal
      title="导航设置"
      onClose={onClose}
      footer={(
        <div className="modal-actions kid-nav-footer">
          <button type="button" className="btn ghost mini" onClick={reset} disabled={saving}>恢复默认</button>
          <span className="spacer" />
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={saving}>取消</button>
          <button type="button" className="btn pri mini"
            disabled={saving || visibleCount < 1}
            onClick={() => onSave({ navOrder: order, navHidden: hidden })}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      )}
    >
      <DndContext sensors={sensors} collisionDetection={closestCenter}
        onDragStart={({ active }) => setActiveKey(String(active.id))}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveKey('')}>
        <SortableContext items={order} strategy={verticalListSortingStrategy}>
          <div className="kid-nav-list">
            {(() => {
              let visibleSeen = 0;
              return rows.map((tab) => {
                const isHidden = hidden.includes(tab.key);
                if (!isHidden) visibleSeen += 1;
                const showDivider = !isHidden && visibleSeen === 4 && visibleCount > 4;
                return (
                  <React.Fragment key={tab.key}>
                    <SortableNavRow tab={tab} hidden={isHidden}
                      saving={saving} canHide={visibleCount > 1} onToggle={toggle} />
                    {showDivider ? (
                      <div className="kid-nav-divider" aria-hidden="true">
                        <span>底部导航</span><i /><span>以下收进「更多」</span>
                      </div>
                    ) : null}
                  </React.Fragment>
                );
              });
            })()}
          </div>
        </SortableContext>
        <DragOverlay>
          {activeTab ? (
            <div className="kid-nav-row kid-nav-row-overlay">
              <span className="kid-nav-row-icon">{ActiveIcon ? <ActiveIcon size={16} /> : null}</span>
              <span className="kid-nav-row-label">{activeTab.label}</span>
              {activeHidden ? <span className="pill">已隐藏</span> : null}
              <span className="kid-nav-eye" aria-hidden="true">
                {activeHidden ? <IconEyeOff size={15} /> : <IconEye size={15} />}
              </span>
              <span className="kid-nav-drag"><IconGrip size={15} /></span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </Modal>
  );
}
