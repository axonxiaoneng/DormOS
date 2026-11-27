import type {
  AirConditionerDevice,
  DormOSState,
  SmartCurtainDevice,
  SmartDevice,
} from '../types/dormos';

export const APP_STAGE_NUMBER = 6;
export const APP_STAGE_LABEL = `阶段 ${APP_STAGE_NUMBER}`;

/**
 * Single source of truth for whether the simulation clock (and autonomous schedule ticks)
 * should run. Pausing the clock via `isClockRunning === false` always halts ticking,
 * including in autonomous human mode (AUD-003).
 */
export function isSimulationClockActive(
  state: Pick<DormOSState, 'environment'>,
  isPageVisible = true,
): boolean {
  return isPageVisible && state.environment.isClockRunning;
}

export function formatSimTime(simMinutes: number): string {
  const normalized = ((Math.floor(simMinutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function computeAmbientLux(
  devices: Record<string, SmartDevice>,
  weather: DormOSState['environment']['weather'],
  simMinutes: number,
): number {
  const hour = (simMinutes % 1440) / 60;
  const daylightFactor =
    hour >= 6 && hour <= 18
      ? Math.sin(((hour - 6) / 12) * Math.PI)
      : 0.04;
  const weatherMult = weather === 'sunny' ? 1 : weather === 'cloudy' ? 0.62 : 0.38;

  const curtains = Object.values(devices).filter(
    (d): d is SmartCurtainDevice => d.kind === 'curtain',
  );
  const avgCurtainOpen =
    curtains.length > 0
      ? curtains.reduce((sum, c) => sum + c.openPercent, 0) / (curtains.length * 100)
      : 0.5;

  const naturalLux = 640 * daylightFactor * weatherMult * (0.12 + 0.88 * avgCurtainOpen);

  const artificialLux = Object.values(devices).reduce((sum, d) => {
    if (d.kind === 'light' && d.on) {
      return sum + d.brightness * 2.4;
    }
    if (d.kind === 'tv' && d.on && d.playing) {
      return sum + 35;
    }
    return sum;
  }, 0);

  return Math.round(Math.max(15, naturalLux + artificialLux));
}

export function computeIndoorTemp(
  devices: Record<string, SmartDevice>,
  outdoorTemp: number,
): number {
  const activeAcs = Object.values(devices).filter(
    (d): d is AirConditionerDevice =>
      d.kind === 'ac' && d.on && d.mode !== 'fan',
  );
  if (activeAcs.length === 0) {
    return Number((outdoorTemp + 1.8).toFixed(1));
  }
  const avgTarget =
    activeAcs.reduce((sum, ac) => sum + ac.targetTemp, 0) / activeAcs.length;
  const blended = outdoorTemp * 0.18 + avgTarget * 0.82;
  return Number(blended.toFixed(1));
}

export function createInitialState(): DormOSState {
  const devices: Record<string, SmartDevice> = {
    light_living: {
      id: 'light_living',
      name: '客厅吸顶灯',
      roomId: 'living',
      kind: 'light',
      on: true,
      brightness: 78,
      colorTemp: 4600,
    },
    ac_living: {
      id: 'ac_living',
      name: '客厅新风空调',
      roomId: 'living',
      kind: 'ac',
      on: true,
      targetTemp: 24,
      mode: 'eco',
      runningState: 'cooling',
    },
    curtain_living: {
      id: 'curtain_living',
      name: '客厅全景窗帘',
      roomId: 'living',
      kind: 'curtain',
      openPercent: 82,
    },
    tv_living: {
      id: 'tv_living',
      name: '客厅智能电视',
      roomId: 'living',
      kind: 'tv',
      on: true,
      playing: true,
      channel: '晴空自然景观',
    },
    light_bedroom: {
      id: 'light_bedroom',
      name: '卧室氛围灯',
      roomId: 'bedroom',
      kind: 'light',
      on: false,
      brightness: 52,
      colorTemp: 3200,
    },
    ac_bedroom: {
      id: 'ac_bedroom',
      name: '卧室静音空调',
      roomId: 'bedroom',
      kind: 'ac',
      on: false,
      targetTemp: 25,
      mode: 'cool',
      runningState: 'idle',
    },
    curtain_bedroom: {
      id: 'curtain_bedroom',
      name: '卧室柔光窗帘',
      roomId: 'bedroom',
      kind: 'curtain',
      openPercent: 65,
    },
    light_study: {
      id: 'light_study',
      name: '书房护眼灯',
      roomId: 'study',
      kind: 'light',
      on: true,
      brightness: 88,
      colorTemp: 5400,
    },
    plug_study: {
      id: 'plug_study',
      name: '书桌智能插座',
      roomId: 'study',
      kind: 'plug',
      on: true,
      powerWatts: 42,
    },
    light_entryway: {
      id: 'light_entryway',
      name: '玄关迎宾灯',
      roomId: 'entryway',
      kind: 'light',
      on: true,
      brightness: 60,
      colorTemp: 4000,
    },
  };

  const simMinutes = 570; // 09:30 bright sunlit morning
  const outdoorTemp = 26;
  const weather = 'sunny' as const;

  return {
    schemaVersion: 1,
    human: {
      name: '林栖',
      location: 'living',
      position: { x: 6.5, y: 7.0 },
      activity: 'idle',
      controlMode: 'manual',
      isPaused: false,
      inCar: false,
      scheduleLabel: '09:30 晨间居家',
      energy: 88,
    },
    home: {
      apartmentName: '晴空 01 智能公寓',
      activeScene: 'morning',
      rooms: [
        { id: 'living', name: '客厅', subtitle: '全景落地窗 · 影音主区', areaSqm: 26 },
        { id: 'bedroom', name: '卧室', subtitle: '柔光休憩 · 睡眠感知', areaSqm: 16 },
        { id: 'study', name: '书房', subtitle: '专注工位 · 能源监测', areaSqm: 12 },
        { id: 'entryway', name: '玄关', subtitle: '归家迎宾 · 人体感知', areaSqm: 7 },
        { id: 'garage', name: '专属车位', subtitle: '家充桩 · 人车衔接点', areaSqm: 18 },
      ],
      devices,
    },
    car: {
      modelName: 'DormEV Aero 1',
      location: 'home',
      batteryPercent: 84,
      estimatedRangeKm: 462,
      charging: true,
      locked: true,
      cabinAcOn: false,
      cabinTargetTemp: 23,
      tripStatus: 'parked',
    },
    environment: {
      simMinutes,
      timeScale: 1,
      isClockRunning: false,
      weather,
      outdoorTemp,
      sensors: {
        indoorTemp: computeIndoorTemp(devices, outdoorTemp),
        ambientLux: computeAmbientLux(devices, weather, simMinutes),
        presence: true,
        presentRoomId: 'living',
      },
    },
    automation: {
      engineEnabled: true,
      blockedLoopCount: 0,
      rules: [
        {
          id: 'rule_morning_wakeup',
          name: '晨起自然唤醒',
          enabled: true,
          triggerEvent: 'Human.WokeUp',
          priority: 10,
          cooldownMs: 2500,
          triggerDescription: '人物起床',
          actionSummary: '拉开窗帘至 85%，卧室与客厅灯光调为自然晨光',
          lastTriggeredAt: null,
        },
        {
          id: 'rule_study_focus',
          name: '书房专注学习照明',
          enabled: true,
          triggerEvent: 'Human.StartedStudying',
          priority: 20,
          cooldownMs: 2500,
          triggerDescription: '人物开始专注学习（区别于仅进入书房）',
          actionSummary: '开启书房 5400K 护眼灯 (88%) 并通电书桌智能插座 (42W)',
          lastTriggeredAt: null,
        },
        {
          id: 'rule_leave_home',
          name: '离家自动节能',
          enabled: true,
          triggerEvent: 'Human.LeftHome',
          priority: 10,
          cooldownMs: 2500,
          triggerDescription: '人物离开家',
          actionSummary: '关闭灯光/电视/插座，空调待机，切换离家模式',
          lastTriggeredAt: null,
        },
        {
          id: 'rule_enter_car',
          name: '上车座舱就绪',
          enabled: true,
          triggerEvent: 'Human.EnteredCar',
          priority: 20,
          cooldownMs: 2500,
          triggerDescription: '人物进入车辆',
          actionSummary: '自动开启座舱空调至设定温度，做好行车准备',
          lastTriggeredAt: null,
        },
        {
          id: 'rule_car_approaching',
          name: '归途提前迎宾',
          enabled: true,
          triggerEvent: 'Car.ApproachingHome',
          priority: 20,
          cooldownMs: 2500,
          triggerDescription: '车辆返回家附近',
          actionSummary: '提前启动客厅 23°C 空调与玄关迎宾灯，做好到家准备',
          lastTriggeredAt: null,
        },
        {
          id: 'rule_arrive_home',
          name: '回家舒适场景',
          enabled: true,
          triggerEvent: 'Human.ArrivedHome',
          priority: 10,
          cooldownMs: 2500,
          triggerDescription: '人物回家',
          actionSummary: '关闭座舱空调并锁定车辆，家庭切换回家舒适场景',
          lastTriggeredAt: null,
        },
        {
          id: 'rule_arrive_charge',
          name: '归家自动家充补能',
          enabled: true,
          triggerEvent: 'Human.ArrivedHome',
          priority: 30,
          cooldownMs: 2500,
          triggerDescription: '人物回家（低优先级衔接）',
          actionSummary: '回家停稳后若电量未满，自动接通家充桩补能',
          lastTriggeredAt: null,
        },
        {
          id: 'rule_sleep_mode',
          name: '卧室夜间睡眠',
          enabled: true,
          triggerEvent: 'Human.EnteredBedroomSleep',
          priority: 10,
          cooldownMs: 2500,
          triggerDescription: '人物进入卧室睡觉（区别于仅进入卧室）',
          actionSummary: '关闭公共区照明与电视，窗帘全合，切换静音睡眠模式',
          lastTriggeredAt: null,
        },
      ],
      logs: [
        {
          id: `log_boot_${APP_STAGE_NUMBER}`,
          timestamp: Date.now(),
          simTimeLabel: formatSimTime(simMinutes),
          ruleId: 'system_init',
          ruleName: '自动化引擎就绪',
          eventType: 'System.Initialized',
          outcome: 'info',
          summary: `${APP_STAGE_LABEL} 统一事件系统与 8 条人车家联动规则已加载（优先级 P10/P20/P30 与精准防循环）`,
        },
      ],
    },
  };
}
