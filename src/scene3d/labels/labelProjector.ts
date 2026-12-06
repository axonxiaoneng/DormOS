import { Camera, Vector3 } from 'three';
import type { RuntimeRenderMode } from '../../core/renderModeContext';
import type { RoomId } from '../../types/dormos';

export interface ProjectedLabelAnchor {
  id: string;
  kind: 'room' | 'human' | 'car';
  worldPos: { x: number; y: number; z: number };
  visible?: boolean;
}

export interface ProjectedLabelResult {
  id: string;
  kind: 'room' | 'human' | 'car';
  screenX: number;
  screenY: number;
  visible: boolean;
  clamped: boolean;
}

export interface LabelViewportPadding {
  padX?: number;
  padY?: number;
}

/**
 * Logical 3D world anchors for the 5 apartment rooms (room names are sourced
 * strictly from `state.home.rooms` to avoid duplicating room dictionaries).
 */
export const ROOM_LABEL_WORLD_ANCHORS: Record<
  RoomId,
  { x: number; y: number; z: number }
> = {
  living: { x: 7.4, y: 0.25, z: 8.85 },
  bedroom: { x: 2.8, y: 0.25, z: 4.35 },
  study: { x: 9.2, y: 0.25, z: 4.35 },
  entryway: { x: 2.0, y: 0.25, z: 8.6 },
  garage: { x: 8.1, y: 0.25, z: 12.65 },
};

const projScratch = new Vector3();

/**
 * Pure 3D -> 2D screen coordinate projector for the Layer 1 HTML label overlay (D-5 / S6-04):
 * - Returns an empty array in `'svg_fallback'` mode so 3D labels never ghost over 2D SVG text.
 * - Culls anchors behind the camera (`ndc.z > 1` or `ndc.z < -1`) or far outside viewport bounds.
 * - Clamps visible anchors inside safe margins `[padX, w - padX] x [padY, h - padY]`.
 */
export function projectLabelsToViewport(
  anchors: readonly ProjectedLabelAnchor[],
  camera: Camera,
  viewportWidth: number,
  viewportHeight: number,
  runtimeRenderMode: RuntimeRenderMode,
  padding?: LabelViewportPadding,
): ProjectedLabelResult[] {
  if (
    runtimeRenderMode === 'svg_fallback' ||
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return [];
  }

  const padX = Math.min(
    viewportWidth * 0.25,
    Math.max(0, padding?.padX ?? (viewportWidth <= 760 ? 38 : 54)),
  );
  const padY = Math.min(
    viewportHeight * 0.25,
    Math.max(0, padding?.padY ?? (viewportWidth <= 760 ? 52 : 42)),
  );
  const minX = padX;
  const maxX = Math.max(minX, viewportWidth - padX);
  const minY = padY;
  const maxY = Math.max(minY, viewportHeight - padY);

  const results: ProjectedLabelResult[] = [];

  for (const anchor of anchors) {
    if (anchor.visible === false) {
      results.push({
        id: anchor.id,
        kind: anchor.kind,
        screenX: 0,
        screenY: 0,
        visible: false,
        clamped: false,
      });
      continue;
    }

    projScratch.set(anchor.worldPos.x, anchor.worldPos.y, anchor.worldPos.z);
    projScratch.project(camera);

    const isBehindOrInvalid =
      !Number.isFinite(projScratch.x) ||
      !Number.isFinite(projScratch.y) ||
      !Number.isFinite(projScratch.z) ||
      projScratch.z > 1 ||
      projScratch.z < -1;

    if (isBehindOrInvalid) {
      results.push({
        id: anchor.id,
        kind: anchor.kind,
        screenX: 0,
        screenY: 0,
        visible: false,
        clamped: false,
      });
      continue;
    }

    const rawX = (projScratch.x * 0.5 + 0.5) * viewportWidth;
    const rawY = (-projScratch.y * 0.5 + 0.5) * viewportHeight;

    // Cull anchors far outside the visible canvas so offscreen rooms/entities don't pile up on borders
    const marginAllowanceX = Math.min(28, viewportWidth * 0.08);
    const marginAllowanceY = Math.min(28, viewportHeight * 0.08);
    if (
      rawX < -marginAllowanceX ||
      rawX > viewportWidth + marginAllowanceX ||
      rawY < -marginAllowanceY ||
      rawY > viewportHeight + marginAllowanceY
    ) {
      results.push({
        id: anchor.id,
        kind: anchor.kind,
        screenX: 0,
        screenY: 0,
        visible: false,
        clamped: false,
      });
      continue;
    }

    const clampedX = Math.max(minX, Math.min(maxX, rawX));
    const clampedY = Math.max(minY, Math.min(maxY, rawY));
    const clamped =
      Math.abs(clampedX - rawX) > 0.5 || Math.abs(clampedY - rawY) > 0.5;

    results.push({
      id: anchor.id,
      kind: anchor.kind,
      screenX: Math.round(clampedX * 10) / 10,
      screenY: Math.round(clampedY * 10) / 10,
      visible: true,
      clamped,
    });
  }

  return results;
}
