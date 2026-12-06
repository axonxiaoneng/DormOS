import { memo, type CSSProperties, type MouseEvent } from 'react';
import { useDormOSActions } from '../core/store';
import type {
  AirConditionerDevice,
  RoomId,
  SmartCurtainDevice,
  SmartDevice,
  SmartLightDevice,
  SmartPlugDevice,
  SmartTvDevice,
} from '../types/dormos';

const TV_CHANNELS = [
  { full: '晴空自然景观', short: '晴空' },
  { full: '海洋珊瑚水景', short: '海洋' },
  { full: '未来生态都市', short: '未来' },
];
const AC_MODES: Array<{ id: AirConditionerDevice['mode']; label: string }> = [
  { id: 'cool', label: '制冷' },
  { id: 'eco', label: '节能' },
  { id: 'heat', label: '制热' },
  { id: 'fan', label: '送风' },
];
const LIGHT_TEMPS = [
  { label: '暖光', short: '暖', kelvin: 3000 },
  { label: '自然', short: '自然', kelvin: 4500 },
  { label: '日光', short: '日光', kelvin: 6000 },
];
const PLUG_LOADS = [
  { label: '12W', full: '待机 12W', watts: 12 },
  { label: '42W', full: '办公 42W', watts: 42 },
  { label: '128W', full: '高载 128W', watts: 128 },
];

const ROOM_BADGES: Record<string, string> = {
  living: '客厅',
  bedroom: '卧室',
  study: '书房',
  entryway: '玄关',
  garage: '车位',
};

interface DeviceControlCardProps {
  device: SmartDevice;
  flashNonce?: number | null;
  showRoomBadge?: boolean;
  compact?: boolean;
  /** Optional smart-camera hook: clicking a device card focuses its containing room */
  onCardFocusRoom?: (roomId: RoomId) => void;
  /** Optional device-exact camera focus hook */
  onCardFocusDevice?: (deviceId: string, roomId: RoomId, deviceName: string) => void;
}

export const DeviceControlCard = memo(function DeviceControlCard({
  device,
  flashNonce = null,
  showRoomBadge = false,
  compact = false,
  onCardFocusRoom,
  onCardFocusDevice,
}: DeviceControlCardProps) {
  const { updateDevice } = useDormOSActions();
  const isFlashing = flashNonce !== null;
  const focusable = Boolean(onCardFocusDevice || onCardFocusRoom);
  const cardClass = `device-card${isFlashing ? ' is-double-blink' : ''}${
    compact ? ' device-card--compact' : ''
  }${focusable ? ' device-card--focusable' : ''}`;
  const handleCardClick = focusable
    ? (e: MouseEvent<HTMLDivElement>) => {
        if ((e.target as HTMLElement | null)?.closest('button, input')) {
          return;
        }
        if (onCardFocusDevice) {
          onCardFocusDevice(device.id, device.roomId, device.name);
        } else {
          onCardFocusRoom?.(device.roomId);
        }
      }
    : undefined;
  const flashOverlay = isFlashing ? (
    <span
      key={flashNonce}
      className="device-flash-overlay"
      aria-hidden="true"
    />
  ) : null;

  const roomTag = showRoomBadge ? (
    <span className="device-room-tag">
      {ROOM_BADGES[device.roomId] ?? device.roomId}
    </span>
  ) : null;

  switch (device.kind) {
    case 'light': {
      const d: SmartLightDevice = device;
      return (
        <div className={cardClass} data-device-id={d.id} onClick={handleCardClick}>
          {flashOverlay}
          <div className="device-card-head">
            <div className="device-title-wrap">
              <span className="device-title">
                <span className={`device-led${d.on ? ' warm' : ''}`} />
                {d.name}
                {roomTag}
              </span>
              <span className="device-sub">
                {d.on ? `${d.brightness}% · ${d.colorTemp}K` : '已关闭'}
              </span>
            </div>
            <button
              type="button"
              className={`aqua-btn aqua-btn--xs ${
                d.on ? 'aqua-btn--sun' : 'aqua-btn--neutral'
              }`}
              onClick={() => updateDevice(d.id, { on: !d.on })}
            >
              <span>{d.on ? '已开' : '开启'}</span>
            </button>
          </div>

          <div className="compact-control-row">
            <input
              type="range"
              min={10}
              max={100}
              value={d.brightness}
              aria-label={`${d.name}亮度`}
              className="aqua-slider compact-slider"
              style={{
                '--slider-pct': `${Math.max(
                  0,
                  Math.min(100, ((d.brightness - 10) / 90) * 100),
                )}%`,
              } as CSSProperties}
              onChange={(e) =>
                updateDevice(d.id, { on: true, brightness: Number(e.target.value) })
              }
            />
            <div className="compact-seg-group" role="group" aria-label={`${d.name}色温`}>
              {LIGHT_TEMPS.map((t) => (
                <button
                  key={t.kelvin}
                  type="button"
                  className={`aqua-chip-btn${
                    Math.abs(d.colorTemp - t.kelvin) <= 600 && d.on ? ' is-active' : ''
                  }`}
                  onClick={() => updateDevice(d.id, { on: true, colorTemp: t.kelvin })}
                >
                  {compact ? t.short : t.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    case 'ac': {
      const d: AirConditionerDevice = device;
      const runText = !d.on
        ? '待机'
        : d.runningState === 'cooling'
          ? '制冷中'
          : d.runningState === 'heating'
            ? '制热中'
            : '送风中';
      return (
        <div className={cardClass} data-device-id={d.id} onClick={handleCardClick}>
          {flashOverlay}
          <div className="device-card-head">
            <div className="device-title-wrap">
              <span className="device-title">
                <span
                  className={`device-led${
                    d.on ? (d.mode === 'heat' ? ' warm' : ' cool') : ''
                  }`}
                />
                {d.name}
                {roomTag}
              </span>
              <span className="device-sub">{runText}</span>
            </div>
            <div className="device-head-actions">
              <div className="temp-stepper-inline">
                <button
                  type="button"
                  className="aqua-mini-circle"
                  aria-label={`降低${d.name}目标温度`}
                  disabled={d.targetTemp <= 16}
                  onClick={() =>
                    updateDevice(d.id, { on: true, targetTemp: d.targetTemp - 1 })
                  }
                >
                  −
                </button>
                <span className="temp-readout-inline">{d.targetTemp}°C</span>
                <button
                  type="button"
                  className="aqua-mini-circle"
                  aria-label={`升高${d.name}目标温度`}
                  disabled={d.targetTemp >= 30}
                  onClick={() =>
                    updateDevice(d.id, { on: true, targetTemp: d.targetTemp + 1 })
                  }
                >
                  +
                </button>
              </div>
              <button
                type="button"
                className={`aqua-btn aqua-btn--xs ${
                  d.on ? 'aqua-btn--green' : 'aqua-btn--neutral'
                }`}
                onClick={() => updateDevice(d.id, { on: !d.on })}
              >
                <span>{d.on ? '运行' : '开启'}</span>
              </button>
            </div>
          </div>

          <div className="compact-seg-group compact-seg-group--stretch" role="group" aria-label={`${d.name}模式`}>
            {AC_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`aqua-chip-btn${
                  d.on && d.mode === m.id ? ' is-active' : ''
                }`}
                onClick={() => updateDevice(d.id, { on: true, mode: m.id })}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      );
    }

    case 'curtain': {
      const d: SmartCurtainDevice = device;
      return (
        <div className={cardClass} data-device-id={d.id} onClick={handleCardClick}>
          {flashOverlay}
          <div className="device-card-head">
            <div className="device-title-wrap">
              <span className="device-title">
                <span className={`device-led${d.openPercent > 0 ? ' cool' : ''}`} />
                {d.name}
                {roomTag}
              </span>
              <span className="device-sub">开合 {d.openPercent}%</span>
            </div>
            <div className="compact-seg-group" role="group" aria-label={`${d.name}快捷开合`}>
              {[0, 50, 100].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  className={`aqua-chip-btn${
                    d.openPercent === pct ? ' is-active' : ''
                  }`}
                  onClick={() => updateDevice(d.id, { openPercent: pct })}
                >
                  {pct === 0 ? '全关' : pct === 50 ? '半开' : '全开'}
                </button>
              ))}
            </div>
          </div>

          <div className="compact-control-row">
            <input
              type="range"
              min={0}
              max={100}
              value={d.openPercent}
              aria-label={`${d.name}开合比例`}
              className="aqua-slider compact-slider"
              style={{ '--slider-pct': `${d.openPercent}%` } as CSSProperties}
              onChange={(e) =>
                updateDevice(d.id, { openPercent: Number(e.target.value) })
              }
            />
            <span className="compact-pct-label">{d.openPercent}%</span>
          </div>
        </div>
      );
    }

    case 'tv': {
      const d: SmartTvDevice = device;
      return (
        <div className={cardClass} data-device-id={d.id} onClick={handleCardClick}>
          {flashOverlay}
          <div className="device-card-head">
            <div className="device-title-wrap">
              <span className="device-title">
                <span className={`device-led${d.on ? ' cool' : ''}`} />
                {d.name}
                {roomTag}
              </span>
              <span className="device-sub">
                {d.on ? `${d.playing ? '播放' : '暂停'} · ${d.channel}` : '息屏待机'}
              </span>
            </div>
            <div className="device-head-actions">
              <button
                type="button"
                className={`aqua-chip-btn${d.on && d.playing ? ' is-active-green' : ''}`}
                disabled={!d.on}
                onClick={() => updateDevice(d.id, { playing: !d.playing })}
              >
                {d.playing ? '暂停' : '播放'}
              </button>
              <button
                type="button"
                className={`aqua-btn aqua-btn--xs ${
                  d.on ? '' : 'aqua-btn--neutral'
                }`}
                onClick={() => updateDevice(d.id, { on: !d.on, playing: !d.on })}
              >
                <span>{d.on ? '关机' : '开机'}</span>
              </button>
            </div>
          </div>

          <div className="compact-seg-group compact-seg-group--stretch" role="group" aria-label="电视频道">
            {TV_CHANNELS.map((ch) => (
              <button
                key={ch.full}
                type="button"
                className={`aqua-chip-btn${
                  d.on && d.channel === ch.full ? ' is-active' : ''
                }`}
                onClick={() =>
                  updateDevice(d.id, { on: true, playing: true, channel: ch.full })
                }
              >
                {compact ? ch.short : ch.full.slice(0, 4)}
              </button>
            ))}
          </div>
        </div>
      );
    }

    case 'plug': {
      const d: SmartPlugDevice = device;
      return (
        <div className={cardClass} data-device-id={d.id} onClick={handleCardClick}>
          {flashOverlay}
          <div className="device-card-head">
            <div className="device-title-wrap">
              <span className="device-title">
                <span className={`device-led${d.on ? ' on' : ''}`} />
                {d.name}
                {roomTag}
              </span>
              <span className="device-sub">
                {d.on ? `功率 ${d.powerWatts} W` : '已断电 · 0 W'}
              </span>
            </div>
            <button
              type="button"
              className={`aqua-btn aqua-btn--xs ${
                d.on ? 'aqua-btn--green' : 'aqua-btn--neutral'
              }`}
              onClick={() => updateDevice(d.id, { on: !d.on })}
            >
              <span>{d.on ? '通电中' : '通电'}</span>
            </button>
          </div>

          <div className="compact-seg-group compact-seg-group--stretch" role="group" aria-label="模拟负载功率">
            {PLUG_LOADS.map((load) => (
              <button
                key={load.watts}
                type="button"
                className={`aqua-chip-btn${
                  d.on && d.powerWatts === load.watts ? ' is-active' : ''
                }`}
                onClick={() =>
                  updateDevice(d.id, { on: true, powerWatts: load.watts })
                }
              >
                {compact ? load.label : load.full}
              </button>
            ))}
          </div>
        </div>
      );
    }
  }
});
