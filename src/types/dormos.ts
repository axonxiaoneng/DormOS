export type PageId = 'home' | 'control' | 'car' | 'automation' | 'environment';

export type RoomId = 'living' | 'bedroom' | 'study' | 'entryway' | 'garage';
export type HumanLocationId = RoomId | 'outside';

export type HumanActivity =
  | 'idle'
  | 'walking'
  | 'studying'
  | 'resting'
  | 'leaving'
  | 'driving'
  | 'returning';

export type ControlMode = 'manual' | 'autonomous';

export interface HumanState {
  name: string;
  location: HumanLocationId;
  position: { x: number; y: number };
  activity: HumanActivity;
  controlMode: ControlMode;
  isPaused: boolean;
  inCar: boolean;
  scheduleLabel: string;
  energy: number;
}

export type DeviceKind = 'light' | 'ac' | 'curtain' | 'tv' | 'plug';

export interface BaseDevice {
  id: string;
  name: string;
  roomId: RoomId;
  kind: DeviceKind;
}

export interface SmartLightDevice extends BaseDevice {
  kind: 'light';
  on: boolean;
  brightness: number; // 0-100
  colorTemp: number; // 2700-6500K
}

export interface AirConditionerDevice extends BaseDevice {
  kind: 'ac';
  on: boolean;
  targetTemp: number; // 16-30
  mode: 'cool' | 'heat' | 'fan' | 'eco';
  runningState: 'idle' | 'cooling' | 'heating';
}

export interface SmartCurtainDevice extends BaseDevice {
  kind: 'curtain';
  openPercent: number; // 0-100
}

export interface SmartTvDevice extends BaseDevice {
  kind: 'tv';
  on: boolean;
  playing: boolean;
  channel: string;
}

export interface SmartPlugDevice extends BaseDevice {
  kind: 'plug';
  on: boolean;
  powerWatts: number;
}

export type SmartDevice =
  | SmartLightDevice
  | AirConditionerDevice
  | SmartCurtainDevice
  | SmartTvDevice
  | SmartPlugDevice;

export type HomeSceneId = 'none' | 'morning' | 'home' | 'away' | 'sleep';

export interface RoomMeta {
  id: RoomId;
  name: string;
  subtitle: string;
  areaSqm: number;
}

export interface HomeState {
  apartmentName: string;
  activeScene: HomeSceneId;
  rooms: RoomMeta[];
  devices: Record<string, SmartDevice>;
}

export type CarLocation = 'home' | 'away' | 'approaching';
export type CarTripStatus = 'parked' | 'driving_out' | 'at_destination' | 'returning';

export interface CarState {
  modelName: string;
  location: CarLocation;
  batteryPercent: number; // 0-100
  estimatedRangeKm: number;
  charging: boolean;
  locked: boolean;
  cabinAcOn: boolean;
  cabinTargetTemp: number;
  tripStatus: CarTripStatus;
}

export type WeatherKind = 'sunny' | 'cloudy' | 'rainy';

export interface SensorReadings {
  indoorTemp: number;
  ambientLux: number;
  presence: boolean;
  presentRoomId: RoomId | null;
}

export interface EnvironmentState {
  simMinutes: number; // 0-1439
  timeScale: 1 | 5 | 15;
  isClockRunning: boolean;
  weather: WeatherKind;
  outdoorTemp: number;
  sensors: SensorReadings;
}

export type DormEventType =
  | 'Human.WokeUp'
  | 'Human.MovedRoom'
  | 'Human.ActivityChanged'
  | 'Human.StartedStudying'
  | 'Human.LeftHome'
  | 'Human.EnteredCar'
  | 'Car.ApproachingHome'
  | 'Human.ArrivedHome'
  | 'Human.EnteredBedroomSleep'
  | 'Device.Changed'
  | 'Scene.Activated'
  | 'Environment.Updated'
  | 'Automation.EngineToggled'
  | 'System.Initialized';

export type EventSource = 'user' | 'human_ai' | 'automation' | 'system';

export interface DormEvent<TPayload = Record<string, unknown>> {
  id: string;
  type: DormEventType;
  timestamp: number;
  simMinutes: number;
  source: EventSource;
  correlationId: string;
  depth: number;
  payload: TPayload;
}

export interface AutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  triggerEvent: DormEventType;
  priority: number;
  cooldownMs: number;
  triggerDescription: string;
  actionSummary: string;
  lastTriggeredAt: number | null;
}

export type AutomationLogOutcome =
  | 'executed'
  | 'blocked_loop'
  | 'blocked_queue_limit'
  | 'skipped_cooldown'
  | 'info';

export interface AutomationLogEntry {
  id: string;
  timestamp: number;
  simTimeLabel: string;
  ruleId: string;
  ruleName: string;
  eventType: DormEventType;
  summary: string;
  outcome?: AutomationLogOutcome;
  priority?: number;
}

export interface AutomationState {
  engineEnabled: boolean;
  blockedLoopCount: number;
  rules: AutomationRule[];
  logs: AutomationLogEntry[];
}

export interface DormOSState {
  schemaVersion: 1;
  human: HumanState;
  home: HomeState;
  car: CarState;
  environment: EnvironmentState;
  automation: AutomationState;
}
