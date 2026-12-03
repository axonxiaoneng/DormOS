# DormOS · 真实浏览器 / 设备验收清单（Browser & Device Verification Checklist v2.0）

> **对应代码基线**：Day 4 全量回归与交互 Bug 修复（基于 M6-A3 P0 `e256fb8`：完成 Bug 1 拖拽灯光/地板 Z-fighting 频闪修复与 Bug 2 自由视角 360° 环绕 + 跟随模式默认视角恢复修复，全量 17 GLB / 20 实例保持 `drawCalls=80–84 < 90`、`140 FPS`；既有 Batch A–D、M6-A1/A2/A3 P0 与 `RISK-01` 基线保持有效）  
> **风险编号口径**：严格采用 `DOC-01` 统一风险编号表（`RISK-01`–`RISK-08`），绝不覆盖原始审计定义。  
> **三类验证环境严格区分（绝不混为一谈）**：
> 1. **`PC 桌面浏览器实测`**：在本机真实 Chrome 158（WebGL2）运行 `npm run preview` / `npm run dev` 的实机验证；
> 2. **`DevTools 视口模拟验证`**：在 PC 浏览器中调整视口宽度至 `761–1321px` 或 `390×844` 检查响应式布局与断点逻辑，**仅作布局/断点辅助验证，不能替代物理真机**；
> 3. **`物理手机 / PAD 真机验证`**：需真实 Android / iOS 手机与物理平板接入（`npm run preview:lan`）。本环境无物理移动硬件，相关项目统一标记为 **`PENDING_DEVICE_VERIFICATION`**，绝不用桌面机性能或模拟替代。

---

## 一、验证条件总览

| 环境类别 | 当前执行与条件状态 | 可验证范围与边界 |
| :--- | :--- | :--- |
| **PC 桌面浏览器（Chrome 158，WebGL2）** | **已完成实测（0 console/page errors）** | WebGL 渲染、3D 寻路/车辆动画、鼠标微旋转与滚轮缩放、失焦恢复、2D/3D 切换与重置同步、`WEBGL_lose_context` 丢失/恢复/降级、WebGL 初始化失败降级、StrictMode 切换、桌面端美术渲染多视角截图 |
| **DevTools 响应式 / 视口模拟** | **已完成多视口实测（仅作布局与断点验证）** | 窄屏 PAD 与紧凑桌面 `761/820/900/1024/1120/1121/1320/1321/1440` 布局与降级横幅检查（`RISK-01` 已关闭）、`390×844` ↔ `1024×768` Bottom Sheet 断点清理验证；**不可代替真机手势与移动 GPU 帧率** |
| **物理 PAD（iPadOS Safari / Android 平板）** | **无物理设备接入 → `PENDING_DEVICE_VERIFICATION`** | 真实电容屏三指→两指重锚定（`BV-06`）、双指扭转微旋转、系统手势 `touchcancel` |
| **物理中低端手机（Android Chrome / iOS Safari）** | **无物理设备接入 → `PENDING_DEVICE_VERIFICATION`** | 真实移动端 GPU 负载（4 盏 `PointLight` + `1024` 阴影 + `backdrop-filter` + 连续交互 FPS 与发热 + 切页资源释放，`BV-09`/`RISK-06`）、真实横竖屏旋转与安全区排版 |

---

## 二、逐项验收清单（`BV-01` – `BV-14`）

### BV-01 · 3D 人物门洞寻路防穿模与高频悬停/设备变更隔离
- **关联项**：`ADV-01`（High）、`QA-04`
- **当前状态**：PC 实测 **`PASS`**；Mobile 真机 **`PENDING_DEVICE_VERIFICATION`**
- **操作步骤**：Home 页 3D 视图派人物去卧室 → 行走中高频鼠标滑过房间/设备并开关客厅灯 → 半途改派书房/车位。
- **预期结果**：严格沿门洞平滑行走，不穿墙/沙发/茶几、不瞬移；改目标位置连续衔接。

### BV-02 · DormEV 驶离完整动画与中途状态变更连续性
- **关联项**：`ADV-02`（High）
- **当前状态**：PC 实测 **`PASS`**（移动端 `NOT_REQUIRED`）
- **操作步骤**：触发驾车外出 → 驶离 0.5s 内高频 hover / 切室内灯 → 隐藏后点击空车位 → 触发返程入库。
- **预期结果**：连续驶离后隐藏（不首帧瞬隐），隐藏后点击空车位只选中车库（`AUD-007`），返程入库平滑对接。

### BV-03 · FollowHuman 模式下缩放保留微旋转视角
- **关联项**：`ADV-03`（High）、`QA-05`
- **当前状态**：PC 实测 **`PASS`**；PAD 真机 **`PENDING_DEVICE_VERIFICATION`**
- **操作步骤**：`FollowHuman` 模式下右键微旋转约 15°–20° → 滚轮 / HUD 滑块 / `+`/`−` 缩放 → 点击“总览”或双击空白处。
- **预期结果**：缩放期间保持微旋转角不回中；点击“总览”平滑回中。

### BV-04 · 拖拽 / 触控中途失焦、切标签与系统打断恢复
- **关联项**：`ADV-04`（High）、`RISK-02`、`QA-02`
- **当前状态**：PC 实测 **`PASS`**；Mobile/PAD 真机 `touchcancel` **`PENDING_DEVICE_VERIFICATION`**
- **操作步骤**：3D 与 2D 模式各测一次：放大后按住左键拖拽 / 右键旋转中途触发 `blur` 或切标签 → 返回后单击设备、拖动、滚轮缩放与人物跟随。
- **预期结果**：光标恢复正常，无锁死，所有交互与 `FollowHuman` 立即可用。

### BV-05 · 2D SVG 降级模式跨页缩放钳制与全局重置视图同步
- **关联项**：`ADV-05`（Medium）、`QA-05`
- **当前状态**：PC 实测 **`PASS`**（缩放/跨页/重置）；DevTools 移动模拟 **`PARTIAL`**（移动态无双指捏合）；真机 2D 捏合 `>2.2×` **`PENDING_DEVICE_VERIFICATION`**（自动化 `ADV-T05` 已覆盖）
- **操作步骤**：切至 2D 视图 → 窄视口放大至接近 `2.40×` → 切至其他页面后拉宽至 PC 宽度 → 返回 Home 核对 `viewBox` 与 HUD → 手动拖偏后多次点击全局重置。
- **预期结果**：回 Home 后 2D `viewBox` 立即与 `<= 2.20×` 对齐；多次全局重置均立即回到初始视角。

### BV-06 · PAD / 移动端三指变两指手势平滑重锚定
- **关联项**：`ADV-07`（Medium）、`QA-05`
- **当前状态**：物理 PAD / 手机真机 **`PENDING_DEVICE_VERIFICATION`**（自动化已覆盖 `ADV-T07`，物理多指电容屏无法用桌面机替代）
- **操作步骤**：在物理 PAD / 手机 3D 与 2D 视图同时放下三指（间距不等）→ 抬起中间指 → 微动两指后执行捏合/扭转/平移。
- **预期结果**：抬起瞬间与微动无跳焦/跳旋，后续手势线性连续。

### BV-07 · Mobile Bottom Sheet 拖拽中途切页 / 跨断点 / 失焦清理
- **关联项**：`ADV-09`（Medium）、`QA-03`
- **当前状态**：DevTools 视口模拟 **`PASS`**；物理手机旋转/切后台 **`PENDING_DEVICE_VERIFICATION`**
- **操作步骤**：`<= 760px` 视口拖动抓手 `.fcp-sheet-grabber` 中途切页 / 拓宽至 `> 760px` / 失焦 → 检查 `.home-workspace` 类名与画布可点击性。
- **预期结果**：无残留 `is-sheet-dragging`，画布立即可交互，恢复焦点后可重新正常拖动。

### BV-08 · 书房智能插座 3D 视觉贴合与镜头过渡帧零反向过冲
- **关联项**：`ADV-11`（Low）、`QA-07`
- **当前状态**：PC 实测 **`PASS`**（移动端 `NOT_REQUIRED`）
- **操作步骤**：3D 聚焦书房并放大微旋转，多角度观察 `plug_study` 贴合度与点击拾取联动显示器；连续切换总览/房间/跟随观察过渡首帧。
- **预期结果**：插座稳贴玻璃桌面不悬空、点击命中准确、镜头过渡平滑无反向抖动。

### BV-09 · 移动端中低端 GPU 帧率、4 PointLights / 1024 阴影 / backdrop-filter 与资源释放
- **关联项**：**`RISK-06`**（原报告误标 `RISK-01`，现已按 `DOC-01` 纠偏）、`ART-06`
- **当前状态**：物理中低端手机真机 **`PENDING_DEVICE_VERIFICATION`**（**严禁用桌面开发机性能代替**）
- **重点核查项**：
  1. 4 盏实时 `PointLight` + `1024×1024 PCFShadowMap` + `backdrop-filter` 叠加时的真实 FPS 与发热；
  2. 连续 60 秒雨天 + 全灯 + 人物移动 + 车辆充电 + Bottom Sheet 交互流畅度；
  3. 切换页面与返回后 GPU 内存/资源是否正常释放；
  4. `1,048.76 kB` 单包首屏解析耗时与安全区排版。

### BV-10 · 真实浏览器 WebGL Context Lost / Restored / 自动降级、初始化失败降级、Keep-alive 与 StrictMode 压测
- **关联项**：**`RISK-07`**（Keep-alive / 后台挂起，原误标 `RISK-05`）、**`RISK-08`**（StrictMode / 2D↔3D 切换，原误标 `RISK-06`）
- **当前状态**：PC 实测 **`PASS`**；物理移动端 **`PENDING_DEVICE_VERIFICATION`**
- **操作步骤**：
  1. `WEBGL_lose_context` 触发 `loseContext()` → (a) 1s 内 `restoreContext()` 恢复 3D；(b) 超时 >2s 自动降级至 2D SVG 并显示降级横幅，点击“恢复 3D”重新挂载；
  2. 模拟/验证场景初始化失败后的 2D 自动降级表现；
  3. 切至非 Home 页（Keep-alive）及后台标签页确认 3D 渲染循环停转与切回同步；
  4. `npm run dev`（StrictMode）连续快速 2D↔3D 切换 10 次核查 0 异常、0 上下文泄漏警告。

### BV-11 · 窄屏 PAD（`761–1120px`）与紧凑桌面（`1121–1320px`）降级横幅布局及美术资产 Layer 4 多视角视觉核验
- **关联项**：**`RISK-01`**（原始审计定义：窄屏 PAD 降级横幅 `.scene3d-fallback-pill` 与品牌栏/右侧控制面板防遮挡，**现已修复并正式关闭**）、`ART-AUDIT`（Layer 4 `VQ-01`–`VQ-06`）
- **当前状态**：PC 实测 **`PASS`**；DevTools 全 10 视口 **`PASS`**；物理 PAD 真机 **`PENDING_DEVICE_VERIFICATION`**
- **操作步骤**：
  1. 依次在 `761×900`、`820×900`、`900×900`、`1024×900`、`1120×900`、`1121×900`、`1320×900`、`1321×900`、`1440×900` 与 `390×844` 验证正常 3D、WebGL 上下文丢失 2D 自动降级及 WebGL 初始化失败 2D 降级布局，实测关键元素 BBox、重叠为 `0`、`elementFromPoint` 命中“恢复 3D”及真实点击恢复 3D；
  2. 在桌面端 `1440×900` 采集 3D 总览、微旋转特写、书房插座特写、雨天+夜间全灯+电视切换状态、2D SVG 降级视图及车辆页渲染截图，逐项完成 `ART_ASSET_AUDIT.md` 第四层视觉质量检查。

### BV-12 · M6-A1b 批量资产升级、双空调独立模式、按需代码分割与 0 外链实测
- **关联项**：`M6A1B-01`–`M6A1B-03`、`VQ-08`、`ART-06`
- **当前状态**：PC 实测 **`PASS`**；物理手机 / PAD 真机 **`PENDING_DEVICE_VERIFICATION`**
- **操作步骤**：
  1. 桌面 `1440×900` 打开 `http://127.0.0.1:4173/` 等待 GLB 加载完毕，核对 `canvas.dataset` 中 12 个实例全部 `glb_loaded`、`totalFetches=9`、帧率与 `drawCalls/triangles/jsHeapMB`；
  2. 令 `ac_living` 保持 `制热`（`#f59e0b`），切换至 `卧室` 面板开启 `ac_bedroom`（设为 `制冷` `#0ea5e9`）与 `light_bedroom`，放大核查卧室双设备及家具贴合度；切回总览并聚焦 `书房` 放大核查玻璃书桌/显示器/人体工学椅/台灯/插座贴合度；
  3. 设置 `dormos:v1:render_pref=prefer_2d` 并无缓存刷新，核对 2D 起始加载零 `Apartment3DViewport` / `three-core` / `three-gltf-loader` / `.glb` 请求；恢复 `auto_3d` 刷新后确认 3D 全量 12 实例正常重建、DormOS 网络 100% 本地且控制台 0 错 0 警。

### BV-13 · M6-A2 剩余资产升级（电视/电视柜/鞋柜/地垫/绿植/充电桩）与 Draw Calls `< 90` 实测
- **关联项**：`M6A2-01`–`M6A2-03`、`VQ-09`、`ART-06`
- **当前状态**：PC 实测 **`PASS`**；物理手机 / PAD 真机 **`PENDING_DEVICE_VERIFICATION`**
- **操作步骤**：
  1. 桌面 `1440×900` 打开 `http://127.0.0.1:4173/` 等待全量 16 个 GLB（19 实例）加载完成，核对 `drawCalls < 90`、`triangles`、`FPS`、`jsHeapMB` 与 `totalFetches=16`；
  2. 开启客厅电视切换 `晴空`/`海洋`/`未来` 3 频道，放大核查 `tv_living_frame` 与 `tv_console_living`、客厅绿植、玄关鞋柜/地垫、露台绿植与水池边界、车库充电桩 LED 与底座贴合度；
  3. 验证 `prefer_2d` 起始页仅拉取主 `index` JS/CSS/favicon，清除偏好刷新确认 3D 19 实例正常重建，Console 0 错 0 警。

### BV-14 · M6-A3 P0 `DormEV Aero 1` 整车 GLB 接入与完整出行/充电 FSM 实测
- **关联项**：`M6A3-01`–`M6A3-02`、`VQ-10`、`AST-08`
- **当前状态**：PC 实测 **`PASS`**；物理手机 / PAD 真机 **`PENDING_DEVICE_VERIFICATION`**
- **操作步骤**：
  1. 桌面 `1440×900` 打开 `http://127.0.0.1:4173/` 等待全量 17 个 GLB（20 实例）加载完成，核对 `car.assetState === 'glb_loaded'`、`totalFetches=17`、`drawCalls < 90` 与 `FPS`；
  2. 在 `专属车位` 面板执行“解锁”与“上车”，确认大灯 DRL 亮起（`#fef08a`）、全景天幕透出车内乘员（`inCarVisible=true`）与座舱空调气流（`cabinAirflowVisible=true`）；
  3. 经 `车辆` 页触发“出发”验证驶离隐藏且不可拾取（`away_hidden` / `pickable=false`），触发“返程”→“归家”→“充电”确认平滑入库（`x=8.1`）且充电电缆与绿色能量脉冲准确接入车尾充电口，Console 0 错 0 警。

### BV-15 · Day 4 P1 Bug 1：开灯 / 关灯状态下持续拖拽 3D 视图无频闪
- **关联项**：`D4-01`、`VQ-11`
- **当前状态**：PC 实测 **`PASS`**；物理手机 / PAD 真机 **`PENDING_DEVICE_VERIFICATION`**
- **操作步骤**：
  1. 分别在全灯开启（日间 + `22:40` 夜间 `daylight=0.08`）、单灯开启（`light_living`）与全灯关闭状态下，连续在 3D 视图执行左键总览旋转与右键旋转拖拽，采帧检测室内非透明 `12×12` 区块三帧亮度正负反转震荡次数；
  2. 检查拖拽后 4 盏灯开关状态、亮度/色温调节与桌面反馈是否正常。

### BV-16 · Day 4 P1 Bug 2：自由视角 360° 环绕与进入跟随模式恢复默认视角
- **关联项**：`D4-02`、`VQ-11`
- **当前状态**：PC 实测 **`PASS`**；物理手机 / PAD 真机 **`PENDING_DEVICE_VERIFICATION`**
- **操作步骤**：
  1. 在总览或手动自由视角下持续旋转超过 180°（`179.3°`）并越过整圈至 `531.3°`，确认 360° 全向环绕流畅且背面建筑/家具/设备无穿帮；
  2. 分别从 `360°+` 及多组不同偏航/俯仰角（`120.4°/-11.5°`、`−160.4°/+15.0°`、`249.2°/+10.2°`、`−105.2°/−12.5°`、`185.3°/0.0°`）点击“跟随”，连续往返切换 5 轮，确认均精确恢复 `FollowHuman`、`1.22×`、`yawOffset=0.0°`、`pitchOffset=0.0°` 且 0 累积漂移；在 `FollowHuman` 下右键旋转可顺畅切回自由视角（`Manual`）。

---

## 三、Batch D 实机验收签核总表（2026-11-29 PC 浏览器与 DevTools 实测回填）

> **PC 实测环境信息**：
> - 操作系统：Windows 11（开发机）
> - 浏览器引擎：Chrome `158.0.0.0` / WebGL 2.0（`ANGLE (NVIDIA GeForce RTX 5060 Laptop GPU Direct3D11)`，`DPR=1`）
> - 预览地址：`http://127.0.0.1:4173/`（`vite preview` 生产构建）与 `http://127.0.0.1:5173/`（`vite dev` StrictMode）
> - **控制台错误汇总**：全部 Pass 1 / Pass 2 / Pass 3 及 Chrome DevTools 实测过程均为 **`0` console errors / `0` page errors**
> - **严正声明**：桌面 RTX 5060 GPU 与 DevTools 视口模拟**绝不代替物理中低端手机与物理 PAD 电容屏真机测试**；所有物理移动/PAD 项严格保留 `PENDING_DEVICE_VERIFICATION`。

| 编号 | 关联项 | PC 桌面实测结果 | DevTools 视口模拟结果 | 物理手机 / PAD 真机状态 | 实测记录与证据 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **BV-01** | `ADV-01`, `QA-04` | **`PASS`** | — | `PENDING_DEVICE_VERIFICATION` | 人物由客厅往卧室行走中扫过 6 点 hover + 开关客厅灯（`drawCalls 58->57->58`），半途改派书房平滑沿门洞航点行走，0 穿模 0 报错 |
| **BV-02** | `ADV-02` | **`PASS`** | — | `NOT_REQUIRED` | 上车→出发动画 `parked(8.1)->departing(-0.18)->away_hidden(-2.4, visible=false)` 期间切换客厅灯无首帧瞬隐；返程 `approaching(4.92->6.35)`→归家 `parked(8.1, locked=true, charging=true)` 衔接正常 |
| **BV-03** | `ADV-03`, `QA-05` | **`PASS`** | — | `PENDING_DEVICE_VERIFICATION` | `FollowHuman` 右键微旋转 `yaw=-28.8°, pitch=0.0°` 后，滚轮缩放至 `1.71×` 与 HUD `+` 缩放至 `1.81×` 均保持 `yaw=-28.8°`；点击“总览”平滑回中 `yaw=0.0°` |
| **BV-04** | `ADV-04`, `RISK-02`, `QA-02` | **`PASS`** | — | `PENDING_DEVICE_VERIFICATION` | 3D 拖拽中（`cursor: grabbing`）打开新标签触发真实窗口失焦 `blur`，切回后光标恢复 `grab`（未卡死），滚轮缩放 `1.29×->1.52×` 与 HUD `−` 正常 |
| **BV-05** | `ADV-05`, `QA-05` | **`PASS`（PC 缩放/跨页/重置）** | **`PARTIAL`**（移动模拟下无双指捏合触发 `>2.2×`） | `PENDING_DEVICE_VERIFICATION`（真机 2D 捏合 `>2.2×`） | PC `1440×900` 2D `svg.iso-svg` 缩放上限 `2.20×` 正常；`390×844` 离页→`1440×900` 回 Home `viewBox` 对齐；全局“重置状态”重置回 `09:30 / 1.22×`；`2.4×->2.2×` 钳制与收敛另已由 `ADV-T05` 自动化覆盖 |
| **BV-06** | `ADV-07`, `QA-05` | `NOT_APPLICABLE` | `NOT_APPLICABLE` | **`PENDING_DEVICE_VERIFICATION`** | 无物理多指电容屏（自动化已覆盖 3D+2D 3→2 指 `ADV-T07`） |
| **BV-07** | `ADV-09`, `QA-03` | `NOT_APPLICABLE` | **`PASS`** | `PENDING_DEVICE_VERIFICATION` | `390×844` 拖动 `.fcp-sheet-grabber` 进入 `is-sheet-dragging` 后，拖拽中拓宽至 `1024×768` 并触发真实标签失焦，`is-sheet-dragging` 立即清除，画布点击“卧室”正常生效 |
| **BV-08** | `ADV-11`, `QA-07` | **`PASS`** | — | `NOT_REQUIRED` | 书房 `1.98×` 微旋转特写证实 `plug_study` 紧贴书桌台面无悬空，开关联动显示器亮屏（`42W`, `#22c55e`, `monitorHasMap=true`），证据见 `docs/audit/screenshots/pc_3d_study_plug_closeup.png` |
| **BV-09** | `RISK-06`, `ART-06` | `NOT_SUBSTITUTABLE` | `NOT_SUBSTITUTABLE` | **`PENDING_DEVICE_VERIFICATION`** | 物理中低端手机 4 `PointLight` + `1024` 阴影 + `backdrop-filter` + 连续交互 FPS 与发热，**绝不用桌面 RTX 5060 替代** |
| **BV-10** | `RISK-07`, `RISK-08` | **`PASS`** | — | `PENDING_DEVICE_VERIFICATION` | 1) `WEBGL_lose_context` 500ms 内 `restoreContext()` 无缝恢复 3D；2) 多次丢失超时自动降级 2D 显示 `.scene3d-fallback-pill`，点“恢复 3D”恢复 `drawCalls=56`；3) 拦截 `getContext('webgl2'/'webgl')=null` 实测初始化失败平滑降级 2D，0 控制台错误；4) Keep-alive 切页保持活跃上下文 `1`；5) `http://127.0.0.1:5173/` StrictMode 连续 10 次 2D↔3D 切换 0 报错、0 上下文泄漏警告 |
| **BV-11** | `RISK-01`, `VQ-01`–`VQ-06` | **`PASS`（`VQ-01`–`VQ-05` + `1120/1121/1320/1321/1440` 正常 3D 与 2D 降级一致）** | **`PASS`（`RISK-01` 正式关闭：`390/761/820/900/1024/1120/1121/1320/1321/1440` 全 10 视口零重叠）** | `PENDING_DEVICE_VERIFICATION` | 修复前：`risk01_narrow_pad_820x900_overlap.png` 复现重叠；修复后（`8753448`）：全 10 个视口（含 `1120/1121/1320/1321 × 900` 边界）实测 0 重叠（nav/brand/panel/HUD），`elementFromPoint` 验证“恢复 3D”按钮 100% 可点击，`820×900` 与 `1321×900` 实测点击“恢复 3D”成功恢复 WebGL（`drawCalls=57/56`），WebGL 初始化失败 2D 降级同样 0 重叠且 0 控制台报错；证据见 `docs/audit/screenshots/risk01_fixed_*.png` |
| **BV-12** | `M6A1B-01`–`M6A1B-03`, `VQ-08`, `ART-06` | **`PASS`** | — | **`PENDING_DEVICE_VERIFICATION`** | `1440×900` Chrome 实测：9 个 GLB（`totalFetches=9`）驱动 12 个实例全员 `glb_loaded`（`104–119 FPS`、`dc=100–102`、`tri=28062–28100`、`jsHeap=13.7–27.3 MB`）；`ac_living`（制热 `#f59e0b`）与 `ac_bedroom`（制冷 `#0ea5e9`）独立并存，卧室暖光台灯与书房桌面设备贴合无穿帮；`prefer_2d` 起始页仅拉取主 `index` JS/CSS/favicon（零 3D/Three/GLB 请求），恢复 3D 后正常重建；Console 0 错 0 警，DormOS 请求 100% `127.0.0.1:4173`；证据见 `docs/audit/screenshots/m6_a1b_*.png` |
| **BV-13** | `M6A2-01`–`M6A2-03`, `VQ-09`, `ART-06` | **`PASS`** | — | **`PENDING_DEVICE_VERIFICATION`** | `1440×900` Chrome 实测：16 个 GLB（`totalFetches=16`）驱动 19 个实例全员 `glb_loaded`，经运行期/静态合并优化后实测 **`dc=79–83`**（达标 `< 90`）、`tri=38404–39852`、`148 FPS`、`jsHeap=15.5 MB`；电视 `晴空`/`海洋`/`未来` 切换零 Z-fighting、玄关鞋柜与地垫、客厅与露台绿植（零入水池）、车库充电桩外壳均贴合清晰；`prefer_2d` 起始页仅加载主包（零 3D/GLB 请求），恢复 3D 正常重建；Console 0 错 0 警，DormOS 请求 100% 本地；证据见 `docs/audit/screenshots/m6_a2_*.png` |
| **BV-14** | `M6A3-01`–`M6A3-02`, `VQ-10`, `AST-08` | **`PASS`** | — | **`PENDING_DEVICE_VERIFICATION`** | `1440×900` Chrome 实测：17 个 GLB（`totalFetches=17`）驱动 20 个实例全员 `glb_loaded`（`dc=70–83 < 90`、`tri=45808–49786`、`146 FPS`）；`dorm_ev_aero.glb` 解锁亮灯 `#fef08a`、上车显露乘员与座舱气流、出行 `away_hidden` 不可拾取、返程归家入库（`x=8.1`）与充电脉冲电缆精准衔接；Console 0 错 0 警，DormOS 请求 100% 本地；证据见 `docs/audit/screenshots/m6_a3_p0_*.png` |
| **BV-15** | `D4-01`, `VQ-11` | **`PASS`** | — | **`PENDING_DEVICE_VERIFICATION`** | `1440×900` Chrome 实测对比：修复前同脚本拖拽旋转 `12×12` 像素震荡命中为全灯 `227`（右键 `439`）/单灯 `194`/全关 `99`、夜间全灯 `155+`；修复后降至日间全灯 **`13`** / 单灯 **`10`** / 全关 **`10`**、夜间全灯 **`12`**（最大幅值 `4.9`，仅边缘视差且零 `[232,243,232]` 频闪尖峰），拖拽后灯具开关与色温亮度正常；证据见 `docs/audit/screenshots/day4_bug1_night_lights_on.png` |
| **BV-16** | `D4-02`, `VQ-11` | **`PASS`** | **`PASS`（`390×844` 仅布局复查）** | **`PENDING_DEVICE_VERIFICATION`** | `1440×900` Chrome 实测：自由视角可连续 360°+ 环绕（实测 `179.3°` 背面视图与 `531.3°` 越圈无穿帮）；从 `531.3°` 及 5 组异向异俯仰自由视角点击 `跟随`，全部精准收敛为 `FollowHuman` / `1.22×` / `yaw=0.0°` / `pitch=0.0°`（0 漂移），`FollowHuman` 右键旋转顺畅切回 `Manual`；全量 17 GLB / 20 实例经 2D↔3D 重挂载后 `dc=80–84 < 90`、`140 FPS`、`tri=49084`、Console 0 错 0 警；另完成 `390×844` DevTools 视口布局复查；证据见 `docs/audit/screenshots/day4_{bug2_free_orbit_180,bug2_follow_restored,responsive_mobile_390x844}.png` |
