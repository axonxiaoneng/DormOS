import { useEffect, useRef, useState } from 'react';
import { ACTIVITY_META } from '../core/humanEngine';
import { useDormOS } from '../core/store';

const LOCATION_LABELS = {
  home: '家中车位停放',
  away: '外出行驶中',
  approaching: '返程接近家中',
};

const SCENE_LABELS: Record<string, string> = {
  none: '自定义',
  morning: '晨间唤醒',
  home: '回家舒适',
  away: '离家节能',
  sleep: '夜间睡眠',
};

export function CarPage() {
  const {
    state,
    toggleCarLock,
    toggleCarCharging,
    updateCarCabinAc,
    boardCar,
    exitCar,
    startCarTrip,
    approachHomeInCar,
    completeCarReturn,
    setActivePage,
  } = useDormOS();

  const { car, human, home, environment } = state;
  const [demoRunning, setDemoRunning] = useState(false);
  const demoTimersRef = useRef<number[]>([]);

  const clearDemoTimers = () => {
    demoTimersRef.current.forEach((id) => window.clearTimeout(id));
    demoTimersRef.current = [];
    setDemoRunning(false);
  };

  useEffect(() => {
    return () => {
      demoTimersRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const runGuidedTripDemo = () => {
    clearDemoTimers();
    setDemoRunning(true);
    boardCar();
    const t1 = window.setTimeout(() => startCarTrip(), 1400);
    const t2 = window.setTimeout(() => approachHomeInCar(), 3400);
    const t3 = window.setTimeout(() => {
      completeCarReturn();
      setDemoRunning(false);
      demoTimersRef.current = [];
    }, 5400);
    demoTimersRef.current = [t1, t2, t3];
  };

  const atHome = car.location === 'home';
  const isDrivingOut = car.location === 'away';
  const isApproaching = car.location === 'approaching';
  const headlightsOn = !car.locked || isDrivingOut || isApproaching || human.inCar;

  const tripStepIndex = isApproaching
    ? 3
    : isDrivingOut
      ? 2
      : human.inCar && atHome
        ? 1
        : 0;

  const tripSteps = ['家中停放', '人物上车', '外出驾车', '返程迎宾'];

  return (
    <>
      {/* 1. Hero Interactive EV Visualization */}
      <section className="glass-panel card-padded" aria-label="虚拟电动汽车展示">
        <div className="section-header">
          <div>
            <h2 className="section-title">{car.modelName}</h2>
            <span className="section-meta">
              人车家移动延伸 · 纯前端矢量模拟车辆（非真实硬件连接）
            </span>
          </div>
          <span className={`state-tag ${atHome ? 'on' : 'info'}`}>
            {LOCATION_LABELS[car.location]}
          </span>
        </div>

        <div className={`car-stage car-stage--${car.location}`}>
          <svg
            className="car-svg"
            viewBox="0 0 460 185"
            role="img"
            aria-label={`${car.modelName} 实时状态可视化`}
          >
            <defs>
              <linearGradient id="carPaintStage4" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="46%" stopColor="#cdeeff" />
                <stop offset="100%" stopColor="#38bdf8" />
              </linearGradient>
              <linearGradient id="cabinGlassStage4" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#0c2b44" stopOpacity="0.86" />
                <stop offset="100%" stopColor="#0284c7" stopOpacity="0.72" />
              </linearGradient>
              <linearGradient id="headlightBeam" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#fef08a" stopOpacity="0.75" />
                <stop offset="100%" stopColor="#fef08a" stopOpacity="0" />
              </linearGradient>
            </defs>

            {/* Road / Home Pad Horizon */}
            <ellipse cx="220" cy="148" rx="165" ry="18" fill="#0ea5e9" fillOpacity="0.16" />
            {(isDrivingOut || isApproaching) && (
              <line
                className="svg-charge-flow"
                x1="40"
                y1="154"
                x2="420"
                y2="154"
                stroke="#38bdf8"
                strokeWidth="3"
                strokeLinecap="round"
                opacity="0.55"
              />
            )}

            {/* Home Wallbox Charger & Energy Cable (when parked at home) */}
            {atHome && (
              <g>
                <rect
                  x="20"
                  y="74"
                  width="24"
                  height="64"
                  rx="8"
                  fill="#ffffff"
                  stroke={car.charging ? '#22c55e' : '#93c5fd'}
                  strokeWidth="2"
                />
                <circle
                  cx="32"
                  cy="92"
                  r="4.5"
                  fill={car.charging ? '#22c55e' : '#94a3b8'}
                />
                {car.charging && (
                  <path
                    className="svg-charge-flow"
                    d="M44 108 C64 108, 68 122, 86 116"
                    fill="none"
                    stroke="#22c55e"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                )}
              </g>
            )}

            {/* Headlight Beam when unlocked / driving / occupied */}
            {headlightsOn && (
              <polygon
                points="376,94 452,78 452,120 376,108"
                fill="url(#headlightBeam)"
              />
            )}

            {/* Glossy Frutiger Aero EV Body */}
            <path
              d="M84 114 C86 94, 114 84, 152 78 L198 52 C224 41, 274 41, 306 56 L346 80 C376 85, 392 96, 394 114 L392 128 C392 134, 385 137, 374 137 L100 137 C89 137, 84 132, 84 126 Z"
              fill="url(#carPaintStage4)"
              stroke="#ffffff"
              strokeWidth="2.5"
            />
            {/* Cabin Glass */}
            <path
              d="M168 78 L204 58 C228 49, 270 49, 296 61 L328 78 Z"
              fill="url(#cabinGlassStage4)"
            />

            {/* Human Inside Cabin Indicator */}
            {human.inCar && (
              <g>
                <circle cx="242" cy="64" r="6.5" fill="#7dd3fc" stroke="#ffffff" strokeWidth="1.5" />
                <path
                  d="M232 77 C235 70, 249 70, 252 77"
                  fill="#38bdf8"
                  stroke="#ffffff"
                  strokeWidth="1.2"
                />
              </g>
            )}

            {/* Cabin AC Breeze Indicator */}
            {car.cabinAcOn && (
              <g stroke="#7dd3fc" strokeWidth="2" fill="none" strokeLinecap="round">
                <path className="svg-breeze-line" d="M272 64 q12 -5 22 0" />
                <path className="svg-breeze-line" d="M276 71 q12 -5 22 0" />
              </g>
            )}

            {/* Wheels */}
            <circle cx="148" cy="133" r="22" fill="#1e3a52" stroke="#e0f2fe" strokeWidth="4" />
            <circle cx="148" cy="133" r="8" fill="#38bdf8" />
            <circle cx="326" cy="133" r="22" fill="#1e3a52" stroke="#e0f2fe" strokeWidth="4" />
            <circle cx="326" cy="133" r="8" fill="#38bdf8" />

            {/* Daytime Running Light / Tail Indicator */}
            <rect
              x="366"
              y="98"
              width="20"
              height="6"
              rx="3"
              fill={headlightsOn ? '#fef08a' : '#94a3b8'}
            />
            <rect
              x="88"
              y="100"
              width="12"
              height="5"
              rx="2.5"
              fill={car.charging ? '#4ade80' : '#38bdf8'}
            />

            {/* Top Floating Telemetry Pills */}
            <rect
              x="166"
              y="10"
              width="148"
              height="24"
              rx="12"
              fill="#ffffff"
              fillOpacity="0.92"
              stroke={human.inCar ? '#22c55e' : '#38bdf8'}
              strokeWidth="1.4"
            />
            <text
              x="240"
              y="26"
              textAnchor="middle"
              fontSize="11"
              fontWeight="800"
              fill="#075985"
            >
              {human.inCar
                ? `${human.name}在车内 · ${ACTIVITY_META[human.activity].shortLabel}`
                : car.locked
                  ? '车门已锁 · 安全驻车'
                  : '车门已解锁 · 等待上车'}
            </text>
          </svg>

          {/* Battery & Range Bar */}
          <div className="car-battery-strip">
            <div className="car-battery-head">
              <strong>
                电量 {car.batteryPercent}% · 模拟续航 {car.estimatedRangeKm} km
              </strong>
              <span>
                {car.charging
                  ? '家充桩补能中 (+1%/3.5s)'
                  : atHome
                    ? '未连接家充'
                    : '行驶耗电态'}
              </span>
            </div>
            <div className="aero-progress-track">
              <div
                className="aero-progress-fill"
                style={{ width: `${car.batteryPercent}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2. Human Boarding & Simulated Round-Trip Controls */}
      <section className="glass-panel card-padded" aria-label="人物上下车与模拟出行">
        <div className="section-header">
          <h3 className="section-title">人物上下车与出行闭环</h3>
          <button
            type="button"
            className={`aqua-btn aqua-btn--sm ${
              demoRunning ? 'aqua-btn--sun' : 'aqua-btn--green'
            }`}
            onClick={() => (demoRunning ? clearDemoTimers() : runGuidedTripDemo())}
          >
            <span>{demoRunning ? '停止出行演示' : '一键模拟完整出行'}</span>
          </button>
        </div>

        <div className="fsm-strip" aria-label="出行阶段进度">
          {tripSteps.map((step, idx) => (
            <span
              key={step}
              className={`fsm-node${tripStepIndex === idx ? ' is-current' : ''}`}
            >
              {idx + 1}. {step}
            </span>
          ))}
        </div>

        <div className="control-chip-row" style={{ marginTop: 12 }}>
          <button
            type="button"
            className={`aqua-btn aqua-btn--sm ${
              human.inCar && atHome ? 'aqua-btn--green' : 'aqua-btn--neutral'
            }`}
            disabled={!atHome || human.inCar}
            onClick={() => {
              clearDemoTimers();
              boardCar();
            }}
          >
            <span>1. 人物上车</span>
          </button>

          <button
            type="button"
            className="aqua-btn aqua-btn--sm aqua-btn--neutral"
            disabled={!atHome || !human.inCar}
            onClick={() => {
              clearDemoTimers();
              exitCar();
            }}
          >
            <span>下车回屋</span>
          </button>

          <button
            type="button"
            className={`aqua-btn aqua-btn--sm ${
              isDrivingOut ? '' : 'aqua-btn--neutral'
            }`}
            disabled={isDrivingOut}
            onClick={() => {
              clearDemoTimers();
              startCarTrip();
            }}
          >
            <span>2. 驾车出发（离家）</span>
          </button>

          <button
            type="button"
            className={`aqua-btn aqua-btn--sm ${
              isApproaching ? 'aqua-btn--sun' : 'aqua-btn--neutral'
            }`}
            disabled={!isDrivingOut}
            onClick={() => {
              clearDemoTimers();
              approachHomeInCar();
            }}
          >
            <span>3. 返程接近家（迎宾）</span>
          </button>

          <button
            type="button"
            className="aqua-btn aqua-btn--sm aqua-btn--green"
            disabled={atHome && !human.inCar}
            onClick={() => {
              clearDemoTimers();
              completeCarReturn();
            }}
          >
            <span>4. 停库回家</span>
          </button>
        </div>
      </section>

      {/* 3. Remote Vehicle Controls & Home-Car Sync */}
      <section className="glass-panel card-padded" aria-label="车辆远程控制">
        <div className="section-header">
          <h3 className="section-title">远程车辆控制</h3>
          <span className="section-meta">状态实时同步至全屋车位与控制中心</span>
        </div>

        <div className="grid-3">
          {/* Door Lock */}
          <div className="metric-tile">
            <span className="metric-label">车门锁控制</span>
            <span className="metric-value">
              {car.locked ? '已上锁' : '已解锁'}
            </span>
            <span className="metric-sub">
              {!atHome
                ? '行驶外出中自动保持解锁'
                : human.inCar
                  ? '人物在车内时保持解锁'
                  : '支持远程落锁与解锁'}
            </span>
            <div style={{ marginTop: 6 }}>
              <button
                type="button"
                className={`aqua-btn aqua-btn--xs ${
                  car.locked ? 'aqua-btn--green' : 'aqua-btn--neutral'
                }`}
                disabled={!atHome || human.inCar}
                onClick={toggleCarLock}
              >
                <span>{car.locked ? '解锁车门' : '一键锁车'}</span>
              </button>
            </div>
          </div>

          {/* Home Charging */}
          <div className="metric-tile">
            <span className="metric-label">家充桩补能</span>
            <span className="metric-value">
              {car.charging ? '充电中' : car.batteryPercent >= 100 ? '已充满' : '未充电'}
            </span>
            <span className="metric-sub">
              {!atHome
                ? '需返回家中车位后充电'
                : human.inCar
                  ? '人物上车后已自动拔枪断电'
                  : `当前电量 ${car.batteryPercent}%`}
            </span>
            <div style={{ marginTop: 6 }}>
              <button
                type="button"
                className={`aqua-btn aqua-btn--xs ${
                  car.charging ? 'aqua-btn--green' : 'aqua-btn--neutral'
                }`}
                disabled={!atHome || human.inCar || car.batteryPercent >= 100}
                onClick={toggleCarCharging}
              >
                <span>{car.charging ? '停止充电' : '开始家充'}</span>
              </button>
            </div>
          </div>

          {/* Cabin AC */}
          <div className="metric-tile">
            <span className="metric-label">座舱空调远程控温</span>
            <span className="metric-value">
              {car.cabinAcOn ? `${car.cabinTargetTemp}°C 运行` : '空调已关'}
            </span>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                marginTop: 6,
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                className={`aqua-btn aqua-btn--xs ${
                  car.cabinAcOn ? '' : 'aqua-btn--neutral'
                }`}
                onClick={() => updateCarCabinAc({ on: !car.cabinAcOn })}
              >
                <span>{car.cabinAcOn ? '关闭' : '开启'}</span>
              </button>
              <div className="temp-stepper-inline">
                <button
                  type="button"
                  className="aqua-mini-circle"
                  aria-label="降低座舱温度"
                  disabled={car.cabinTargetTemp <= 16}
                  onClick={() =>
                    updateCarCabinAc({
                      on: true,
                      targetTemp: car.cabinTargetTemp - 1,
                    })
                  }
                >
                  −
                </button>
                <span className="temp-readout-inline">{car.cabinTargetTemp}°C</span>
                <button
                  type="button"
                  className="aqua-mini-circle"
                  aria-label="升高座舱温度"
                  disabled={car.cabinTargetTemp >= 30}
                  onClick={() =>
                    updateCarCabinAc({
                      on: true,
                      targetTemp: car.cabinTargetTemp + 1,
                    })
                  }
                >
                  +
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Home-Car Linkage Snapshot */}
        <div className="stage-banner" style={{ marginTop: 12 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <span>
              <strong>车家联动实时状态：</strong>
              家庭当前「{SCENE_LABELS[home.activeScene] ?? '默认'}」· 室内{' '}
              {environment.sensors.indoorTemp}°C · 室内
              {environment.sensors.presence ? '有人' : '无人'}
            </span>
            <button
              type="button"
              className="aqua-btn aqua-btn--xs aqua-btn--neutral"
              onClick={() => setActivePage('home')}
            >
              <span>返回全屋查看</span>
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
