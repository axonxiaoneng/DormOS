import {
  BASE_CENTER,
  BASE_VIEWBOX,
  clampViewBoxFromCenter,
  ISO_ORIGIN_X,
  ISO_ORIGIN_Y,
  ISO_STEP_X,
  ISO_STEP_Y,
  ISO_STEP_Z,
  isoToSvgPoint,
  type CameraState,
  type CameraViewBox,
  type DeviceProfile,
} from './cameraController';

export const DEFAULT_CAMERA_FOV_DEG = 34;
export const BASE_CAMERA_DISTANCE = 25;
export const REFERENCE_FIT_ASPECT = 1.33;
export const DEFAULT_CAMERA_TARGET_Y = 0.6;
export const DEFAULT_CAMERA_YAW_DEG = 45;
export const DEFAULT_CAMERA_PITCH_DEG = 45;

export const MICRO_ROTATION_YAW_MIN_DEG = -35;
export const MICRO_ROTATION_YAW_MAX_DEG = 35;
export const MICRO_ROTATION_PITCH_MIN_DEG = 32;
export const MICRO_ROTATION_PITCH_MAX_DEG = 62;

export const MICRO_ROTATION_PITCH_OFFSET_MIN_DEG =
  MICRO_ROTATION_PITCH_MIN_DEG - DEFAULT_CAMERA_PITCH_DEG; // -13
export const MICRO_ROTATION_PITCH_OFFSET_MAX_DEG =
  MICRO_ROTATION_PITCH_MAX_DEG - DEFAULT_CAMERA_PITCH_DEG; // +17

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface MicroRotationOffset {
  yawOffsetDeg: number;
  pitchOffsetDeg: number;
}

export interface Camera3DBounds {
  minZoom?: number;
  maxZoom?: number;
  baseDistance?: number;
  viewportAspect?: number;
}

export interface Camera3DPose {
  target: Vec3Like;
  position: Vec3Like;
  distance: number;
  zoom: number;
  fovDeg: number;
  yawDeg: number;
  pitchDeg: number;
  yawOffsetDeg: number;
  pitchOffsetDeg: number;
}

const DEG_TO_RAD = Math.PI / 180;

/**
 * Keeps full 3D apartment width visible on narrow portrait viewports (e.g. 320x568, 390x844)
 * by scaling camera baseDistance inversely when viewportAspect < REFERENCE_FIT_ASPECT.
 * Landscape / PC viewports (>= REFERENCE_FIT_ASPECT) and omitted aspect stay at 1.0x.
 */
export function computeAspectFitDistanceMultiplier(viewportAspect?: number): number {
  if (
    typeof viewportAspect !== 'number' ||
    !Number.isFinite(viewportAspect) ||
    viewportAspect <= 0
  ) {
    return 1;
  }
  if (viewportAspect >= REFERENCE_FIT_ASPECT) {
    return 1;
  }
  return Math.min(2.85, REFERENCE_FIT_ASPECT / viewportAspect);
}

function sanitizeZoomBounds(bounds?: Camera3DBounds): {
  minZoom: number;
  maxZoom: number;
  baseDistance: number;
} {
  const minZoom =
    typeof bounds?.minZoom === 'number' &&
    Number.isFinite(bounds.minZoom) &&
    bounds.minZoom > 0
      ? bounds.minZoom
      : 1;
  const maxZoom =
    typeof bounds?.maxZoom === 'number' &&
    Number.isFinite(bounds.maxZoom) &&
    bounds.maxZoom >= minZoom
      ? bounds.maxZoom
      : Math.max(minZoom, 2.4);
  const rawBaseDistance =
    typeof bounds?.baseDistance === 'number' &&
    Number.isFinite(bounds.baseDistance) &&
    bounds.baseDistance > 0
      ? bounds.baseDistance
      : BASE_CAMERA_DISTANCE;
  const baseDistance =
    rawBaseDistance * computeAspectFitDistanceMultiplier(bounds?.viewportAspect);
  return { minZoom, maxZoom, baseDistance };
}

export interface MicroRotationClampOptions {
  /** Enable full continuous 360°+ horizontal orbit (while preserving safe pitch bounds & mobile lock). */
  allowFullYawOrbit?: boolean;
}

/**
 * Normalizes any finite yaw angle offset (deg) into (-180, +180] so returning to 0°
 * after 360°+ free-orbit rotations always takes the shortest angular path without unwind spin.
 */
export function normalizeAngleOffsetDeg(deg: number): number {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) {
    return 0;
  }
  const wrapped = ((((deg + 180) % 360) + 360) % 360) - 180;
  const result = wrapped === -180 ? 180 : wrapped;
  return Object.is(result, -0) ? 0 : result;
}

/**
 * Pure device-aware micro-rotation angle clamp (D-3 / Q-2 / Day 4 360° Free View):
 * - Mobile: micro-rotation / orbit is strictly disabled and forced to (0, 0).
 * - PC / PAD:
 *   - Pitch is always clamped to [32°, 62°] around 45° default.
 *   - When `options.allowFullYawOrbit` is true, Yaw orbits freely across 360°+ without hard stops;
 *     otherwise Yaw offset stays clamped to legacy [-35°, +35°].
 */
export function clampMicroRotationForDevice(
  offset: Partial<MicroRotationOffset> | null | undefined,
  deviceProfile: DeviceProfile | string | undefined,
  options?: MicroRotationClampOptions,
): MicroRotationOffset {
  if (deviceProfile === 'mobile' || !offset) {
    return { yawOffsetDeg: 0, pitchOffsetDeg: 0 };
  }

  const rawYaw =
    typeof offset.yawOffsetDeg === 'number' && Number.isFinite(offset.yawOffsetDeg)
      ? offset.yawOffsetDeg
      : 0;
  const rawPitch =
    typeof offset.pitchOffsetDeg === 'number' &&
    Number.isFinite(offset.pitchOffsetDeg)
      ? offset.pitchOffsetDeg
      : 0;

  const yawOffsetDeg = options?.allowFullYawOrbit
    ? rawYaw
    : Math.max(
        MICRO_ROTATION_YAW_MIN_DEG,
        Math.min(MICRO_ROTATION_YAW_MAX_DEG, rawYaw),
      );
  const pitchOffsetDeg = Math.max(
    MICRO_ROTATION_PITCH_OFFSET_MIN_DEG,
    Math.min(MICRO_ROTATION_PITCH_OFFSET_MAX_DEG, rawPitch),
  );

  return { yawOffsetDeg, pitchOffsetDeg };
}

/**
 * Exact inverse of `isoToSvgPoint(x, y, z)` at a given vertical elevation `z`.
 * Falls back to `BASE_CENTER` on any non-finite coordinates.
 */
export function svgPointToIsoGrid(
  svgX: number,
  svgY: number,
  z = DEFAULT_CAMERA_TARGET_Y,
): { x: number; y: number } {
  const safeSvgX = Number.isFinite(svgX) ? svgX : BASE_CENTER.x;
  const safeSvgY = Number.isFinite(svgY) ? svgY : BASE_CENTER.y;
  const safeZ = Number.isFinite(z) ? z : DEFAULT_CAMERA_TARGET_Y;

  const u = (safeSvgX - ISO_ORIGIN_X) / ISO_STEP_X;
  const v = (safeSvgY + safeZ * ISO_STEP_Z - ISO_ORIGIN_Y) / ISO_STEP_Y;

  return {
    x: (u + v) / 2,
    y: (v - u) / 2,
  };
}

export function isoGridToSvgPoint(
  gridX: number,
  gridY: number,
  z = DEFAULT_CAMERA_TARGET_Y,
): [number, number] {
  if (!Number.isFinite(gridX) || !Number.isFinite(gridY)) {
    return [BASE_CENTER.x, BASE_CENTER.y];
  }
  const safeZ = Number.isFinite(z) ? z : DEFAULT_CAMERA_TARGET_Y;
  return isoToSvgPoint(gridX, gridY, safeZ);
}

/**
 * Pure mapping from existing 2D `CameraState` (untouched CM-01~12 semantics)
 * to a 3D oblique perspective camera pose. Never mutates the input `CameraState`.
 */
export function cameraStateTo3DPose(
  cameraState: Pick<
    CameraState,
    'zoom' | 'centerX' | 'centerY' | 'deviceProfile'
  >,
  bounds?: Camera3DBounds,
  microRotation?: Partial<MicroRotationOffset> | null,
  clampOptions?: MicroRotationClampOptions,
): Camera3DPose {
  const { minZoom, maxZoom, baseDistance } = sanitizeZoomBounds(bounds);

  const safeZoomInput =
    typeof cameraState?.zoom === 'number' &&
    Number.isFinite(cameraState.zoom) &&
    cameraState.zoom > 0
      ? cameraState.zoom
      : minZoom;
  const safeCenterX =
    typeof cameraState?.centerX === 'number' && Number.isFinite(cameraState.centerX)
      ? cameraState.centerX
      : BASE_CENTER.x;
  const safeCenterY =
    typeof cameraState?.centerY === 'number' && Number.isFinite(cameraState.centerY)
      ? cameraState.centerY
      : BASE_CENTER.y;

  const framed = clampViewBoxFromCenter(
    safeCenterX,
    safeCenterY,
    safeZoomInput,
    minZoom,
    maxZoom,
  );

  const grid = svgPointToIsoGrid(
    framed.centerX,
    framed.centerY,
    DEFAULT_CAMERA_TARGET_Y,
  );
  const target: Vec3Like = {
    x: grid.x,
    y: DEFAULT_CAMERA_TARGET_Y,
    z: grid.y,
  };

  const clampedRot = clampMicroRotationForDevice(
    microRotation,
    cameraState?.deviceProfile,
    clampOptions,
  );
  const yawDeg = DEFAULT_CAMERA_YAW_DEG + clampedRot.yawOffsetDeg;
  const pitchDeg = DEFAULT_CAMERA_PITCH_DEG + clampedRot.pitchOffsetDeg;
  const distance = baseDistance / framed.zoom;

  const yawRad = yawDeg * DEG_TO_RAD;
  const pitchRad = pitchDeg * DEG_TO_RAD;
  const horiz = distance * Math.cos(pitchRad);

  const position: Vec3Like = {
    x: target.x + horiz * Math.sin(yawRad),
    y: target.y + distance * Math.sin(pitchRad),
    z: target.z + horiz * Math.cos(yawRad),
  };

  return {
    target,
    position,
    distance,
    zoom: framed.zoom,
    fovDeg: DEFAULT_CAMERA_FOV_DEG,
    yawDeg,
    pitchDeg,
    yawOffsetDeg: clampedRot.yawOffsetDeg,
    pitchOffsetDeg: clampedRot.pitchOffsetDeg,
  };
}

/**
 * Pure inverse mapping from a 3D camera pose back to clamped 2D `CameraViewBox`
 * coordinates so 3D interactions and 2D fallback share identical camera framing.
 */
export function pose3DToCameraViewBox(
  pose: Pick<Camera3DPose, 'target' | 'distance'> | null | undefined,
  bounds?: Camera3DBounds,
): { viewBox: CameraViewBox; zoom: number; centerX: number; centerY: number } {
  const { minZoom, maxZoom, baseDistance } = sanitizeZoomBounds(bounds);

  if (
    !pose ||
    !pose.target ||
    typeof pose.distance !== 'number' ||
    !Number.isFinite(pose.distance) ||
    pose.distance <= 0
  ) {
    return {
      viewBox: { ...BASE_VIEWBOX },
      zoom: minZoom,
      centerX: BASE_CENTER.x,
      centerY: BASE_CENTER.y,
    };
  }

  const targetX = pose.target.x;
  const targetY = Number.isFinite(pose.target.y)
    ? pose.target.y
    : DEFAULT_CAMERA_TARGET_Y;
  const targetZ = pose.target.z;

  const rawZoom = baseDistance / pose.distance;
  if (!Number.isFinite(targetX) || !Number.isFinite(targetZ)) {
    return clampViewBoxFromCenter(
      BASE_CENTER.x,
      BASE_CENTER.y,
      rawZoom,
      minZoom,
      maxZoom,
    );
  }

  const [svgX, svgY] = isoGridToSvgPoint(targetX, targetZ, targetY);
  return clampViewBoxFromCenter(svgX, svgY, rawZoom, minZoom, maxZoom);
}
