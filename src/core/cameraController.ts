import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DormOSState, RoomId } from '../types/dormos';
import { getHumanFocusGridPoint } from './humanEngine';

/** Hold duration (ms) for transitional Overview when returning to Home after off-page scene changes */
export const RETURN_OVERVIEW_HOLD_MS = 560;

// Shared 2:1 isometric projection constants matching ApartmentIsoSvg.tsx
export const ISO_ORIGIN_X = 410;
export const ISO_ORIGIN_Y = 104;
export const ISO_STEP_X = 27;
export const ISO_STEP_Y = 13.5;
export const ISO_STEP_Z = 16;

export const BASE_VIEWBOX = {
  x: 96,
  y: 26,
  w: 654,
  h: 444,
} as const;

export const BASE_CENTER = {
  x: BASE_VIEWBOX.x + BASE_VIEWBOX.w / 2, // 423
  y: BASE_VIEWBOX.y + BASE_VIEWBOX.h / 2, // 248
} as const;

export type CameraMode = 'Overview' | 'FollowHuman' | 'FocusRoom' | 'Manual';
export type CameraTransitionKind =
  | 'init'
  | 'overview'
  | 'follow_human'
  | 'focus_room'
  | 'zoom'
  | 'pan'
  | 'profile_clamp';
export type DeviceProfile = 'mobile' | 'pad' | 'pc';
export type InteractionMode = 'touch' | 'hybrid' | 'mouse';
export type ForcedOverviewReason = 'away' | 'driving' | 'sleeping' | null;
export type OverviewReason =
  | 'away'
  | 'driving'
  | 'sleeping'
  | 'user'
  | 'return_transition'
  | null;

export interface PendingReturnFocus {
  /** Monotonic token binding one return-Overview intent to a single hold timer */
  id: number;
  reason: 'human_moved' | 'forced_overview_cleared';
  /** Preserved userZoomOverride for human_moved; always null for forced_overview_cleared */
  preservedZoomOverride: number | null;
}

export interface CameraSignalSnapshot {
  location: DormOSState['human']['location'];
  activity: DormOSState['human']['activity'];
  inCar?: boolean;
  forced: boolean;
  forcedReason: ForcedOverviewReason;
  controlMode?: DormOSState['human']['controlMode'];
}

export interface CameraSessionState {
  cameraState: CameraState;
  pendingReturnFocus: PendingReturnFocus | null;
  transitionSeq: number;
  pendingReturnSeq: number;
}

export interface CameraViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DeviceZoomProfile {
  deviceProfile: DeviceProfile;
  interactionMode: InteractionMode;
  isLandscape: boolean;
  overviewZoom: number;
  followHumanZoom: number;
  focusRoomZoom: number;
  minZoom: number;
  maxZoom: number;
  followDelayMs: number;
  transitionDurationMs: number;
}

export interface CameraState {
  mode: CameraMode;
  targetRoomId: RoomId | null;
  /** Optional focused smart-device or sensor identifier for exact 3D device centering */
  targetDeviceId?: string | null;
  targetLabel: string;
  zoom: number;
  centerX: number;
  centerY: number;
  viewBox: CameraViewBox;
  followingHuman: boolean;
  manualOverride: boolean;
  /** User-chosen linear zoom preserved while following human (cleared on Overview / Reset) */
  userZoomOverride: number | null;
  isAnimating: boolean;
  transitionDelayMs: number;
  transitionDurationMs: number;
  deviceProfile: DeviceProfile;
  interactionMode: InteractionMode;
  overviewReason: OverviewReason;
  /** Monotonic counter so programmatic moves always trigger smooth animation even for minor re-focus */
  transitionId: number;
  /** Semantic source of the latest camera update (prevents zoom/pan/profile clamps from triggering recenter) */
  readonly transitionKind: CameraTransitionKind;
}

export function isoToSvgPoint(x: number, y: number, z = 0): [number, number] {
  return [
    ISO_ORIGIN_X + (x - y) * ISO_STEP_X,
    ISO_ORIGIN_Y + (x + y) * ISO_STEP_Y - z * ISO_STEP_Z,
  ];
}

/**
 * ADV-11: Shared clamped cubic-out camera animation progress (used by both 3D engine & 2D SVG).
 * Guards against negative rawT when rAF timestamp slightly precedes performance.now() startMs,
 * which would otherwise cause Math.pow(1 - rawT, 3.2) > 1 and reverse-overshoot.
 */
export function computeEaseOutTransitionProgress(
  nowMs: number,
  startMs: number,
  durationMs: number,
): { rawT: number; eased: number } {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return { rawT: 1, eased: 1 };
  }
  if (!Number.isFinite(nowMs) || !Number.isFinite(startMs)) {
    return { rawT: 0, eased: 0 };
  }
  const rawT = Math.max(0, Math.min(1, (nowMs - startMs) / durationMs));
  const eased = 1 - Math.pow(1 - rawT, 3.2);
  return { rawT, eased };
}

export const ROOM_CAMERA_META: Record<
  RoomId,
  { label: string; iso: [number, number, number]; zoomBias: number }
> = {
  living: { label: '客厅', iso: [8.0, 6.9, 0.9], zoomBias: 1.0 },
  bedroom: { label: '卧室', iso: [2.9, 2.5, 1.15], zoomBias: 1.0 },
  study: { label: '书房', iso: [9.0, 2.5, 1.0], zoomBias: 1.0 },
  entryway: { label: '玄关', iso: [2.4, 7.3, 0.7], zoomBias: 0.98 },
  garage: { label: '专属车位', iso: [7.6, 10.6, 0.3], zoomBias: 0.96 },
};

/**
 * Detects Mobile / PAD / PC profile and returns calibrated, restrained focus zoom levels.
 * Design rule: Mobile can zoom closer for local clarity; PAD & PC stay restrained to preserve
 * full room & apartment spatial context.
 */
export function detectDeviceCameraProfile(): DeviceZoomProfile {
  if (typeof window === 'undefined') {
    return {
      deviceProfile: 'pc',
      interactionMode: 'mouse',
      isLandscape: true,
      overviewZoom: 1,
      followHumanZoom: 1.22,
      focusRoomZoom: 1.28,
      minZoom: 1,
      maxZoom: 2.2,
      followDelayMs: 140,
      transitionDurationMs: 700,
    };
  }

  const w = window.innerWidth;
  const h = window.innerHeight;
  const isLandscape = w > h;
  const coarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  if (w <= 760) {
    return {
      deviceProfile: 'mobile',
      interactionMode: 'touch',
      isLandscape,
      overviewZoom: 1,
      followHumanZoom: 2.15,
      focusRoomZoom: 2.1,
      minZoom: 1,
      maxZoom: 3.2,
      followDelayMs: 130,
      transitionDurationMs: 640,
    };
  }

  if (w <= 1120 || (w <= 1280 && coarsePointer)) {
    return {
      deviceProfile: 'pad',
      interactionMode: 'hybrid',
      isLandscape,
      overviewZoom: 1,
      followHumanZoom: isLandscape ? 1.28 : 1.36,
      focusRoomZoom: isLandscape ? 1.34 : 1.42,
      minZoom: 1,
      maxZoom: 2.2,
      followDelayMs: 140,
      transitionDurationMs: 680,
    };
  }

  return {
    deviceProfile: 'pc',
    interactionMode: 'mouse',
    isLandscape,
    overviewZoom: 1,
    followHumanZoom: 1.22,
    focusRoomZoom: 1.28,
    minZoom: 1,
    maxZoom: 2.2,
    followDelayMs: 140,
    transitionDurationMs: 700,
  };
}

export function clampViewBoxFromTopLeft(
  x: number,
  y: number,
  rawZoom: number,
  minZoom = 1,
  maxZoom = 2.4,
): { viewBox: CameraViewBox; zoom: number; centerX: number; centerY: number } {
  const safeMinZoom = Number.isFinite(minZoom) && minZoom > 0 ? minZoom : 1;
  const safeMaxZoom =
    Number.isFinite(maxZoom) && maxZoom >= safeMinZoom ? maxZoom : 2.4;
  const safeRawZoom = Number.isFinite(rawZoom) ? rawZoom : safeMinZoom;
  const zoom = Math.min(safeMaxZoom, Math.max(safeMinZoom, safeRawZoom));
  if (zoom <= safeMinZoom + 0.004) {
    return {
      viewBox: { ...BASE_VIEWBOX },
      zoom: 1,
      centerX: BASE_CENTER.x,
      centerY: BASE_CENTER.y,
    };
  }
  const w = BASE_VIEWBOX.w / zoom;
  const h = BASE_VIEWBOX.h / zoom;
  const minX = BASE_VIEWBOX.x;
  const maxX = BASE_VIEWBOX.x + BASE_VIEWBOX.w - w;
  const minY = BASE_VIEWBOX.y;
  const maxY = BASE_VIEWBOX.y + BASE_VIEWBOX.h - h;
  const safeX = Number.isFinite(x) ? x : BASE_CENTER.x - w / 2;
  const safeY = Number.isFinite(y) ? y : BASE_CENTER.y - h / 2;
  const clampedX = Math.min(maxX, Math.max(minX, safeX));
  const clampedY = Math.min(maxY, Math.max(minY, safeY));
  return {
    viewBox: { x: clampedX, y: clampedY, w, h },
    zoom,
    centerX: clampedX + w / 2,
    centerY: clampedY + h / 2,
  };
}

export function clampViewBoxFromCenter(
  centerX: number,
  centerY: number,
  rawZoom: number,
  minZoom = 1,
  maxZoom = 2.4,
): { viewBox: CameraViewBox; zoom: number; centerX: number; centerY: number } {
  const safeMinZoom = Number.isFinite(minZoom) && minZoom > 0 ? minZoom : 1;
  const safeMaxZoom =
    Number.isFinite(maxZoom) && maxZoom >= safeMinZoom ? maxZoom : 2.4;
  const safeRawZoom = Number.isFinite(rawZoom) ? rawZoom : safeMinZoom;
  const zoom = Math.min(safeMaxZoom, Math.max(safeMinZoom, safeRawZoom));
  if (zoom <= safeMinZoom + 0.004) {
    return {
      viewBox: { ...BASE_VIEWBOX },
      zoom: 1,
      centerX: BASE_CENTER.x,
      centerY: BASE_CENTER.y,
    };
  }
  const w = BASE_VIEWBOX.w / zoom;
  const h = BASE_VIEWBOX.h / zoom;
  const safeCenterX = Number.isFinite(centerX) ? centerX : BASE_CENTER.x;
  const safeCenterY = Number.isFinite(centerY) ? centerY : BASE_CENTER.y;
  return clampViewBoxFromTopLeft(
    safeCenterX - w / 2,
    safeCenterY - h / 2,
    zoom,
    safeMinZoom,
    safeMaxZoom,
  );
}

/**
 * Pure forced-overview check (A4):
 * - Human left home (`location === 'outside'`)
 * - Human/car driving (`driving` / `returning` / car `away` or `driving_out`)
 * - Human sleeping (`activity === 'resting'`)
 */
export function evaluateForcedOverview(
  human: Pick<DormOSState['human'], 'location' | 'activity'>,
  car: Pick<DormOSState['car'], 'tripStatus' | 'location'>,
): { force: boolean; reason: ForcedOverviewReason } {
  if (human.location === 'outside') {
    return { force: true, reason: 'away' };
  }
  if (
    human.activity === 'driving' ||
    human.activity === 'returning' ||
    car.tripStatus === 'driving_out' ||
    car.location === 'away'
  ) {
    return { force: true, reason: 'driving' };
  }
  if (human.activity === 'resting') {
    return { force: true, reason: 'sleeping' };
  }
  return { force: false, reason: null };
}

function getHumanCameraCenter(human: DormOSState['human']): [number, number] {
  const anchor = getHumanFocusGridPoint(human);
  // Match DEFAULT_CAMERA_TARGET_Y (0.6) so svgPointToIsoGrid round-trips with zero diagonal offset (BUG-03)
  return isoToSvgPoint(anchor.x, anchor.y, 0.6);
}

export function buildOverviewState(
  profile: DeviceZoomProfile,
  reason: OverviewReason,
  transitionId: number,
  durationMs = profile.transitionDurationMs,
  transitionKind: CameraTransitionKind = transitionId === 0 ? 'init' : 'overview',
): CameraState {
  return {
    mode: 'Overview',
    targetRoomId: null,
    targetLabel:
      reason === 'away'
        ? '外出总览'
        : reason === 'driving'
          ? '行车总览'
          : reason === 'sleeping'
            ? '睡眠总览'
            : reason === 'return_transition'
              ? '场景总览'
              : '公寓总览',
    zoom: 1,
    centerX: BASE_CENTER.x,
    centerY: BASE_CENTER.y,
    viewBox: { ...BASE_VIEWBOX },
    followingHuman: false,
    manualOverride: false,
    userZoomOverride: null,
    isAnimating: transitionId > 0 && durationMs > 0,
    transitionDelayMs: 0,
    transitionDurationMs: durationMs,
    deviceProfile: profile.deviceProfile,
    interactionMode: profile.interactionMode,
    overviewReason: reason,
    transitionId,
    transitionKind,
  };
}

export function buildFollowHumanState(
  human: DormOSState['human'],
  profile: DeviceZoomProfile,
  transitionId: number,
  options?: {
    delayMs?: number;
    durationMs?: number;
    overrideZoom?: number | null;
    transitionKind?: CameraTransitionKind;
  },
): CameraState {
  const [cx, cy] = getHumanCameraCenter(human);
  const rawOverride = options?.overrideZoom ?? null;
  const userZoomOverride =
    rawOverride === null
      ? null
      : Math.min(profile.maxZoom, Math.max(profile.minZoom, rawOverride));
  const desiredZoom = userZoomOverride ?? profile.followHumanZoom;
  const framed = clampViewBoxFromCenter(
    cx,
    cy,
    desiredZoom,
    profile.minZoom,
    profile.maxZoom,
  );
  const targetRoomId: RoomId | null =
    human.location === 'outside' ? null : (human.location as RoomId);
  const durationMs = options?.durationMs ?? profile.transitionDurationMs;
  const transitionKind: CameraTransitionKind =
    options?.transitionKind ?? (transitionId === 0 ? 'init' : 'follow_human');

  return {
    mode: 'FollowHuman',
    targetRoomId,
    targetLabel: `跟随 · ${human.name}`,
    zoom: framed.zoom,
    centerX: framed.centerX,
    centerY: framed.centerY,
    viewBox: framed.viewBox,
    followingHuman: true,
    manualOverride: false,
    userZoomOverride,
    isAnimating: transitionId > 0 && durationMs > 0,
    transitionDelayMs: options?.delayMs ?? 0,
    transitionDurationMs: durationMs,
    deviceProfile: profile.deviceProfile,
    interactionMode: profile.interactionMode,
    overviewReason: null,
    transitionId,
    transitionKind,
  };
}

export function buildFocusRoomState(
  roomId: RoomId,
  profile: DeviceZoomProfile,
  transitionId: number,
  options?: {
    durationMs?: number;
    transitionKind?: CameraTransitionKind;
    deviceId?: string | null;
    deviceLabel?: string | null;
  },
): CameraState {
  const meta = ROOM_CAMERA_META[roomId];
  const [cx, cy] = isoToSvgPoint(meta.iso[0], meta.iso[1], meta.iso[2]);
  const baseRoomZoom = Math.max(
    1.15,
    Number((profile.focusRoomZoom * meta.zoomBias).toFixed(2)),
  );
  const targetZoom = options?.deviceId
    ? Math.min(
        profile.maxZoom,
        Math.max(
          baseRoomZoom,
          Number(
            (
              profile.deviceProfile === 'mobile'
                ? Math.max(profile.focusRoomZoom * 1.08, 2.2)
                : Math.max(profile.focusRoomZoom * 1.24, 1.56)
            ).toFixed(2),
          ),
        ),
      )
    : baseRoomZoom;
  const framed = clampViewBoxFromCenter(
    cx,
    cy,
    targetZoom,
    profile.minZoom,
    profile.maxZoom,
  );
  const durationMs =
    options?.durationMs ?? Math.round(profile.transitionDurationMs * 0.9);
  const transitionKind: CameraTransitionKind =
    options?.transitionKind ?? 'focus_room';
  const focusLabel = options?.deviceId
    ? `聚焦 · ${options.deviceLabel ?? meta.label}`
    : `聚焦 · ${meta.label}`;

  return {
    mode: 'FocusRoom',
    targetRoomId: roomId,
    ...(options?.deviceId ? { targetDeviceId: options.deviceId } : { targetDeviceId: null }),
    targetLabel: focusLabel,
    zoom: framed.zoom,
    centerX: framed.centerX,
    centerY: framed.centerY,
    viewBox: framed.viewBox,
    followingHuman: false,
    manualOverride: false,
    userZoomOverride: null,
    isAnimating: transitionId > 0 && durationMs > 0,
    transitionDelayMs: 0,
    transitionDurationMs: durationMs,
    deviceProfile: profile.deviceProfile,
    interactionMode: profile.interactionMode,
    overviewReason: null,
    transitionId,
    transitionKind,
  };
}

export function createInitialCameraState(
  human: DormOSState['human'],
  car: DormOSState['car'],
  profile: DeviceZoomProfile,
): CameraState {
  const forced = evaluateForcedOverview(human, car);
  if (forced.force) {
    return buildOverviewState(profile, forced.reason, 0, 0, 'init');
  }
  return buildFollowHumanState(human, profile, 0, {
    delayMs: 0,
    durationMs: 0,
    transitionKind: 'init',
  });
}

export function createInitialCameraSession(
  human: DormOSState['human'],
  car: DormOSState['car'],
  profile: DeviceZoomProfile,
): CameraSessionState {
  return {
    cameraState: createInitialCameraState(human, car, profile),
    pendingReturnFocus: null,
    transitionSeq: 1,
    pendingReturnSeq: 0,
  };
}

/**
 * ADV-05: Monotonic session reset preserving transitionSeq continuity so 2D SVG and 3D renderers
 * never collide with a previous transitionId (e.g. transitionId=0) after global reset.
 */
export function applyResetCameraSession(
  prevSession: CameraSessionState,
  human: DormOSState['human'],
  car: DormOSState['car'],
  profile: DeviceZoomProfile,
): CameraSessionState {
  const nextSeq =
    Math.max(prevSession.transitionSeq, prevSession.cameraState.transitionId) + 1;
  const forced = evaluateForcedOverview(human, car);
  const cameraState = forced.force
    ? buildOverviewState(profile, forced.reason, nextSeq, 0, 'overview')
    : buildFollowHumanState(human, profile, nextSeq, {
        delayMs: 0,
        durationMs: 0,
        transitionKind: 'follow_human',
      });
  return {
    cameraState,
    pendingReturnFocus: null,
    transitionSeq: nextSeq,
    pendingReturnSeq: prevSession.pendingReturnSeq,
  };
}

export function createCameraSignalSnapshot(
  human: DormOSState['human'],
  car: DormOSState['car'],
): CameraSignalSnapshot {
  const forced = evaluateForcedOverview(human, car);
  return {
    location: human.location,
    activity: human.activity,
    inCar: human.inCar,
    forced: forced.force,
    forcedReason: forced.reason,
    controlMode: human.controlMode,
  };
}

export function applyProfileChangeToSession(
  session: CameraSessionState,
  profile: DeviceZoomProfile,
  human: DormOSState['human'],
  isHomeActive: boolean,
): CameraSessionState {
  const prev = session.cameraState;
  const clampedPending =
    session.pendingReturnFocus &&
    session.pendingReturnFocus.preservedZoomOverride !== null
      ? {
          ...session.pendingReturnFocus,
          preservedZoomOverride: Math.min(
            profile.maxZoom,
            Math.max(
              profile.minZoom,
              session.pendingReturnFocus.preservedZoomOverride,
            ),
          ),
        }
      : session.pendingReturnFocus;

  const pendingChanged =
    clampedPending?.preservedZoomOverride !==
    session.pendingReturnFocus?.preservedZoomOverride;

  if (prev.mode === 'Overview') {
    if (
      prev.deviceProfile === profile.deviceProfile &&
      prev.interactionMode === profile.interactionMode &&
      !pendingChanged
    ) {
      return session;
    }
    return {
      ...session,
      pendingReturnFocus: clampedPending,
      cameraState: {
        ...prev,
        deviceProfile: profile.deviceProfile,
        interactionMode: profile.interactionMode,
      },
    };
  }

  if (prev.mode === 'FollowHuman' && prev.userZoomOverride === null) {
    if (
      prev.deviceProfile === profile.deviceProfile &&
      prev.interactionMode === profile.interactionMode &&
      Math.abs(prev.zoom - profile.followHumanZoom) < 0.01
    ) {
      return pendingChanged
        ? { ...session, pendingReturnFocus: clampedPending }
        : session;
    }
    const nextSeq = session.transitionSeq + 1;
    return {
      ...session,
      pendingReturnFocus: clampedPending,
      transitionSeq: nextSeq,
      cameraState: buildFollowHumanState(human, profile, nextSeq, {
        delayMs: 0,
        durationMs: isHomeActive ? 360 : 0,
        overrideZoom: null,
        transitionKind: 'profile_clamp',
      }),
    };
  }

  if (
    prev.mode === 'FocusRoom' &&
    prev.targetRoomId !== null &&
    prev.userZoomOverride === null
  ) {
    const activeDevId = prev.targetDeviceId ?? null;
    const expectedZoom = activeDevId
      ? Math.min(
          profile.maxZoom,
          Math.max(
            Number((profile.focusRoomZoom * ROOM_CAMERA_META[prev.targetRoomId].zoomBias).toFixed(2)),
            Number(
              (
                profile.deviceProfile === 'mobile'
                  ? Math.max(profile.focusRoomZoom * 1.08, 2.2)
                  : Math.max(profile.focusRoomZoom * 1.24, 1.56)
              ).toFixed(2),
            ),
          ),
        )
      : Number(
          (
            profile.focusRoomZoom * ROOM_CAMERA_META[prev.targetRoomId].zoomBias
          ).toFixed(2),
        );
    if (
      prev.deviceProfile === profile.deviceProfile &&
      prev.interactionMode === profile.interactionMode &&
      Math.abs(prev.zoom - expectedZoom) < 0.02
    ) {
      return pendingChanged
        ? { ...session, pendingReturnFocus: clampedPending }
        : session;
    }
    const nextSeq = session.transitionSeq + 1;
    const devName = activeDevId
      ? prev.targetLabel.replace(/^聚焦\s*·\s*/, '')
      : null;
    return {
      ...session,
      pendingReturnFocus: clampedPending,
      transitionSeq: nextSeq,
      cameraState: buildFocusRoomState(prev.targetRoomId, profile, nextSeq, {
        durationMs: isHomeActive
          ? Math.round(profile.transitionDurationMs * 0.9)
          : 0,
        transitionKind: 'profile_clamp',
        deviceId: activeDevId,
        deviceLabel: devName,
      }),
    };
  }

  // Manual mode OR any mode with userZoomOverride: preserve center & mode, clamp zoom/viewBox to new bounds
  const clampedZoom = Math.min(
    profile.maxZoom,
    Math.max(profile.minZoom, prev.zoom),
  );
  const framed = clampViewBoxFromCenter(
    prev.centerX,
    prev.centerY,
    clampedZoom,
    profile.minZoom,
    profile.maxZoom,
  );
  const clampedUserZoomOverride =
    prev.userZoomOverride === null
      ? null
      : Math.min(
          profile.maxZoom,
          Math.max(profile.minZoom, prev.userZoomOverride),
        );

  const viewChanged =
    Math.abs(framed.zoom - prev.zoom) > 0.004 ||
    Math.abs(framed.viewBox.x - prev.viewBox.x) > 0.2 ||
    Math.abs(framed.viewBox.y - prev.viewBox.y) > 0.2 ||
    Math.abs(framed.viewBox.w - prev.viewBox.w) > 0.2 ||
    Math.abs(framed.viewBox.h - prev.viewBox.h) > 0.2;

  const metaChanged =
    prev.deviceProfile !== profile.deviceProfile ||
    prev.interactionMode !== profile.interactionMode ||
    clampedUserZoomOverride !== prev.userZoomOverride;

  if (!viewChanged && !metaChanged && !pendingChanged) {
    return session;
  }

  // ADV-05: Always bump monotonic transitionId when viewBox/zoom changes (including off-Home)
  // so 2D SVG and 3D renderers never miss a profile clamp on return (durationMs stays 0 for silent sync).
  const nextSeq = viewChanged ? session.transitionSeq + 1 : session.transitionSeq;
  const nextTransitionId = viewChanged ? nextSeq : prev.transitionId;
  const nextLabel =
    viewChanged && prev.mode === 'Manual' && prev.targetLabel.startsWith('自由视角')
      ? `自由视角 · ${framed.zoom.toFixed(2)}×`
      : prev.targetLabel;

  return {
    ...session,
    pendingReturnFocus: clampedPending,
    transitionSeq: nextSeq,
    cameraState: {
      ...prev,
      targetLabel: nextLabel,
      zoom: framed.zoom,
      centerX: framed.centerX,
      centerY: framed.centerY,
      viewBox: framed.viewBox,
      userZoomOverride: clampedUserZoomOverride,
      deviceProfile: profile.deviceProfile,
      interactionMode: profile.interactionMode,
      isAnimating: viewChanged ? false : prev.isAnimating,
      transitionDelayMs: viewChanged ? 0 : prev.transitionDelayMs,
      transitionDurationMs: viewChanged ? 0 : prev.transitionDurationMs,
      transitionId: nextTransitionId,
      transitionKind: viewChanged ? 'profile_clamp' : prev.transitionKind,
    },
  };
}

export function applySignalChangeToSession(
  session: CameraSessionState,
  prevSignal: CameraSignalSnapshot,
  human: DormOSState['human'],
  car: DormOSState['car'],
  profile: DeviceZoomProfile,
  options: { isHomeActive: boolean; isManualInteracting: boolean },
): { session: CameraSessionState; clearManualInteracting: boolean } {
  const forcedOverview = evaluateForcedOverview(human, car);
  const locationChanged = prevSignal.location !== human.location;
  const forcedChanged = prevSignal.forced !== forcedOverview.force;
  const forcedReasonChanged = prevSignal.forcedReason !== forcedOverview.reason;
  const enteredAutonomous =
    prevSignal.controlMode !== undefined &&
    prevSignal.controlMode !== 'autonomous' &&
    human.controlMode === 'autonomous';
  const prevFocusPt = getHumanFocusGridPoint({
    location: prevSignal.location,
    activity: prevSignal.activity,
    inCar: prevSignal.inCar ?? false,
  });
  const nextFocusPt = getHumanFocusGridPoint(human);
  const focusPointShifted =
    Math.hypot(nextFocusPt.x - prevFocusPt.x, nextFocusPt.y - prevFocusPt.y) >
    0.05;
  const shouldFollowFocusShift =
    focusPointShifted && session.cameraState.followingHuman;

  if (
    !locationChanged &&
    !forcedChanged &&
    !forcedReasonChanged &&
    !enteredAutonomous &&
    !shouldFollowFocusShift
  ) {
    return { session, clearManualInteracting: false };
  }

  // A4 / B4: Forced overview always has highest priority (on-Home, off-Home, or mid-hold)
  if (forcedOverview.force) {
    const nextSeq = session.transitionSeq + 1;
    const durationMs = options.isHomeActive ? profile.transitionDurationMs : 0;
    return {
      session: {
        ...session,
        transitionSeq: nextSeq,
        pendingReturnFocus: null,
        cameraState: buildOverviewState(
          profile,
          forcedOverview.reason,
          nextSeq,
          durationMs,
        ),
      },
      clearManualInteracting: true,
    };
  }

  // Off-Home transition: stage silent Overview & record pending return focus ("先总览，再聚焦")
  if (!options.isHomeActive) {
    const nextSeq = session.transitionSeq + 1;
    const existingPending = session.pendingReturnFocus;
    const nextPendingId = existingPending
      ? existingPending.id
      : session.pendingReturnSeq + 1;
    const nextPendingSeq = Math.max(session.pendingReturnSeq, nextPendingId);

    const pendingReturnFocus: PendingReturnFocus = forcedChanged
      ? {
          id: nextPendingId,
          reason: 'forced_overview_cleared',
          preservedZoomOverride: null,
        }
      : {
          id: nextPendingId,
          reason: 'human_moved',
          preservedZoomOverride: existingPending
            ? existingPending.preservedZoomOverride
            : session.cameraState.userZoomOverride,
        };

    return {
      session: {
        cameraState: buildOverviewState(profile, 'return_transition', nextSeq, 0),
        pendingReturnFocus,
        transitionSeq: nextSeq,
        pendingReturnSeq: nextPendingSeq,
      },
      clearManualInteracting: true,
    };
  }

  // On-Home B2 guard: Never yank the camera back while user is actively panning mid-drag
  if (options.isManualInteracting) {
    return { session, clearManualInteracting: false };
  }

  // On-Home Overview-hold guard (T8): Do not prematurely cut short active return-Overview hold;
  // when hold timer expires it reads latest humanRef.current.
  if (session.pendingReturnFocus !== null) {
    return { session, clearManualInteracting: false };
  }

  // Standard on-Home A3 / B1 / B3 follow-human transition (or single preset restore on manual -> autonomous)
  const nextSeq = session.transitionSeq + 1;
  return {
    session: {
      ...session,
      transitionSeq: nextSeq,
      cameraState: buildFollowHumanState(human, profile, nextSeq, {
        delayMs: locationChanged && !enteredAutonomous ? profile.followDelayMs : 0,
        durationMs: profile.transitionDurationMs,
        overrideZoom:
          forcedChanged || enteredAutonomous
            ? null
            : session.cameraState.userZoomOverride,
      }),
    },
    clearManualInteracting: false,
  };
}

export function completePendingReturnFocusInSession(
  session: CameraSessionState,
  expectedPendingId: number,
  human: DormOSState['human'],
  car: DormOSState['car'],
  profile: DeviceZoomProfile,
): CameraSessionState {
  const pending = session.pendingReturnFocus;
  if (!pending || pending.id !== expectedPendingId) {
    return session;
  }

  const forced = evaluateForcedOverview(human, car);
  const nextSeq = session.transitionSeq + 1;
  if (forced.force) {
    return {
      ...session,
      transitionSeq: nextSeq,
      pendingReturnFocus: null,
      cameraState: buildOverviewState(
        profile,
        forced.reason,
        nextSeq,
        profile.transitionDurationMs,
      ),
    };
  }

  return {
    ...session,
    transitionSeq: nextSeq,
    pendingReturnFocus: null,
    cameraState: buildFollowHumanState(human, profile, nextSeq, {
      delayMs: 0,
      durationMs: profile.transitionDurationMs,
      overrideZoom: pending.preservedZoomOverride,
    }),
  };
}

export function applyFocusRoomToSession(
  session: CameraSessionState,
  roomId: RoomId,
  human: DormOSState['human'],
  car: DormOSState['car'],
  profile: DeviceZoomProfile,
): CameraSessionState {
  if (evaluateForcedOverview(human, car).force) {
    return session;
  }
  const nextSeq = session.transitionSeq + 1;
  return {
    ...session,
    transitionSeq: nextSeq,
    pendingReturnFocus: null,
    cameraState: buildFocusRoomState(roomId, profile, nextSeq),
  };
}

export function applyFocusDeviceToSession(
  session: CameraSessionState,
  deviceId: string,
  roomId: RoomId,
  deviceLabel: string | undefined,
  human: DormOSState['human'],
  car: DormOSState['car'],
  profile: DeviceZoomProfile,
): CameraSessionState {
  if (evaluateForcedOverview(human, car).force) {
    return session;
  }
  const nextSeq = session.transitionSeq + 1;
  return {
    ...session,
    transitionSeq: nextSeq,
    pendingReturnFocus: null,
    cameraState: buildFocusRoomState(roomId, profile, nextSeq, {
      deviceId,
      deviceLabel: deviceLabel ?? null,
    }),
  };
}

export function applyFollowHumanNowToSession(
  session: CameraSessionState,
  human: DormOSState['human'],
  car: DormOSState['car'],
  profile: DeviceZoomProfile,
): CameraSessionState {
  const nextSeq = session.transitionSeq + 1;
  const forced = evaluateForcedOverview(human, car);
  if (forced.force) {
    return {
      ...session,
      transitionSeq: nextSeq,
      pendingReturnFocus: null,
      cameraState: buildOverviewState(profile, forced.reason, nextSeq),
    };
  }
  return {
    ...session,
    transitionSeq: nextSeq,
    pendingReturnFocus: null,
    cameraState: buildFollowHumanState(human, profile, nextSeq, {
      delayMs: 0,
      durationMs: profile.transitionDurationMs,
    }),
  };
}

export function applyResetOverviewToSession(
  session: CameraSessionState,
  profile: DeviceZoomProfile,
  human?: Pick<DormOSState['human'], 'location' | 'activity' | 'inCar'>,
  car?: Pick<DormOSState['car'], 'location' | 'tripStatus'>,
): CameraSessionState {
  const nextSeq = session.transitionSeq + 1;
  const forced =
    human && car ? evaluateForcedOverview(human, car) : { force: false, reason: null as OverviewReason };
  return {
    ...session,
    transitionSeq: nextSeq,
    pendingReturnFocus: null,
    cameraState: buildOverviewState(
      profile,
      forced.force ? forced.reason : 'user',
      nextSeq,
    ),
  };
}

export function applyLinearZoomToSession(
  session: CameraSessionState,
  rawZoom: number,
  human: DormOSState['human'],
  car: DormOSState['car'],
  profile: DeviceZoomProfile,
  options?: { customViewBox?: CameraViewBox; immediate?: boolean },
): CameraSessionState {
  if (evaluateForcedOverview(human, car).force) {
    return session;
  }

  const prev = session.cameraState;
  const framed = options?.customViewBox
    ? clampViewBoxFromTopLeft(
        options.customViewBox.x,
        options.customViewBox.y,
        rawZoom,
        profile.minZoom,
        profile.maxZoom,
      )
    : clampViewBoxFromCenter(
        prev.centerX,
        prev.centerY,
        rawZoom,
        profile.minZoom,
        profile.maxZoom,
      );

  // When invoked from slider/buttons (no customViewBox), bump transitionId with 0ms instant sync
  const nextSeq = options?.customViewBox
    ? session.transitionSeq
    : session.transitionSeq + 1;
  const nextTransitionId = options?.customViewBox
    ? prev.transitionId
    : nextSeq;

  if (framed.zoom <= 1.004) {
    return {
      ...session,
      transitionSeq: nextSeq,
      pendingReturnFocus: null,
      cameraState: {
        ...prev,
        mode: prev.followingHuman ? 'FollowHuman' : 'Overview',
        targetRoomId: prev.followingHuman ? prev.targetRoomId : null,
        targetDeviceId: null,
        targetLabel: prev.followingHuman
          ? `跟随 · ${human.name}`
          : '公寓总览',
        zoom: 1,
        centerX: BASE_CENTER.x,
        centerY: BASE_CENTER.y,
        viewBox: { ...BASE_VIEWBOX },
        followingHuman: prev.followingHuman,
        manualOverride: false,
        userZoomOverride: prev.followingHuman ? 1 : null,
        isAnimating: false,
        transitionDelayMs: 0,
        transitionDurationMs: options?.immediate ? 0 : 120,
        overviewReason: prev.followingHuman ? null : 'user',
        transitionId: nextTransitionId,
        transitionKind: 'zoom',
      },
    };
  }

  // Preserve FollowHuman state when only zooming (never cancels human follow!)
  if (prev.followingHuman) {
    return {
      ...session,
      transitionSeq: nextSeq,
      pendingReturnFocus: null,
      cameraState: {
        ...prev,
        mode: 'FollowHuman',
        targetLabel: `跟随 · ${human.name}`,
        zoom: framed.zoom,
        centerX: framed.centerX,
        centerY: framed.centerY,
        viewBox: framed.viewBox,
        followingHuman: true,
        manualOverride: false,
        userZoomOverride: framed.zoom,
        isAnimating: false,
        transitionDelayMs: 0,
        transitionDurationMs: options?.immediate ? 0 : 120,
        overviewReason: null,
        transitionId: nextTransitionId,
        transitionKind: 'zoom',
      },
    };
  }

  return {
    ...session,
    transitionSeq: nextSeq,
    pendingReturnFocus: null,
    cameraState: {
      ...prev,
      mode: prev.mode === 'FocusRoom' ? 'FocusRoom' : 'Manual',
      targetRoomId: prev.mode === 'FocusRoom' ? prev.targetRoomId : null,
      targetDeviceId: prev.mode === 'FocusRoom' ? (prev.targetDeviceId ?? null) : null,
      targetLabel:
        prev.mode === 'FocusRoom' && prev.targetRoomId
          ? prev.targetDeviceId
            ? prev.targetLabel
            : `聚焦 · ${ROOM_CAMERA_META[prev.targetRoomId].label}`
          : `自由视角 · ${framed.zoom.toFixed(2)}×`,
      zoom: framed.zoom,
      centerX: framed.centerX,
      centerY: framed.centerY,
      viewBox: framed.viewBox,
      followingHuman: false,
      manualOverride: prev.mode !== 'FocusRoom',
      userZoomOverride: framed.zoom,
      isAnimating: false,
      transitionDelayMs: 0,
      transitionDurationMs: options?.immediate ? 0 : 120,
      overviewReason: null,
      transitionId: nextTransitionId,
      transitionKind: 'zoom',
    },
  };
}

export function applyManualPanToSession(
  session: CameraSessionState,
  viewBox: CameraViewBox,
  zoom: number,
  human: DormOSState['human'],
  car: DormOSState['car'],
  profile: DeviceZoomProfile,
): CameraSessionState {
  // B4: Forced overview (away / driving / sleeping) cannot be overridden by manual pan
  if (evaluateForcedOverview(human, car).force) {
    return session;
  }
  const prev = session.cameraState;
  const clamped = clampViewBoxFromTopLeft(
    viewBox.x,
    viewBox.y,
    zoom,
    profile.minZoom,
    profile.maxZoom,
  );
  // Pure pan at system-default zoom keeps userZoomOverride as null;
  // pan after custom zoom or pinch-pan that changes zoom preserves clamped.zoom.
  const zoomChanged = Math.abs(clamped.zoom - prev.zoom) > 0.005;
  const nextUserZoomOverride =
    prev.userZoomOverride !== null || zoomChanged ? clamped.zoom : null;

  return {
    ...session,
    pendingReturnFocus: null,
    cameraState: {
      ...prev,
      mode: 'Manual',
      targetRoomId: null,
      targetDeviceId: null,
      targetLabel: '手动观察',
      zoom: clamped.zoom,
      centerX: clamped.centerX,
      centerY: clamped.centerY,
      viewBox: clamped.viewBox,
      followingHuman: false,
      manualOverride: true,
      userZoomOverride: nextUserZoomOverride,
      isAnimating: false,
      overviewReason: null,
      transitionKind: 'pan',
    },
  };
}

export function applySetAnimatingToSession(
  session: CameraSessionState,
  isAnimating: boolean,
  transitionId?: number,
): CameraSessionState {
  if (
    transitionId !== undefined &&
    session.cameraState.transitionId !== transitionId
  ) {
    return session;
  }
  if (session.cameraState.isAnimating === isAnimating) {
    return session;
  }
  return {
    ...session,
    cameraState: {
      ...session.cameraState,
      isAnimating,
    },
  };
}

export function applyHomeDeactivatedToSession(
  session: CameraSessionState,
): CameraSessionState {
  if (!session.cameraState.isAnimating) {
    return session;
  }
  return {
    ...session,
    cameraState: {
      ...session.cameraState,
      isAnimating: false,
    },
  };
}

export interface SmartCameraController {
  cameraState: CameraState;
  profile: DeviceZoomProfile;
  forcedOverview: { force: boolean; reason: ForcedOverviewReason };
  focusRoom: (roomId: RoomId) => void;
  focusDevice: (deviceId: string, roomId: RoomId, deviceLabel?: string) => void;
  followHumanNow: () => void;
  resetOverview: () => void;
  /** Continuous linear zoom (slider / wheel / pinch): preserves FollowHuman without resetting zoom on move */
  applyLinearZoom: (
    zoom: number,
    options?: { customViewBox?: CameraViewBox; immediate?: boolean },
  ) => void;
  /** B2: Manual pan temporarily exits auto-follow and holds user-chosen observation position */
  applyManualPan: (viewBox: CameraViewBox, zoom: number) => void;
  /** Tracks active pointer/touch drag so mid-drag human updates never yank camera away */
  setManualInteracting: (interacting: boolean) => void;
  /** Transition-scoped animation status callback (stale transitionId callbacks are ignored) */
  setAnimating: (isAnimating: boolean, transitionId?: number) => void;
}

export interface UseSmartCameraOptions {
  /** Whether the Home scene is currently active/mounted (defaults to true) */
  isHomeActive?: boolean;
  /** Monotonic version incremented on global state reset */
  resetVersion?: number;
}

/**
 * Decoupled Smart Camera React hook.
 * Observes `human` and `car` read-only; NEVER mutates business state or emits business events.
 */
export function useSmartCamera(
  human: DormOSState['human'],
  car: DormOSState['car'],
  options?: UseSmartCameraOptions,
): SmartCameraController {
  const isHomeActive = options?.isHomeActive ?? true;
  const resetVersion = options?.resetVersion ?? 0;

  const [profile, setProfile] = useState<DeviceZoomProfile>(() =>
    detectDeviceCameraProfile(),
  );
  const profileRef = useRef<DeviceZoomProfile>(profile);
  const humanRef = useRef<DormOSState['human']>(human);
  const carRef = useRef<DormOSState['car']>(car);
  const isHomeActiveRef = useRef<boolean>(isHomeActive);
  profileRef.current = profile;
  humanRef.current = human;
  carRef.current = car;
  isHomeActiveRef.current = isHomeActive;

  // Exact scalar fields read by evaluateForcedOverview & mode transitions (immune to per-tick object clones)
  const humanLocation = human.location;
  const humanActivity = human.activity;
  const humanInCar = human.inCar;
  const humanControlMode = human.controlMode;
  const carTripStatus = car.tripStatus;
  const carLocation = car.location;

  const forcedOverview = useMemo(
    () =>
      evaluateForcedOverview(
        { location: humanLocation, activity: humanActivity },
        { tripStatus: carTripStatus, location: carLocation },
      ),
    [humanLocation, humanActivity, carTripStatus, carLocation],
  );

  const [session, setSession] = useState<CameraSessionState>(() =>
    createInitialCameraSession(human, car, profile),
  );
  const manualInteractingRef = useRef<boolean>(false);
  const prevResetVersionRef = useRef<number>(resetVersion);
  const prevSignalRef = useRef<CameraSignalSnapshot>({
    location: humanLocation,
    activity: humanActivity,
    inCar: humanInCar,
    forced: forcedOverview.force,
    forcedReason: forcedOverview.reason,
    controlMode: humanControlMode,
  });

  // Track viewport resize / orientation changes (Mobile / PAD portrait-landscape / PC)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      const next = detectDeviceCameraProfile();
      setProfile((prev) => {
        if (
          prev.deviceProfile === next.deviceProfile &&
          prev.interactionMode === next.interactionMode &&
          prev.isLandscape === next.isLandscape
        ) {
          return prev;
        }
        return next;
      });
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, []);

  // Re-calibrate zoom ratio & clamp bounds when device profile or orientation changes
  useEffect(() => {
    setSession((prev) =>
      applyProfileChangeToSession(
        prev,
        profile,
        humanRef.current,
        isHomeActiveRef.current,
      ),
    );
  }, [profile]);

  // Clear transient interaction/animation flags when leaving Home (preserves cameraState & pendingReturnFocus)
  useEffect(() => {
    if (!isHomeActive) {
      manualInteractingRef.current = false;
      setSession((prev) => applyHomeDeactivatedToSession(prev));
    }
  }, [isHomeActive]);

  // Global reset sync (runs BEFORE signal effect so reset never triggers spurious return-Overview)
  useEffect(() => {
    if (prevResetVersionRef.current === resetVersion) {
      return;
    }
    prevResetVersionRef.current = resetVersion;
    manualInteractingRef.current = false;
    const curHuman = humanRef.current;
    const curCar = carRef.current;
    prevSignalRef.current = createCameraSignalSnapshot(curHuman, curCar);
    setSession((prev) =>
      applyResetCameraSession(prev, curHuman, curCar, profileRef.current),
    );
  }, [resetVersion]);

  // React to human movement, autonomous mode/schedule changes, and forced overview transitions
  useEffect(() => {
    const prev = prevSignalRef.current;
    const curHuman = humanRef.current;
    const curCar = carRef.current;
    const enteredAutonomous =
      prev.controlMode !== undefined &&
      prev.controlMode !== 'autonomous' &&
      humanControlMode === 'autonomous';

    prevSignalRef.current = {
      location: humanLocation,
      activity: humanActivity,
      inCar: humanInCar,
      forced: forcedOverview.force,
      forcedReason: forcedOverview.reason,
      controlMode: humanControlMode,
    };

    const prevFocusPt = getHumanFocusGridPoint({
      location: prev.location,
      activity: prev.activity,
      inCar: prev.inCar ?? false,
    });
    const nextFocusPt = getHumanFocusGridPoint({
      location: humanLocation,
      activity: humanActivity,
      inCar: humanInCar,
    });
    const focusPointShifted =
      Math.hypot(nextFocusPt.x - prevFocusPt.x, nextFocusPt.y - prevFocusPt.y) >
      0.05;

    if (
      prev.location === humanLocation &&
      prev.forced === forcedOverview.force &&
      prev.forcedReason === forcedOverview.reason &&
      !enteredAutonomous &&
      !focusPointShifted
    ) {
      return;
    }

    setSession((current) => {
      const result = applySignalChangeToSession(
        current,
        prev,
        curHuman,
        curCar,
        profileRef.current,
        {
          isHomeActive: isHomeActiveRef.current,
          isManualInteracting: manualInteractingRef.current,
        },
      );
      if (result.clearManualInteracting) {
        manualInteractingRef.current = false;
      }
      return result.session;
    });
  }, [
    humanLocation,
    humanActivity,
    humanInCar,
    humanControlMode,
    forcedOverview.force,
    forcedOverview.reason,
  ]);

  // Single return-Overview hold timer bound strictly to [isHomeActive, pendingReturnId] (StrictMode-safe)
  const pendingReturnId = session.pendingReturnFocus?.id ?? null;
  useEffect(() => {
    if (!isHomeActive || pendingReturnId === null) {
      return;
    }
    const timer = window.setTimeout(() => {
      setSession((prev) =>
        completePendingReturnFocusInSession(
          prev,
          pendingReturnId,
          humanRef.current,
          carRef.current,
          profileRef.current,
        ),
      );
    }, RETURN_OVERVIEW_HOLD_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isHomeActive, pendingReturnId]);

  // A2: Clicking a device card focuses that exact device (blocked during forced Overview)
  const focusRoom = useCallback((roomId: RoomId) => {
    setSession((prev) =>
      applyFocusRoomToSession(
        prev,
        roomId,
        humanRef.current,
        carRef.current,
        profileRef.current,
      ),
    );
  }, []);

  const focusDevice = useCallback(
    (deviceId: string, roomId: RoomId, deviceLabel?: string) => {
      setSession((prev) =>
        applyFocusDeviceToSession(
          prev,
          deviceId,
          roomId,
          deviceLabel,
          humanRef.current,
          carRef.current,
          profileRef.current,
        ),
      );
    },
    [],
  );

  const followHumanNow = useCallback(() => {
    setSession((prev) =>
      applyFollowHumanNowToSession(
        prev,
        humanRef.current,
        carRef.current,
        profileRef.current,
      ),
    );
  }, []);

  const resetOverview = useCallback(() => {
    setSession((prev) =>
      applyResetOverviewToSession(
        prev,
        profileRef.current,
        humanRef.current,
        carRef.current,
      ),
    );
  }, []);

  const applyLinearZoom = useCallback(
    (
      rawZoom: number,
      options?: { customViewBox?: CameraViewBox; immediate?: boolean },
    ) => {
      setSession((prev) =>
        applyLinearZoomToSession(
          prev,
          rawZoom,
          humanRef.current,
          carRef.current,
          profileRef.current,
          options,
        ),
      );
    },
    [],
  );

  const applyManualPan = useCallback(
    (viewBox: CameraViewBox, zoom: number) => {
      setSession((prev) =>
        applyManualPanToSession(
          prev,
          viewBox,
          zoom,
          humanRef.current,
          carRef.current,
          profileRef.current,
        ),
      );
    },
    [],
  );

  const setManualInteracting = useCallback((interacting: boolean) => {
    manualInteractingRef.current = interacting;
  }, []);

  const setAnimating = useCallback(
    (isAnimating: boolean, transitionId?: number) => {
      setSession((prev) =>
        applySetAnimatingToSession(prev, isAnimating, transitionId),
      );
    },
    [],
  );

  const cameraState = session.cameraState;

  return useMemo<SmartCameraController>(
    () => ({
      cameraState,
      profile,
      forcedOverview,
      focusRoom,
      focusDevice,
      followHumanNow,
      resetOverview,
      applyLinearZoom,
      applyManualPan,
      setManualInteracting,
      setAnimating,
    }),
    [
      cameraState,
      profile,
      forcedOverview,
      focusRoom,
      focusDevice,
      followHumanNow,
      resetOverview,
      applyLinearZoom,
      applyManualPan,
      setManualInteracting,
      setAnimating,
    ],
  );
}
