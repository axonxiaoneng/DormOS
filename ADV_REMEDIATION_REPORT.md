# Stage 6 · Adversarial Remediation 最终整改报告

> **项目目录**：`d:\文档\参赛用\dormos`  
> **基准提交（审计前）**：`26920105356ebe47e11d58c147efbcfd2b3d03df`  
> **对抗式审计基线提交**：`198c9b6eaa6bc387270520c14731a49df108a3b`  
> **整改计划提交（v2.0）**：`d3fd317`（`docs(audit): add revised Stage 6 adversarial remediation plan (v2.0)`）  
> **Batch 1 提交**：`cedfb25`（`fix(scene3d): Batch 1 remediate ADV-01, ADV-02, ADV-04, RISK-02, and RISK-03`）  
> **Batch 2 提交**：`8e1ae68`（`fix(core): Batch 2 remediate ADV-03, ADV-05, ADV-06, ADV-07, ADV-08, and ADV-09`）  
> **Batch 3 提交**：`1563537`（`fix(core): Batch 3 remediate ADV-10, ADV-11, and RISK-04`）  
> **配套交付文档**：
> - 修订后的整改计划：`ADV_REMEDIATION_PLAN.md`
> - 美术与视觉资产专项审查记录：`ART_ASSET_AUDIT.md`
> - 真实浏览器 / 设备待验证清单：`BROWSER_VERIFICATION_CHECKLIST.md`
>
> **验收阶段声明**：本报告仅记录三批对抗式整改与自动化验证事实；真实浏览器 / 设备清单项仍处于 `PENDING_BROWSER_VERIFICATION`，**尚未宣布 Stage 6 最终验收通过**，待独立评审（龙娘）复核。

---

## 一、执行总览

按照修订后的 `ADV_REMEDIATION_PLAN.md`（v2.0，已落实 5 项审查修订与 2 项补充测试要求），已完成全部 **11 项已确认缺陷（`ADV-01` – `ADV-11`）** 以及 **3 项纳入代码整改的潜在风险（`RISK-02`、`RISK-03`、`RISK-04`）** 的修复，并保留 **3 项待实机/持续跟踪风险（`RISK-01`、`RISK-05`、`RISK-06`）** 在风险清单中。

- **TypeScript 静态检查（`npm run typecheck`）**：通过（退出码 `0`）
- **核心回归测试套件（`npm run test:core`）**：**88 / 88 通过**（退出码 `0`；原有 76 项基线测试全部保留并通过，新增 12 项专项回归测试：`ADV-T01` – `ADV-T11`、`ADV-R03`）
- **生产构建（`npm run build`）**：通过（退出码 `0`，耗时 `5.00s`；`dist/` 保持 `base: './'` 相对路径，0 个 `.map` 产物，0 个外部 CDN / 远程 API 请求）
- **三批独立复现脚本对比**：
  - Batch 1（`batch1_check.ts`）：修复前（`d3fd317`）`EXIT_CODE=1`（4/4 失败）→ 修复后（`cedfb25` / `1563537`）`EXIT_CODE=0`（4/4 通过）
  - Batch 2（`batch2_check.ts`）：修复前（`cedfb25`）`EXIT_CODE=1`（6/6 失败）→ 修复后（`8e1ae68` / `1563537`）`EXIT_CODE=0`（6/6 通过）
  - Batch 3（`batch3_check.ts`）：修复前（`8e1ae68`）`EXIT_CODE=1`（4/4 失败）→ 修复后（`1563537`）`EXIT_CODE=0`（4/4 通过）

---

## 二、验证状态总表（严格拆分自动化与真实环境验证）

> **状态口径定义**：
> - `VERIFIED (Automated)`：已在 Node / TypeScript / Three.js 自动化测试或复现脚本中执行并通过，且具备明确断言。
> - `PENDING_BROWSER_VERIFICATION`：尚未在真实浏览器或物理设备（PC / PAD / Mobile）执行人工/实机验证，已在 `BROWSER_VERIFICATION_CHECKLIST.md` 中建档。
> - `NOT_REQUIRED (Pure State/Storage/Resource Logic)`：纯状态机、持久化归一化、数值边界或内存级释放契约，不依赖真实浏览器渲染特性，无需单独列为真机交互阻塞项。
> - `TRACKED (No Code Change in Stage 6)`：已登记为保留风险，本轮不改代码，交由实机评测或后续阶段处理。

### 2.1 已确认缺陷（`ADV-01` – `ADV-11`）

| 问题编号 | 严重程度 | 所属批次 | 修复提交 | 对应回归测试 | 自动化验证状态 | 真实浏览器 / 设备验证状态 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **ADV-01** | High | Batch 1 | `cedfb25` | `ADV-T01` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION`（见 `BV-01`） |
| **ADV-02** | High | Batch 1 | `cedfb25` | `ADV-T02` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION`（见 `BV-02`） |
| **ADV-03** | High | Batch 2 | `8e1ae68` | `ADV-T03` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION`（见 `BV-03`） |
| **ADV-04** | High | Batch 1 | `cedfb25` | `ADV-T04` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION`（见 `BV-04`） |
| **ADV-05** | Medium | Batch 2 | `8e1ae68` | `ADV-T05` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION`（见 `BV-05`） |
| **ADV-06** | Medium | Batch 2 | `8e1ae68` | `ADV-T06` | `VERIFIED (Automated)` | `NOT_REQUIRED (Pure State/Storage/Resource Logic)` |
| **ADV-07** | Medium | Batch 2 | `8e1ae68` | `ADV-T07` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION`（见 `BV-06`） |
| **ADV-08** | Medium | Batch 2 | `8e1ae68` | `ADV-T08` | `VERIFIED (Automated)` | `NOT_REQUIRED (Pure State/Storage/Resource Logic)` |
| **ADV-09** | Medium | Batch 2 | `8e1ae68` | `ADV-T09` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION`（见 `BV-07`） |
| **ADV-10** | Low | Batch 3 | `1563537` | `ADV-T10` | `VERIFIED (Automated)` | `NOT_REQUIRED (Pure State/Storage/Resource Logic)` |
| **ADV-11** | Low | Batch 3 | `1563537` | `ADV-T11` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION`（见 `BV-08`） |

### 2.2 潜在风险清单（`RISK-01` – `RISK-06`）

| 风险编号 | 处置方式 | 修复提交 | 对应回归测试 | 自动化验证状态 | 真实浏览器 / 设备验证状态 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **RISK-01** | 保留风险跟踪（移动端 GPU / 单包体 `1,046.47 kB`） | —（未改码） | —（见 `ART_ASSET_AUDIT.md`） | `TRACKED (No Code Change in Stage 6)` | `PENDING_BROWSER_VERIFICATION`（见 `BV-09`） |
| **RISK-02** | Batch 1 代码整改（并发多指针与中断竞态） | `cedfb25` | `ADV-T04`、`M64-01` | `VERIFIED (Automated)` | `PENDING_BROWSER_VERIFICATION`（见 `BV-04`） |
| **RISK-03** | Batch 1 代码整改（构造中途抛错资源回滚） | `cedfb25` | `ADV-R03`、`M62-03`、`M63-03` | `VERIFIED (Automated)` | `NOT_REQUIRED (Pure State/Storage/Resource Logic)` |
| **RISK-04** | Batch 3 代码整改（时间步进与温度数值边界） | `1563537` | `ADV-T10`、`ST-05`、`ST-05B` | `VERIFIED (Automated)` | `NOT_REQUIRED (Pure State/Storage/Resource Logic)` |
| **RISK-05** | 保留风险跟踪（真实浏览器 Keep-alive / 后台挂起） | —（未改码） | 基线 `M62-06`、`M62-07` 保持通过 | `VERIFIED (Automated)`（基线回归通过） | `PENDING_BROWSER_VERIFICATION`（见 `BV-10`） |
| **RISK-06** | 保留风险跟踪（StrictMode / 快速 2D↔3D 切换压测） | —（未改码） | 基线 `ST-11`、`S6-03`、`M62-07` 保持通过 | `VERIFIED (Automated)`（基线回归通过） | `PENDING_BROWSER_VERIFICATION`（见 `BV-10`） |

---

## 三、全链路整改证据索引（`ADV-01` – `ADV-11` & `RISK-01` – `RISK-06`）

### 3.1 缺陷证据索引（`ADV-01` – `ADV-11`）

| 问题编号 | 原始问题及影响 | 修复提交 | 修改涉及的主要文件 | 对应测试用例 | 修复前复现结果 | 修复后验证结果 | 尚未完成的验证事项 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **ADV-01** | hover 或设备状态变化触发 `syncEntities` 重入，清空人物门洞航点队列，导致直线穿墙、穿沙发/茶几 | `cedfb25` | `src/scene3d/builders/entitiesBuilder.ts`、`src/scene3d/DormScene3DEngine.ts`、`tests/core_regression.test.ts` | `ADV-T01`、`M63-01` | `batch1_check.ts` 失败：二次 `syncEntities` 使航点 `4 -> 1`；`adversarial_repro.ts` 复现穿过 `furniture_coffee_table` / `furniture_sofa_main` / `wall_living_ac` | `ADV-T01` 与 `batch1_check.ts` 通过：重复同步保持 `4 -> 4`；hover/设备变更隔离；中途重规划全段碰撞校验（含首段）；无解不瞬移（`pathBlocked: true`）且逐帧速度连续 | `BV-01`：PC / Mobile 真实 WebGL 画面下高频 hover + 中途改目标目视复核 |
| **ADV-02** | 车辆刚进入 `departing` 驶离动画后，首帧前若再次调用 `syncEntities`，动画被直接终止并瞬隐为 `away_hidden` | `cedfb25` | `src/scene3d/builders/entitiesBuilder.ts`、`src/scene3d/DormScene3DEngine.ts`、`tests/core_regression.test.ts` | `ADV-T02`、`M63-02`、`S6-05` | `batch1_check.ts` 失败：二次 `syncEntities` 后返回 `away_hidden (visible=false)`，驶离动画被直接截断 | `ADV-T02` 与 `batch1_check.ts` 通过：完整 24 组合 FSM 转移矩阵、重复同步保留 `departing`、动画中途反向 `x` 坐标连续衔接、保持 `AUD-007` 不可拾取契约 | `BV-02`：PC 真实 3D 视图中触发离家并伴随悬停/设备变更，目视确认完整驶离与入库 |
| **ADV-03** | `FollowHuman` 模式下通过滚轮/双指/滑块缩放时递增 `transitionId`，`DormScene3DEngine.syncCameraState` 误触发微旋转回中 | `8e1ae68` | `src/core/cameraController.ts`、`src/scene3d/DormScene3DEngine.ts`、`tests/core_regression.test.ts` | `ADV-T03`、`S6-02` | `batch2_check.ts` 失败：`FollowHuman` 缩放调用 `recenterCalls=["follow_human"]`，偏转角被清零 `yaw=0` | `ADV-T03` 与 `batch2_check.ts` 通过：引入只读 `transitionKind`，`zoom`/`pan`/`profile_clamp` 保留 `(14, 6)`/`(16, 7)` 微旋转角，显式 `Overview`/`ForcedOverview`/`FollowHuman` 正常回中 | `BV-03`：PC 鼠标右键微旋转 + 滚轮/滑块/按钮缩放，及 PAD 双指扭转后缩放实测 |
| **ADV-04** | 拖拽/触控过程中触发 `window.blur`、`visibilitychange` 或系统中断后，`touchActive` 与 `manualInteracting` 永久锁死，后续输入全部失效 | `cedfb25` | `src/scene3d/input/scene3DInputController.ts`、`src/components/ApartmentIsoSvg.tsx`、`tests/core_regression.test.ts` | `ADV-T04`、`M62-05`、`M64-01` | `batch1_check.ts` 失败：`blur` 后 `manualInteracting` 停留在 `[true]`；`adversarial_repro.ts` 证实后续鼠标旋转回调数为 `0` | `ADV-T04` 与 `batch1_check.ts` 通过：覆盖 `blur` / `visibilitychange(hidden)` / `touchcancel` / `pointercancel` / `zoomEnabled=false` / `dispose` 清理，且恢复后新输入可用；区分 4 类并发多指指针场景 | `BV-04`：PC `Alt+Tab`/切标签、Mobile/PAD 系统下拉通知栏与切后台真实打断恢复实测 |
| **ADV-05** | 2D SVG 降级模式在全局重置（`transitionId` 归 `0`）或离页视口断点缩放钳制（未递增 `transitionId`）后，`renderedCam` 与 `CameraContext` 失步 | `8e1ae68` | `src/core/cameraController.ts`、`src/components/ApartmentIsoSvg.tsx`、`tests/core_regression.test.ts` | `ADV-T05`、`CM-01`–`CM-09` | `batch2_check.ts` 失败：离页 `mobile(2.4×) -> pc(2.2×)` 钳制后 `transitionId` 停留在 `2 -> 2` | `ADV-T05` 与 `batch2_check.ts` 通过：`applyResetCameraSession` 保持 `transitionSeq` 单调递增；离页 `viewChanged` 亦递增 `transitionId`（0ms 静默）；`ApartmentIsoSvg` 增加空闲漂移兜底对齐 | `BV-05`：真实浏览器切至 2D 模式执行离页跨断点缩放与连续全局重置验证 |
| **ADV-06** | `SET_WEATHER` 更新 `outdoorTemp` 后未重新计算 `eco` 模式空调的 `runningState`（如晴转雨后仍残留 `cooling`） | `8e1ae68` | `src/core/automationEngine.ts`、`src/core/store.tsx`、`tests/core_regression.test.ts` | `ADV-T06`、`PF-01`–`PF-03` | `batch2_check.ts` 失败：`ac_living(eco, 24°C)` 在 `sunny(26°C) -> rainy(19°C)` 后 `runningState` 仍为 `cooling` | `ADV-T06` 与 `batch2_check.ts` 通过：`reconcileAcRunningStates` 准确切换 `cooling <-> heating`，无变更时保持 `devices` 原引用不破坏 `AUD-011` | 无（纯 Reducer/状态计算逻辑，自动化已全覆盖） |
| **ADV-07** | 三指触控抬起一指变两指时，`onTouchEnd` / `handleTouchEnd` 直接早退未重锚定双指距离与中点，后续微动引发画面猛烈跳焦 | `8e1ae68` | `src/scene3d/input/scene3DInputController.ts`、`src/components/ApartmentIsoSvg.tsx`、`tests/core_regression.test.ts` | `ADV-T07`、`M64-01` | `batch2_check.ts` 失败：3→2 指后仅移动 2px 即跳焦 `+1.00` 至上限 `2.2` | `ADV-T07` 与 `batch2_check.ts` 通过：3→2 指立即重锚定 `initTwoFingerSession` / `startPinchFromTouches`，2px 抖动 `0` 跳变，后续真实捏合平滑推进至 `1.32` | `BV-06`：物理 PAD 与手机电容屏在 3D/2D 模式下实测三指→两指连续手势 |
| **ADV-08** | 人物在车库上车后，经非 `CAR_EXIT` 路径（移动房间、切室内活动、切自主日程、室内事件模拟）离车，车辆未自动落锁且座舱空调未关闭 | `8e1ae68` | `src/core/store.tsx`、`tests/core_regression.test.ts` | `ADV-T08`、`HE-02` | `batch2_check.ts` 失败：`CAR_BOARD` 后执行 `MANUAL_MOVE_HUMAN('living')`，`car.locked=false`、`car.cabinAcOn=true` | `ADV-T08` 与 `batch2_check.ts` 通过：边沿触发 `settleParkedCarIfExited` 覆盖 4 条非 `CAR_EXIT` 离车路径，同时保留远程解锁与远程座舱预调空调功能 | 无（纯 Store 状态机边沿逻辑，自动化已全覆盖） |
| **ADV-09** | Mobile Bottom Sheet 拖拽中途切页、窗口拓宽跨越 `760px` 断点、失焦或卸载，可能遗留 `.is-sheet-dragging` 致画布 `pointer-events: none` 锁死 | `8e1ae68` | `src/pages/HomePage.tsx`、`src/components/FloatingSmartControlPanel.tsx`、`src/styles/global.css`、`tests/core_regression.test.ts` | `ADV-T09` | `batch2_check.ts` 失败：`HomePage` 与 `FloatingSmartControlPanel` 缺少异常中断清理，桌面端 CSS 无兜底 | `ADV-T09` 与 `batch2_check.ts` 通过：删除矛盾的 `!isDragging` 条件，仅在 `!isHomeActive` / `resize > 760px` / `blur` / unmount 调用 `abortDragSession`；`@media (min-width: 761px)` 增加 `pointer-events: auto` 兜底 | `BV-07`：Mobile 真机及 DevTools 拖拽中途旋转/切页/切后台实测 |
| **ADV-10** | 异常持久化缓存中室内 `driving` / `returning` 状态未被 `reconcileHumanCarState` 归一化，可能导致持续强制总览锁死 | `1563537` | `src/core/storage.ts`、`tests/core_regression.test.ts` | `ADV-T10`、`HE-02`、`ST-05` | `batch3_check.ts` 失败：室内 `driving -> driving`、`returning -> returning` 未归一化 | `ADV-T10` 与 `batch3_check.ts` 通过：室内 `driving`/`returning` 归一化为 `idle`（车库上车 `driving` 归一化为 `leaving`），强制总览解除；合法外出与返程状态不受影响 | 无（纯 Storage 归一化逻辑，自动化已全覆盖） |
| **ADV-11** | 书房智能插座 `plug_study` 位于 `(11.0, 1.02, 1.9)` 悬空在书桌外；2D/3D 镜头缓动 `rawT` 缺下界钳制，时间戳微倒退会反向过冲 | `1563537` | `src/scene3d/builders/devicesBuilder.ts`、`src/core/cameraController.ts`、`src/scene3d/DormScene3DEngine.ts`、`src/components/ApartmentIsoSvg.tsx`、`tests/core_regression.test.ts` | `ADV-T11`、`M62-04` | `batch3_check.ts` 失败：`plug_study` 悬空于 `(11, 1.02, 1.9)`（超出书桌 `x:[7.525, 10.575]`）；2D/3D 缺共享下界钳制函数 | `ADV-T11` 与 `batch3_check.ts` 通过：`plug_study` 与拾取盒齐平落座书桌 `(10.22, 1.065, 1.88)`；`computeEaseOutTransitionProgress` 钳制 `rawT ∈ [0, 1]` 消除负值与 `NaN` 过冲 | `BV-08`：3D 多角度目视复核插座桌面贴合与高刷屏镜头首帧流畅度 |

### 3.2 潜在风险证据索引（`RISK-01` – `RISK-06`）

| 风险编号 | 原始风险及影响 | 修复提交 | 涉及文件 | 对应测试用例 / 审计文档 | 修复前复现 / 现状 | 修复后 / 当前验证结果 | 尚未完成的验证事项 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **RISK-01** | 移动端低端 GPU 阴影/毛玻璃开销及单 JS 包体（`1,046.47 kB`）首屏解析压力 | —（保留跟踪） | `dist/assets/index-Bsg9ZPHL.js`、`src/scene3d/DormScene3DEngine.ts`、`src/styles/global.css` | `ART_ASSET_AUDIT.md`（第六节） | 构建产物单 JS 包 `1,046.47 kB`（gzip `283.14 kB`），`1024²` 阴影 + 多层 `backdrop-filter` | 本轮保持 `DPR <= 2` 与 `0 rAF/s` 离页暂停，不改包拆分结构 | `BV-09`：中低端 Android / iOS 真机 FPS、发热与首屏实测 |
| **RISK-02** | 多指与鼠标/触控混合并发输入竞态，或失焦后残留 hover 高亮 | `cedfb25` | `src/scene3d/input/scene3DInputController.ts`、`src/components/ApartmentIsoSvg.tsx` | `ADV-T04`、`M64-01` | 次指针并发与混合交接未分类，`blur` 后状态与 hover 未清理 | `ADV-T04` 验证 4 类多指针并发、鼠标→触控平滑交接及中断清 hover | `BV-04`：真实混合触控设备 / PC 浏览器实测 |
| **RISK-03** | `mergeColoredGeometries` 或 3D Builder 构造中途抛错时，已创建但未挂载的 Geometry / Material / Texture / Light / InstancedMesh 发生泄漏或重复释放 | `cedfb25` | `src/scene3d/builders/geometryUtils.ts`、`apartmentBuilder.ts`、`devicesBuilder.ts`、`entitiesBuilder.ts`、`DormScene3DEngine.ts` | `ADV-R03`、`M62-03`、`M63-03` | `batch1_check.ts` 失败：循环中途抛错导致 `g2.dispose() === 0`（泄漏） | `ADV-R03` 与 `batch1_check.ts` 通过：4 处中途抛错场景下 100% 几何体/材质/纹理/光源/InstancedMesh 均严格释放恰好 `1` 次 | 无（纯 Three.js 资源所有权与异常回滚逻辑，自动化已全覆盖） |
| **RISK-04** | `TICK_SIMULATION` 传入负数（如 `-30`）、`0` 或 `NaN`，以及 `CAR_UPDATE_CABIN_AC` 传入 `NaN`/越界温度会污染状态 | `1563537` | `src/core/store.tsx` | `ADV-T10`、`ST-05`、`ST-05B` | `batch3_check.ts` 失败：`-30` 使 `simMinutes` 倒退至 `540`；`NaN` 使 `simMinutes=NaN`、`cabinTargetTemp=NaN` | `ADV-T10` 与 `batch3_check.ts` 通过：`-30`/`-1`/`0`/`NaN`/`±Infinity` 全部拒收返回原引用；`targetTemp` 非有限值忽略、有限值钳制至 `[16, 30]` | 无（纯 Reducer 边界逻辑，自动化已全覆盖） |
| **RISK-05** | 真实浏览器切后台/标签页节流下 Keep-alive 与 WebGL 上下文挂起恢复边界 | —（保留跟踪） | `src/scene3d/DormScene3DEngine.ts`、`src/core/renderModeContext.tsx` | 基线 `M62-06`、`M62-07` | 自动化 fake-timer 与 visibility 测试通过，缺真实浏览器长时切后台验证 | 基线 `M62-06`、`M62-07` 保持通过 | `BV-10`：真实浏览器 Keep-alive 后台停转与 `WEBGL_lose_context` 实测 |
| **RISK-06** | React StrictMode 双调用与高频 2D↔3D 切换下的真实浏览器上下文/事件压力 | —（保留跟踪） | `src/components/Apartment3DViewport.tsx`、`src/core/renderModeContext.tsx` | 基线 `ST-11`、`S6-03`、`M62-07` | 自动化单测通过，缺 `npm run dev` 真实连续切换验证 | 基线 `ST-11`、`S6-03`、`M62-07` 保持通过 | `BV-10`：开发模式下连续 10 次快速 2D↔3D 切换实测 |

---

## 四、全量验证命令与生产产物核查

| 验证项 | 执行命令 | 退出码 | 结果详情 |
| :--- | :--- | :--- | :--- |
| TypeScript 检查 | `npm run typecheck` | `0` | `src/` 与 `tests/` 0 报错 |
| 核心回归测试 | `npm run test:core` | `0` | **88 / 88 通过**（原有 76 项基线 + 12 项新增 `ADV-T01`–`ADV-T11`、`ADV-R03`） |
| 生产构建 | `npm run build` | `0` | `tsc -b && vite build` 5.00s 完成 |
| Batch 1 复现脚本 | `batch1_check.ts`（修复后） | `0` | 4/4 通过（修复前 4/4 失败，`EXIT_CODE=1`） |
| Batch 2 复现脚本 | `batch2_check.ts`（修复后） | `0` | 6/6 通过（修复前 6/6 失败，`EXIT_CODE=1`） |
| Batch 3 复现脚本 | `batch3_check.ts`（修复后） | `0` | 4/4 通过（修复前 4/4 失败，`EXIT_CODE=1`） |

### 生产构建产物 `dist/` 核查
- `dist/index.html`（`684 B`）：相对路径引用 `./favicon.svg`、`./assets/index-Bsg9ZPHL.js`、`./assets/index-BAXPXB-f.css`
- `dist/favicon.svg`（`853 B`）：与 `public/favicon.svg` 完全一致
- `dist/assets/index-BAXPXB-f.css`（`37.74 kB`，gzip `7.82 kB`）
- `dist/assets/index-Bsg9ZPHL.js`（`1,046.47 kB`，gzip `283.14 kB`）
- `.map` 文件数：`0`；外部 CDN / 图片 / 字体 / 远程 API URL 数：`0`（包内 `http://` / `https://` 仅 W3C XML/SVG 标准命名空间及 React 生产错误码文档链接 `https://react.dev/errors/`）
- 原有能力基线全部无回归：GPU 单所有权释放（`M62-03`、`M63-03`、`ADV-R03`）、WebGL 上下文丢失恢复与初始化失败清理（`S6-03`、`M62-06`、`M62-07`）、`AUD-007` 人车可见性契约（`S6-05`、`M63-02`、`ADV-T02`）、`AUD-011` 1Hz 引用稳定（`PF-01`–`PF-03`、`ADV-T06`）。

---

## 五、配套专项审查与交接指引

1. **美术与视觉资产专项审查**：详见独立文档 `ART_ASSET_AUDIT.md`（覆盖全仓库 9 类资产逐文件盘点、来源与授权、引用路径、加载失败降级、2D/3D 差异 `ART-01`–`ART-03` 及移动端体积与性能评估；本轮未修改生产代码或美术资产）。
2. **真实浏览器 / 设备待验证清单**：详见独立文档 `BROWSER_VERIFICATION_CHECKLIST.md`（`BV-01` – `BV-10`，明确环境要求、操作步骤、预期结果、失败记录口径与当前验证条件）。
3. **下一步交接**：上述交付文档与完整 Git 历史提交移交独立评审（龙娘）复核；在此之前，Stage 6 保持**待独立审查**状态，不自行宣布最终验收通过。
