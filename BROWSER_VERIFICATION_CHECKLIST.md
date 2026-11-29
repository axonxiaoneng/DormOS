# DormOS · 真实浏览器 / 设备验收清单（Browser & Device Verification Checklist v2.0）

> **对应代码基线**：`1a850d2`（Batch A `90c95a4` + Batch B `1a850d2`）  
> **风险编号口径**：严格采用 `DOC-01` 统一风险编号表（`RISK-01`–`RISK-08`），绝不覆盖原始审计定义。  
> **三类验证环境严格区分（绝不混为一谈）**：
> 1. **`PC 桌面浏览器实测`**：在本机真实 Chrome / Edge（WebGL2）运行 `npm run preview` / `npm run dev` 的实机验证；
> 2. **`DevTools 视口模拟验证`**：在 PC 浏览器中调整视口宽度至 `761–1024px` 或 `<=760px` 检查响应式布局与断点逻辑，**仅作布局/断点辅助验证，不能替代物理真机**；
> 3. **`物理手机 / PAD 真机验证`**：需真实 Android / iOS 手机与物理平板接入（`npm run preview:lan`）。本环境无物理移动硬件，相关项目统一标记为 **`PENDING_DEVICE_VERIFICATION`**，绝不用桌面机性能或模拟替代。

---

## 一、验证条件总览

| 环境类别 | 当前是否具备验证条件 | 可验证范围与边界 |
| :--- | :--- | :--- |
| **PC 桌面浏览器（Chrome / Edge，WebGL2）** | **具备（Batch D 将立即执行）** | WebGL 渲染、3D 寻路/车辆动画、鼠标微旋转与滚轮缩放、失焦恢复、2D/3D 切换与重置同步、`WEBGL_lose_context` 丢失/恢复/降级、StrictMode 切换、桌面端美术渲染多视角截图 |
| **DevTools 响应式 / 视口模拟** | **具备（仅作布局与断点验证）** | 窄屏 PAD `761–1024px` 布局与降级横幅检查（`RISK-01`）、`<=760px` ↔ `>760px` Bottom Sheet 断点清理验证；**不可代替真机手势与移动 GPU 帧率** |
| **物理 PAD（iPadOS Safari / Android 平板）** | **无物理设备接入 → `PENDING_DEVICE_VERIFICATION`** | 真实电容屏三指→两指重锚定（`BV-06`）、双指扭转微旋转、系统手势 `touchcancel` |
| **物理中低端手机（Android Chrome / iOS Safari）** | **无物理设备接入 → `PENDING_DEVICE_VERIFICATION`** | 真实移动端 GPU 负载（4 盏 `PointLight` + `1024` 阴影 + `backdrop-filter` + 连续交互 FPS 与发热 + 切页资源释放，`BV-09`/`RISK-06`）、真实横竖屏旋转与安全区排版 |

---

## 二、逐项验收清单（`BV-01` – `BV-11`）

### BV-01 · 3D 人物门洞寻路防穿模与高频悬停/设备变更隔离
- **关联项**：`ADV-01`（High）、`QA-04`
- **当前状态**：PC 实测 `PENDING_BROWSER_VERIFICATION`；Mobile 真机 `PENDING_DEVICE_VERIFICATION`
- **操作步骤**：Home 页 3D 视图派人物去卧室 → 行走中高频鼠标滑过房间/设备并开关客厅灯 → 半途改派书房/车位。
- **预期结果**：严格沿门洞平滑行走，不穿墙/沙发/茶几、不瞬移；改目标位置连续衔接。

### BV-02 · DormEV 驶离完整动画与中途状态变更连续性
- **关联项**：`ADV-02`（High）
- **当前状态**：PC 实测 `PENDING_BROWSER_VERIFICATION`
- **操作步骤**：触发驾车外出 → 驶离 0.5s 内高频 hover / 切室内灯 → 隐藏后点击空车位 → 触发返程入库。
- **预期结果**：连续驶离后隐藏（不首帧瞬隐），隐藏后点击空车位只选中车库（`AUD-007`），返程入库平滑对接。

### BV-03 · FollowHuman 模式下缩放保留微旋转视角
- **关联项**：`ADV-03`（High）、`QA-05`
- **当前状态**：PC 实测 `PENDING_BROWSER_VERIFICATION`；PAD 真机 `PENDING_DEVICE_VERIFICATION`
- **操作步骤**：`FollowHuman` 模式下右键微旋转约 15°–20° → 滚轮 / HUD 滑块 / `+`/`−` 缩放 → 点击“总览”或双击空白处。
- **预期结果**：缩放期间保持微旋转角不回中；点击“总览”平滑回中。

### BV-04 · 拖拽 / 触控中途失焦、切标签与系统打断恢复
- **关联项**：`ADV-04`（High）、`RISK-02`、`QA-02`
- **当前状态**：PC 实测 `PENDING_BROWSER_VERIFICATION`；Mobile/PAD 真机 `touchcancel` `PENDING_DEVICE_VERIFICATION`
- **操作步骤**：3D 与 2D 模式各测一次：放大后按住左键拖拽 / 右键旋转中途触发 `blur` 或切标签 → 返回后单击设备、拖动、滚轮缩放与人物跟随。
- **预期结果**：光标恢复 `default`，无锁死，所有交互与 `FollowHuman` 立即可用。

### BV-05 · 2D SVG 降级模式跨页缩放钳制与全局重置视图同步
- **关联项**：`ADV-05`（Medium）、`QA-05`
- **当前状态**：PC / DevTools 视口实测 `PENDING_BROWSER_VERIFICATION`
- **操作步骤**：切至 2D 视图 → 窄视口放大至接近 `2.40×` → 切至其他页面后拉宽至 PC 宽度 → 返回 Home 核对 `viewBox` 与 HUD → 手动拖偏后多次点击全局重置。
- **预期结果**：回 Home 后 2D `viewBox` 立即与 `<= 2.20×` 对齐；多次全局重置均立即回到初始视角。

### BV-06 · PAD / 移动端三指变两指手势平滑重锚定
- **关联项**：`ADV-07`（Medium）、`QA-05`
- **当前状态**：物理 PAD / 手机真机 **`PENDING_DEVICE_VERIFICATION`**（自动化已覆盖 `ADV-T07`，物理多指电容屏无法用桌面机替代）
- **操作步骤**：在物理 PAD / 手机 3D 与 2D 视图同时放下三指（间距不等）→ 抬起中间指 → 微动两指后执行捏合/扭转/平移。
- **预期结果**：抬起瞬间与微动无跳焦/跳旋，后续手势线性连续。

### BV-07 · Mobile Bottom Sheet 拖拽中途切页 / 跨断点 / 失焦清理
- **关联项**：`ADV-09`（Medium）、`QA-03`
- **当前状态**：DevTools 视口模拟 `PENDING_BROWSER_VERIFICATION`；物理手机旋转/切后台 `PENDING_DEVICE_VERIFICATION`
- **操作步骤**：`<= 760px` 视口拖动抓手 `.fcp-sheet-grabber` 中途切页 / 拓宽至 `> 760px` / 失焦 → 检查 `.home-workspace` 类名与画布可点击性。
- **预期结果**：无残留 `is-sheet-dragging`，画布立即可交互，恢复焦点后可重新正常拖动。

### BV-08 · 书房智能插座 3D 视觉贴合与镜头过渡帧零反向过冲
- **关联项**：`ADV-11`（Low）、`QA-07`
- **当前状态**：PC 实测 `PENDING_BROWSER_VERIFICATION`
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
- **当前状态**：PC 实测 `PENDING_BROWSER_VERIFICATION`
- **操作步骤**：
  1. `WEBGL_lose_context` 触发 `loseContext()` → (a) 1s 内 `restoreContext()` 恢复 3D；(b) 超时 >2s 自动降级至 2D SVG 并显示降级横幅，点击“恢复 3D”重新挂载；
  2. 模拟/验证场景初始化失败后的 2D 自动降级表现；
  3. 切至非 Home 页（Keep-alive）及后台标签页确认 3D 渲染循环停转（`0 rAF/s`）与切回同步；
  4. `npm run dev`（StrictMode）连续快速 2D↔3D 切换 10 次核查 0 异常、0 上下文泄漏警告。

### BV-11 · 窄屏 PAD（`761px–1024px`）降级横幅布局与美术资产 Layer 4 多视角渲染视觉核验
- **关联项**：**`RISK-01`**（原始审计定义：窄屏 PAD `761–1024px` `.scene3d-fallback-pill` 与品牌栏/右侧控制面板防遮挡）、`ART-AUDIT`（Layer 4 `VQ-01`–`VQ-06`）
- **当前状态**：PC / DevTools 视口模拟 `PENDING_BROWSER_VERIFICATION`；物理 PAD 真机 `PENDING_DEVICE_VERIFICATION`
- **操作步骤**：
  1. 将浏览器视口调至 `768×1024` 与 `900×700`（落在 `761–1024px` 区间），触发 2D 自动降级显示 `.scene3d-fallback-pill`，实测并截图检查是否与左侧品牌栏或右侧控制面板重叠；
  2. 在桌面端 `1440×900` 采集 3D 总览、微旋转特写、书房插座特写、雨天+夜间全灯+电视切换状态、2D SVG 降级视图及车辆页完整渲染截图，逐项完成 `ART_ASSET_AUDIT.md` 第四层视觉质量检查。

---

## 三、验收签核总表（Batch D 执行前基线状态）

| 编号 | 关联项 | PC 桌面实测状态 | DevTools 视口模拟状态 | 物理手机 / PAD 真机状态 | 证据 / 备注 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **BV-01** | `ADV-01`, `QA-04` | `PENDING_BROWSER_VERIFICATION` | — | `PENDING_DEVICE_VERIFICATION` | 待 Batch D 执行 PC 实测 |
| **BV-02** | `ADV-02` | `PENDING_BROWSER_VERIFICATION` | — | `NOT_REQUIRED` | 待 Batch D 执行 PC 实测 |
| **BV-03** | `ADV-03`, `QA-05` | `PENDING_BROWSER_VERIFICATION` | — | `PENDING_DEVICE_VERIFICATION` | 待 Batch D 执行 PC 实测 |
| **BV-04** | `ADV-04`, `RISK-02`, `QA-02` | `PENDING_BROWSER_VERIFICATION` | — | `PENDING_DEVICE_VERIFICATION` | 待 Batch D 执行 PC 实测 |
| **BV-05** | `ADV-05`, `QA-05` | `PENDING_BROWSER_VERIFICATION` | `PENDING_BROWSER_VERIFICATION` | `NOT_REQUIRED` | 待 Batch D 执行 PC/视口实测 |
| **BV-06** | `ADV-07`, `QA-05` | `NOT_APPLICABLE` | `NOT_APPLICABLE` | `PENDING_DEVICE_VERIFICATION` | 需物理多指电容屏 |
| **BV-07** | `ADV-09`, `QA-03` | `NOT_APPLICABLE` | `PENDING_BROWSER_VERIFICATION` | `PENDING_DEVICE_VERIFICATION` | 待 Batch D 执行 DevTools 视口实测 |
| **BV-08** | `ADV-11`, `QA-07` | `PENDING_BROWSER_VERIFICATION` | — | `NOT_REQUIRED` | 待 Batch D 执行 PC 实测 |
| **BV-09** | `RISK-06`, `ART-06` | `NOT_SUBSTITUTABLE` | `NOT_SUBSTITUTABLE` | `PENDING_DEVICE_VERIFICATION` | 严禁用桌面机替代移动 GPU |
| **BV-10** | `RISK-07`, `RISK-08` | `PENDING_BROWSER_VERIFICATION` | — | `PENDING_DEVICE_VERIFICATION` | 待 Batch D 执行 PC 实测 |
| **BV-11** | `RISK-01`, `VQ-01`–`VQ-06` | `PENDING_BROWSER_VERIFICATION` | `PENDING_BROWSER_VERIFICATION` | `PENDING_DEVICE_VERIFICATION` | 待 Batch D 执行 PC 渲染与窄屏 PAD 布局截图 |
