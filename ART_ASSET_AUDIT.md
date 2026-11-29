# DormOS · 美术与视觉资产专项审查记录（Art Asset Audit）

> **审查对象**：DormOS（`d:\文档\参赛用\dormos`）  
> **代码基线提交**：`1563537`（Stage 6 三批对抗式整改完成后，紧接文档交付阶段）  
> **审查日期**：2026-11-29  
> **审查原则**：逐文件打开实际源码与产物核查，不凭文件名或目录推断用途；不隐藏/替换/美化已有差异；来源与授权按事实明确标注。  

---

## 一、全仓库美术资产盘点总览

经全仓库文件扫描（排除 `node_modules/` 与 `.git/`）及全量源码检索（`data:image`、`url(`、`CanvasTexture`、`TextureLoader`、`GLTFLoader`、`OBJLoader`、`FBXLoader`、`<img`、`<svg`、`@font-face`、`font-family`、`shadow.mapSize`），DormOS 采用 **100% 离线、零外部位图/零外部 3D 模型/零外链字体的纯前端矢量 + Three.js 程序化资产架构**：

- **外部位图文件（`.png` / `.jpg` / `.webp` / `.gif` / `.ico`）**：`0` 个
- **外部 3D 模型与贴图文件（`.glb` / `.gltf` / `.obj` / `.fbx` / `.hdr` / `.exr`）**：`0` 个
- **外部字体文件（`.woff` / `.woff2` / `.ttf` / `.otf`）与 `@font-face`**：`0` 个
- **内联 `data:image/*` Base64 资源**：`0` 处
- **外部 CDN / 远程图片 / 远程字体请求**：`0` 处
- **静态美术文件**：仅 `1` 个（`public/favicon.svg`，`853 B`）
- **代码内矢量与程序化资产模块**：`8` 个核心源文件（SVG 组件、3D 程序化构建器、CSS 视觉令牌）

---

## 二、逐项资产清单、来源授权与技术规格

| 资产编号 | 资产名称 / 模块 | 实际文件位置 | 资产类型与格式 | 分辨率 / 尺寸 / 规模 | 实际用途（逐文件核验） | 来源与授权状态 | 引用校验 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **AST-01** | 应用图标（Favicon） | `public/favicon.svg` → `dist/favicon.svg` | 静态 SVG 矢量图（UTF-8，`853 B`） | `viewBox="0 0 64 64"`（矢量无级缩放） | 浏览器标签页图标；绘制蓝绿渐变圆角底板、高光曲线与白色房屋剪影 | **项目自研代码编写**；无第三方位图或外部素材依赖（团队参赛作品版权归属需随提交材料统一声明） | `index.html:11` 与 `dist/index.html:11` 均通过 `./favicon.svg` 相对路径引用，产物存在且字节一致（`853 B`） |
| **AST-02** | UI 导航与状态图标集（6 枚） | `src/components/Icons.tsx`（`2,360 B`） | React 内联 SVG 组件 | `viewBox="0 0 24 24"`，默认 `20×20` / `18×18`，`strokeWidth="2"`，`currentColor` 继承 | `HomeIcon`（全屋/品牌徽章）、`ControlIcon`（控制中心）、`CarIcon`（车辆页/状态栏）、`AutomationIcon`（自动化页）、`EnvIcon`（环境页）、`HumanIcon`（控制中心人物区） | **项目自研极简几何路径**；无外部图标库（未引入 Lucide/FontAwesome/Iconfont 等第三方图标包） | 6 枚图标 **100% 全部被实际引用**（`Navigation.tsx`、`TopBar.tsx`、`HomePage.tsx`、`ControlCenterPage.tsx`），无闲置/重复图标 |
| **AST-03** | 全屏 Aero 氛围背景 | `src/components/AeroBackdrop.tsx`（`4,544 B`） | React 内联 SVG 背景层 | `viewBox="0 0 1440 900"`，`preserveAspectRatio="xMidYMid slice"` | 全页底层 Frutiger Aero 天空太阳光晕、双极光光带、草坪地平线与 4 枚半透明水珠 | **项目自研矢量路径与渐变** | 由 `App.tsx` 挂载渲染，`aria-hidden="true"`，无外链引用 |
| **AST-04** | 2D 等距智能公寓完整矢量场景 | `src/components/ApartmentIsoSvg.tsx`（`66,640 B`） | React 内联 2:1 等距投影 SVG 场景 | 基准 `BASE_VIEWBOX = { x:96, y:26, w:654, h:444 }`，支持 `1.0×`–`2.4×` 缩放平移 | WebGL 不可用/故障降级或用户切至 2D 时的交互主场景：5 房间地板/墙体、生态水池、家具、10 台可点击设备、人物头像、DormEV 车体与充电线缆 | **项目自研程序化等距 SVG** | 由 `HomePage.tsx:181` 在 `runtimeRenderMode === 'svg_fallback'` 时挂载；与 3D 共享同一套 `DormOSCore` 状态与 `entityVisibility` 契约 |
| **AST-05** | 车辆详情页侧视 EV 矢量插画 | `src/pages/CarPage.tsx:68-205` | React 内联 SVG 插画 | `viewBox="0 0 460 185"`（自适应容器宽度） | 车辆页实时状态可视化：DormEV 侧身、座舱玻璃、车内人物剪影、座舱空调气流、大灯光束、家充桩与流动充电线 | **项目自研矢量路径** | 仅在 `CarPage.tsx` 渲染，纯前端状态驱动，无外部图片 |
| **AST-06** | 3D 程序化公寓建筑、家具、水池与雨景 | `src/scene3d/builders/apartmentBuilder.ts`（`27,701 B`） | Three.js 程序化几何体 + 顶点色合并网格 + `LineSegments` | `12×13` 逻辑网格；1 张 `1024×1024` `PCFShadowMap`；90 条雨滴 `LineSegments` | 3D 公寓底座、外墙/内隔断、门洞、玻璃窗、家具（床/书桌/L型沙发/茶几/盆栽）、水池反射面、车位虚线、5 块可拾取地板、4 盏环境/太阳光源与雨天粒子 | **项目自研 Three.js 程序化几何**；底层依赖 `three@^0.187.0`（MIT License） | 由 `DormScene3DEngine.ts:305` 构建并挂载，含完整 `disposeResources()` 及 `RISK-03` 异常回滚 |
| **AST-07** | 3D 程序化 10 台智能设备与 `CanvasTexture` 贴图 | `src/scene3d/builders/devicesBuilder.ts`（`37,863 B`） | Three.js 程序化网格 + 运行时 2D Canvas 纹理（4 张 `CanvasTexture`） | 柔光光斑贴图 `128×128`（1 张）；电视/书房显示器频道贴图 `256×144`（3 张：`sky`/`ocean`/`city`）；4 盏室内 `PointLight` | 4 盏灯（灯泡+地面光斑+点光源）、2 台空调（机身+指示灯+气流片）、2 副双开窗帘（布片+阳光投射）、1 台智能电视（3 频道画面）、1 个书房智能插座（含联动显示器画面）、1 个人体传感器脉冲环 | **项目自研程序化几何与 Canvas 2D 绘图**；无任何外部贴图文件 | 由 `DormScene3DEngine.ts` 构建并管理；4 张 `CanvasTexture` 显存占用极低（未压缩约 `508 KB`，含 Mipmap 约 `677 KB`），统一由 `disposeResources()` 释放 |
| **AST-08** | 3D 虚拟人、DormEV 车辆与充电脉冲粒子 | `src/scene3d/builders/entitiesBuilder.ts`（`45,341 B`） | Three.js 程序化分段角色模型 + 车辆模型 + 1 个 `InstancedMesh` | 虚拟人（头/躯干/四肢/脚底状态环）、DormEV（车身/物理玻璃座舱/四轮/大灯/气流）、壁挂桩+充电缆+3 枚能量球（`InstancedMesh` 单次 Draw Call） | 3D 场景中的动态人物寻路/7 种姿态动画、车辆出入库/停泊/充电/座舱空调/解锁大灯表现 | **项目自研程序化 3D 网格** | 由 `DormScene3DEngine.ts` 构建并管理；遵循 `AUD-007` 隐身与不可拾取契约，含 `InstancedMesh.dispose()` 单次释放 |
| **AST-09** | Frutiger Aero / Aqua 玻璃拟态视觉样式与字体栈 | `src/styles/tokens.css`、`src/styles/global.css`、`src/styles/scene3d.css` | CSS Custom Properties、线性渐变、`backdrop-filter`、关键帧动画 | CSS 打包总计 `37.74 kB`（gzip `7.82 kB`） | 玻璃拟态面板、Aqua 凝胶按钮、状态动画（气流/充电流动/传感器脉冲/双闪提示）、3D 投影 HTML 标签样式、字体栈 | **项目自研 CSS**；视觉风格致敬 Frutiger Aero / Vista Aero / Aqua 经典设计语言，未使用任何受版权保护的操作系统位图或商标。字体栈声明 `'Frutiger', 'Segoe UI', 'MiSans', 'Microsoft YaHei', 'PingFang SC', system-ui, -apple-system, sans-serif` 为**纯操作系统本地回退声明**，未打包或再分发任何商业字体文件 | `src/main.tsx` 静态导入，构建后合并为 `dist/assets/index-BAXPXB-f.css` |

### 授权与第三方依赖说明
- 运行时第三方库仅 `react`（`^19.0.0`，MIT）、`react-dom`（`^19.0.0`，MIT）、`three`（`^0.187.0`，MIT）。
- **关于项目自研美术/矢量资产的参赛归属确认（待确认项）**：上述 `AST-01` – `AST-09` 均由本项目源码直接生成，未发现外部拷贝文件；如赛事要求单独签署原创设计声明，需由项目作者在参赛材料中统一确认（本审查不代签法律授权声明）。

---

## 三、文件引用、缺失/重复/无效资产核查

| 核查项目 | 核查方法 | 核查结果 |
| :--- | :--- | :--- |
| 静态路径引用正确性 | 检查 `index.html`、`dist/index.html`、`vite.config.ts` 及 `dist/` 目录 | **PASS** — `base: './'` 生效，`./favicon.svg`、`./assets/index-Bsg9ZPHL.js`、`./assets/index-BAXPXB-f.css` 全部存在且一一对应 |
| 缺失资产（Broken Links） | 全局检索 `<img`、`url(`、`Loader`、`favicon` | **PASS** — 0 处断链或缺失资源 |
| 重复 / 冗余资产 | 核对 `public/`、`src/components/Icons.tsx` 与各页面组件引用 | **PASS** — 6 枚图标全部被引用；无重复图片/贴图文件；`dist/` 仅含 4 个必要产物且无 `.map` |
| 外部网络隐性资产 | 正则扫描 `dist/index.html`、`dist/assets/*.css`、`dist/assets/*.js` 中所有 `https?://` | **PASS** — 仅包含 W3C XML/SVG 标准命名空间字符串（`http://www.w3.org/2000/svg` 等）与 React 生产错误码文档链接（`https://react.dev/errors/`），0 处外部字体/图片/CDN/API 请求 |

---

## 四、加载失败与降级处理审查

1. **WebGL 不可用 / 初始化失败 / 上下文丢失（`DormScene3DEngine.ts` + `renderModeContext.tsx`）**：
   - 自动平滑降级至 2D 矢量场景 `ApartmentIsoSvg.tsx`，顶部显示非阻塞提示胶囊，若环境支持 WebGL 则提供“恢复 3D”按钮；相关机制已通过 `S6-03`、`M62-06`、`M62-07` 自动化回归验证。
2. **3D 程序化 `CanvasTexture` 创建失败降级（`devicesBuilder.ts:191-219`）**：
   - 当运行环境无 `document` 或 `canvas.getContext('2d')` 返回 `null` 时，`createRadialGlowTexture()` 与 `createTvChannelTexture()` 均安全返回 `null` 而**不会抛错**。
   - **实际降级表现（观察记录 ART-04）**：
     - `glowTexture === null` 时，地面光斑由柔边径向光晕退化为半透明实心圆面（可正常渲染，边缘略硬）。
     - `tvTextures[key] === null` 时，电视与书房显示器屏幕 `map/emissiveMap` 为 `null`，退化为纯色高亮面板（不崩、不黑屏，但无频道图案）。
3. **字体不可用降级（`tokens.css:69-70`）**：
   - 若用户设备未安装 `'Frutiger'` 或 `'MiSans'`，浏览器自动回退至 `'Segoe UI'` / `'Microsoft YaHei'` / `'PingFang SC'` / `system-ui` / `sans-serif`，无 FOIT 闪白风险，也不触发网络加载失败。
4. **`backdrop-filter` 不支持浏览器降级（`tokens.css:23` + `global.css:116`）**：
   - 通过 `@supports (backdrop-filter: blur(14px))` 渐进增强，不支持毛玻璃的旧环境回退到不透明度 `0.92` 的 `--aero-glass-fallback` 浅色背景，保证文字对比度可读。
5. **减弱动态效果（`prefers-reduced-motion: reduce`）**：
   - `global.css:2249`、`DormScene3DEngine.ts:116` 与 `ApartmentIsoSvg.tsx:139` 均适配减弱动画，镜头过渡切为 0ms 即时到位。

---

## 五、2D 与 3D 场景资产一致性审查（实事求是记录差异）

总体上，2D（`ApartmentIsoSvg.tsx`）与 3D（`apartmentBuilder.ts` / `devicesBuilder.ts` / `entitiesBuilder.ts`）共享同一套业务状态（`DormOSCore`）、同一套 5 房间逻辑网格（`12×13`）、同一套 10 台设备开关/色温/空调模式配色逻辑、同一套 `AUD-007` 人车可见性契约（`resolveEntityVisibility`）。

但逐行对比源码后，明确存在以下 **3 项 2D/3D 视觉资产差异**（按要求如实记录，不隐藏，也不擅自修改未授权范围内的代码）：

| 差异编号 | 差异现象 | 3D 表现 | 2D SVG 表现 | 影响评估 | 建议 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ART-01** | 昼夜光照与雨天天气表现差异 | `apartmentBuilder.ts` 实时根据 `simMinutes`（24h 连续昼夜/18:10 黄昏）调整 4 盏光源色温强度，并在 `weather === 'rainy'` 时渲染 90 条雨滴 `LineSegments` | `ApartmentIsoSvg.tsx` 未订阅 `simMinutes` 与 `weather`（遵循 `AUD-011` 避免 1Hz 重渲染），无雨滴动画且窗外 `windowSky` 渐变在夜间/雨天仍保持浅蓝晴空色 | **低–中（视觉降级差异）**：业务状态一致，但在 2D 降级模式下切换天气或昼夜时段时，画布本身氛围变化不如 3D 直观 | 若后续迭代需增强 2D 降级观感，可在 `ApartmentIsoSvg` 外层或低频时段区间（非 1Hz）叠加轻量 CSS/SVG 昼夜与雨天覆盖层 |
| **ART-02** | 客厅电视 3 频道画面区分度差异 | `devicesBuilder.ts` 绘制 3 张独立 `256×144` `CanvasTexture`（晴空自然 / 海洋珊瑚 / 夜景都市）随频道切换 | `ApartmentIsoSvg.tsx:1554-1560` 对所有播放中频道统一使用单一 `url(#tvVista)` 渐变，无法从 2D 画面直接区分频道 | **低（表现细节）**：控制面板与 3D 均正确反映频道，仅 2D 屏幕渐变未分频道 | 后续可在 `ApartmentIsoSvg` 增加 `tvOcean` / `tvCity` 2 组轻量 `<linearGradient>` 即可与 3D 对齐 |
| **ART-03** | 书房智能插座 `plug_study` 2D/3D 锚点轻微差异 | 经 `ADV-11` 修复后，3D 插座实体位于书桌玻璃台面 `(10.22, 1.065, 1.88)` | `ApartmentIsoSvg.tsx:1286-1297` 中 `plug_study` 仍以文字胶囊形态绘制在书桌右侧 `pt(11.1, 1.9, 0.9)` 处 | **极低（布局风格差异）**：2D 侧重热区不遮挡书桌显示器，3D 侧重物理贴合桌面；两者均准确绑定 `plug_study` | 当前可接受；若要求 2D/3D 坐标像素级一致，可在下一阶段微调 2D 胶囊锚点至 `(10.2, 1.85, 1.05)` |

---

## 六、移动端显示与资源体积 / 性能影响评估

| 维度 | 实测指标 / 代码核查 | 风险评估与说明 | 状态 |
| :--- | :--- | :--- | :--- |
| **生产包体体积** | `dist/assets/index-Bsg9ZPHL.js` = `1,046.47 kB`（gzip `283.14 kB`）；CSS = `37.74 kB`（gzip `7.82 kB`）；`favicon.svg` = `853 B` | Three.js 完整打包进单一 chunk（Vite 提示 > 500 kB 警告）。离线局域网演示可接受，但弱网移动首屏解析开销偏大（对应 `RISK-01`） | 建议后续阶段对 `Apartment3DViewport` 采用动态 `import()` 懒加载拆分 3D chunk |
| **纹理显存占用** | 4 张程序化 `CanvasTexture`（1×`128²` + 3×`256×144`）≈ `508 KB` 原始 RGBA（含 Mipmap ≈ `677 KB`） | **极低**，远低于移动端 WebGL 纹理预算 | `VERIFIED (Automated)` |
| **渲染分辨率与阴影开销** | DPR 上限钳制为 `Math.min(devicePixelRatio, 2)`；`antialias: true`；`PCFShadowMap` `1024×1024`；90 条雨滴 + 1 个 `InstancedMesh`（3 实例）；离线/切页 `0 rAF/s` | 中高端手机预计流畅；低端移动 GPU 在 `1024²` 阴影 + MSAA + 多层 CSS `backdrop-filter: blur(10px–18px)` 叠加时可能掉帧（对应 `RISK-01`） | `PENDING_BROWSER_VERIFICATION`（需真机实测帧率与发热） |
| **移动端矢量清晰度与安全区** | 所有图标与 2D 场景均为纯矢量 SVG；`tokens.css` 与 `global.css` 适配 `env(safe-area-inset-*)` 与 `<= 760px` Bottom Sheet 布局 | 任意 DPR 屏幕下矢量无锯齿；字体依赖系统自带 CJK 字体，需在 iOS Safari / Android Chrome 真机复核排版与截断情况 | `PENDING_BROWSER_VERIFICATION` |

---

## 七、本专项审查结论

1. **合规与离线交付性**：DormOS 无任何外部位图/模型/字体 CDN 依赖，无断链、无冗余死资产、无未释放纹理资源（已由 `M62-03`、`M63-03`、`ADV-R03` 覆盖）。
2. **如实记录的改进建议（非阻塞，未擅自改码）**：
   - `ART-01` / `ART-02` / `ART-03`：2D 降级模式与 3D 在昼夜天气、电视 3 频道渐变、插座锚点上的视觉表现差异。
   - `ART-06`（关联 `RISK-01`）：生产 JS 单包 `1,046.47 kB` 与移动端毛玻璃叠加 WebGL 的真机性能实测。
   - 团队参赛原创美术版权声明需随正式提交材料确认。
3. 本轮审查未修改任何生产代码或美术资产文件。
