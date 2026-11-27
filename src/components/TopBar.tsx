import { APP_STAGE_LABEL, formatSimTime } from '../core/initialState';
import { useDormOSClock, useDormOSCore } from '../core/store';
import { HomeIcon } from './Icons';

const ROOM_NAMES: Record<string, string> = {
  living: '客厅',
  bedroom: '卧室',
  study: '书房',
  entryway: '玄关',
  garage: '车位',
  outside: '外出',
};

function TopBarClockPill() {
  const { simMinutes } = useDormOSClock();
  return (
    <span className="cc-capsule" title="模拟时间">
      <span className="status-dot" />
      {formatSimTime(simMinutes)}
    </span>
  );
}

function TopBarVisibilityPill() {
  const { isPageVisible } = useDormOSClock();
  if (isPageVisible) {
    return null;
  }
  return <span className="cc-capsule">后台暂停</span>;
}

export function TopBar() {
  const { state } = useDormOSCore();

  return (
    <header className="glass-panel top-bar" aria-label="生态顶栏">
      <div className="brand-group">
        <div className="aero-orb" aria-hidden="true">
          <HomeIcon width={19} height={19} />
        </div>
        <div style={{ minWidth: 0 }}>
          <h1 className="brand-title">
            DormOS
            <span className="phase-badge">{APP_STAGE_LABEL}</span>
          </h1>
          <p className="brand-sub">人是中心 · 家是主体 · 车是延伸</p>
        </div>
      </div>

      <div className="status-pills">
        <TopBarClockPill />
        <span className="cc-capsule" title="人物当前位置">
          {state.human.name} · {ROOM_NAMES[state.human.location] ?? '家中'}
        </span>
        <span className="cc-capsule" title="室内温度">
          {state.environment.sensors.indoorTemp}°C
        </span>
        <span className="cc-capsule" title="电动汽车电量">
          EV {state.car.batteryPercent}%
        </span>
        <TopBarVisibilityPill />
      </div>
    </header>
  );
}
