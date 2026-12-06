import { useState } from 'react';
import { MAX_EVENT_DEPTH } from '../core/eventBus';
import { useDormOSActions, useDormOSCore } from '../core/store';
import type { AutomationLogOutcome } from '../types/dormos';

type LogFilter = 'all' | 'executed' | 'guard';

const PRIORITY_OPTIONS = [
  { value: 10, label: '高 P10' },
  { value: 20, label: '中 P20' },
  { value: 30, label: '低 P30' },
];

function outcomeBadge(outcome?: AutomationLogOutcome): {
  text: string;
  tone: 'on' | 'warn' | 'info' | 'off';
} {
  switch (outcome) {
    case 'blocked_loop':
      return { text: '防循环拦截', tone: 'warn' };
    case 'blocked_queue_limit':
      return { text: '队列上限拦截', tone: 'warn' };
    case 'skipped_cooldown':
      return { text: '冷却跳过', tone: 'off' };
    case 'info':
      return { text: '系统/场景', tone: 'info' };
    default:
      return { text: '已执行', tone: 'on' };
  }
}

export function AutomationPage() {
  const { state, recentEvents } = useDormOSCore();
  const {
    setAutomationEngineEnabled,
    toggleAutomationRule,
    setAutomationRulePriority,
    triggerAutomationEvent,
    testDownstreamPassthrough,
    testLoopProtection,
    clearAutomationLogs,
  } = useDormOSActions();

  const [logFilter, setLogFilter] = useState<LogFilter>('all');

  const { engineEnabled, blockedLoopCount, rules, logs } = state.automation;
  const enabledCount = rules.filter((r) => r.enabled).length;
  const sortedRules = rules
    .map((rule, index) => ({ rule, index }))
    .sort((a, b) => a.rule.priority - b.rule.priority || a.index - b.index)
    .map((item) => item.rule);

  const filteredLogs = logs.filter((log) => {
    if (logFilter === 'executed') {
      return !log.outcome || log.outcome === 'executed';
    }
    if (logFilter === 'guard') {
      return (
        log.outcome === 'blocked_loop' ||
        log.outcome === 'blocked_queue_limit' ||
        log.outcome === 'skipped_cooldown' ||
        log.outcome === 'info'
      );
    }
    return true;
  });

  return (
    <>
      {/* 1. Automation Engine Status & Loop Protection Controls */}
      <section className="glass-panel card-padded" aria-label="自动化规则引擎总控">
        <div className="section-header">
          <div>
            <h2 className="section-title">自动化规则引擎</h2>
            <span className="section-meta">
              统一事件驱动 · 按优先级顺序执行 · 冷却防抖与循环深度拦截
            </span>
          </div>
          <button
            type="button"
            className={`aqua-btn aqua-btn--sm ${
              engineEnabled ? 'aqua-btn--green' : 'aqua-btn--neutral'
            }`}
            onClick={() => setAutomationEngineEnabled(!engineEnabled)}
          >
            <span>{engineEnabled ? '引擎运行中（点击暂停）' : '引擎已暂停（点击开启）'}</span>
          </button>
        </div>

        <div className="grid-3">
          <div className="metric-tile">
            <span className="metric-label">已启用联动规则</span>
            <span className="metric-value">
              {enabledCount} / {rules.length} 条
            </span>
            <span className="metric-sub">
              状态：{engineEnabled ? '实时监听事件总线' : '总开关已暂停'}
            </span>
          </div>

          <div className="metric-tile">
            <span className="metric-label">自动化运行记录</span>
            <span className="metric-value">{logs.length} 条</span>
            <span className="metric-sub">最多保留最近 50 条记录并本地持久化</span>
          </div>

          <div className="metric-tile">
            <span className="metric-label">防循环安全护栏</span>
            <span className="metric-value">已拦截 {blockedLoopCount} 次</span>
            <span className="metric-sub">
              上限 MAX_DEPTH = {MAX_EVENT_DEPTH} · 精准拦截环路并放行合法下游事件
            </span>
          </div>
        </div>

        <div className="control-chip-row" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="aqua-btn aqua-btn--sm aqua-btn--sun"
            onClick={testLoopProtection}
          >
            <span>验证真循环拦截（depth=5）</span>
          </button>
          <button
            type="button"
            className="aqua-btn aqua-btn--sm aqua-btn--neutral"
            disabled={!engineEnabled}
            title={
              !engineEnabled ? '引擎已暂停，请先恢复自动化引擎' : undefined
            }
            onClick={testDownstreamPassthrough}
          >
            <span>验证下游事件放行（depth=1）</span>
          </button>
          <button
            type="button"
            className="aqua-btn aqua-btn--sm aqua-btn--neutral"
            disabled={logs.length === 0}
            onClick={clearAutomationLogs}
          >
            <span>清空运行记录</span>
          </button>
        </div>
        <p className="section-meta" style={{ marginTop: 8, marginBottom: 0 }}>
          护栏验证按钮仅检验引擎深度拦截与下游放行机制，不会修改人、车物理位置或设备状态。
        </p>
      </section>

      {/* 2. Interactive Rules Management (Sorted by Priority) */}
      <section className="glass-panel card-padded" aria-label="人车家联动规则管理">
        <div className="section-header">
          <div>
            <h3 className="section-title">人车家联动规则（按优先级升序执行）</h3>
            <span className="section-meta">
              数值越小优先级越高 · 模拟触发会同步更新实时人/车/家状态，便于直观观察跨页联动
            </span>
          </div>
        </div>

        <div className="rule-list">
          {sortedRules.map((rule) => (
            <div
              key={rule.id}
              className={`rule-row${!rule.enabled || !engineEnabled ? ' is-muted' : ''}`}
              data-rule-id={rule.id}
            >
              <div className="rule-row-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                  <span
                    className={`device-led${
                      rule.enabled && engineEnabled ? ' on' : ''
                    }`}
                  />
                  <span className="device-name">{rule.name}</span>
                  <span className="code-chip">{rule.triggerEvent}</span>
                  <span className="state-tag info">P{rule.priority}</span>
                  <span className="section-meta">
                    {(rule.cooldownMs / 1000).toFixed(1)}s 冷却
                  </span>
                </div>

                <div className="control-chip-row">
                  <button
                    type="button"
                    className="aqua-btn aqua-btn--xs aqua-btn--neutral"
                    title="同步更新实时人/车/家状态并执行联动规则"
                    disabled={!engineEnabled || !rule.enabled}
                    onClick={() => triggerAutomationEvent(rule.triggerEvent, false)}
                  >
                    <span>模拟触发</span>
                  </button>
                  <button
                    type="button"
                    className={`aqua-btn aqua-btn--xs ${
                      rule.enabled ? 'aqua-btn--green' : 'aqua-btn--neutral'
                    }`}
                    onClick={() => toggleAutomationRule(rule.id)}
                  >
                    <span>{rule.enabled ? '已启用' : '已停用'}</span>
                  </button>
                </div>
              </div>

              <div className="rule-flow">
                <strong>触发：</strong>
                {rule.triggerDescription} → <strong>响应：</strong>
                {rule.actionSummary}
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                  marginTop: 2,
                }}
              >
                <div className="compact-seg-group" role="group" aria-label={`${rule.name}优先级`}>
                  {PRIORITY_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`aqua-chip-btn aqua-chip-btn--mini${
                        rule.priority === opt.value ? ' is-active' : ''
                      }`}
                      onClick={() => setAutomationRulePriority(rule.id, opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <span className="section-meta">
                  {rule.lastTriggeredAt
                    ? `最近触发：${new Date(rule.lastTriggeredAt).toLocaleTimeString('zh-CN', { hour12: false })}`
                    : '尚未触发'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 3. Live Automation Trigger Logs & Event Bus */}
      <section className="glass-panel card-padded" aria-label="自动化运行记录">
        <div className="section-header">
          <h3 className="section-title">自动化触发与执行记录</h3>
          <div className="control-chip-row" role="tablist" aria-label="筛选运行记录">
            {(
              [
                { id: 'all', label: `全部 (${logs.length})` },
                { id: 'executed', label: '规则执行' },
                { id: 'guard', label: '拦截与系统' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={logFilter === tab.id}
                className={`aqua-chip-btn${logFilter === tab.id ? ' is-active' : ''}`}
                onClick={() => setLogFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rule-list">
          {filteredLogs.length === 0 ? (
            <div className="metric-tile">
              <span className="metric-sub">
                暂无匹配的自动化记录，可点击上方规则的「模拟触发」或在全屋/车辆页操作人物行为观察实时联动。
              </span>
            </div>
          ) : (
            filteredLogs.map((log) => {
              const badge = outcomeBadge(log.outcome);
              return (
                <div key={log.id} className="rule-row">
                  <div className="rule-row-head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="device-name">{log.ruleName}</span>
                      <span className={`state-tag ${badge.tone}`}>{badge.text}</span>
                      {typeof log.priority === 'number' && (
                        <span className="state-tag info">P{log.priority}</span>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className="code-chip">{log.eventType}</span>
                      <span className="code-chip">{log.simTimeLabel}</span>
                    </div>
                  </div>
                  <div className="rule-flow">{log.summary}</div>
                </div>
              );
            })
          )}
        </div>

        {recentEvents.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div className="section-header" style={{ marginBottom: 8 }}>
              <h4 className="section-title" style={{ fontSize: 13.5 }}>
                底层事件总线（DormEventBus 最近 {Math.min(5, recentEvents.length)} 条）
              </h4>
            </div>
            <div className="rule-list">
              {recentEvents.slice(0, 5).map((evt) => (
                <div key={evt.id} className="rule-row" style={{ padding: '8px 12px' }}>
                  <div className="rule-row-head">
                    <span className="code-chip">{evt.type}</span>
                    <span className="section-meta">
                      source: {evt.source} · depth: {evt.depth} · {evt.correlationId}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </>
  );
}
