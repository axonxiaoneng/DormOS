# Stage 6 · Adversarial Remediation Plan (`ADV_REMEDIATION_PLAN.md`)

- **对应审计基线提交**：`198c9b6eaa6bc387270520c14731a49df108a3b`
- **计划版本**：`v2.0（已按独立复核意见完成 5 项必要修订与 2 项测试覆盖补充）`
- **基线保护承诺**：所有整改必须完整保留现有基线能力——TypeScript 零报错、`core_regression.test.ts` 76/76 全绿、GPU 资源单次释放所有权闭环、WebGL 上下文丢失/恢复/降级三态机、零外部 CDN/远程依赖与 `base: './'` 相对路径构建。

---

## 总览与分批排期

| 批次 | 主题 | 包含缺陷与风险项 | 核心底层机制整改重点 |
| --- | --- | --- | --- |
| **第一批** | 核心运动、输入系统与部分初始化资源回滚 | `ADV-01` (High)、`ADV-02` (High)、`ADV-04` (High)、`RISK-02`、`RISK-03` | 实体目标签名幂等 + 全段碰撞校验的中途重规划与无瞬移失败策略、车辆完整动画状态机、3D 渲染同步解耦、多指针分类与异常中断统一回收、Builder/Engine 部分初始化失败资源回滚 |
| **第二批** | 交互与状态一致性 | `ADV-03` (High)、`ADV-05` (Medium)、`ADV-06` (Medium)、`ADV-07` (Medium)、`ADV-08` (Medium)、`ADV-09` (Medium) | 显式镜头迁移语义 `transitionKind`、单调递增 `transitionId` 与 2D 兜底同步、环境温变驱动空调运行态衍生、3->2 多指重锚、统一离车态收敛、Bottom Sheet 显式异常中断清理 |
| **第三批** | 边界与细节问题 | `ADV-10` (Low)、`ADV-11` (Low)、`RISK-04` | 缓存水合状态归一化 + `deltaMinutes` / `targetTemp` 严格数值边界、书房插座空间落位修正、2D/3D rAF 动画进度下界钳制 |

---

## 第一批：核心运动、输入系统与资源回滚（最高优先级）

---

### `ADV-01`（High）— `syncEntities` 重入导致人物门洞航点队列被清空，出现穿墙、穿家具

1. **原始缺陷编号与严重程度**：`ADV-01` · **High**
2. **根本原因分析**：
   - **同步职责耦合**：`DormScene3DEngine.applyVisualState()` 将选区/悬停、10 台设备、人物/车辆实体全部耦合，导致 `selectedRoomId` 自动同步或鼠标 hover 都会二次触发 `entitiesRig.syncEntities()`。
   - **目标身份与物理起点混淆**：`entitiesBuilder.ts` 用业务目标 `lastHumanLocation` 作为起点 `from`，第 2 次 `syncEntities` 时 `from === to` 返回单点 `[target]` 覆盖门洞航点队列；且行走中途收到真正的新目标时若以旧目标作起点，也会产生穿墙路径。
   - **缺少在线段级碰撞校验**：既往逻辑假设 `currentPos -> ROOM_STAND_ANCHORS` 以及 `currentPos -> 首航点` 必然无障碍，实际当人物处于任意中途坐标或家具周边时该假设不成立。
3. **涉及文件与具体代码位置**：
   - `src/scene3d/builders/entitiesBuilder.ts`：第 139-240 行（航点规划）、第 611-627 行（运动状态）、第 742-835 行（`syncEntities`）、第 882-938 行（`updateFrame`）
   - `src/scene3d/DormScene3DEngine.ts`：第 416-445 行（`handleHoverChange`）、第 535-573 行（`syncCoreVisuals` / `applyVisualState`）
   - `src/components/Apartment3DViewport.tsx`：第 243-261 行（核心视觉同步）
4. **方案对比与推荐修复方案**：
   - **方案 A（仅改 `prevHumanLoc !== human.location` 守卫）**：无法覆盖同房姿态位移、无法防止中途改目标穿墙、也无任何在线碰撞校验，不采用。
   - **方案 B（推荐：幂等目标签名 + 全段碰撞校验重规划 + 无瞬移失败策略 + 同步解耦）**：
     1. **目标意图签名幂等**：在 `entitiesBuilder.ts` 维护 `activePlannedTargetKey`（编码 `location|poseKind|x|y|z`）。非 `immediate` 重入且目标签名未变（且非刚下车显形）时，严禁清空或修改正在执行的 `waypointQueue`。
     2. **全段 2D 碰撞检测引擎**：在 `entitiesBuilder.ts` 内置纯几何校验函数 `isSegmentClearOfObstacles(x0, z0, x1, z1, obstacles, radius)`（Liang-Barsky 线段-膨胀 AABB 相交检测，半径 `HUMAN_COLLISION_RADIUS = 0.28`，障碍源统一取自 `APARTMENT_WALL_OBSTACLES`、`APARTMENT_FURNITURE_OBSTACLES` 与 `PARKED_CAR_OBSTACLE_2D`）。
        - 校验覆盖**从当前物理坐标 `currentPos` 到第一个过渡点、以及路径上每一段相邻航点 `[p_i -> p_{i+1}]`**，绝不默认 `currentPos -> ROOM_STAND_ANCHORS` 或任何连接段合法。
        - 仅允许对**当前起坐家具**（如离开床时的 `furniture_bed`、离开书房椅时的 `furniture_study_chair` 在第一步离座段）或**目标落座家具**（最后一段坐椅/躺床）做显式白名单豁免；所有墙体、露台、花盆、沙发、茶几、电视柜、书桌、车充桩与停放车辆在任意段均不可穿越。
     3. **碰撞感知中途重规划 `planValidatedWaypointsFromPosition(...)`**：
        - 若目标真正变化，首先在 `CORRIDOR_SPINE`（以及必要时的当前房 `ROOM_STAND_ANCHORS` / 直达目标点）中枚举合法首跳接入点，对每条候选路径（含从当前坐标出发的第一段及后续所有走廊/目标段）逐段执行碰撞检测，选择总路程最短的**全段无碰撞路径**。
        - **明确的无合法路径失败处理策略（严禁瞬移绕过）**：若所有候选路径均存在碰撞（例如当前坐标被异常卡入障碍包围区，无法找到任何安全路径），**禁止瞬移至目标点**——保持 `humanPos` 原地不动、清空 `waypointQueue = []`、标记遥测 `pathBlocked: true`（在非 `immediate` 路径下保持位置连续且安全驻停）。
        - **运动连续性保障**：重规划仅替换 `waypointQueue`，**不修改 `humanPos`**（唯一例外是 `prevHumanInCar || prevHumanLoc === 'outside'` 从隐藏/车内显形至车位旁安全下车点），确保每帧位移严格满足 `Δd <= walkSpeed * dt + ε`，无瞬移、无异常加速。
     4. **3D 渲染同步职责解耦**：`DormScene3DEngine` 拆分 `syncSelectionVisuals()`、`syncDevicesVisuals()`、`syncEntitiesVisuals(immediate)`；`handleHoverChange` 仅刷新房间/设备/车辆悬停高亮，不再调用 `entitiesRig.syncEntities()`；`Apartment3DViewport` 拆分独立 `useEffect` 按域同步，消除 `selectedRoomId`/设备变化连带重入。
5. **是否涉及公共底层机制或其他模块**：
   - 复用 `apartmentBuilder.ts` 的 `APARTMENT_WALL_OBSTACLES`、`APARTMENT_FURNITURE_OBSTACLES`、`APARTMENT_FLOOR_BOUNDS`；保留 `planHumanWaypoints(from, to, target)` 既有签名兼容 `M63-01`。
6. **需要新增或修改的回归测试**：
   - 新增对抗回归用例 `ADV-T01`：
     1. 第 1 次 `syncEntities`（`living -> study`）规划完整门洞路径；
     2. 相同状态第 2 次 `syncEntities` 验证航点队列未坍塌；
     3. 行走中途交替触发 hover 与设备变更，验证路线与坐标不受影响；
     4. 行走中途（在客厅/走廊半程）下发真正的新房间指令（`living -> study` 中途改去 `bedroom`，以及中途折返 `entryway` / 同房姿态切换）；
     5. **全段碰撞验证**：对重规划前后每一帧位移线段检查全量墙体与障碍物，断言碰撞数为 `0`；
     6. **运动连续性验证**：记录每一帧 `(x, z)` 与速度 `v = Δd / dt`，断言任意相邻帧不存在瞬移跳跃（`Δd <= walkSpeed * dt + 1e-4`）或异常加速（`v <= walkSpeed + 1e-3`）；
     7. **无合法路径失败策略验证**：对 `planValidatedWaypointsFromPosition` 构造被墙体/障碍完全阻隔的非法起点，断言返回 `blocked: true`、路径为空且人物不发生瞬移。
7. **修复完成后的验收标准**：
   - 重复同步、hover、设备更新不干扰正在执行的门洞路径；
   - 中途新目标重规划全程零穿墙、零穿家具、零瞬移、速度恒定在 `walkSpeed` 以内；
   - 无合法路径时安全拒绝而非瞬移；既有 `M63-01` 保持全绿。
8. **可能引入的回归风险**：
   - 人物处于狭小走廊转角时若仅检查单个最近脊线点可能被拐角墙体擦边，因此候选集必须遍历全部 `CORRIDOR_SPINE` 节点并选最短全段无碰撞通路，确保走廊内任意点均有解。
9. **是否需要真实浏览器或真机验证**：**需要**（PC/Mobile 实测跨房行走中途持续 hover 与连续切换目标房间）。

---

### `ADV-02`（High）— `syncEntities` 二次调用导致车辆驶离动画被立即终止

1. **原始缺陷编号与严重程度**：`ADV-02` · **High**
2. **根本原因分析**：
   - `entitiesBuilder.ts` 第 838-850 行在 `car.location === 'away'` 时用 `if (immediate || prevCarLoc === 'away')` 判断是否置为 `away_hidden`。第 1 次 `syncEntities` 启动 `departing` 并覆写 `lastCarLocation = 'away'` 后，紧接而来的第 2 次 `syncEntities`（`selectedRoomId -> 'garage'` 或 hover）命中 `prevCarLoc === 'away'`，瞬间终止驶离动画并隐藏车辆。
3. **涉及文件与具体代码位置**：
   - `src/scene3d/builders/entitiesBuilder.ts`：第 628-632 行、第 837-878 行、第 940-967 行
   - `src/scene3d/DormScene3DEngine.ts`：同步解耦同 `ADV-01`
4. **方案对比与推荐修复方案**：
   - **方案 A（仅改单行条件）**：未覆盖全状态转移矩阵，尤其是动画中途变向衔接。
   - **方案 B（推荐：导出纯函数车辆动画状态机 `resolveNextCarAnimationState`）**：
     - 输入 `(current: { phase: CarAnimationPhase; x: number; visible: boolean }, nextLocation: CarState['location'], immediate: boolean)`，输出 `{ phase, x, targetX, visible }`：
       - **`immediate === true`**（任何 `current.phase`）：
         - `nextLocation === 'away'` -> `{ phase: 'away_hidden', x: DEPARTING_CAR_EXIT_X, targetX: DEPARTING_CAR_EXIT_X, visible: false }`
         - `nextLocation === 'approaching'` -> `{ phase: 'approaching', x: APPROACHING_CAR_HOLD_X, targetX: APPROACHING_CAR_HOLD_X, visible: true }`
         - `nextLocation === 'home'` -> `{ phase: 'parked', x: PARKED_CAR_X, targetX: PARKED_CAR_X, visible: true }`
       - **`immediate === false`**：
         - `nextLocation === 'away'`：
           - `parked` / `approaching` -> 保持当前 `x`，进入 `departing`，`targetX = DEPARTING_CAR_EXIT_X, visible = true`
           - `departing` -> **保持 `departing`、当前 `x` 与 `visible = true`**（重复同步绝不中断）
           - `away_hidden` -> 保持 `away_hidden, x = DEPARTING_CAR_EXIT_X, visible = false`
         - `nextLocation === 'approaching'`：
           - `away_hidden` -> 从 `APPROACHING_CAR_START_X` 驶入，`phase = 'approaching', targetX = APPROACHING_CAR_HOLD_X, visible = true`
           - `departing` / `approaching` / `parked` -> 若 `x < APPROACHING_CAR_START_X` 则从 `APPROACHING_CAR_START_X` 衔接，否则**保持当前 `x` 连续转向** `targetX = APPROACHING_CAR_HOLD_X, phase = 'approaching', visible = true`
         - `nextLocation === 'home'`：
           - `away_hidden` -> 从 `APPROACHING_CAR_HOLD_X` 泊入 `PARKED_CAR_X, phase = 'approaching', visible = true`
           - `departing` / `approaching` / `parked` -> **保持当前 `x` 连续驶向 `PARKED_CAR_X`**；若 `|x - PARKED_CAR_X| <= 0.05` 则 `parked`，否则 `approaching`
     - **AUD-007 契约护栏**：`getVehiclePickMeshes()` 严格保持 `if (!lastVisibility.scene3DCarAtBayVisible || !evRoot.visible) return [];`，因此 `departing` 动画期间虽视觉可见驶出，仍严格保持 `pickable === false`，绝不破坏 AUD-007 不可拾取契约。
5. **是否涉及公共底层机制或其他模块**：
   - 纯状态机逻辑封闭在 `entitiesBuilder.ts`，不改动 `entityVisibility.ts` 契约。
6. **需要新增或修改的回归测试**：
   - 新增对抗回归用例 `ADV-T02`：
     1. **完整状态转移矩阵测试**：穷举 `current.phase ∈ { parked, departing, away_hidden, approaching }` × `nextLocation ∈ { home, away, approaching }` × `immediate ∈ { false, true }`（共 24 种组合），断言每项相态、位置与可见性均符合转移规则；
     2. **首帧前与动画中途重复同步**：`home -> away` 后 `dt = 0` 连续调用多次 `syncEntities`，及驶离半程重复调用 `syncEntities`，验证不提前消失且平滑结束为 `away_hidden`；
     3. **动画中途改变方向连续性**：
        - `departing` 行至半程（如 `x ≈ 4.5`）突然切为 `approaching`（以及突然切为 `home`），验证 `x` 连续无跳变、方向反转平滑驶向目标、车轮按位移比例旋转；
        - `approaching` 行至半程突然切为 `away`（重新驶离），验证从当前 `x` 连续向左驶出直至 `away_hidden`；
     4. **AUD-007 不可拾取契约**：验证 `away` 状态下（含 `departing` 与 `away_hidden` 全程）`pickable === false`。
7. **修复完成后的验收标准**：
   - 24 组合转移矩阵全过；首帧前与中途重复同步绝不早退；中途变向位置连续无瞬移；AUD-007 不可拾取契约 100% 保持。
8. **可能引入的回归风险**：无。
9. **是否需要真实浏览器或真机验证**：**需要**（在首页客厅默认态点击出门，确认 EV 完整平滑驶出左侧车道后消失）。

---

### `ADV-04`（High）— `window.blur` 等异常中断导致触控状态和 `manualInteracting` 永久锁死（含 `RISK-02` 多指针分类治理）

1. **原始缺陷编号与严重程度**：`ADV-04` · **High**（同步闭环 `RISK-02`）
2. **根本原因分析**：
   - `window.blur` 在 3D `Scene3DInputController` 仅绑定了 `onPointerUp`、在 2D `ApartmentIsoSvg` 仅绑定了 `handleWindowMouseUp`，两者在无鼠标会话时直接 `return`，未清理触控会话与 `manualInteracting`。
   - 另未区分“同指针重复事件、合法多指触控、非法鼠标多键/多笔并发、混合触控与鼠标并发”四种并发模式，简单用 `if (this.pointerDownActive) return;` 会不够严谨，需要分类治理。
3. **涉及文件与具体代码位置**：
   - `src/scene3d/input/scene3DInputController.ts`：第 184-271 行、第 426-609 行、第 632-849 行
   - `src/components/ApartmentIsoSvg.tsx`：第 379-389 行、第 549-621 行、第 709-738 行
4. **方案对比与推荐修复方案**：
   - **方案 A（仅在 `blur` 补清 `touchActive` + `onPointerDown` 一刀切 `if (pointerDownActive) return;`）**：未对并发指针类型做分类建模，存在混合设备切换卡滞风险，**不采用**。
   - **方案 B（推荐：建立多指针分类决策 + 统一异常中断清理机制）**：
     1. **明确区分 4 类并发输入场景（`Scene3DInputController`）**：
        - **合法多指触控（`e.pointerType === 'touch'` / `TouchEvent`）**：Pointer 通道显式忽略 `e.pointerType === 'touch'`，所有单指/双指/多指触控由 `TouchEvent` 通道完整承接，绝不受 `pointerDownActive` 阻断；且若 `onTouchStart` 到达时恰好残留未释放的鼠标/触控笔会话（混合设备从鼠标直接转手指触屏），先调用 `resetPointerSession()` 安全收敛鼠标会话并复位光标，再启动触控会话。
        - **同指针重复 `pointerdown`（`pointerDownActive && e.pointerId === activePointerId`）**：例如同鼠标左键拖拽中按下右键或浏览器补发重复 down——**不覆写 `activeDragMode` / `downClientX/Y`**，忽略该重复按下以保护正在进行的拖拽会话与 `manualInteracting` 状态。
        - **非法非触控并发（`pointerDownActive && e.pointerId !== activePointerId`，如鼠标+触控笔并发）**：记录到忽略集合，不抢占主指针拖拽状态，且后续 `pointermove`/`pointerup` 通过 `e.pointerId === this.activePointerId` 仅响应主指针，主指针抬起时干净释放。
        - **正常非触控会话在触控期间到达（`touchActive && e.pointerType !== 'touch'`）**：触控进行中忽略鼠标干扰，一旦触控正常结束或异常中断释放 `touchActive = false`，鼠标/触控笔立即恢复正常响应。
     2. **完整异常中断收口（3D 与 2D 同步）**：
        - `Scene3DInputController` 新增 `handleSessionInterruptBound` 绑定到 `window.blur` 与 `document.visibilitychange`（`document.hidden === true`），统一调用 `this.cancelActiveSession()` + `this.clearHover()`；
        - 显式处理 `touchcancel`：无论是否由系统手势、通知栏或分屏触发，一旦 `e.type === 'touchcancel'` 且 `e.touches.length === 0`（或无有效残余触点），强制调用 `cancelActiveSession()`；`pointercancel` 命中 `activePointerId` 时强制清空鼠标会话并释放 `manualInteracting = false`；
        - `ApartmentIsoSvg.tsx` 提取 `resetAllInputSessions()`，统一由 `window.blur`、`document.visibilitychange(hidden)`、`zoomEnabled === false`、`touchcancel`（`touches.length === 0`）及卸载清理调用；
        - `dispose()` 严格成对解绑 `canvas`、`window`、`document` 上全部监听器。
5. **是否涉及公共底层机制或其他模块**：
   - 同时覆盖 3D `Scene3DInputController` 与 2D `ApartmentIsoSvg`，并保留 `typeof document !== 'undefined'` 守卫兼容 Node 测试。
6. **需要新增或修改的回归测试**：
   - 新增对抗回归用例 `ADV-T04`：
     1. 正常单指/双指触控及正常鼠标拖拽 -> `manualInteracting` 成对 `[true, false]`；
     2. 触控期间触发 `window.blur` 与 `document.visibilitychange(hidden)` -> 验证 `manualInteracting` 恢复为 `false`、`touchActive` 清零；
     3. `touchcancel` 与 `pointercancel` 中断 -> 验证会话干净复位；
     4. 同 `pointerId` 重复 `pointerdown`、不同 `pointerId` 鼠标+笔并发、鼠标拖拽中混合切入 Touch 触控 -> 验证均不锁死 `manualInteracting`，也不阻断合法多指触控；
     5. 每次中断恢复后立即执行新的鼠标微旋转与新的触控手势/点击拾取 -> 验证全部正常响应；
     6. `dispose()` 后验证 `canvas` / `window` / `document` 监听器计数全部归 `0`。
7. **修复完成后的验收标准**：
   - 任意异常中断后 `manualInteracting === false`、无锁死、恢复后鼠标/触控均立即可用；合法多指与混合设备切换互不破坏；监听器零泄漏。
8. **可能引入的回归风险**：无（所有新增监听器均有对应清理且 `M62-05`/`M64-01` 全量复测）。
9. **是否需要真实浏览器或真机验证**：**需要**（小米浏览器真机拖拽中下拉通知栏/切后台恢复，以及 PAD 触控+鼠标混合切换验证）。

---

### `RISK-03`（归入第一批同步闭环）— Builder 与 Engine 部分初始化失败时的 GPU 资源回滚与所有权保障

1. **原始风险编号**：`RISK-03`（第一批同步治理）
2. **根本原因分析**：
   - 当前 `buildProceduralApartment`、`buildProceduralDevices`、`buildProceduralEntities` 在构造中途若抛出异常（例如 `CanvasTexture` / `BufferGeometry` / `mergeColoredGeometries` 中途出错），已分配的 `Geometry`、`Material`、`Texture`、`Light`、`InstancedMesh` 尚未返回给调用方，直接泄漏。
   - `mergeColoredGeometries` 在循环中逐个拷贝并释放源几何体，若中途抛错，后续尚未处理的 `parts[j].geometry` 亦会残留未释放。
   - `DormScene3DEngine.init()` 先顺序构造 3 个 builder 再统一 `scene.add(...)`，若第 2/3 个 builder 抛错，已构造的 `apartmentRig` 尚未入树，`catch -> dispose()` 不会遍历到它。
3. **涉及文件与具体代码位置**：
   - `src/scene3d/builders/geometryUtils.ts`：第 35-247 行（`disposeObjectTree` / `mergeColoredGeometries`）
   - `src/scene3d/builders/apartmentBuilder.ts`：第 285-750 行（`buildProceduralApartment`）
   - `src/scene3d/builders/devicesBuilder.ts`：第 386-1275 行（`buildProceduralDevices`）
   - `src/scene3d/builders/entitiesBuilder.ts`：第 318-1078 行（`buildProceduralEntities`）
   - `src/scene3d/DormScene3DEngine.ts`：第 265-286 行（`init`）、第 978-1019 行（`dispose`）
4. **资源所有权模型与推荐修复方案**：
   - **明确所有权边界**：
     - **中间合并几何体**：调用 `mergeColoredGeometries(parts)` 时所有权移交该函数，无论成功或中途抛错，均在 `try / finally` 中确保全部 `parts[i].geometry` 与临时 `src` 严格单次 `dispose()`（经由 `disposeGeometryOnce` 走 `WeakSet` 幂等保护）。
     - **各 Builder 自有资源（`root` 树内网格/灯光/InstancedMesh + 树外持有贴图与共享材质如 `sharedHitboxMat`、`glowTexture`、`tvTextures`）**：所有权在返回前归 Builder 自身；构造全过程包入 `try { ... } catch (err) { rollback(); throw err; }`，一旦构造中途任意位置抛错，立即调用该 Builder 的完整 `disposeResources()` 释放所有已创建的 `Geometry`、`Material`、`Texture`、`Light`、`InstancedMesh` 后再向上抛出错误。
     - **Engine 级所有权**：`DormScene3DEngine.init()` 每成功创建一个 rig 就立即挂入 `this.scene`（且给 `apartmentRig` 也补充幂等 `disposeResources(...)` 方法），`dispose()` 对 `scene` 及三个 rig（即便尚未入树）统一传递同一组 `seen*` 集合执行释放；结合 `WeakSet` 幂等表确保任意异常路径下**0 泄漏、0 重复释放**。
   - 为便于确定性单测构造中途抛错，在三个 builder 可选参数 `options?: { onBeforeFinalize?: () => void }`（或通过可注入工厂/钩子）支持在资源分配完毕但尚未返回时模拟抛错（不污染生产默认调用签名）。
5. **需要新增或修改的回归测试**：
   - 新增回归用例 `ADV-R03`：
     1. 模拟 `mergeColoredGeometries` 中途抛错 -> 验证全部已传源几何体释放次数均为 `1`（0 泄漏、0 重复释放）；
     2. 模拟 `buildProceduralApartment` / `buildProceduralDevices`（含 4 张 `CanvasTexture` + `sharedHitboxMat`）/ `buildProceduralEntities`（含 `InstancedMesh`）构造中途抛错 -> 验证捕获异常且已创建的全部 `Geometry`、`Material`、`Texture`、`Light`、`InstancedMesh` 均已释放恰好 `1` 次；
     3. 模拟 `DormScene3DEngine.init()` 在第 2/3 阶段失败 -> 验证已创建的 `apartmentRig`/`devicesRig` 资源、DOM `<canvas>`、监听器与 `activeWebGLContexts` 全部回滚归 `0`，且再次 `dispose()` 幂等不抛错。
6. **验收标准**：任意中途抛错路径下资源释放率 100%、重复释放率为 0%、`activeWebGLContexts === 0`。
7. **是否需要真实浏览器或真机验证**：**不需要强依赖真机**（Node 级资源计数插桩可 100% 确定性验证）。

---

## 第二批：交互与状态一致性

---

### `ADV-03`（High）— `FollowHuman` 模式下缩放操作误触发微旋转回中

1. **原始缺陷编号与严重程度**：`ADV-03` · **High**
2. **根本原因分析**：
   - `DormScene3DEngine.syncCameraState` 用 `(transitionChanged || modeChanged) && (mode === 'Overview' || mode === 'FollowHuman')` 猜测是否需要回中微旋转，导致 `applyLinearZoomToSession` 在 `FollowHuman` 模式下递增 `transitionId` 时被误判为“重新跟随回中”。
3. **涉及文件与具体代码位置**：
   - `src/core/cameraController.ts`：第 81-101 行、第 297-419 行、第 559-626 行、第 825-987 行
   - `src/scene3d/DormScene3DEngine.ts`：第 575-647 行
4. **方案对比与推荐修复方案**：
   - **方案 A（用 `transitionDurationMs > 0` 猜测）**：会误漏离页强制总览和减动效模式的回中，不采用。
   - **方案 B（推荐：为 `CameraState` 引入显式 `transitionKind` 语义）**：
     - 新增只读字段 `transitionKind: 'init' | 'overview' | 'follow_human' | 'focus_room' | 'zoom' | 'pan' | 'profile_clamp'`；
     - `DormScene3DEngine.syncCameraState` 仅在 `(transitionChanged || modeChanged)` 且 `transitionKind === 'overview' || transitionKind === 'follow_human'` 时调用 `recenterMicroRotation(...)`；
     - `transitionKind === 'zoom' | 'pan' | 'focus_room' | 'profile_clamp'` 保留当前微旋转偏角；强制总览、Mobile 切换、重置与双击空白仍严格回中。
5. **是否涉及公共底层机制或其他模块**：`CameraState` 新增非破坏性只读字段，兼容 `CM-01~12` 与 `S6-01~02`。
6. **需要新增或修改的回归测试**：
   - 新增 `ADV-T03`：验证 `FollowHuman` 下施加微旋转后连续执行滚轮/捏合/滑块线性缩放（`transitionKind === 'zoom'`）不触发回中，微旋转角度完整保留；随后执行显式总览/跟随/人物跨房/强制总览均准确回中。
7. **验收标准**：`FollowHuman` 下缩放与微旋转互不干扰；Q-2 全部 5 类回中触发保持生效。
8. **可能引入的回归风险**：缩回 1.0x `Overview` 时按 `'zoom'` 保留微旋转（PC 1.0x 本身即支持左键微旋转），显式点“总览”按钮或触发强制总览时回中，体验更连贯。
9. **是否需要真实浏览器或真机验证**：**需要**（PC 右键微旋转 + 滚轮缩放，PAD 扭转 + 捏合验证）。

---

### `ADV-05`（Medium）— 2D SVG 降级模式下 `renderedCam` 与 `CameraContext` 失步

1. **原始缺陷编号与严重程度**：`ADV-05` · **Medium**
2. **根本原因分析**：
   - 重置时 `createInitialCameraSession` 将 `transitionId` 回卷为 `0`，以及离页 `applyProfileChangeToSession` 在 `viewChanged` 时不递增 `transitionId`，导致 keep-alive 挂载的 `<ApartmentIsoSvg>` 在 `cameraState.transitionId === lastTransitionIdRef.current` 处跳过同步。
3. **涉及文件与具体代码位置**：
   - `src/core/cameraController.ts`：第 433-444 行、第 595-605 行、第 1149-1160 行
   - `src/components/ApartmentIsoSvg.tsx`：第 278-304 行
4. **方案对比与推荐修复方案**：
   - **方案 A（给 `<ApartmentIsoSvg>` 挂 `key`）**：无法解决离页改窗钳制失步且会重建整棵 SVG，不采用。
   - **方案 B（推荐）**：新增 `applyResetCameraSession(prevSession, human, car, profile)` 保持 `transitionSeq`/`transitionId` 严格单调递增；`applyProfileChangeToSession` 只要 `viewChanged` 无论 `isHomeActive` 均递增 `transitionId`（离页 `durationMs: 0`）；同时 `ApartmentIsoSvg` 在非交互、非动画态下对外部 `viewBox`/`zoom` 显著偏差做兜底同步。
5. **是否涉及公共底层机制或其他模块**：`cameraController.ts` 会话函数，需复测 `CM-01~12`。
6. **需要新增或修改的回归测试**：新增 `ADV-T05`，覆盖“2D 滚轮/平移（`tid=0`）-> 全局重置”与“Mobile `2.4x` -> 离页切 PC `2.2x`”两条失步路径。
7. **验收标准**：2D SVG 视图 `viewBox` 与 HUD 显示倍率在重置及离页改窗后 100% 一致。
8. **可能引入的回归风险**：2D 兜底对齐严格排除活跃手势与 rAF 动画期间，避免与手势互相拉扯。
9. **是否需要真实浏览器或真机验证**：**建议验证**（2D 节能视图下实测缩放平移 -> 重置 -> 返回全屋页）。

---

### `ADV-06`（Medium）— `SET_WEATHER` 后未重新计算 `eco` 空调运行状态

1. **原始缺陷编号与严重程度**：`ADV-06` · **Medium**
2. **根本原因分析**：`SET_WEATHER` 修改 `outdoorTemp` 后未对已开启 `eco` 空调重新执行 `deriveAcRunningState(ac, outdoorTemp)`，导致内存态停留在旧 `'cooling'`，与刷新后 `storage.ts` 水合结果 `'heating'` 矛盾。
3. **涉及文件与具体代码位置**：`src/core/automationEngine.ts`（第 77-91 行）、`src/core/store.tsx`（第 1534-1560 行）。
4. **推荐修复方案**：在 `automationEngine.ts` 新增纯函数 `reconcileAcRunningStates(devices, outdoorTemp)`（无变化返回原引用，保引用稳定），在 `SET_WEATHER` 中调用并写入 `updated.home.devices`。
5. **是否涉及公共底层机制或其他模块**：不改变 `Environment.Updated` 事件契约与 `AUD-011` 引用稳定性。
6. **需要新增或修改的回归测试**：新增 `ADV-T06`，覆盖 `sunny -> rainy -> cloudy -> sunny`、`eco`/`cool`/`heat`/`fan`/关机空调及 `localStorage` 持久化重载一致性断言。
7. **验收标准**：天气切换后内存态、UI 文案、3D 空调风速与持久化重载态完全一致。
8. **可能引入的回归风险**：极低。
9. **是否需要真实浏览器或真机验证**：**不需要强依赖真机**（单测 + 桌面目检即可）。

---

### `ADV-07`（Medium）— 三指变两指时没有重新锚定双指手势

1. **原始缺陷编号与严重程度**：`ADV-07` · **Medium**
2. **根本原因分析**：3D `Scene3DInputController.onTouchEnd` 与 2D `ApartmentIsoSvg.handleTouchEnd` 在抬指后剩余 `e.touches.length >= 2` 时直接返回，未对剩余双指重建锚点。
3. **涉及文件与具体代码位置**：`src/scene3d/input/scene3DInputController.ts`（第 750-756 行）、`src/components/ApartmentIsoSvg.tsx`（第 549-554 行）。
4. **推荐修复方案**：两处在 `onTouchEnd` / `handleTouchEnd` 检测到 `e.touches.length >= 2 && zoomEnabled` 时，立即以 `(e.touches[0], e.touches[1])` 调用 `initTwoFingerSession` / `startPinchFromTouches` 重建锚点。
5. **是否涉及公共底层机制或其他模块**：局部于 3D/2D 触控手势处理。
6. **需要新增或修改的回归测试**：新增 `ADV-T07`，验证 3 指抬起第 1 指降为 2 指后移动 1px 无缩放/扭转/平移跳变，且继续展开双指 +20% 可平滑缩放。
7. **验收标准**：3->2 抬指零跳变、剩余双指连续可用，2->1 既有测试 `M64-01` 不回退。
8. **可能引入的回归风险**：无。
9. **是否需要真实浏览器或真机验证**：**建议验证**（PAD 触控屏实测三指误触抬一指手感）。

---

### `ADV-08`（Medium）— 人物在车库上车后通过其他路径离车未落锁并关闭座舱空调

1. **原始缺陷编号与严重程度**：`ADV-08` · **Medium**
2. **根本原因分析**：仅 `CAR_EXIT` 设置了 `locked: true, cabinAcOn: false`；从车库已上车态执行 `MANUAL_MOVE_HUMAN`、`MANUAL_SET_ACTIVITY`、`applyAutonomousSchedule` 或室内模拟事件时未收敛车态。
3. **涉及文件与具体代码位置**：`src/core/store.tsx`（第 354-486、560-567、822-871、961-1032、1120-1157 行）。
4. **方案对比与推荐修复方案**：
   - **方案 A（写入 `reconcileHumanCarState`）**：会破坏用户在室内远程解锁/远程开座舱空调及禁用 `rule_arrive_home` 语义，**拒绝**。
   - **方案 B（推荐）**：在 `store.tsx` 提取边沿辅助函数 `settleParkedCarIfExited(prevHuman, prevCar, nextState)`，仅当 `prevHuman.inCar && prevCar.location === 'home' && !nextState.human.inCar && nextState.car.location === 'home'` 时将车辆收敛为 `locked: true, cabinAcOn: false`，并在上述全部离车入口调用。
5. **是否涉及公共底层机制或其他模块**：限定在 `store.tsx` 转移边沿，不影响远程控车与自动化规则独立开关。
6. **需要新增或修改的回归测试**：新增 `ADV-T08`，覆盖 `CAR_BOARD` 后分别经由 `MANUAL_MOVE_HUMAN`、`MANUAL_SET_ACTIVITY`、`SET_HUMAN_MODE('autonomous')` 与室内模拟事件离车，同时加反向测试验证未上车时远程解锁/远程开空调与禁用 `rule_arrive_home` 均不受误伤。
7. **验收标准**：所有在库离车入口行为与 `CAR_EXIT` 一致，远程控车零回归。
8. **可能引入的回归风险**：无。
9. **是否需要真实浏览器或真机验证**：**不需要强依赖真机**。

---

### `ADV-09`（Medium）— Bottom Sheet 拖拽过程中切页或改变窗口尺寸可能遗留 `is-sheet-dragging`

1. **原始缺陷编号与严重程度**：`ADV-09` · **Medium**
2. **根本原因分析**：
   - `HomePage.tsx` 的 `dragMetrics` 与 `FloatingSmartControlPanel.tsx` 的 `dragRef` 未响应离页（`!isHomeActive`）、窗口跨越移动端断点（`> 760px`）、窗口失焦（`window.blur`）与组件卸载等异常中断。
3. **涉及文件与具体代码位置**：
   - `src/pages/HomePage.tsx`：第 54、88、169、362-371 行
   - `src/components/FloatingSmartControlPanel.tsx`：第 62-71、108、161-298 行
   - `src/styles/global.css`：第 551-555 行、第 2040-2052 行
4. **推荐修复方案（已消除 `!isDragging` 矛盾）**：
   - **严禁以 `!isDragging` 作为清理触发条件**；正常拖拽启动与结束完全继续由原有 `onPointerDown` / `onPointerMove` / `onPointerUp` / `onPointerCancel` 生命周期管理。
   - **统一使用 4 个明确的异常清理条件**：
     1. 离开 Home 页（`!isHomeActive`）；
     2. 窗口宽度跨越移动端断点（`window.innerWidth > MOBILE_BREAKPOINT` / `!isMobileViewport`）；
     3. 窗口失焦（`window.blur`）；
     4. 组件卸载（`useEffect` cleanup）。
   - `HomePage.tsx` 在 `!isHomeActive || !isMobileViewport` 时执行 `setDragMetrics(null)`，并将 `isHomeActive` 传入 `FloatingSmartControlPanel`。
   - `FloatingSmartControlPanel.tsx` 提取 `abortDragSession()`（清空 `dragRef.current = null`、若存在活跃捕获则尝试释放、通知 `onDragChange(null)`），仅在上述 4 个明确异常条件下触发。
   - `global.css` 的 `@media (min-width: 761px)` 补充 `.home-workspace.is-sheet-dragging .home-hero-canvas { pointer-events: auto; }` 作为兜底。
5. **是否涉及公共底层机制或其他模块**：仅限 `HomePage` 与 `FloatingSmartControlPanel` 及 `global.css`。
6. **需要新增或修改的回归测试**：抽离并导出纯判定函数 `shouldAbortBottomSheetDrag({ isHomeActive, viewportWidth, windowBlurred, unmounting })`，在 `ADV-T09` 中覆盖正常拖拽态（返回 `false`）及 4 类异常条件（返回 `true`）。
7. **验收标准**：正常拖拽不受干扰；切页、窗口展宽 > 760px、失焦或卸载后 `is-sheet-dragging` 必然清除，主场景交互完全恢复。
8. **可能引入的回归风险**：无（已移除冲突的 `!isDragging` 条件）。
9. **是否需要真实浏览器或真机验证**：**需要**（移动模拟/真机拖动抽屉同时切页或旋转横屏验证）。

---

## 第三批：边界与细节问题

---

### `ADV-10`（Low）— 异常缓存中的室内 `driving`/`returning` 状态归一化及严格数值边界校验（含 `RISK-04`）

1. **原始缺陷编号与严重程度**：`ADV-10` · **Low**（同步闭环 `RISK-04`）
2. **根本原因分析**：
   - `reconcileHumanCarState` Case 4 未归一化室内的 `activity: 'driving' | 'returning'`，可永久锁死强制总览；
   - `TICK_SIMULATION` 未校验 `deltaMinutes` 的有限性与方向边界；`CAR_UPDATE_CABIN_AC` 未校验 `targetTemp` 的有限性与合法温区边界。
3. **涉及文件与具体代码位置**：
   - `src/core/storage.ts`：第 378-399 行
   - `src/core/store.tsx`：第 1286-1306 行（`CAR_UPDATE_CABIN_AC`）、第 1455-1459 行（`TICK_SIMULATION`）
4. **明确数值边界与推荐修复方案**：
   - **异常缓存归一化（`storage.ts`）**：`reconcileHumanCarState` Case 4（室内非乘车）中，若 `human.activity === 'driving' || human.activity === 'returning'`，强制归一化为 `'idle'`。
   - **`TICK_SIMULATION` 的 `deltaMinutes` 边界语义（拒绝负数与非正数，与时钟单向推进语义一致）**：
     - 现有模拟时钟仅单向正向推进（`timeScale ∈ {1, 5, 15}`），倒退/跳跃时间由 `SET_SIM_MINUTES` 显式承担。
     - 因此 `TICK_SIMULATION` 明确**拒绝**非有限值（`NaN`、`Infinity`、`-Infinity`）以及 `deltaMinutes <= 0`（含 `0` 与负数如 `-30`），命中即返回 `noChange()`（不修改状态、不发射事件、不污染 `simMinutes`）；
     - 合法正有限值（`deltaMinutes > 0`）使用 `((state.environment.simMinutes + action.deltaMinutes) % 1440 + 1440) % 1440` 安全推进至 `[0, 1440)`。
   - **`CAR_UPDATE_CABIN_AC` 的 `targetTemp` 边界语义**：
     - 定义明确合理温区为 `[16, 30]` °C（与 `CarPage.tsx` 步进器、`storage.ts` 水合和家用空调 `applyDevicePatch` 完全一致）：
       - 若 `action.targetTemp` 非 `number` 或非有限值（`NaN` / `±Infinity`）：忽略该非法温度字段，保留原 `state.car.cabinTargetTemp`；
       - 若 `action.targetTemp` 为有限数值但越界（`< 16` 或 `> 30`）：四舍五入后钳制到 `[16, 30]`（例如 `10 -> 16`、`40 -> 30`、`22.6 -> 23`）；若钳制后与当前值相同且 `on` 未变，返回 `noChange()` 且不发射事件。
5. **是否涉及公共底层机制或其他模块**：持久化不变量与 Reducer 输入边界防护。
6. **需要新增或修改的回归测试**：
   - 新增 `ADV-T10`：
     1. 篡改缓存室内 `driving` 与 `returning` -> `loadPersistedState()` 归一化为 `'idle'` 且 `evaluateForcedOverview.force === false`；
     2. `TICK_SIMULATION` 传入 `-30`、`0`、`NaN`、`Infinity`、`-Infinity` -> 均被拒绝并返回原引用 `noChange`；传入正值 `5`、`1500` -> 正常正向推进且严格落在 `[0, 1440)`；
     3. `CAR_UPDATE_CABIN_AC` 传入 `NaN`、`Infinity`、`10`（钳制为 `16`）、`40`（钳制为 `30`）、`22.6`（取整为 `23`）及边界重复值（不发多余事件）。
7. **验收标准**：异常缓存与非法/负数/越界输入 100% 受控，零 `NaN` 污染，零误锁强制总览。
8. **可能引入的回归风险**：确保合法 `returning`（`inCar === true`）仍在 Case 2 优先匹配，不受影响。
9. **是否需要真实浏览器或真机验证**：**不需要**（Node 单测可完全覆盖）。

---

### `ADV-11`（Low）— 书房智能插座空间位置悬浮，以及 2D/3D 镜头动画 `rawT` 缺少下界钳制

1. **原始缺陷编号与严重程度**：`ADV-11` · **Low**
2. **根本原因分析**：
   - `plug_study` 位于 `(11.0, 1.02, 1.9)`，在书桌右缘 `x = 10.575` 之外悬空；
   - `DormScene3DEngine.ts:774` 与 `ApartmentIsoSvg.tsx:322` 的 `rawT` 缺少 `Math.max(0, ...)` 下界钳制，当 VSync `nowMs < performance.now()` 时首帧出现负缓动反向抖动。
3. **涉及文件与具体代码位置**：
   - `src/scene3d/builders/devicesBuilder.ts`：第 828-854 行
   - `src/scene3d/DormScene3DEngine.ts`：第 773-780 行
   - `src/components/ApartmentIsoSvg.tsx`：第 321-326 行
   - `src/core/cameraController.ts`：新增并导出纯函数 `computeEaseOutTransitionProgress(nowMs, startMs, durationMs)` 供 2D/3D 共用
4. **推荐修复方案**：
   - 将 `plug_study` 网格与 hitbox 移至书桌右端玻璃桌面正上方 `(10.22, 1.065, 1.88)`（底面 `y = 0.975` 紧贴书桌顶面，水平包围 `[9.98, 10.46] × [1.64, 2.12]` 完全落在桌面 `[7.525, 10.575] × [0.89, 2.21]` 内，且与显示器/台灯无碰撞）；
   - 2D 与 3D 镜头 rAF 动画统一使用 `computeEaseOutTransitionProgress`（内部强制 `rawT = Math.max(0, Math.min(1, ...))`）。
5. **是否涉及公共底层机制或其他模块**：共用纯缓动进度函数，消除 2D/3D 重复计算。
6. **需要新增或修改的回归测试**：
   - 新增 `ADV-T11`：验证 `plug_study` 空间坐标完全坐落于 `furniture_study_desk` 桌面之上且不悬空、可正常 Raycast 拾取；验证 `computeEaseOutTransitionProgress` 在 `nowMs < startMs`（如 `-15ms`）、`nowMs === startMs`、`duration <= 0`、`NaN` 下均严格处于 `[0, 1]` 无反向过冲。
7. **验收标准**：插座紧贴书桌、拾取正常、rAF 首帧永不反向跳动。
8. **可能引入的回归风险**：需确认 `M62-04` 全部 10 台设备视觉与拾取测试全过。
9. **是否需要真实浏览器或真机验证**：**建议目检**（桌面浏览器确认书房桌面插座视觉贴合）。

---

## 保留风险清单（6 类潜在风险状态跟踪）

| 风险编号 | 风险描述 | 归属批次 / 处理策略 |
| --- | --- | --- |
| `RISK-01` | 窄屏 PAD（761px–1024px）自动降级横幅 `.scene3d-fallback-pill` 可能与品牌栏或右侧控制面板重叠 | **已于提交 `8753448` 完成生产修复（`scene3d.css` + `QA-T05`），并经 Chrome `761/820/900/1024/1120/1121/1320/1321/1440/390` 全 10 视口零重叠与点击恢复 3D 实测正式关闭**（物理 PAD 真机手感保留于 `BV-11` `PENDING_DEVICE_VERIFICATION`） |
| `RISK-02` | 混合设备非触控并发 `pointerdown` 覆写 `activeDragMode` | **第一批随 `ADV-04` 闭环**（`cedfb25`；PC 实测 `BV-04 PASS`，真机 `touchcancel` 保持 `PENDING_DEVICE_VERIFICATION`） |
| `RISK-03` | Builder 中途抛错与 Engine 分段初始化失败时的部分资源残留 | **第一批专项闭环**（`cedfb25` + Batch A `90c95a4` 补齐 Engine 级多 Rig 回滚测试 `QA-T01`） |
| `RISK-04` | `TICK_SIMULATION` / `CAR_UPDATE_CABIN_AC` 数值边界与非法输入防护 | **第三批随 `ADV-10` 闭环**（`1563537`） |
| `RISK-05` | `TripDemoCoordinator` 切后台未暂停 & `resetState` 未清空 `DormEventBus` 历史 | **保留未关闭**：待产品策略决策，不擅自改动既定事件历史语义 |
| `RISK-06` | 移动端中低端 GPU 4 盏 `PointLight` + `1024` 阴影 + `backdrop-filter` 帧率压力（含单包体 `1,048.76 kB` 首屏解析开销） | **保留未关闭**：`PENDING_DEVICE_VERIFICATION`（待物理中低端手机真机性能与发热实测，对应 `BV-09`、`ART-06`，严禁用桌面机替代） |
| `RISK-07` | （Stage 6 审查阶段新增独立观测项，不覆盖原 `RISK-05`）真实浏览器 Keep-alive 切页、后台节流与 `WEBGL_lose_context` 挂起恢复边界 | **PC 桌面浏览器 `BV-10` 已实测通过**（`WEBGL_lose_context` 恢复/超时降级/初始化失败降级/Keep-alive 均通过）；移动端真机保持 `PENDING_DEVICE_VERIFICATION` |
| `RISK-08` | （Stage 6 审查阶段新增独立观测项，不覆盖原 `RISK-06`）React StrictMode 双调用与高频 2D↔3D 切换浏览器上下文压力 | **PC 桌面浏览器 `BV-10` 已实测通过**（StrictMode 连续 10 次 2D↔3D 切换 0 报错、0 上下文泄漏警告）；移动端真机保持 `PENDING_DEVICE_VERIFICATION` |

### 风险编号一致性校正声明（DOC-01）

- **原始唯一来源**：`RISK-01` – `RISK-06` 严格以原始对抗式审计报告（提交 `198c9b6` 独立排查记录）及本计划 v2.0（提交 `d3fd317`）定义为准，不得覆盖原问题描述或合并不同风险。
- **历史文档漂移纠偏**：提交 `2fea6e8` 曾误将 `RISK-01` 写成移动端 GPU/包体（实属 `RISK-06`），并将 `RISK-05`/`RISK-06` 分别误写为 Keep-alive/后台挂起与 StrictMode/2D↔3D 切换。现已在 `ADV_REMEDIATION_REPORT.md`、`ART_ASSET_AUDIT.md`、`BROWSER_VERIFICATION_CHECKLIST.md` 全面恢复原编号，并将两项新增浏览器观测项独立编号为 `RISK-07` 与 `RISK-08`。
