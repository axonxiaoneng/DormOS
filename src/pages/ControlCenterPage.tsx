import { useState } from 'react';
import { DeviceControlCard } from '../components/DeviceControlCard';
import { CarIcon, HumanIcon } from '../components/Icons';
import {
  ACTIVITY_META,
  getNextScheduleSlot,
  resolveScheduleSlot,
} from '../core/humanEngine';
import { formatSimTime } from '../core/initialState';
import { useDormOSActions, useDormOSClock, useDormOSCore } from '../core/store';
import type { HomeSceneId, HumanActivity, RoomId } from '../types/dormos';

function ControlCenterNextSlot({ isAuto }: { isAuto: boolean }) {
  const { simMinutes, timeScale } = useDormOSClock();
  const currentSlot = resolveScheduleSlot(simMinutes);
  const nextSlot = getNextScheduleSlot(currentSlot.id);
  return (
    <span className="metric-sub">
      下一日程：{nextSlot.label}
      {isAuto ? `（流速 ${timeScale}x）` : ''}
    </span>
  );
}

function ControlCenterAmbientLux() {
  const { ambientLux } = useDormOSClock();
  return <>{ambientLux} lux</>;
}

function ControlCenterSimTime() {
  const { simMinutes } = useDormOSClock();
  return <>{formatSimTime(simMinutes)}</>;
}

const SCENE_OPTIONS: Array<{
  id: Exclude<HomeSceneId, 'none'>;
  name: string;
  desc: string;
}> = [
  { id: 'morning', name: '晨间唤醒', desc: '窗帘全开 · 自然晨光 · 节能新风' },
  { id: 'home', name: '回家舒适', desc: '全屋迎宾 · 23°C 制冷 · 影音开启' },
  { id: 'away', name: '离家节能', desc: '关闭全部照明/电器 · 窗帘合拢' },
  { id: 'sleep', name: '夜间睡眠', desc: '公共区全关 · 窗帘全合 · 卧室静音' },
];

const FSM_STATES: HumanActivity[] = [
  'idle',
  'walking',
  'studying',
  'resting',
  'leaving',
  'driving',
  'returning',
];

const ROOM_LABELS: Record<string, string> = {
  living: '客厅',
  bedroom: '卧室',
  study: '书房',
  entryway: '玄关',
  garage: '专属车位',
  outside: '外出驾车',
};

const WEATHER_LABELS: Record<string, string> = {
  sunny: '晴朗阳光',
  cloudy: '多云柔光',
  rainy: '清润细雨',
};

export function ControlCenterPage() {
  const { state } = useDormOSCore();
  const {
    activateScene,
    setActivePage,
    setHumanMode,
    setHumanPaused,
    moveHumanToRoom,
    setHumanActivity,
    sendHumanOut,
    bringHumanHome,
    setTimeScale,
  } = useDormOSActions();
  const [roomFilter, setRoomFilter] = useState<'all' | RoomId>('all');

  const deviceList = Object.values(state.home.devices);
  const activeCount = deviceList.filter((d) =>
    d.kind === 'curtain' ? d.openPercent > 0 : d.on,
  ).length;
  const totalPowerWatts = deviceList.reduce((sum, d) => {
    if (d.kind === 'plug' && d.on) return sum + d.powerWatts;
    if (d.kind === 'ac' && d.on) return sum + (d.mode === 'eco' ? 420 : 780);
    if (d.kind === 'tv' && d.on) return sum + (d.playing ? 110 : 25);
    if (d.kind === 'light' && d.on) return sum + Math.round(d.brightness * 0.25);
    return sum;
  }, 0);

  const filteredDevices =
    roomFilter === 'all'
      ? deviceList
      : deviceList.filter((d) => d.roomId === roomFilter);

  const isAuto = state.human.controlMode === 'autonomous';
  const isOnTrip =
    state.human.location === 'outside' || state.car.location !== 'home';

  return (
    <>
      {/* 1. Human Center Card (Stage 3 Full Manual + Autonomous Control) */}
      <section className="glass-panel card-padded" aria-label="人物行动与日程控制">
        <div className="section-header">
          <h2 className="section-title">
            <HumanIcon />
            人 · {state.human.name}（生态中心）
          </h2>
          <div className="control-chip-row">
            <button
              type="button"
              className={`aqua-btn aqua-btn--xs ${
                !isAuto ? '' : 'aqua-btn--neutral'
              }`}
              onClick={() => setHumanMode('manual')}
            >
              <span>手动控制</span>
            </button>
            <button
              type="button"
              className={`aqua-btn aqua-btn--xs ${
                isAuto ? 'aqua-btn--green' : 'aqua-btn--neutral'
              }`}
              onClick={() => setHumanMode('autonomous')}
            >
              <span>自主行动</span>
            </button>
            {isAuto && (
              <button
                type="button"
                className="aqua-btn aqua-btn--xs aqua-btn--neutral"
                onClick={() => setHumanPaused(!state.human.isPaused)}
              >
                <span>{state.human.isPaused ? '继续日程' : '暂停自主'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Explainable 7-State FSM Strip */}
        <div className="fsm-strip" aria-label="人物行为状态机">
          {FSM_STATES.map((st) => (
            <span
              key={st}
              className={`fsm-node${state.human.activity === st ? ' is-current' : ''}`}
            >
              {ACTIVITY_META[st].shortLabel}
            </span>
          ))}
        </div>

        <div className="grid-2" style={{ marginTop: 10 }}>
          <div className="metric-tile">
            <span className="metric-label">当前状态与日程</span>
            <span className="metric-value" style={{ fontSize: 16 }}>
              {ROOM_LABELS[state.human.location] ?? '家中'} ·{' '}
              {ACTIVITY_META[state.human.activity].label}
            </span>
            <span className="metric-sub">
              日程：{state.human.scheduleLabel} · 精力 {state.human.energy}%
            </span>
            <ControlCenterNextSlot isAuto={isAuto} />
          </div>

          <div className="metric-tile">
            <span className="metric-label">直接接管人物（任意点击即刻切换手动）</span>
            <div className="control-chip-row" style={{ marginTop: 4 }}>
              {state.home.rooms.map((room) => (
                <button
                  key={room.id}
                  type="button"
                  className={`aqua-chip-btn${
                    state.human.location === room.id ? ' is-active' : ''
                  }`}
                  onClick={() => moveHumanToRoom(room.id)}
                >
                  去{room.name}
                </button>
              ))}
            </div>
            <div className="control-chip-row" style={{ marginTop: 6 }}>
              <button
                type="button"
                className={`aqua-chip-btn${
                  state.human.activity === 'studying' ? ' is-active' : ''
                }`}
                onClick={() => setHumanActivity('studying')}
              >
                专注学习
              </button>
              <button
                type="button"
                className={`aqua-chip-btn${
                  state.human.activity === 'resting' ? ' is-active' : ''
                }`}
                onClick={() => setHumanActivity('resting')}
              >
                卧室休息
              </button>
              <button
                type="button"
                className={`aqua-chip-btn${
                  isOnTrip ? ' is-active-green' : ''
                }`}
                onClick={() => (isOnTrip ? bringHumanHome() : sendHumanOut())}
              >
                {isOnTrip ? '驾车回家' : '出门上车'}
              </button>
              {isAuto && (
                <>
                  {([1, 5, 15] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`aqua-chip-btn${
                        state.environment.timeScale === s ? ' is-active' : ''
                      }`}
                      onClick={() => setTimeScale(s)}
                    >
                      {s}x
                    </button>
                  ))}
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Quick Scenes */}
      <section className="glass-panel card-padded" aria-label="快捷生态场景">
        <div className="section-header">
          <h2 className="section-title">快捷场景操作</h2>
          <span className="state-tag info">
            当前场景：
            {SCENE_OPTIONS.find((s) => s.id === state.home.activeScene)?.name ??
              '自定义'}
          </span>
        </div>

        <div className="scene-grid">
          {SCENE_OPTIONS.map((scene) => {
            const isActive = state.home.activeScene === scene.id;
            return (
              <button
                key={scene.id}
                type="button"
                className={`scene-card${isActive ? ' is-active' : ''}`}
                aria-pressed={isActive}
                onClick={() => activateScene(scene.id)}
              >
                <div className="scene-card-top">
                  <span className="scene-name">{scene.name}</span>
                  <span className={`state-tag ${isActive ? 'on' : 'info'}`}>
                    {isActive ? '已启用' : '一键触发'}
                  </span>
                </div>
                <span className="scene-desc">{scene.desc}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. Car & Home Sensors Summary */}
      <section className="glass-panel card-padded" aria-label="车家环境总览">
        <div className="section-header">
          <h2 className="section-title">车 · 家 · 环境实时状态</h2>
          <span className="section-meta">与全屋视图共享单一 DormOSState</span>
        </div>

        <div className="grid-2">
          <div className="metric-tile">
            <span className="metric-label">车 · 移动延伸</span>
            <span
              className="metric-value"
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <CarIcon width={18} height={18} />
              {state.car.batteryPercent}% · {state.car.estimatedRangeKm} km
            </span>
            <div className="aero-progress-track" aria-hidden="true">
              <div
                className="aero-progress-fill"
                style={{ width: `${state.car.batteryPercent}%` }}
              />
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                marginTop: 2,
              }}
            >
              <span className="metric-sub">
                {state.car.location === 'home'
                  ? '家中车位'
                  : state.car.location === 'approaching'
                    ? '返程近家'
                    : '外出中'}{' '}
                · {state.car.charging ? '充电中' : '未充电'} ·{' '}
                {state.car.locked ? '已锁' : '解锁'}
              </span>
              <button
                type="button"
                className="aqua-btn aqua-btn--neutral aqua-btn--xs"
                onClick={() => setActivePage('car')}
              >
                <span>车辆</span>
              </button>
            </div>
          </div>

          <div className="metric-tile">
            <span className="metric-label">家与环境传感器</span>
            <span className="metric-value">
              {state.environment.sensors.indoorTemp}°C ·{' '}
              <ControlCenterAmbientLux />
            </span>
            <span className="metric-sub">
              <ControlCenterSimTime /> · {WEATHER_LABELS[state.environment.weather]}（室外{' '}
              {state.environment.outdoorTemp}°C） ·{' '}
              {state.environment.sensors.presence ? '室内有人' : '室内无人'}
            </span>
            <span className="metric-sub">
              活跃设备 {activeCount}/{deviceList.length} 台 · 估算总功率{' '}
              {totalPowerWatts} W
            </span>
          </div>
        </div>
      </section>

      {/* 4. Full Synchronized Device Control Matrix */}
      <section className="glass-panel card-padded" aria-label="全屋设备双向控制">
        <div className="section-header">
          <h2 className="section-title">全屋智能设备控制</h2>
          <div className="control-chip-row" role="tablist" aria-label="按房间筛选设备">
            <button
              type="button"
              role="tab"
              aria-selected={roomFilter === 'all'}
              className={`aqua-btn aqua-btn--sm ${
                roomFilter === 'all' ? '' : 'aqua-btn--neutral'
              }`}
              onClick={() => setRoomFilter('all')}
            >
              <span>全部 ({deviceList.length})</span>
            </button>
            {state.home.rooms
              .filter((r) => r.id !== 'garage')
              .map((room) => (
                <button
                  key={room.id}
                  type="button"
                  role="tab"
                  aria-selected={roomFilter === room.id}
                  className={`aqua-btn aqua-btn--sm ${
                    roomFilter === room.id ? '' : 'aqua-btn--neutral'
                  }`}
                  onClick={() => setRoomFilter(room.id)}
                >
                  <span>{room.name}</span>
                </button>
              ))}
          </div>
        </div>

        <div className="device-control-grid">
          {filteredDevices.map((device) => (
            <DeviceControlCard
              key={device.id}
              device={device}
              showRoomBadge={roomFilter === 'all'}
            />
          ))}
        </div>
      </section>

      {/* 5. Recent Automation Run Logs (Complete 60s Demo View) */}
      <section className="glass-panel card-padded" aria-label="最近自动化运行记录">
        <div className="section-header">
          <h2 className="section-title">
            最近自动化联动记录
            <span className={`state-tag ${state.automation.engineEnabled ? 'on' : 'off'}`}>
              {state.automation.engineEnabled ? '引擎运行中' : '引擎已暂停'}
            </span>
          </h2>
          <button
            type="button"
            className="aqua-btn aqua-btn--xs aqua-btn--neutral"
            onClick={() => setActivePage('automation')}
          >
            <span>管理规则与全部日志</span>
          </button>
        </div>

        <div className="rule-list">
          {state.automation.logs.length === 0 ? (
            <div className="rule-row">
              <div className="rule-flow">暂无自动化运行记录</div>
            </div>
          ) : (
            state.automation.logs.slice(0, 4).map((log) => (
              <div key={log.id} className="rule-row">
                <div className="rule-row-head">
                  <span className="device-name">{log.ruleName}</span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span className="code-chip">{log.eventType}</span>
                    <span className="code-chip">{log.simTimeLabel}</span>
                  </div>
                </div>
                <div className="rule-flow">{log.summary}</div>
              </div>
            ))
          )}
        </div>
      </section>
    </>
  );
}
