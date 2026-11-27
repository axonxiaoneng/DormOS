import { DAILY_SCHEDULE, resolveScheduleSlot } from '../core/humanEngine';
import { formatSimTime } from '../core/initialState';
import { STORAGE_KEY } from '../core/storage';
import { useDormOSActions, useDormOSClock, useDormOSCore } from '../core/store';
import type { WeatherKind } from '../types/dormos';

const STORAGE_LABELS: Record<string, string> = {
  ready: '正常（已本地持久化）',
  recovered: '已从损坏缓存自动恢复',
  quota_exceeded: '存储配额已满（运行态降级）',
  unavailable: '本地存储不可用（内存态运行）',
};

const TIME_PRESETS = [
  { label: '07:05 晨起', minutes: 425 },
  { label: '09:00 学习', minutes: 540 },
  { label: '15:05 出门', minutes: 905 },
  { label: '15:30 驾车', minutes: 930 },
  { label: '18:10 返程', minutes: 1090 },
  { label: '18:40 回家', minutes: 1120 },
  { label: '22:40 睡眠', minutes: 1360 },
];

const WEATHER_OPTIONS: Array<{ id: WeatherKind; label: string }> = [
  { id: 'sunny', label: '晴朗 26°C' },
  { id: 'cloudy', label: '多云 22°C' },
  { id: 'rainy', label: '细雨 19°C' },
];

export function EnvironmentPage() {
  const { state, storageStatus } = useDormOSCore();
  const {
    simMinutes,
    ambientLux,
    timeScale,
    isClockRunning,
    isPageVisible,
  } = useDormOSClock();
  const {
    setSimMinutes,
    setTimeScale,
    setClockRunning,
    setWeather,
    setHumanMode,
    resetState,
  } = useDormOSActions();
  const { environment } = state;
  const activeSlot = resolveScheduleSlot(simMinutes);

  return (
    <>
      <section className="glass-panel card-padded" aria-label="模拟时钟与天气实验">
        <div className="section-header">
          <h2 className="section-title">环境实验室 · 模拟时钟与天气</h2>
          <span className="state-tag info">
            模拟时间 {formatSimTime(simMinutes)}
          </span>
        </div>

        <div className="grid-3">
          <div className="metric-tile">
            <span className="metric-label">时钟运行与流速</span>
            <span className="metric-value">{timeScale}x</span>
            <div className="control-chip-row" style={{ marginTop: 4 }}>
              <button
                type="button"
                className={`aqua-chip-btn${
                  isClockRunning ? ' is-active-green' : ''
                }`}
                onClick={() => setClockRunning(!isClockRunning)}
              >
                {isClockRunning ? '暂停时钟' : '启动时钟'}
              </button>
              {([1, 5, 15] as const).map((scale) => (
                <button
                  key={scale}
                  type="button"
                  className={`aqua-chip-btn${
                    timeScale === scale ? ' is-active' : ''
                  }`}
                  onClick={() => setTimeScale(scale)}
                >
                  {scale}x
                </button>
              ))}
            </div>
            {state.human.controlMode === 'autonomous' && !isClockRunning && (
              <span className="metric-sub">时钟已暂停，自主日程同步暂停</span>
            )}
          </div>

          <div className="metric-tile">
            <span className="metric-label">室外天气与温度</span>
            <span className="metric-value">{environment.outdoorTemp}°C</span>
            <div className="control-chip-row" style={{ marginTop: 4 }}>
              {WEATHER_OPTIONS.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  className={`aqua-chip-btn${
                    environment.weather === w.id ? ' is-active' : ''
                  }`}
                  onClick={() => setWeather(w.id)}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>

          <div className="metric-tile">
            <span className="metric-label">实时室内传感器</span>
            <span className="metric-value">
              {environment.sensors.indoorTemp}°C · {ambientLux} lux
            </span>
            <span className="metric-sub">
              人体存在：{environment.sensors.presence ? '有人在家' : '室内无人'}
            </span>
          </div>
        </div>

        <div className="metric-tile" style={{ marginTop: 10 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <span className="metric-label">
              快捷时段跳转（配合「自主行动」即时观察人物日程与人车家联动）
            </span>
            {state.human.controlMode !== 'autonomous' && (
              <button
                type="button"
                className="aqua-btn aqua-btn--xs aqua-btn--green"
                onClick={() => setHumanMode('autonomous')}
              >
                <span>开启人物自主模式</span>
              </button>
            )}
          </div>
          <div className="control-chip-row" style={{ marginTop: 6 }}>
            {TIME_PRESETS.map((preset) => (
              <button
                key={preset.minutes}
                type="button"
                className="aqua-chip-btn"
                onClick={() => setSimMinutes(preset.minutes)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="glass-panel card-padded" aria-label="人物自主日程表">
        <div className="section-header">
          <h3 className="section-title">24 小时可解释自主日程</h3>
          <span className="state-tag on">当前时段：{activeSlot.label}</span>
        </div>

        <div className="schedule-grid">
          {DAILY_SCHEDULE.map((slot) => {
            const isCurrent = slot.id === activeSlot.id;
            return (
              <button
                key={slot.id}
                type="button"
                className={`schedule-item${isCurrent ? ' is-current' : ''}`}
                onClick={() => setSimMinutes(slot.startMinute + 2)}
              >
                <span className="schedule-label">{slot.label}</span>
                {slot.entryEvent && (
                  <span className="code-chip">{slot.entryEvent}</span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <section className="glass-panel card-padded">
        <div className="section-header">
          <h3 className="section-title">运行环境与存储诊断</h3>
        </div>

        <div className="grid-2">
          <div className="metric-tile">
            <span className="metric-label">LocalStorage 命名空间</span>
            <span className="metric-value" style={{ fontSize: 15 }}>
              {STORAGE_KEY}
            </span>
            <span className="metric-sub">
              {STORAGE_LABELS[storageStatus] ?? storageStatus}
            </span>
          </div>
          <div className="metric-tile">
            <span className="metric-label">页面可见性监听</span>
            <span className="metric-value" style={{ fontSize: 15 }}>
              {isPageVisible ? '前台活跃' : '后台已暂停'}
            </span>
            <span className="metric-sub">切后台自动暂停时钟与自主调度</span>
          </div>
        </div>

        <div style={{ marginTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="aqua-btn aqua-btn--neutral"
            onClick={resetState}
          >
            <span>重置默认模拟状态</span>
          </button>
        </div>
      </section>
    </>
  );
}
