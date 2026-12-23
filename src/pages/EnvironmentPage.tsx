import { DAILY_SCHEDULE, resolveScheduleSlot } from '../core/humanEngine';
import { formatSimTime } from '../core/initialState';
import {
  RENDER_PREF_STORAGE_KEY,
  useRenderMode,
  type RenderFallbackReason,
  type RuntimeRenderMode,
} from '../core/renderModeContext';
import { STORAGE_KEY } from '../core/storage';
import { useDormOSActions, useDormOSClock, useDormOSCore } from '../core/store';
import type { WeatherKind } from '../types/dormos';

const STORAGE_LABELS: Record<string, string> = {
  ready: '正常（已本地持久化）',
  recovered: '已从损坏缓存自动恢复',
  quota_exceeded: '存储配额已满（运行态降级）',
  unavailable: '本地存储不可用（内存态运行）',
};

const RUNTIME_RENDER_LABELS: Record<RuntimeRenderMode, string> = {
  webgl_active: 'WebGL 3D 活跃',
  webgl_recovering: 'WebGL 上下文恢复中',
  svg_fallback: '2D SVG 交互降级',
};

const FALLBACK_REASON_LABELS: Record<Exclude<RenderFallbackReason, null>, string> = {
  user_prefer_2d: '用户主动选择 2D 节能视图（已释放显存）',
  webgl_unsupported: '当前浏览器或设备不支持 WebGL',
  webgl_init_failed: 'WebGL 渲染器初始化失败，已自动降级',
  scene_module_load_failed: '3D 资源加载失败，重新加载页面后可重试',
  context_lost_timeout: 'WebGL 上下文丢失超过 2 秒未恢复，已自动降级',
  context_lost_repeated: 'WebGL 上下文累计多次丢失，已锁定安全 2D 降级',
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
  const {
    preference,
    webglSupported,
    runtimeRenderMode,
    fallbackReason,
    contextLostCount,
    activeWebGLContexts,
    setRenderPreference,
    retryWebGL,
  } = useRenderMode();

  const { environment } = state;
  const activeSlot = resolveScheduleSlot(simMinutes);
  const canRetry3D =
    webglSupported &&
    runtimeRenderMode === 'svg_fallback' &&
    fallbackReason !== null &&
    fallbackReason !== 'user_prefer_2d' &&
    fallbackReason !== 'scene_module_load_failed' &&
    fallbackReason !== 'webgl_unsupported';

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

      <section
        className="glass-panel card-padded"
        aria-label="3D 与 2D 节能视图控制与渲染诊断"
      >
        <div className="section-header">
          <h3 className="section-title">空间视图模式与 WebGL 渲染诊断</h3>
          <span
            className={`state-tag ${
              runtimeRenderMode === 'webgl_active' ? 'on' : 'info'
            }`}
          >
            {RUNTIME_RENDER_LABELS[runtimeRenderMode]}
          </span>
        </div>

        <div className="grid-2">
          <div className="metric-tile">
            <span className="metric-label">3D / 2D 节能视图切换</span>
            <div className="control-chip-row" style={{ marginTop: 4 }}>
              <button
                type="button"
                className={`aqua-chip-btn${
                  preference === 'auto_3d' && runtimeRenderMode !== 'svg_fallback'
                    ? ' is-active'
                    : ''
                }`}
                disabled={!webglSupported}
                onClick={fallbackReason === 'scene_module_load_failed' ? retryWebGL : () => setRenderPreference('auto_3d')}
              >
                {fallbackReason === 'scene_module_load_failed' ? '重新加载页面' : '自动 3D 视图'}
              </button>
              <button
                type="button"
                className={`aqua-chip-btn${
                  preference === 'prefer_2d' ? ' is-active-green' : ''
                }`}
                onClick={() => setRenderPreference('prefer_2d')}
              >
                2D 节能视图
              </button>
              {canRetry3D && (
                <button
                  type="button"
                  className="aqua-chip-btn is-active"
                  onClick={retryWebGL}
                >
                  重试恢复 3D
                </button>
              )}
            </div>
            <span className="metric-sub">
              {!webglSupported
                ? '当前设备不支持 WebGL，3D 开关已禁用并自动保持 2D 交互视图'
                : fallbackReason
                  ? FALLBACK_REASON_LABELS[fallbackReason]
                  : '3D 视图切页自动保活停帧；切 2D 节能立即释放 WebGL 显存'}
            </span>
          </div>

          <div className="metric-tile">
            <span className="metric-label">
              渲染偏好存储键 · {RENDER_PREF_STORAGE_KEY}
            </span>
            <span className="metric-value" style={{ fontSize: 15 }}>
              {preference === 'prefer_2d' ? 'prefer_2d（2D 节能）' : 'auto_3d（默认 3D）'}
            </span>
            <span className="metric-sub">
              活跃 WebGL 上下文：{activeWebGLContexts} · 上下文丢失计数：
              {contextLostCount} · WebGL 支持：{webglSupported ? '可用' : '不可用'}
            </span>
          </div>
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
            <span className="metric-sub">切后台自动暂停时钟、自主调度与 3D 渲染帧</span>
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
