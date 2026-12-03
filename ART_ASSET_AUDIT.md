# DormOS · 美术与视觉资产四层专项审计报告（Art Asset Audit v2.0）

> **审查对象**：DormOS（`d:\文档\参赛用\dormos`）  
> **代码基线提交**：Day 6 实机验收问题修复与人物行为完善（基于 Day 5 `96a8142`：修复手机最小视口 3D 完整显示、Bottom Sheet 拖动零闪烁/零重复 Resize、客厅人物坐沙发朝向电视、统一 `SceneCollisionWorld` 家具碰撞防床穿模、细化 5 秒自动跟随与 `manualHoldActive` 触发规则、以及 iPad Safari 灯光地面彩色噪点缓解；`115/115` 核心测试通过，PC/PAD 实测 Draw Calls `77–85 < 90`、`320×568` & `390×844` & `1024×768` DevTools 模拟通过，物理手机/iPad 真机复测保持 `PENDING_DEVICE_VERIFICATION`）  
> **审查日期**：2026-12-03  
> **核心纪律**：
> 1. 严格按 **资产完整性 / 工程正确性 / 场景正确性 / 视觉质量** 四层拆分验收；
> 2. 每一项均给出实际检查动作、源码/实测证据与当前状态；
> 3. **没有真实浏览器渲染截图与人工视觉检查的项目，绝不标记为视觉验收 PASS**（统一标为 `PENDING_VISUAL_INSPECTION` 或 `PENDING_DEVICE_VERIFICATION`）。

---

## 一、四层验收总览与状态口径

| 层级 | 验收目标 | 本阶段验收手段 | 当前总体状态 |
| :--- | :--- | :--- | :--- |
| **Layer 1 · 资产完整性** | 静态 SVG、内联 SVG、3D 程序化网格、CanvasTexture、CSS 令牌、字体栈是否齐全无缺失 | 全仓库扫描 + 源码逐文件核对（`AST-01`–`AST-09`） | `VERIFIED (Code Audit)` |
| **Layer 2 · 工程正确性** | 路径引用、构建产物、零外链/零 CDN、加载失败降级、资源所有权与释放 | `dist/` 产物检查 + `M62-03`/`M63-03`/`ADV-R03`/`QA-T01` | `VERIFIED (Automated)` |
| **Layer 3 · 场景正确性** | 房间/墙体/家具比例与贴合度、AABB 穿插检验、2D/3D 10 台设备位置一致度、小型设备热区体积、设备状态反馈更新链 | Three.js `Box3` 几何定量脚本 + 2D/3D 源码逐行对照（`ADV-T11`/`M62-04`/`M63-01`） | `VERIFIED (Code/Geometry Audit)`（含 `ART-01`–`ART-03` 客观差异记录） |
| **Layer 4 · 视觉质量** | 真实渲染比例、材质质感、光照阴影是否闪烁/过曝/穿帮、纹理清晰度、视觉层次与实机可读性 | PC 桌面端（Chrome 158 / WebGL2 `1440×900`）+ DevTools 全 10 视口（`390/761/820/900/1024/1120/1121/1320/1321/1440`）实拍截图人工复核；物理移动/PAD 真机无硬件 | **PC 桌面 `VQ-01`–`VQ-05` `PASS`**；**DevTools 全 10 视口 `VQ-06`（`RISK-01` 修复后正式关闭）`PASS`**；物理移动/PAD 保持 **`PENDING_DEVICE_VERIFICATION`** |

---

## 二、`AST-01` – `AST-09` 逐项四层验收矩阵

| 资产编号 | 资产名称与实际路径 | Layer 1 资产完整性 | Layer 2 工程正确性 | Layer 3 场景正确性 | Layer 4 视觉质量 | 实际核查证据 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **AST-01** | 应用图标 `public/favicon.svg` → `dist/favicon.svg`（`853 B`） | `VERIFIED`（文件存在，`viewBox="0 0 64 64"` 完整） | `VERIFIED`（`index.html:11` 与 `dist/index.html:11` 均为 `./favicon.svg`，源/产物字节一致 `853 B`） | `NOT_APPLICABLE`（浏览器标签图标，非室内场景对象） | `PASS (PC Desktop)`（页面加载 0 404 错误） | 文件系统字节比对 + `index.html` + Batch D Chrome 实测 |
| **AST-02** | UI 导航与状态图标集 `src/components/Icons.tsx`（6 枚，`2,360 B`） | `VERIFIED`（`Home`/`Control`/`Car`/`Automation`/`Env`/`Human` 6 枚齐全，无外部图标库） | `VERIFIED`（6/6 100% 在 `Navigation.tsx`、`TopBar.tsx`、`HomePage.tsx`、`ControlCenterPage.tsx` 引用，0 冗余） | `VERIFIED`（语义与页面/状态栏一一对应，`currentColor` 继承） | `PASS (PC Desktop)` / 移动端 `PENDING_DEVICE_VERIFICATION` | 全局符号引用核查 + `pc_3d_overview_rainy_lights_tv.png` |
| **AST-03** | 全屏 Aero 氛围背景 `src/components/AeroBackdrop.tsx`（`4,544 B`） | `VERIFIED`（天空光晕、双极光带、草坪、4 枚水珠矢量路径完整） | `VERIFIED`（由 `App.tsx` 挂载，`aria-hidden="true"`，0 外链资源） | `VERIFIED`（底层 `z-index` 背景层不拦截场景点击） | `PASS (PC Desktop)` / 移动端 `PENDING_DEVICE_VERIFICATION` | `AeroBackdrop.tsx` + `pc_3d_overview_rainy_lights_tv.png` |
| **AST-04** | 2D 等距智能公寓完整矢量场景 `src/components/ApartmentIsoSvg.tsx` | `VERIFIED`（5 房间地板/墙体/家具/水池/10 设备/人物/DormEV/充电缆全部内联实现） | `VERIFIED`（WebGL 故障或 2D 切换挂载；`QA-T02`/`ADV-T05`/`ADV-T07` 覆盖输入、缩放同步与卸载清理） | `VERIFIED`（5 房间与 10 台设备映射齐备；存在 `ART-01`–`ART-03` 客观视觉差异，详见第四节） | `PASS (PC Desktop)` / 移动端 `PENDING_DEVICE_VERIFICATION` | `pad_820x900_2d_svg.png` + 第三节逐设备坐标核对 |
| **AST-05** | 车辆页侧视 EV 矢量插画 `src/pages/CarPage.tsx:68-205` | `VERIFIED`（`viewBox="0 0 460 185"`，车身/玻璃/人影/空调气流/大灯/家充桩完整） | `VERIFIED`（纯 React SVG 状态驱动，0 外部图片） | `VERIFIED`（随 `inCar`、`cabinAcOn`、`headlights`、`charging` 状态切换显示） | `PASS (PC Desktop)` / 移动端 `PENDING_DEVICE_VERIFICATION` | `CarPage.tsx` + Pass 3 `svg.car-svg` (`460×185`) 实检 |
| **AST-06** | 3D 公寓建筑、露台水池、雨景与全量 12 组家居/陈设/充电桩 GLB（`src/scene3d/builders/apartmentBuilder.ts` + `public/models/{furniture,decor,appliances}/*.glb`） | `VERIFIED`（底座、6 面墙体、2 处门洞、玻璃隔断/窗、露台草坪/水池/车位/90 雨滴 + 12 个本地 GLB：M6-A1b 6 件经单网格合并优化 + M6-A2 新增 `tv_console_living`、`shoe_cabinet_entryway`、`welcome_mat_entryway`、`planter_living_aero`、`balcony_greenery_aero`、`wallbox_ev_charger`） | `VERIFIED`（经 `GlbAssetRegistry` 异步加载 + 逐件失败自动保留程序化回退；`M6A1B-03`/`M6A2-02` 验证 12 件全部严密落于不可变碰撞契约内、露台绿植零侵入水池、玄关鞋柜清空全部 25 条寻路路径；0 外链） | `VERIFIED`（家具-墙体穿插 `0` 处；地面与承托台面 `nightstand=0.66` / `desk=0.975` / `tv_console=0.52` 严密贴合） | `PASS (PC Desktop)` / 移动端 `PENDING_DEVICE_VERIFICATION` | `m6_a2_overview_1440x900.png` + `m6_a2_entryway_terrace_closeup.png` + `m6_a2_wallbox_ev_closeup.png` + `M6A1B-03`/`M6A2-02` |
| **AST-07** | 3D 10 台智能设备、`CanvasTexture` 与双空调 + 4 灯具 + 客厅电视 GLB（`src/scene3d/builders/devicesBuilder.ts` + `ac_wall_unit.glb` + `tv_living_frame.glb` + `lamp_{table,pendant}_aero.glb`） | `VERIFIED`（双实例共享 `ac_wall_unit.glb`（运行期同材质合并 `13→5` 网格）；4 盏灯共享 2 个灯具 GLB；`tv_living` 升级 `tv_living_frame.glb` + 合并双面 `CanvasTexture` 屏幕；另有 2 窗帘 + 1 插座 + 传感器脉冲） | `VERIFIED`（动态 `import('three/examples/jsm/loaders/GLTFLoader.js')` + `GlbAssetRegistry` 去重缓存；`M6A1B-01`/`02` + `M6A2-01`/`03` 验证合并后材质隔离、单次释放、零遮挡与 404 回退；0 外链） | `VERIFIED`（10/10 设备落于对应房间；`tv_living_frame` 严密贴合 `tv_console` 顶面 `y=0.52` 且不遮挡双面屏幕；双空调独立状态/LED/气流正常） | `PASS (PC Desktop)` / 移动端 `PENDING_DEVICE_VERIFICATION` | `m6_a2_living_tv_console_closeup.png` + `m6_a2_overview_1440x900.png` + `ASSET_LICENSES.md` + `M6A2-01`/`03` |
| **AST-08** | 3D 虚拟人（程序化）与 `DormEV Aero 1` 整车 GLB + 充电脉冲 `src/scene3d/builders/entitiesBuilder.ts` + `public/models/vehicles/dorm_ev_aero.glb` | `VERIFIED`（虚拟人分段骨骼网格保持程序化；`DormEV` 升级为 `326,188 B` / `7` 网格 / `4` 唯一几何体 / `6,604` tris 流线型快背轿跑 GLB + 充电电缆/3 实例 `InstancedMesh` + 程序化降级壳） | `VERIFIED`（经 `GlbAssetRegistry` 异步加载与 404/中止回退；遵循 `AUD-007` 不可拾取契约；`M63-03`/`ADV-R03`/`QA-T01`/`M6A3-01`/`M6A3-02` 验证含 `InstancedMesh` 单次释放与全生命周期） | `VERIFIED`（25 组跨房间路径与 7 种姿态动画经 `M63-01`/`ADV-T01`/`QA-T04` 严格验证零穿墙穿家具；`dorm_ev_aero.glb` 严格落于 `PARKED_CAR_OBSTACLE_2D` 内且 4 轮随行驶距离旋转、充电口严密衔接家充电缆） | `PASS (PC Desktop)` / 移动端 `PENDING_DEVICE_VERIFICATION` | `m6_a3_p0_overview_1440x900.png` + `m6_a3_p0_ev_occupied_closeup.png` + `m6_a3_p0_ev_charging_closeup.png` + `M6A3-01`/`M6A3-02` |
| **AST-09** | Frutiger Aero / Aqua 玻璃拟态样式与字体栈 `src/styles/{tokens,global,scene3d}.css` | `VERIFIED`（完整 CSS Custom Properties、渐变、动画、响应式断点与本地系统字体回退声明） | `VERIFIED`（打包 `dist/assets/index-DSqLWXto.css = 38.27 kB`，gzip `7.91 kB`；`@supports (backdrop-filter)` 与 `prefers-reduced-motion` 降级完备；0 商业字体再分发） | `VERIFIED`（`@media (min-width: 761px)` 兜底 `pointer-events: auto`；`RISK-01` 窄屏 PAD `761–1120px` 与紧凑桌面 `1121–1320px` 已通过 `scene3d.css` 修复并由 `QA-T05` 守卫） | **PC `1440×900` & DevTools 全 10 视口（含 `1120/1121/1320/1321`）`PASS`**；物理移动端/PAD `PENDING_DEVICE_VERIFICATION` | `risk01_fixed_{761,820,900,1024,1120,1121,1320,1321,1440}x900.png` + `risk01_fixed_390x844_mobile.png` |

> **原创与授权说明**：运行期第三方依赖仅 `react`、`react-dom`、`three`（均为 MIT License）；`AST-01`–`AST-09` 及 M6-A1a 试点本地二进制模型 `public/models/appliances/ac_wall_unit.glb` 均为项目原创生成（可由 `scripts/generate_ac_glb.mjs` 复现，详细来源与可选第三方替换清单元数据见 [`ASSET_LICENSES.md`](file:///d:/文档/参赛用/dormos/ASSET_LICENSES.md)），0 外部运行期 CDN/模型/贴图/字体依赖。

---

## 三、Layer 3 场景正确性定量核查（代码与几何实测数据）

通过只读脚本直接实例化生产构建器（`buildProceduralApartment`、`buildProceduralDevices`、`buildProceduralEntities`）并计算 `THREE.Box3` 与 2D SVG 源码坐标对照，获得以下可复核结果：

### 3.1 建筑、墙体与家具贴合度及穿插检查

| 检查项 | 实测数据 / 代码依据 | 结论 |
| :--- | :--- | :--- |
| **场景绘制预算** | 可见网格 `57` 个（`<= 70` 预算）；不可见拾取体 `11` 个（`visible=false`，0 Draw Call）；光源 `8` 盏（2 Directional + 1 Hemisphere + 1 Ambient + 4 PointLight）；`LineSegments` `3` 组；`InstancedMesh` `1` 组（3 实例） | `VERIFIED (Geometry)` |
| **家具 vs 墙体穿插（6 面墙 × 11 组家具）** | 严格内部重叠（`> 0.01`）数量 = **`0`**（`FURNITURE_WALL_OVERLAPS: []`） | `VERIFIED (Geometry)` |
| **家具 vs 家具穿插** | 仅 1 处设计拼接：`furniture_sofa_main` × `furniture_sofa_chaise`（`oz = 0.03`，L 型沙发主体与贵妃榻无缝衔接）；其余所有家具间重叠为 `0` | `VERIFIED (Geometry)` |
| **地面落位（Y 轴悬浮/下沉检查）** | `apartment_furniture_and_terrace` `Box3.min.y = 0.000`（与地面 `y = 0` 严密贴合）；5 块房间地板 `y ∈ [-0.03, 0.05]`；`eco_water_pond` 水面位于露台池内 `y = 0.165`；`device_plug_study` 底面 `y = 0.975` 与 `furniture_study_desk` 桌面顶面 `0.975` 误差 `< 0.005`（已纳入 `ADV-T11` 回归） | `VERIFIED (Geometry)` |

### 3.2 10 台智能设备 2D vs 3D 位置一致度、小型设备热区与状态反馈核对

> 坐标系换算约定：2D `ApartmentIsoSvg.tsx` 使用 `pt(x, y_grid, z_height)`，对应 3D Three.js 世界坐标 `(x, y_height, z_grid)`。

| 设备 ID | 归属房间 | 2D SVG 锚点 `(x, y_grid)` | 3D 世界中心 `(x, y_h, z_grid)` | 3D 碰撞体 `Box3` 尺寸 `(w×h×d)` | 落于房间内 | 状态变化视觉反馈（源码核查） |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `light_living` | `living` | `(7.60, 6.70)` | `(7.50, 2.75, 7.35)` | `1.05 × 1.05 × 1.05` | 是 | 灯泡发光色/强度 + 地面柔光斑 + 客厅 `PointLight` 随开关/亮度/色温实时更新 |
| `light_bedroom` | `bedroom` | `(4.90, 1.50)` | `(4.90, 0.94, 1.50)` | `1.30 × 1.30 × 1.30` | 是 | 床头台灯发光 + 地面光斑 + 卧室 `PointLight` 实时更新 |
| `light_study` | `study` | `(7.80, 1.40)` | `(7.90, 1.48, 1.45)` | `1.30 × 1.30 × 1.30` | 是 | 书桌台灯发光 + 地面光斑 + 书房 `PointLight` 实时更新 |
| `light_entryway` | `entryway` | `(2.00, 5.70)` | `(2.00, 2.28, 5.80)` | `1.30 × 1.30 × 1.30` | 是 | 玄关顶灯发光 + 地面光斑 + 玄关 `PointLight` 实时更新 |
| `ac_living` | `living` | `(7.35, 5.05)` | `(7.35, 2.08, 5.18)` | `2.60 × 1.10 × 1.30` | 是 | 指示灯按 `mode` 变色 + 制冷/制热/送风动态气流片可见性与颜色同步 |
| `ac_bedroom` | `bedroom` | `(0.15, 2.55)` | `(0.24, 2.52, 2.55)` | `1.30 × 1.10 × 2.45` | 是 | 指示灯按 `mode` 变色 + 动态气流片随 `on`/`runningState` 同步（`ADV-T06` 已覆盖联动） |
| `curtain_living` | `living` | `x=11.95` 东窗 | `(11.82, 1.62, 7.03)` | `1.00 × 2.92 × 3.75` | 是 | 双开布片随 `openPercent` 实时伸缩 + 地面阳光投射面透明度联动 |
| `curtain_bedroom` | `bedroom` | `y=0.00` 北窗 | `(2.70, 1.82, 0.20)` | `3.72 × 2.18 × 1.00` | 是 | 双开布片随 `openPercent` 实时伸缩 + 地面阳光投射面透明度联动 |
| `tv_living` | `living` | `(9.95, 7.40)` | `(9.96, 1.22, 7.40)` | `1.15 × 1.65 × 2.35` | 是 | 开关切换待机暗屏 / 3 张频道 `CanvasTexture`（`sky`/`ocean`/`city`） |
| `plug_study` | `study` | `(11.10, 1.90)` 胶囊 | `(10.22, 1.08, 1.88)` | `1.30 × 1.30 × 1.30` | 是 | 指示灯绿/灰切换 + 联动书房桌面显示器亮屏/熄屏；小型实体配备 `1.3³` 全包覆热区（`ADV-T11`） |

> **位置一致性观察**：10 台设备归属房间 100% 一致；其中 8 台 2D/3D 坐标误差 `<= 0.15` 网格单位；`light_living` 在 3D 略南移 `0.65` 居于茶几上方视觉中心；`plug_study` 存在 `0.88` 水平偏移（已独立记录于 `ART-03`）。小型设备（`light_bedroom`、`light_study`、`light_entryway`、`plug_study`）在 3D 均配置了 `>= 1.05³`–`1.30³` 的隐形拾取盒以保障桌面与触控点击容错，其**实际视觉可辨识度**需在 Layer 4 渲染截图后确认。

---

## 四、`ART-01` – `ART-06` 逐项问题与观察台账（含空号说明与风险对齐）

| 编号 | 问题描述与实际检查内容 | 源码 / 实测证据 | 关联风险 | 当前状态 | 后续建议 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ART-01** | **2D 与 3D 昼夜光照及雨天表现差异**：3D 随 `simMinutes` 实时变色温/光强并在 `rainy` 时渲染 90 条雨滴；2D `ApartmentIsoSvg.tsx` 为遵守 `AUD-011` 避免 1Hz 重渲染，未订阅 `simMinutes`/`weather`，夜间与雨天窗外仍显示晴空渐变。 | `apartmentBuilder.ts` `updateEnvironment` vs `ApartmentIsoSvg.tsx`（无 `simMinutes`/`weather` 订阅） | —（已知设计权衡） | `TRACKED (Known 2D/3D Difference)` | 如需增强 2D 降级氛围，后续可按低频时段/天气状态叠加轻量 CSS 滤镜层 |
| **ART-02** | **2D 客厅电视 3 频道画面区分度差异**：3D 具备 3 张独立 `256×144` `CanvasTexture`（`sky`/`ocean`/`city`）；2D `ApartmentIsoSvg.tsx` 所有播放频道共用单一 `url(#tvVista)` 渐变。 | `devicesBuilder.ts:191-219` vs `ApartmentIsoSvg.tsx` `url(#tvVista)` | —（视觉细节差异） | `TRACKED (Known 2D/3D Difference)` | 后续可在 SVG 增加 2 组轻量 `<linearGradient>` 对齐 3 频道 |
| **ART-03** | **书房智能插座 `plug_study` 2D/3D 锚点偏移**：3D 经 `ADV-11` 修复落座玻璃书桌 `(10.22, 1.065, 1.88)`；2D 胶囊绘制于书桌右侧 `pt(11.1, 1.9, 0.9)` 以免遮挡显示器。 | `devicesBuilder.ts:971-1028`、`ADV-T11` vs `ApartmentIsoSvg.tsx:1425-1441` | —（2D/3D 风格差异） | `TRACKED (Known 2D/3D Difference)` | 当前可接受；如需像素级坐标对齐，后续可微调 2D 锚点至 `(10.2, 1.85, 1.05)` |
| **ART-04** | **3D 程序化 `CanvasTexture` 无 2D Context 降级表现**：无 `document` 或 `getContext('2d') === null` 时安全返回 `null` 不抛错，但地面光斑退化为硬边半透明圆面，电视/显示器屏幕退化为纯色高亮面板。 | `devicesBuilder.ts:191-219` 源码核查 + Node 测试环境无崩溃通过 | —（安全降级观察） | `VERIFIED (Code Audit — Safe Fallback)` | 已保证不崩溃、不黑屏，维持现状即可 |
| **ART-05** | **编号空缺核查记录（DOC-01 / 审查纠偏）**：回溯初版 `ART_ASSET_AUDIT.md`（提交 `2fea6e8`），全文仅定义了 `ART-01`–`ART-04` 与 `ART-06`，**`ART-05` 实际为空号（未分配）**。为遵守“不猜测、不篡改历史编号”原则，本表如实记录 `ART-05` 为**原初版文档未分配空号**，同时将“系统字体回退与安全区排版实机清晰度检查”归档至本项以便闭环跟踪。 | `git show 2fea6e8:ART_ASSET_AUDIT.md` 逐行检索 + Batch D / `RISK-01` 多视口截图（Windows 11 中文系统字体渲染清晰、无截断） | — | **PC 桌面 `PASS`**；iOS / Android 真机字体与安全区保持 **`PENDING_DEVICE_VERIFICATION`** | 保持编号连续且历史可追溯 |
| **ART-06** | **移动端 GPU 渲染开销与 3D 按需代码分割包体**：M6-A3 P0 保持 `React.lazy` + Vite `manualChunks` 代码分割（`index` `411.95 kB`、2D 首屏仅拉取主 JS/CSS/favicon、`Apartment3DViewport` `112.33 kB`、`three-core` `599.08 kB`、`three-gltf-loader` `45.59 kB`），全量 17 个本地 GLB（`2,854,992 B` ≈ `2.72 MiB`，0 外部纹理内存）驱动 20 个场景实例，PC 实测维持 `drawCalls = 70–83 < 90`、`triangles = 45,808–49,786`；但 3D 仍开启 `1024×1024 PCFShadowMap` + 4 盏实时 `PointLight` + `antialias`，低端移动 GPU 表现仍须真机验证。 | `npm run build` 产物实测 + Chrome 3D 实检 + `entitiesBuilder.ts` + `gltfAssetLoader.ts` | **`RISK-06`** | `PENDING_DEVICE_VERIFICATION`（关联 `BV-09`/`BV-14`，绝不用桌面机性能替代） | 若真机测试仍有压力，可在后续增加低端移动 GPU 阴影/灯光降级档 |

---

## 五、Layer 4 视觉质量实机检查表（Batch D PC 截图已人工复核；物理移动/PAD 严格保持 PENDING）

> **实测环境**：Windows 11 + Chrome `158.0.0.0`（WebGL 2.0，RTX 5060 Laptop GPU — **仅代表桌面开发机 PC 渲染，绝不代替移动端 GPU 表现**）。  
> **证据存档目录**：`docs/audit/screenshots/`

| 视觉检查项 | 检查维度 | PC 桌面 / DevTools 视觉状态 | 物理移动 / PAD 真机状态 | 实测视觉观察与截图证据 |
| :--- | :--- | :--- | :--- | :--- |
| **VQ-01** | 3D 总览与微旋转视角：房间/墙体/家具比例、贴地与零穿帮 | **`PASS (PC Desktop)`** | `PENDING_DEVICE_VERIFICATION` | `docs/audit/screenshots/pc_3d_overview_rainy_lights_tv.png`（`1440×900`，`drawCalls=60`、`triangles=6848`）：5 房间、门洞、玻璃隔断、露台水池、床/沙发/茶几/电视柜/书桌/车辆比例均衡、贴地严密、无穿帮。 |
| **VQ-02** | 3D 材质层次、昼夜光照与阴影质量（无明显闪烁/过曝） | **`PASS (PC Desktop, 含轻微观察)`** | `PENDING_DEVICE_VERIFICATION` | 同上截图：雨天冷调环境与 4 盏暖/自然室内灯形成清晰冷暖层次，地面阴影稳定无闪烁；**客观观察**：开启态吊灯/台灯球体自发光偏亮呈纯白圆面（风格化 Aero 效果可接受），`1.00×` 投影下客厅吊灯球视觉上略压过 L 型沙发拐角（高度投影而非几何穿模）。 |
| **VQ-03** | 书房小型设备（`plug_study` / `light_study`）贴合度与可辨识度 | **`PASS (PC Desktop)`** | `PENDING_DEVICE_VERIFICATION` | `docs/audit/screenshots/pc_3d_study_plug_closeup.png`（`1.98×`，`yaw=-14.4°`）：绿色发光 `plug_study` 圆柱严密贴合玻璃书桌右端台面，无悬空无穿出桌缘；联动桌面显示器清晰展示 Aero 画面；人物站位无穿模。**客观观察**：大角度放大微旋转时左下角 `"玄关"` HTML 标签投影略叠在客厅沙发左缘。 |
| **VQ-04** | 设备状态视觉反馈（开灯光斑、空调气流、窗帘开合、电视 3 频道贴图、雨天） | **`PASS (PC Desktop)`** | `PENDING_DEVICE_VERIFICATION` | `pc_3d_overview_rainy_lights_tv.png` + `pc_3d_study_plug_closeup.png`：4 灯光斑、雨丝、玄关绿色传感器脉冲环、电视 `city`（`未来生态都市`）频道贴图、书房显示器、插座绿光、车辆停泊与 `EV 100%` 均清晰可见。 |
| **VQ-05** | 2D SVG 降级场景与车辆页矢量插画渲染清晰度 | **`PASS (PC Desktop)`** | `PENDING_DEVICE_VERIFICATION` | `docs/audit/screenshots/pad_820x900_2d_svg.png`（2D `svg.iso-svg` 矢量锐利，家具/人物/车辆/房间标签清晰无锯齿）+ Pass 3 车辆页实检（`svg.car-svg` `460×185` 零裁切）。 |
| **VQ-06** | 窄屏 PAD（`761px–1120px`）与紧凑桌面（`1121px–1320px`）布局及降级横幅 `.scene3d-fallback-pill` 防遮挡（`RISK-01`） | **`PASS (Closed — Fixed & Re-Verified across 10 Viewports: 390/761/820/900/1024/1120/1121/1320/1321/1440)`** | `PENDING_DEVICE_VERIFICATION` | 修复前对比：`docs/audit/screenshots/risk01_narrow_pad_820x900_overlap.png`（重叠品牌栏 `178.7px` + 右侧面板遮挡 `88.0px`）；修复后在 `390×844` 与 `761/820/900/1024/1120/1121/1320/1321/1440 × 900` 全 10 个视口均 0 重叠、“恢复 3D”按钮 `elementFromPoint` 100% 命中且在 `820×900` 与 `1321×900` 均实测点击恢复 3D 成功，正常 3D 与 2D 降级布局一致，证据见 `docs/audit/screenshots/risk01_fixed_*.png`。 |
| **VQ-07** | M6-A1a 单资产 GLB 试点（仅 `ac_living`）：造型比例、贴墙零穿帮、3D 点击命中、5 模式 LED/气流/面板联动与运行期零外链 | **`PASS (PC Desktop)`** | `PENDING_DEVICE_VERIFICATION` | `docs/audit/screenshots/m6_a1a_ac_living_overview.png`（`drawCalls=70`、`triangles=7942`、`ac_living=glb_loaded`、`ac_bedroom=procedural`）、`m6_a1a_ac_living_closeup_cool.png`（`2.08×` 聚焦制冷蓝光与下吹气流）、`m6_a1a_ac_living_closeup_heat.png`（制热琥珀灯与暖色气流）；直接点击 3D 空调成功选中并切换右侧面板至客厅，5 模式（`cool`/`heat`/`eco`/`fan`/`off`）同步正常，Console 0 错 0 警，DormOS 网络请求 100% 本地 `127.0.0.1:4173`。 |
| **VQ-08** | M6-A1b 批量资产升级与统一美术（双 GLB 空调 + 4 灯具 + 6 家具 + 材质抛光 + 2D 按需分包） | **`PASS (PC Desktop)`** | `PENDING_DEVICE_VERIFICATION` | `1440×900` Chrome 实测：9 个本地 GLB（总 `1,441,432 B` / `1.44 MB`，0 外部贴图，`totalFetches=9`）驱动 12 个场景实例全员 `glb_loaded`；总览实测 `104–119 FPS`、`drawCalls=100–102`、`triangles=28,062–28,100`、`jsHeapMB=13.7–27.3`（三角面显著低于 45–60k 初始评估，纹理内存 0 MB 低于 24 MB 目标，`drawCalls=100–102` 略高于 `85–95` 初始评估）；`ac_living` 制热（`#f59e0b`）与 `ac_bedroom` 制冷（`#0ea5e9`）独立并存，卧室暖光台灯、书房玻璃书桌/显示器/人体工学椅/台灯/插座贴合无穿帮，`prefer_2d` 起始页仅加载主包不拉取 3D/GLB，Console 0 错 0 警；证据见 `docs/audit/screenshots/m6_a1b_{overview_before_material_polish,overview_1440x900,bedroom_ac_selected_closeup,bedroom_active_closeup,study_closeup}.png`。 |
| **VQ-09** | M6-A2 剩余家居/绿植/电视/充电桩资产升级与 Draw Calls 优化（`< 90` 目标） | **`PASS (PC Desktop)`** | `PENDING_DEVICE_VERIFICATION` | `1440×900` Chrome 实测：16 个本地 GLB（总 `2,528,804 B` ≈ `2.41 MiB`，0 外部贴图，`totalFetches=16`）驱动 19 个场景实例全员 `glb_loaded`；经运行期同材质合并（AC `13→5` 网格）、静态家具单网格合并与双面电视屏幕合并，PC 总览与特写实测 `drawCalls=79–83`（达标 `< 90`）、`triangles=38,404–39,852`（低于 `45–60k`）、`FPS=148`、`jsHeapMB=15.5`；电视 3 频道（`sky`/`ocean`/`city`）画面与超窄边框零 Z-fighting、玄关鞋柜与地垫对齐无遮挡、客厅/露台绿植零侵入水池、充电桩外壳 LED 对齐准确，`prefer_2d` 首屏零 3D/GLB 请求，Console 0 错 0 警；证据见 `docs/audit/screenshots/m6_a2_{overview_1440x900,living_tv_console_closeup,entryway_terrace_closeup,wallbox_ev_closeup}.png`。 |
| **VQ-10** | M6-A3 P0 `DormEV Aero 1` 整车 GLB 接入与车家全链路视觉/FSM 验收 | **`PASS (PC Desktop)`** | `PENDING_DEVICE_VERIFICATION` | `1440×900` Chrome 实测：17 个本地 GLB（总 `2,854,992 B` ≈ `2.72 MiB`，0 外部贴图，`totalFetches=17`）驱动 20 个场景实例全员 `glb_loaded`；`dorm_ev_aero.glb` 严密停泊于车位虚线内，PC 实测 `drawCalls=70–83`（达标 `< 90`）、`triangles=45,808–49,786`（落于 `45–60k` 区间）、`FPS=146`；解锁亮日行灯（`#fef08a`）、上车显露座舱乘员与空调气流、出发隐藏不可拾取（`away_hidden` / `pickable=false`）、返程入库与家充绿色脉冲电缆严密对接车尾充电口，Console 0 错 0 警；证据见 `docs/audit/screenshots/m6_a3_p0_{overview_1440x900,ev_occupied_closeup,ev_charging_closeup}.png`。 |
| **VQ-11** | Day 4 全量回归与视觉验收（Bug 1 拖拽无频闪、Bug 2 360° 自由视角与跟随模式恢复默认视角、17 GLB 全量重挂载） | **`PASS (PC Desktop)`**；`390×844` DevTools 视口布局正常 | `PENDING_DEVICE_VERIFICATION` | 修复 Bug 1（上底座顶面降至 `y=0.03` 消除与地板 `y=0.05` 共面 Z-fighting、`apartment_glass_panels` `depthWrite=false` / `renderOrder=5`、4 盏灯地面光斑 `y=0.082/0.085/0.088/0.098` + `polygonOffset` 错层且玄关避开地垫 `maxY=0.095`）：Chrome 实测拖拽 `12×12` 像素震荡命中自 **227/194/99 降至 13/10/10（日间）**、夜间全灯 **155+ 降至 12**，全角无闪烁；修复 Bug 2（自由视角支持 `360°+` 连续水平环绕、进入 `FollowHuman` 经最短角路径恢复默认 `yaw=0°/pitch=0°/1.22×`、`D4-02` 10 轮及 Chrome 5 轮零漂移）：`179.3°` 背面及 `531.3°` 多圈环绕建筑/家具/设备无剔除或穿模，全量 17 GLB（20 实例）2D↔3D 重挂载后 `drawCalls=80–84 < 90`、`140 FPS`、Console 0 错 0 警、DormOS 网络 100% 本地；证据见 `docs/audit/screenshots/day4_{bug1_night_lights_on,bug2_free_orbit_180,bug2_follow_restored,responsive_mobile_390x844}.png`。 |
| **VQ-12** | Day 5 最终视觉与回归验收（Bug 3 躺床朝向、Bug 4 自主模式切换无晃动、5 秒无操作自动跟随、手机/PAD DevTools 模拟与 PC 终检） | **`PASS (PC Desktop + DevTools 模拟)`**；`844×390` 横屏记 P2 轻微 HUD/Nav 重叠 | `PENDING_DEVICE_VERIFICATION` | 修复 Bug 3（`resolveBedLyingPose` 使用 `pivotRotationX=-Math.PI/2`、`pivotY=0.14`、`pivotZ=0.68`）：`22:40` 睡眠实测人物头部居中仰卧于北侧枕头，双腿伸向床尾、无穿模或悬空；修复 Bug 4（`CameraSignalSnapshot` 增加 `controlMode`、`isManualInteracting` 滞后 pan 回声防护、同 `transitionId` 保护、切入自主单次原子过渡 `delayMs=0`）：3 轮切回自主稳定收敛 `FollowHuman / 1.22× / yaw=0.0° / pitch=0.0°`；新增 5 秒无操作自动进入自主并跟随（仅绑定真实用户输入捕获事件，0 时钟订阅）：滚轮延后触发、6.2s 无人操作自动跟随、手势打断后 6.0s 再次恢复；PC `1440×900` 实测 `drawCalls=85 < 90`、`triangles=49790`、17 GLB / 20 实例全量 `glb_loaded`、DormEV 离家/回家归位正常、Console 0 条记录；DevTools 模拟 `390×844`（`dc=47`、双指缩放、平移退出跟随、Bottom Sheet 收展）、`820×1180`、`1024×768`（`dc=84`、双指旋转）正常，`844×390` 横屏记 `hudOverlapNav=true` 轻微 P2；证据见 `docs/audit/screenshots/day5_{bug3_bed_head_aligned,sim_phone_390x844,sim_pad_1024x768,final_overview_1440x900}.png`。 |
| **VQ-13** | Day 6 实机验收 6 项问题修复与行为完善（最小视口 3D 适配、Bottom Sheet 拖动稳定、客厅沙发观影、统一家具碰撞防床穿模、5 秒触发规则细化、iPad Safari 地面噪点修复） | **`PASS (PC Desktop + DevTools 模拟)`** | **`PENDING_DEVICE_VERIFICATION`（真机 Safari 灯光 & 真机触控待实测复核）** | 1) 问题一：`camera3DAdapter` 增加 `REFERENCE_FIT_ASPECT=1.33` 自适应距离倍率（`computeAspectFitDistanceMultiplier`）+ `PerspectiveCamera far=220`，DevTools `320×568` 最小竖屏 `scrollWidth=320 / overflowX=false`，整栋 3D 公寓完整可见零裁切；2) 问题二：移动端 `.home-hero-canvas` 高度跨展开/收起/拖动全程锁定不变、`resize()` 同尺寸去重并在缓冲区重建后同步首帧渲染，实测 `390×844` 拖动 Bottom Sheet 全程（上拉 12 步 + 下拉 10 步 + 展开收起）`canvas.dataset.resizeCount` 增量 **`0`**（`canvasHeight=684` 恒定）、零闪烁消失；3) 问题三：`resolveSofaSittingPose` 使客厅 `idle`/`walking` 人物坐于 L 形沙发贵妃榻 `(5.58, 0.50, 7.18)` 面向电视 `(9.91, 7.4)`，Console 实测及可视化确认坐姿自然贴合；4) 问题四：新增 `SceneCollisionWorld`（`furnitureCollisionSystem.ts`）与床/沙发/书房椅两阶段起落桩点 `(4.72, 2.65)`/`(6.28, 7.18)`/`(9.1, 3.72)` 及逐帧碰撞保护 `resolveStepAgainstColliders`，实测往返睡眠床铺与客厅沙发全程零穿模、零卡死；5) 问题五：`store.tsx` 新增 `resolveManualHoldForAction` / `manualHoldActive`、`HomePage.tsx` 在 `!manualHoldActive` 时启用 5s 自动跟随——Chrome 实测首屏静置仍可 5s 自动入自主，显式进“手动”并移动客厅后静置 6.2s 保持 `手动`，切回“自主中”并旋转后 5.8s 再次自动恢复 `FollowHuman`；6) 问题六：`DormScene3DEngine` 开启 `NeutralToneMapping` + `precision:'highp'`，`createRadialGlowTexture()` 改用无 Mipmap `NoColorSpace` 线性 `DataTexture`（`premultiplyAlpha=false`、边缘 Alpha `0`），`sunLight.shadow.normalBias=0.035` / `bias=-0.0008`，地板 `roughness=0.56`；PC `1440×900`（`dc=83–85 < 90`、`totalFetches=17`）及 PAD `1024×768`（`dc=81`、全灯地面光斑平滑、Console 0 消息）正常，真实 iPad Safari 需用户真机复测；证据见 `docs/audit/screenshots/day6_{living_sofa_tv,mobile_min_320x568,mobile_sheet_drag_390x844,pad_lights_1024x768}.png`。 |
