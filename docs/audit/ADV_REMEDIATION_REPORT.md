# Stage 6 · Adversarial Remediation 最终整改与审查意见处理报告（v2.0）

> **项目目录**：`d:\文档\参赛用\dormos`  
> **基准提交（审计前）**：`26920105356ebe47e11d58c147efbcfd2b3d03df`  
> **对抗式审计基线提交**：`198c9b6eaa6bc387270520c14731a49df108a3b`  
> **第一轮整改提交链**：
> - `d3fd317`：`docs(audit): add revised Stage 6 adversarial remediation plan (v2.0)`
> - `cedfb25`：`fix(scene3d): Batch 1 remediate ADV-01, ADV-02, ADV-04, RISK-02, and RISK-03`
> - `8e1ae68`：`fix(core): Batch 2 remediate ADV-03, ADV-05, ADV-06, ADV-07, ADV-08, and ADV-09`
> - `1563537`：`fix(core): Batch 3 remediate ADV-10, ADV-11, and RISK-04`
> - `43e9f1a` / `2fea6e8`：初版交付报告与配套审计文档
> **本轮审查意见整改提交链**：
> - `90c95a4`：**Batch A** — `QA-01`（Engine 级多 Rig 部分初始化失败回滚测试与最小注入接口）、`QA-02`（2D `ApartmentIsoSvg` 输入中断生命周期测试与行为等价控制器抽离）、`QA-03`（Bottom Sheet 拖拽/capture/blur/恢复完整行为测试与控制器抽离）、`QA-04`（修复 `planValidatedWaypointsFromPosition` `dist<=0.04` 绕过起点/终点碰撞检查缺陷 + 回归测试）
> - `1a850d2`：**Batch B** — `QA-05`（`ADV-T03` 真实 pan、`ADV-T05` 2D `renderedCam` 收敛、`ADV-T07` 3D twist/two-finger-pan 与 2D 3→2）、`QA-06`（`ADV-T06` 覆盖 `ac_living`+`ac_bedroom` 全 5 模式）、`QA-07`（`ADV-T11` 插座 `Box3` Y 轴与体积包覆）、`DOC-03` 测试描述校准
> - `19a0173`：**Batch C** — `DOC-01`（统一 `RISK-01`–`RISK-08` 编号映射与漂移纠偏）、`DOC-02`（构建运行分次记录对齐）、`DOC-03`（测试总数与口径对齐）、`ART-AUDIT`（四层结构升级）
> - `464856b`：**Batch D** — PC Chrome 158 实机验证、WebGL 上下文丢失/恢复/初始化失败降级实测、StrictMode 压测与桌面多视角渲染截图归档（同时实机复现 `RISK-01` 重叠）
> - `8753448`：**`RISK-01` 专项修复** — `scene3d.css` 窄屏 PAD（`761–1120px`）与紧凑桌面（`1121–1320px`）降级横幅无重叠布局修复、`QA-T05` 回归测试及 `761/820/900/1024/1440/390` 实测证据
> - **本轮收尾提交** — 补齐 `1120/1121/1320/1321 × 900` 边界实测截图并正式关闭 `RISK-01`，同步四份交付文档状态消除陈旧待办表述
> **配套交付文档**：
> - `ADV_REMEDIATION_PLAN.md`（整改计划与统一风险定义）
> - `ART_ASSET_AUDIT.md`（四层美术资产专项审计报告 v2.0）
> - `BROWSER_VERIFICATION_CHECKLIST.md`（浏览器/设备验收清单 v2.0）
>
> **验收诚实声明**：本报告严格区分自动化验证、PC 桌面浏览器实测、DevTools 视口模拟与物理手机/PAD 真机验证；任何未在真实环境或目标物理设备完成的验证项均如实标为 `PENDING`，**不自行宣布 Stage 6 最终交付通过**。

---

## 一、DOC-01：统一风险编号映射表（`RISK-01` – `RISK-08`）

回溯原始对抗式审计记录（提交 `198c9b6` 独立审查记录）与 `ADV_REMEDIATION_PLAN.md`（提交 `d3fd317`），锁定全部原始编号，并将初版报告（`2fea6e8`）中混入的两项新增浏览器观测项独立拆分为 `RISK-07` / `RISK-08`（不覆盖原描述、不合并不同风险）：

| 统一编号 | 真实原始来源与定义（不可覆盖） | 初版报告（`2fea6e8`）误编记录 | 处置状态 | 对应测试 / 清单项 |
| :--- | :--- | :--- | :--- | :--- |
| **`RISK-01`** | 窄屏 PAD（`761px–1024px`）自动降级横幅 `.scene3d-fallback-pill` 可能与左侧品牌栏或右侧控制面板重叠（`scene3d.css:70-99`） | 曾被误覆写为移动端 GPU/单包体（实为 `RISK-06`），导致本项漏检 | **已正式关闭（`8753448` + 4 边界补验）**：`761–1120px` 停靠品牌栏下方（`top: 70px; left: 178px; transform: none; max-width: calc(100% - 508px)`，文本换行、按钮 `flex-shrink: 0`）；`1121–1320px` 同步防护（`top: 72px; left: 222px; max-width: calc(100% - 582px)`）；宽屏 `>=1321px` 与手机 `<=760px` 保持原位 | `QA-T05` + `BV-11`（Chrome 全 10 视口 `390/761/820/900/1024/1120/1121/1320/1321/1440` 全部 **`PASS`**，物理 PAD 仍留 `PENDING_DEVICE_VERIFICATION`） |
| **`RISK-02`** | 混合多指针并发 `pointerdown` 覆写 `activeDragMode` / 泄漏 `manualInteracting`（`scene3DInputController.ts`） | 一致 | **已关闭（Batch 1 `cedfb25`）** | `ADV-T04`、`M64-01`、`BV-04`（PC `PASS` / 真机 `PENDING_DEVICE_VERIFICATION`） |
| **`RISK-03`** | `DormScene3DEngine.init()` 中段及 Builder 构造中途抛错时的部分 GPU 资源残留 | 一致 | **已关闭（Batch 1 `cedfb25` + Batch A `90c95a4`）** | `ADV-R03`（Builder）、`QA-T01`（Engine 多 Rig 回滚）、`M62-03`、`M63-03` |
| **`RISK-04`** | `TICK_SIMULATION` / `CAR_UPDATE_CABIN_AC` 极端/非法数值输入（负数、`0`、`NaN`、越界温度）防护 | 一致 | **已关闭（Batch 3 `1563537`）** | `ADV-T10`、`ST-05`、`ST-05B` |
| **`RISK-05`** | `TripDemoCoordinator` 切后台未暂停 & `resetState` 未清空 `DormEventBus` 历史 | 曾被误覆写为 Keep-alive/后台挂起（现已迁至 `RISK-07`） | **未关闭（`OPEN — Product Decision`）**：待产品策略确认，不擅自改变既定事件总线历史语义 | 保留跟踪 |
| **`RISK-06`** | 移动端中低端 GPU 渲染开销（`1024×1024 PCFShadowMap` + 4 盏实时 `PointLight` + 2 盏 `DirectionalLight` + `MeshPhysicalMaterial` + `backdrop-filter` + `DPR<=2` + 单 JS 包体 `1,048.76 kB`） | 曾被误覆写为 StrictMode/2D↔3D 切换（现已迁至 `RISK-08`），其原内容被误贴到 `RISK-01` | **未关闭（`PENDING_DEVICE_VERIFICATION`）**：待物理中低端手机真机实测帧率与发热，**不因 PC 浏览器通过而关闭** | `BV-09`、`ART-06`（`PENDING_DEVICE_VERIFICATION`） |
| **`RISK-07`** | （新增独立跟踪项）真实浏览器 Keep-alive 切页、后台节流与 `WEBGL_lose_context` 挂起恢复边界 | 初版误占 `RISK-05` | **PC 桌面已验证关闭（`BV-10 PASS`）**；移动端真机挂起恢复保持 `PENDING_DEVICE_VERIFICATION` | `M62-06`、`M62-07`、`BV-10` |
| **`RISK-08`** | （新增独立跟踪项）React StrictMode 双调用与高频 2D↔3D 切换浏览器上下文压力 | 初版误占 `RISK-06` | **PC 桌面已验证关闭（`BV-10 PASS`）**；移动端真机切换保持 `PENDING_DEVICE_VERIFICATION` | `ST-11`、`S6-03`、`M62-07`、`BV-10` |

---

## 二、DOC-02 与 DOC-03：构建记录与测试数量口径对齐

### 2.1 历次构建运行真实记录（消除 `5.00s` vs `4.51s` 歧义）

每次 `npm run build`（`tsc -b && vite build`）均对应不同提交时刻的独立运行，现全部如实分列：

| 构建批次 | 对应提交 | 执行时间（UTC+8） | 退出码 | Vite 构建耗时 | 主要产物大小 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 第一轮 Batch 3 后构建 | `1563537` | `2026-11-29 13:36` | `0` | `5.00s` | `index-Bsg9ZPHL.js 1,046.47 kB` / `index-BAXPXB-f.css 37.74 kB` |
| 第一轮送审包全量复核构建 | `2fea6e8` | `2026-11-29 13:57` | `0` | `4.51s` | `index-Bsg9ZPHL.js 1,046.47 kB` / `index-BAXPXB-f.css 37.74 kB` |
| 本轮 Batch A 后构建 | `90c95a4` | `2026-11-29 14:51` | `0` | `3.66s` | `index-DEPib7nq.js 1,048.76 kB` / `index-BAXPXB-f.css 37.74 kB` |
| 本轮 Batch B 后构建 | `1a850d2` | `2026-11-29 14:54` | `0` | `3.74s` | `index-DEPib7nq.js 1,048.76 kB` / `index-BAXPXB-f.css 37.74 kB` |
| 本轮 Batch D 终验构建 | `464856b` | `2026-11-29 15:18` | `0` | `3.81s` | `index-DEPib7nq.js 1,048.76 kB` / `index-BAXPXB-f.css 37.74 kB` |
| `RISK-01` 专项修复提交构建 | `8753448` | `2026-11-29 17:58` | `0` | `3.50s` | `index-Bhi7mXxD.js 1,048.76 kB` / `index-DSqLWXto.css 38.27 kB` |

> 注：Batch A 生产构建产物增加 `+2.29 kB`（gzip `+0.84 kB`）来自 `ApartmentIsoSvg.tsx`、`FloatingSmartControlPanel.tsx` 行为等价控制器抽离与 `entitiesBuilder.ts` `QA-04` 边界修复；`dist/` 仍保持 `base: './'`、0 `.map` 文件、0 外部 CDN/API 请求。

### 2.2 核心回归测试数量与分层口径（`DOC-03`）

- **原有基线回归测试**：**`76 / 76`** 通过（`ST-*`、`HE-*`、`AU-*`、`CM-*`、`PF-*`、`S6-*`、`M62-*`、`M63-*`、`M64-*`）
- **第一轮 Stage 6 对抗式新增测试**：**`12 / 12`** 通过（`ADV-T01` – `ADV-T11`、`ADV-R03`）→ 第一轮小计 **`88 / 88`**
- **本轮审查意见补强新增测试（Batch A + RISK-01）**：**`5 / 5`** 通过（`QA-T01` – `QA-T04` + `QA-T05`）
- **本轮审查意见测试补强与描述对齐（Batch B）**：对既有 `ADV-R03`、`ADV-T03`、`ADV-T05`、`ADV-T06`、`ADV-T07`、`ADV-T11` 补齐缺失断言并逐项校准名称与注释，确保 0 夸大
- **当前累计总计（`npm run test:core`）**：**`93 / 93` 通过（失败 `0`，退出码 `0`）**

---

## 三、本轮审查意见整改详情（`QA-01` – `QA-07`）

| 项目 | 复现/缺口说明 | 源码依据与改动 | 新增/补强测试与断言结果 | 提交 |
| :--- | :--- | :--- | :--- | :--- |
| **`QA-01`** | `ADV-R03` 仅测 3 个 Builder 抛错，未直接证明 Engine 前一 Rig 成功、后一 Rig 抛错的跨 Rig 回滚与 `activeWebGLContexts` 恢复 | `DormScene3DEngine.ts` 增加最小可选 `initOverrides` 钩子（生产代码未传、默认行为 0 变更）；保留 `ADV-R03` 聚焦 Builder/merge 并修正其标题范围 | **`QA-T01` PASS**：覆盖 Case 1（`apartmentRig` 成功 → `devicesRig` 抛错）与 Case 2（`apartmentRig`+`devicesRig` 成功 → `entitiesRig` 抛错），断言全部已建 Geometry/Material/Texture/Light/InstancedMesh 严格释放 `1` 次、`renderer.dispose()` `1` 次、canvas 移除、`getActiveWebGLContextCount()` 精确复原、二次 `dispose()` 幂等 | `90c95a4` |
| **`QA-02`** | `ADV-T04` 仅测 3D `Scene3DInputController`，缺少 `ApartmentIsoSvg.tsx` 真实事件绑定与清理验证 | 核实 `ApartmentIsoSvg.tsx` 已对称注册/移除 `touchcancel`/`blur`/`visibilitychange`；将输入效果块原样抽离为 `attachIsoSvgInputListeners`（行为等价）供组件与测试共用 | **`QA-T02` PASS**：断言 `touchcancel`/`blur`/`visibilitychange` 真实注册，pinch/pan 中途触发 `touchcancel` / `visibilitychange(hidden)` / `blur` 清理全部会话，中断后 pinch & pan 正常恢复，`detach()` 卸载后三类事件目标监听器均归 `0` | `90c95a4` |
| **`QA-03`** | `ADV-T09` 仅测谓词函数与 CSS，缺少 pointer capture 完整行为链验证 | 将 `FloatingSmartControlPanel.tsx` 拖拽逻辑原样抽离为 `createBottomSheetDragController`（行为等价）供组件与测试共用 | **`QA-T03` PASS**：完整验证 `pointerdown` → `setPointerCapture` → `pointermove` → `window.blur`（及 `!isHomeActive`、`resize > 760px`）→ `releasePointerCapture` → `onDragChange(null)` → 孤立 move 忽略 → 恢复焦点后重新拖拽并 `onDragCommit` → 卸载清理 0 残留监听 | `90c95a4` |
| **`QA-04`** | **真实生产 Bug**：`entitiesBuilder.ts:367` `dist <= 0.04` 快速返回位于起点嵌入障碍检查之前，导致起点嵌入墙体/沙发/停泊车辆内且距目标 `<= 0.04` 时误报 `blocked: false` | 将 `baseObstacles`、座椅/床豁免规则以及起点（`strictStartObstacles`）和终点（`strictEndObstacles`）合法性校验整体前移至 `dist <= 0.04` 快速返回之前；**不放宽碰撞检查、不瞬移、本轮不扩展车库图节点** | **`QA-T04` PASS**：验证嵌墙/嵌沙发/嵌停泊车/目标嵌墙/站立于床上在 `dist<=0.04` 下严格返回 `{ waypoints: [], blocked: true }`；全部 5 房间锚点与床/椅位点原地或微移正常通过；5×5 核心通路在 `carAtHome=true/false` 下 100% 可达且逐段严格通过 `isSegmentClearOfObstacles` | `90c95a4` |
| **`QA-05`** | `ADV-T03` 缺真实 pan；`ADV-T05` 缺 2D `renderedCam` 收敛；`ADV-T07` 缺 3D twist/two-finger-pan 与 2D 3→2 | 导出 `resolveIsoSvgCameraSync`（与组件共用）并补强 3 项测试 | **`ADV-T03`/`ADV-T05`/`ADV-T07` PASS**：覆盖 `applyManualPanToSession` + `profile_clamp` 保留微旋转；覆盖 2D `renderedCam` 跨断点钳制、全局重置、空闲漂移与动画 `t=1` 收敛；覆盖 3D 3→2 后真实 `pinch`/`twist`/`two_finger_pan` 及 2D SVG 3→2 无跳焦 | `1a850d2` |
| **`QA-06`** | `ADV-T06` 注释写全模式但断言缺 `heat`/`fan`/`off` 与 `ac_bedroom` | 不改已通过的生产代码，补齐全部断言 | **`ADV-T06` PASS**：覆盖 `ac_living` + `ac_bedroom` 的 `eco` 跨温区联动（`cooling <-> heating`），以及 `cool`（`cooling`）、`heat`（`heating`）、`fan`（`idle`）、`off`（`idle`）在天气切换下状态稳定且保持 `devices` 引用不变（`AUD-011`） | `1a850d2` |
| **`QA-07`** | `ADV-T11` 仅验证插座 hitbox X/Z 对齐，未验 Y 轴与碰撞体积 | 在 `ADV-T11` 补充 `THREE.Box3` 真实三维校验 | **`ADV-T11` PASS**：断言 `plugHitbox` Y 中心对齐（`1.08` vs `1.065`）、三维尺寸 `>= 1.0`（实测 `1.3×1.3×1.3`）、`plugHitboxBox.containsBox(plugBodyBox) === true`、且纵向覆盖桌面 `Y=0.975` 至插座顶面 | `1a850d2` |

---

## 四、已知缺陷（`ADV-01` – `ADV-11`）验证状态总表

| 问题编号 | 严重程度 | 修复提交 | 对应自动化回归测试 | 自动化状态 | 真实浏览器 / 设备验证状态 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ADV-01** | High | `cedfb25`、`90c95a4` | `ADV-T01`、`QA-T04`、`M63-01` | `VERIFIED (Automated)` | `BV-01`：PC **`PASS`** / Mobile `PENDING_DEVICE_VERIFICATION` |
| **ADV-02** | High | `cedfb25` | `ADV-T02`、`M63-02`、`S6-05` | `VERIFIED (Automated)` | `BV-02`：PC **`PASS`** |
| **ADV-03** | High | `8e1ae68` | `ADV-T03`、`S6-02` | `VERIFIED (Automated)` | `BV-03`：PC **`PASS`** / PAD `PENDING_DEVICE_VERIFICATION` |
| **ADV-04** | High | `cedfb25`、`90c95a4` | `ADV-T04`、`QA-T02`、`M62-05`、`M64-01` | `VERIFIED (Automated)` | `BV-04`：PC **`PASS`** / Mobile-PAD `PENDING_DEVICE_VERIFICATION` |
| **ADV-05** | Medium | `8e1ae68` | `ADV-T05`、`CM-01`–`CM-09` | `VERIFIED (Automated)` | `BV-05`：PC **`PASS`** / Mobile 2D 捏合 `PENDING_DEVICE_VERIFICATION` |
| **ADV-06** | Medium | `8e1ae68` | `ADV-T06`、`PF-01`–`PF-03` | `VERIFIED (Automated)` | `NOT_REQUIRED (Pure State Logic)` |
| **ADV-07** | Medium | `8e1ae68` | `ADV-T07`、`M64-01` | `VERIFIED (Automated)` | `BV-06`：`PENDING_DEVICE_VERIFICATION`（需物理多指电容屏） |
| **ADV-08** | Medium | `8e1ae68` | `ADV-T08`、`HE-02` | `VERIFIED (Automated)` | `NOT_REQUIRED (Pure State Logic)` |
| **ADV-09** | Medium | `8e1ae68`、`90c95a4` | `ADV-T09`、`QA-T03` | `VERIFIED (Automated)` | `BV-07`：DevTools **`PASS`** / 物理手机 `PENDING_DEVICE_VERIFICATION` |
| **ADV-10** | Low | `1563537` | `ADV-T10`、`HE-02`、`ST-05` | `VERIFIED (Automated)` | `NOT_REQUIRED (Pure Storage/Reducer)` |
| **ADV-11** | Low | `1563537` | `ADV-T11`、`M62-04` | `VERIFIED (Automated)` | `BV-08`：PC **`PASS`** |

---

## 五、尚未解决的问题、风险与后续改进清单

1. **物理移动设备 / PAD 真机待验证项（无物理设备接入，严格保留 `PENDING_DEVICE_VERIFICATION`）**：
   - `BV-06`（物理 PAD/手机三指→两指电容屏手势）
   - `BV-09` / `RISK-06` / `ART-06`（物理中低端手机 GPU：4 `PointLight` + `1024` 阴影 + `backdrop-filter` + 连续交互 FPS 与发热 + 切页资源释放）
   - `BV-04` / `BV-07` / `BV-11` 中的物理移动设备手势、真机横竖屏旋转与安全区排版检查
2. **保留风险与实测状态**：
   - **`RISK-01`（已正式关闭；物理 PAD 仍留真机手感复核）**：通过 `scene3d.css` 窄屏 PAD（`761–1120px`）与紧凑桌面（`1121–1320px`）定位调整解决重叠；Chrome 全 10 视口（`390/761/820/900/1024/1120/1121/1320/1321/1440`）实测 0 重叠、正常 3D 与 2D 降级一致、“恢复 3D” `elementFromPoint` 命中且在 `820×900` / `1321×900` 均实测点击恢复 3D 成功（对比图 `risk01_narrow_pad_820x900_overlap.png` vs `risk01_fixed_*.png`）。
   - `RISK-05`：`TripDemoCoordinator` 切后台未暂停 & `resetState` 未清空 `DormEventBus` 历史（保留待产品决策）
   - `RISK-06` / `RISK-07` / `RISK-08`：其中 `RISK-07`（Keep-alive & `WEBGL_lose_context` & 初始化失败降级）与 `RISK-08`（StrictMode 10 次 2D↔3D 切换）在 PC 浏览器已实测通过（`BV-10 PASS`）；`RISK-06`（物理低端手机 GPU 帧率与发热）严格保持 `PENDING_DEVICE_VERIFICATION`，不因 PC 浏览器通过而关闭
3. **单独登记的后续改进事项（不混入本轮整改）**：
   - **车库东南侧任意非锚点空地绕行停泊车辆**：按评审决定，本轮已确认 5 房间全部核心业务锚点（25 对）与床/椅位点 100% 可达，不扩大固定路径节点图；若后续交互允许人物停驻于停泊车辆东/南侧任意空地（如 `(10.6, 11.2)`、`(8.1, 12.4)`），可单独评估新增合规绕车外围通道节点。
   - **`ART-01` / `ART-02` / `ART-03`**：2D 降级模式与 3D 在昼夜雨天、电视 3 频道渐变、插座锚点上的视觉表现差异。
   - **`ART-06` 包体优化**：后续可对 `Apartment3DViewport` 采用动态 `import()` 拆分 Three.js chunk。
