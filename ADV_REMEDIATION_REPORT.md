# Stage 6 · Adversarial Remediation Final Report

> **Project**: DormOS (`d:\文档\参赛用\dormos`)  
> **Audit Baseline Commit**: `198c9b6eaa6bc387270520c14731a49df108a3b`  
> **Plan Commit (v2.0)**: `d3fd317` (`docs(audit): add revised Stage 6 adversarial remediation plan (v2.0)`)  
> **Batch 1 Commit**: `cedfb25` (`fix(scene3d): Batch 1 remediate ADV-01, ADV-02, ADV-04, RISK-02, and RISK-03`)  
> **Batch 2 Commit**: `8e1ae68` (`fix(core): Batch 2 remediate ADV-03, ADV-05, ADV-06, ADV-07, ADV-08, and ADV-09`)  
> **Batch 3 Commit**: `1563537` (`fix(core): Batch 3 remediate ADV-10, ADV-11, and RISK-04`)  
> **Generated At**: 2026-11-29  

---

## 1. Executive Summary

All **11 confirmed defects (`ADV-01` – `ADV-11`)** and **3 actionable risks (`RISK-02`, `RISK-03`, `RISK-04`)** identified in the Stage 6 Adversarial Audit have been remediated across 3 traceable batches following the revised `ADV_REMEDIATION_PLAN.md` (v2.0), including all 5 mandatory review revisions and 2 additional test-coverage requirements.

- **TypeScript Check (`npm run typecheck`)**: **PASS** (`EXIT_CODE=0`)
- **Core Regression Suite (`npm run test:core`)**: **88 / 88 PASS** (`EXIT_CODE=0`, 76 existing baseline tests intact + 12 new adversarial regression tests)
- **Production Build (`npm run build`)**: **PASS** (`EXIT_CODE=0`, `dist/` verified relative `./` paths, zero sourcemaps, zero external CDN/API URLs)
- **Batch Pre-Fix vs Post-Fix Repros**:
  - Batch 1 repro (`batch1_check.ts`): Pre-fix `EXIT_CODE=1` (4/4 failed) → Post-fix `EXIT_CODE=0` (4/4 passed)
  - Batch 2 repro (`batch2_check.ts`): Pre-fix `EXIT_CODE=1` (6/6 failed) → Post-fix `EXIT_CODE=0` (6/6 passed)
  - Batch 3 repro (`batch3_check.ts`): Pre-fix `EXIT_CODE=1` (4/4 failed) → Post-fix `EXIT_CODE=0` (4/4 passed)

> **Verification Boundary Statement**: Automated Node/TypeScript/Three.js verification covers state transitions, geometry/collision mathematics, animation FSMs, synthetic DOM/Pointer/Touch event sequences, GPU resource disposal accounting, and production bundle integrity (`VERIFIED (Automated)`). Items requiring real GPU rasterization, OS-level touch/blur behavior, or physical viewport inspection are explicitly marked `PENDING_BROWSER_VERIFICATION` and have **not** been marked as browser-verified.

---

## 2. Complete Remediation & Risk Status Matrix

### 2.1 Confirmed Defects (`ADV-01` – `ADV-11`)

| ID | Severity | Batch | Commit | Regression Test | Automated Status | Real Browser / Device Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **ADV-01** | High | Batch 1 | `cedfb25` | `ADV-T01` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION` |
| **ADV-02** | High | Batch 1 | `cedfb25` | `ADV-T02` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION` |
| **ADV-03** | High | Batch 2 | `8e1ae68` | `ADV-T03` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION` |
| **ADV-04** | High | Batch 1 | `cedfb25` | `ADV-T04` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION` |
| **ADV-05** | Medium | Batch 2 | `8e1ae68` | `ADV-T05` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION` |
| **ADV-06** | Medium | Batch 2 | `8e1ae68` | `ADV-T06` | `VERIFIED (Automated)` | `VERIFIED (Automated)` (pure reducer/UI binding) |
| **ADV-07** | Medium | Batch 2 | `8e1ae68` | `ADV-T07` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION` |
| **ADV-08** | Medium | Batch 2 | `8e1ae68` | `ADV-T08` | `VERIFIED (Automated)` | `VERIFIED (Automated)` (pure reducer/store invariant) |
| **ADV-09** | Medium | Batch 2 | `8e1ae68` | `ADV-T09` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION` |
| **ADV-10** | Low | Batch 3 | `1563537` | `ADV-T10` | `VERIFIED (Automated)` | `VERIFIED (Automated)` (pure storage/reducer invariant) |
| **ADV-11** | Low | Batch 3 | `1563537` | `ADV-T11` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION` (visual desk alignment) |

### 2.2 Tracked Potential Risks (`RISK-01` – `RISK-06`)

| ID | Risk Summary | Disposition | Automated Status | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **RISK-01** | Mobile/low-end GPU shader & shadow cost (`1046 kB` bundle, shadow maps) | Retained in Risk Register | `PENDING_BROWSER_VERIFICATION` | Out of Stage 6 bugfix scope; bundle chunking & real-device FPS profiling tracked for future optimization. |
| **RISK-02** | Concurrent pointer/touch input race conditions & hover residue on blur/visibility | Remediated in Batch 1 (`cedfb25`) | `VERIFIED (Automated)` (`ADV-T04`) | 4-case multi-pointer classification, hybrid mouse→touch handoff, `window.blur`/`visibilitychange`/`touchcancel` cleanup. |
| **RISK-03** | Partial initialization failure resource leaks in Three.js builders & geometry merger | Remediated in Batch 1 (`cedfb25`) | `VERIFIED (Automated)` (`ADV-R03`) | `disposeGeometryOnce`, `try/catch/finally` rollback in `mergeColoredGeometries` and all 3 builders (`apartment`, `devices`, `entities`), immediate scene attachment. |
| **RISK-04** | Non-finite / negative numeric inputs in `TICK_SIMULATION`, `SET_SIM_MINUTES`, `CAR_UPDATE_CABIN_AC` | Remediated in Batch 3 (`1563537`) | `VERIFIED (Automated)` (`ADV-T10`) | Rejects `<= 0` & non-finite `deltaMinutes` (including `-30`, `0`, `NaN`); ignores non-finite `targetTemp` and clamps finite values into `[16, 30]`. |
| **RISK-05** | Keep-alive off-Home React effect / WebGL context suspension edge cases under real browser tab throttling | Retained in Risk Register | `PENDING_BROWSER_VERIFICATION` | Existing `M62-06` & `M62-07` remain green; requires real browser tab-switch & GPU context-loss endurance check. |
| **RISK-06** | StrictMode double-invoke / rapid 2D↔3D toggle stress in real browser | Retained in Risk Register | `PENDING_BROWSER_VERIFICATION` | Automated `ST-11` / `S6-03` / `M62-07` pass; needs manual browser verification under React DevTools. |

---

## 3. Per-Batch Implementation & Before/After Evidence

### Batch 1 — Core Motion, Vehicle FSM, Input Interrupts & Rollback (`cedfb25`)

- **Modified Files**:
  - `src/scene3d/builders/geometryUtils.ts`
  - `src/scene3d/builders/apartmentBuilder.ts`
  - `src/scene3d/builders/devicesBuilder.ts`
  - `src/scene3d/builders/entitiesBuilder.ts`
  - `src/scene3d/DormScene3DEngine.ts`
  - `src/scene3d/input/scene3DInputController.ts`
  - `src/components/ApartmentIsoSvg.tsx`
  - `tests/core_regression.test.ts`
- **Key Fixes (including Review Revisions #1, #2, #5, #6, #7)**:
  - **ADV-01**: Split `DormScene3DEngine` visual sync (`syncSelectionVisuals`, `syncDevicesVisuals`, `syncEntitiesVisuals`) so hover/device changes never re-enter `entitiesRig.syncEntities`. Added idempotent target tracking (`activePlannedTargetKey`) and `planValidatedWaypointsFromPosition` using a 16-node Dijkstra visibility graph with Liang-Barsky 2D segment collision checks on **every** segment (including `currentPos → first node`). Blocked paths hold position safely (`pathBlocked: true`, zero teleport). Verified frame-by-frame motion continuity across mid-walk replanning (`ADV-T01`).
  - **ADV-02**: Extracted pure 24-combo car FSM `resolveNextCarAnimationState` covering `{parked, departing, away_hidden, approaching} × {home, away, approaching} × {immediate=false, true}` plus mid-animation reversals (`departing ↔ approaching`) with continuous `x` interpolation and preserved AUD-007 unpickable contract (`ADV-T02`).
  - **ADV-04 & RISK-02**: Classified 4 concurrent multi-pointer cases (legitimate multi-touch, duplicate same-`pointerId`, illegal secondary non-touch pointer, hybrid mouse→touch handoff) and wired unified interrupt cleanup (`window.blur`, `document.visibilitychange(hidden)`, `touchcancel`, `pointercancel`, `zoomEnabled=false`, unmount) in both `Scene3DInputController` and `ApartmentIsoSvg` (`ADV-T04`).
  - **RISK-03**: Added single-dispose `disposeGeometryOnce` + `try/catch/finally` partial-init rollback across `mergeColoredGeometries`, `buildProceduralApartment`, `buildProceduralDevices`, and `buildProceduralEntities`, tested with mid-construction thrown hooks confirming 100% single-dispose of geometries, materials, textures, lights, and `InstancedMesh` (`ADV-R03`).
- **Before / After Repro (`batch1_check.ts`)**:
  - Pre-fix (`d3fd317`, `EXIT_CODE=1`): `ADV-01` waypoints collapsed `4 -> 1`; `ADV-02` `departing` aborted to `away_hidden (visible=false)`; `ADV-04` `blur` left `manualInteracting=[true]`; `RISK-03` `g2 dispose=0` leaked.
  - Post-fix (`cedfb25`, `EXIT_CODE=0`): `ADV-01` waypoints preserved `4 -> 4`; `ADV-02` `departing` preserved; `ADV-04` `blur` released interacting cleanly; `RISK-03` all 3 geometries disposed strictly once.

### Batch 2 — Interaction, Camera Sync & State Consistency (`8e1ae68`)

- **Modified Files**:
  - `src/core/cameraController.ts`
  - `src/scene3d/DormScene3DEngine.ts`
  - `src/components/ApartmentIsoSvg.tsx`
  - `src/scene3d/input/scene3DInputController.ts`
  - `src/core/automationEngine.ts`
  - `src/core/store.tsx`
  - `src/pages/HomePage.tsx`
  - `src/components/FloatingSmartControlPanel.tsx`
  - `src/styles/global.css`
  - `tests/core_regression.test.ts`
- **Key Fixes (including Review Revision #3)**:
  - **ADV-03**: Added `readonly transitionKind: CameraTransitionKind` to `CameraState` and `shouldRecenterMicroRotationForCameraTransition` in `DormScene3DEngine.ts`; linear zoom, manual pan, and profile clamps no longer recenter micro-rotation in `FollowHuman` mode, while explicit `Overview` / `ForcedOverview` / `FollowHuman` still recenter (`ADV-T03`).
  - **ADV-05**: Added monotonic `applyResetCameraSession` (never resetting `transitionId` back to `0`), always incremented `transitionId` on `viewChanged` in `applyProfileChangeToSession` regardless of `isHomeActive` (silent 0ms off-Home), and added idle-drift reconciliation in `ApartmentIsoSvg.tsx` (`ADV-T05`).
  - **ADV-06**: Added reference-preserving `reconcileAcRunningStates(devices, outdoorTemp)` in `automationEngine.ts` and invoked it in `SET_WEATHER`, recalculating `eco` AC `runningState` without breaking `AUD-011` reference stability (`ADV-T06`).
  - **ADV-07**: Re-anchored two-finger gesture sessions on 3+ → 2 finger `touchend` in both `Scene3DInputController.onTouchEnd` (`initTwoFingerSession`) and `ApartmentIsoSvg.handleTouchEnd` (`startPinchFromTouches`) (`ADV-T07`).
  - **ADV-08**: Added edge-triggered `settleParkedCarIfExited` in `store.tsx` across `MANUAL_MOVE_HUMAN`, `MANUAL_SET_ACTIVITY`, `applyAutonomousSchedule`, and indoor `seedSimulationStateForEvent` so leaving a parked car via non-`CAR_EXIT` paths locks the car and closes cabin AC while preserving remote unlock/preconditioning (`ADV-T08`).
  - **ADV-09 (Review Revision #3)**: Removed contradictory `!isDragging` cleanup; added explicit `shouldAbortBottomSheetDrag` + `abortDragSession` triggered strictly on `!isHomeActive`, `resize > 760px`, `window.blur`, and unmount; cleared `dragMetrics` in `HomePage.tsx` on `!isHomeActive || !isMobileViewport`; added `@media (min-width: 761px)` CSS safety net (`pointer-events: auto`) (`ADV-T09`).
- **Before / After Repro (`batch2_check.ts`)**:
  - Pre-fix (`cedfb25`, `EXIT_CODE=1`): `ADV-03` wrongly called `recenterCalls=["follow_human"] yaw=0`; `ADV-05` `transitionId` stayed `2 -> 2`; `ADV-06` eco AC stayed `cooling` on rainy `19°C`; `ADV-07` 3→2 finger jumped zoom `+1.00` to `2.2`; `ADV-08` left `locked=false, cabinAcOn=true`; `ADV-09` missing abort hooks.
  - Post-fix (`8e1ae68`, `EXIT_CODE=0`): All 6/6 passed.

### Batch 3 — Edge Cases, Numeric Bounds & Spatial Polish (`1563537`)

- **Modified Files**:
  - `src/core/storage.ts`
  - `src/core/store.tsx`
  - `src/core/cameraController.ts`
  - `src/scene3d/builders/devicesBuilder.ts`
  - `src/scene3d/DormScene3DEngine.ts`
  - `src/components/ApartmentIsoSvg.tsx`
  - `tests/core_regression.test.ts`
- **Key Fixes (including Review Revision #4)**:
  - **ADV-10**: Normalized impossible indoor `'driving'` / `'returning'` activities to `'idle'` (Case 4) and garage-parked `'driving'` to `'leaving'` (Case 3) in `reconcileHumanCarState`, preventing corrupted caches from permanently locking forced-overview mode (`ADV-T10`).
  - **RISK-04 (Review Revision #4)**: `TICK_SIMULATION` strictly enforces forward time (`!Number.isFinite(deltaMinutes) || deltaMinutes <= 0` → `noChange()`, rejecting `-30`, `-1`, `0`, `NaN`, `±Infinity`); `SET_SIM_MINUTES` rejects non-finite values; `CAR_UPDATE_CABIN_AC` ignores non-finite `targetTemp` (preserving current valid value) and clamps finite values into `[16, 30]` (`ADV-T10`).
  - **ADV-11**: Repositioned `device_plug_study` (`r=0.24, h=0.18`) and its hitbox to `(10.22, 1.065, 1.88)` / `(10.22, 1.08, 1.88)` resting flush on `furniture_study_desk` (`x:[7.525, 10.575], top y=0.975, z:[0.89, 2.21]`). Extracted shared clamped `computeEaseOutTransitionProgress(nowMs, startMs, durationMs)` (`rawT ∈ [0, 1]`) and wired it into both `DormScene3DEngine` and `ApartmentIsoSvg` (`ADV-T11`).
- **Before / After Repro (`batch3_check.ts`)**:
  - Pre-fix (`8e1ae68`, `EXIT_CODE=1`): `ADV-10` kept `driving`/`returning` indoors; `RISK-04` rewound `simMinutes` on `-30` and poisoned `simMinutes`/`cabinTargetTemp` with `NaN`; `ADV-11a` plug floating at `(11, 1.02, 1.9)`; `ADV-11b` missing lower-bound clamp.
  - Post-fix (`1563537`, `EXIT_CODE=0`): All 4/4 passed.

---

## 4. Verification Commands & Production Delivery Audit

| Check | Command | Exit Code | Result Summary |
| :--- | :--- | :--- | :--- |
| TypeScript Check | `npm run typecheck` | `0` | 0 errors across `src/` & `tests/` |
| Core Regression Suite | `npm run test:core` | `0` | **88 / 88 passed**, 0 failed (76 baseline + 12 new `ADV-T01`..`ADV-T11`, `ADV-R03`) |
| Production Build | `npm run build` | `0` | `tsc -b && vite build` succeeded in 5.00s |
| Batch 1 Repro | `batch1_check.ts` | `0` | 4/4 passed (was 4/4 failed pre-fix) |
| Batch 2 Repro | `batch2_check.ts` | `0` | 6/6 passed (was 6/6 failed pre-fix) |
| Batch 3 Repro | `batch3_check.ts` | `0` | 4/4 passed (was 4/4 failed pre-fix) |

### Production `dist/` Audit
- **Files**:
  - `dist/index.html` (`684 B`) — uses relative `./favicon.svg`, `./assets/index-Bsg9ZPHL.js`, `./assets/index-BAXPXB-f.css` (`base: './'` preserved)
  - `dist/favicon.svg` (`853 B`)
  - `dist/assets/index-BAXPXB-f.css` (`37.74 kB`, gzip `7.82 kB`)
  - `dist/assets/index-Bsg9ZPHL.js` (`1,046.47 kB`, gzip `283.14 kB`)
- **Sourcemaps (`.map`)**: `0`
- **External Network / CDN / API URLs**: `0` (only static W3C XML/SVG namespace URIs and React's built-in error decoder string `https://react.dev/errors/`)
- **Existing Baselines Preserved**:
  - GPU disposal single-ownership (`M62-03`, `M63-03`, `ADV-R03`): PASS
  - WebGL context lost/restored watchdog & init-failure cleanup (`S6-03`, `M62-06`, `M62-07`): PASS
  - AUD-007 visibility & unpickable vehicle contract (`S6-05`, `M63-02`, `ADV-T02`): PASS
  - AUD-011 1Hz clock reference stability (`PF-01`..`PF-03`, `ADV-T06`): PASS

---

## 5. Pending Real-Browser / Device Verification Checklist (`PENDING_BROWSER_VERIFICATION`)

The following checks require a live browser / physical device session and remain explicitly marked `PENDING_BROWSER_VERIFICATION`:

1. **PC Chrome / Edge (`ADV-01`, `ADV-02`, `ADV-03`, `ADV-04`, `ADV-05`, `ADV-11`)**:
   - Click rooms rapidly while hovering devices/rooms and verify smooth doorway navigation with zero clipping (`ADV-01`).
   - Trigger EV departure while hovering the garage/devices and confirm the full drive-out animation plays before disappearing (`ADV-02`).
   - Right-drag / overview-drag to micro-rotate in `FollowHuman`, then scroll wheel or drag HUD zoom slider and confirm angle stays steady (`ADV-03`).
   - Start dragging/rotating and press `Alt+Tab` (`window.blur`), return and verify immediate mouse drag/click responsiveness (`ADV-04`).
   - Switch to 2D SVG fallback, zoom on mobile width, switch page, resize to desktop, return and trigger global Reset to confirm 2D viewport matches `CameraContext` (`ADV-05`).
   - Visually inspect `plug_study` on the glass study desk in 3D view (`ADV-11`).
2. **PAD / Touch Emulator (`ADV-04`, `ADV-07`)**:
   - Perform 3-finger touch → lift 1 finger → continue pinch/twist/pan on remaining 2 fingers and verify zero sudden zoom jump (`ADV-07`).
   - Switch app / trigger `touchcancel` mid-gesture and verify clean recovery (`ADV-04`).
3. **Mobile (`<= 760px`) (`ADV-09`, `RISK-01`)**:
   - Drag Bottom Sheet grabber mid-flight while rotating to landscape (`> 760px`), switching nav tabs, or backgrounding the browser; verify `is-sheet-dragging` clears immediately and canvas remains clickable (`ADV-09`).
   - Verify 3D frame rate and touch latency on physical mobile GPU (`RISK-01`).
