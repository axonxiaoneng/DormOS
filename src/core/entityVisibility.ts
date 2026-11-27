import type { CarState, HumanState } from '../types/dormos';

export interface EntityVisibilityState {
  /** Standalone indoor/outdoor human avatar visibility (false when seated in car or away) */
  showStandingHuman: boolean;
  /** Seated occupant badge/mesh inside the vehicle while parked or approaching home */
  showHumanInCar: boolean;
  /** Vehicle visibility at/entering the home parking bay (false when away) */
  showCarAtBay: boolean;
  /** Empty bay away-driving indicator visibility */
  showAwayStatusBadge: boolean;
  /** Explicit 2D SVG fallback avatar visibility (AUD-007 contract) */
  svgAvatarVisible: boolean;
  /** Explicit 3D standing human visibility (shared contract for M6.3) */
  scene3DStandingHumanVisible: boolean;
  /** Explicit 3D vehicle-at-bay visibility (shared contract for M6.3) */
  scene3DCarAtBayVisible: boolean;
}

/**
 * Shared AUD-007 entity visibility contract consumed by both the 2D SVG fallback
 * (`ApartmentIsoSvg.tsx`) and the 3D scene entity layer (`src/scene3d/`).
 *
 * Guarantees:
 * - At home (not in car): standing human visible in room, car parked at bay.
 * - Boarded car at bay (`inCar === true`, car at home/approaching): human seated in car,
 *   no duplicate standing avatar beside the bay.
 * - Away driving (`human.location === 'outside'` / `car.location === 'away'`):
 *   both 2D SVG avatar and 3D bay entities hide cleanly so no avatar lingers in the empty bay.
 */
export function resolveEntityVisibility(
  human: Pick<HumanState, 'location' | 'inCar' | 'activity'>,
  car: Pick<CarState, 'location' | 'tripStatus'>,
): EntityVisibilityState {
  const isHumanOutside = human.location === 'outside';
  const isCarAway = car.location === 'away';
  const showCarAtBay = !isCarAway;
  const showHumanInCar = !isHumanOutside && human.inCar && showCarAtBay;
  const showStandingHuman = !isHumanOutside && !human.inCar;
  const showAwayStatusBadge = isHumanOutside || isCarAway;

  return {
    showStandingHuman,
    showHumanInCar,
    showCarAtBay,
    showAwayStatusBadge,
    svgAvatarVisible: showStandingHuman,
    scene3DStandingHumanVisible: showStandingHuman,
    scene3DCarAtBayVisible: showCarAtBay,
  };
}
