<div align="center">

# DormOS

**人车家全生态智能生活模拟器 · Human-Car-Home Smart Living Ecosystem Simulator**

`React 19` · `TypeScript 5.7` · `Three.js 0.187` · `Vite 6` · `3D WebGL + 2D SVG Fallback` · `Offline First`

<br />

![DormOS 全屋 3D 日间总览](./docs/images/hero-overview-3d.png)

*「晴空 01 智能公寓」3D 交互式人车家全生态实时视图（1440×900 实测截图）*

</div>

---

## 目录 · Table of Contents

- [项目简介与设计理念 · Overview & Design Philosophy](#项目简介与设计理念--overview--design-philosophy)
- [核心功能与交互体验 · Core Features & Interactive Experience](#核心功能与交互体验--core-features--interactive-experience)
- [项目截图与功能展示 · Screenshots & Visual Showcase](#项目截图与功能展示--screenshots--visual-showcase)
- [技术栈与架构设计 · Tech Stack & Architecture](#技术栈与架构设计--tech-stack--architecture)
- [快速开始 · Getting Started](#快速开始--getting-started)
- [项目目录结构 · Project Structure](#项目目录结构--project-structure)
- [第三方素材与授权说明 · Assets & Licensing](#第三方素材与授权说明--assets--licensing)

---

## 项目简介与设计理念 · Overview & Design Philosophy

**DormOS** 是一款面向“人车家全生态”场景的纯前端交互式智能生活模拟器。系统围绕虚拟居民 **林栖**、**晴空 01 智能公寓**（涵盖客厅、卧室、书房、玄关与专属车位五大空间）以及虚拟智能纯电轿跑 **DormEV Aero 1** 构建单一数据源闭环，直观演绎人、车、家在 24 小时生活节律中的实时联动与自动协同。

> **仿真边界说明**：本项目为纯前端智能生活逻辑与空间可视化模拟器，所有家居设备、传感器读数与电动汽车状态均在浏览器本地实时演算，不连接真实物理硬件或远程云端接口。

### 核心设计理念

1. **Frutiger Aero 晴空质感视觉体系**
   - 以天空清透蓝与阳光嫩叶绿为主色盘，搭配玻璃拟态卡片（支持 `backdrop-filter` 渐进降级），页面强制锁定亮色主题（`color-scheme: light only`），确保在系统深色模式下依然保持通透柔和的昼夜光影层次。
   - 根据模拟时间与晴朗、多云、细雨三种天气动态变化室内外光照、色温与雨滴氛围粒子。
2. **离线轻量化与全资产本地托管**
   - 零外部 CDN、零在线字体、零统计或第三方网络脚本；全部内联 SVG 图标与 18 份 `.glb` 3D 模型均本地托管，满足完全离线部署与任意子路径（`base: './'`）运行。
3. **移动竖屏优先，兼顾 PAD 与 PC 大屏**
   - 移动端（`≤ 760px`）采用安全区适配（`viewport-fit=cover` + `env(safe-area-inset-*)`）、顶部安全避让与底部可拖拽玻璃抽屉；PAD 与 PC 宽屏切换为左侧玻璃导航轨与右侧悬浮智能控制面板，保持 `≥ 44×44px` 触控热区。
4. **WebGL 3D 主视角 + 2D 等距 SVG 双模容错**
   - 默认提供可自由环绕、缩放与点击聚焦的 Three.js 3D 交互空间；同时支持用户在「环境」页手动切换至 **2D 节能视图** 释放显存，并在浏览器不支持 WebGL、初始化失败或上下文恢复超时（2 秒）时自动降级至 2D 等距矢量 SVG 视图（`ApartmentIsoSvg`），保证全量功能可用。

---

## 核心功能与交互体验 · Core Features & Interactive Experience

### 1. 五大功能页面 · Five-Page Ecosystem

| 导航入口 | 页面组件 | 核心职责 |
| :--- | :--- | :--- |
| **全屋** | `HomePage` | 默认空间入口（KeepAlive 常驻不销毁 3D 上下文），集成了 3D/2D 交互式公寓视口、房间快捷切换与悬浮智能控制面板。 |
| **控制中心** | `ControlCenterPage` | 人车家全局控制台：展示 7 态行为状态机、房间设备按区筛选、实时估算功耗与 4 大一键场景（晨间唤醒 / 回家舒适 / 离家节能 / 夜间睡眠）。 |
| **车辆** | `CarPage` | **DormEV Aero 1** 虚拟电车控制面板：矢量车身状态展示、电量和续航监测、远程锁车/家充开关、座舱空调温控与一键「人车家出行闭环演示」。 |
| **自动化** | `AutomationPage` | 统一事件驱动规则引擎：查看与启停 8 条联动规则、动态调整优先级（`P10 / P20 / P30`）、过滤运行日志并一键校验防循环护栏。 |
| **环境** | `EnvironmentPage` | 环境实验室：模拟时钟启停与 `1x / 5x / 15x` 流速调节、7 组时段快捷跳转、晴/云/雨天气切换、3D/2D 渲染诊断与本地状态重置。 |

### 2. 3D 交互式公寓与 10 台智能设备 · Interactive 3D Apartment & Devices

公寓总计包含 **5 个功能区域** 与 **10 台可独立调控设备**，并配备客厅全景窗帘、卧室柔光窗帘与玄关人体存在感知反馈：

- **客厅（26 m²）**：客厅吸顶灯（开关 / 亮度 / 2700K–6500K 色温）、客厅新风空调（制冷 / 节能 / 制热 / 送风与目标温度、3D 出风气流可视化）、客厅全景窗帘（0–100% 开合度）、客厅智能电视（开关 / 播放暂停 / 多频道画布屏幕）。
- **卧室（16 m²）**：卧室氛围灯、卧室静音空调、卧室柔光窗帘。
- **书房（12 m²）**：书房护眼灯、书桌智能插座（通断控制与 `12W / 42W / 128W` 负载模拟）。
- **玄关（7 m²）**：玄关迎宾灯、玄关人体存在感知与室外露台水景绿植。
- **专属车位（18 m²）**：智能家充桩（Wallbox）、动态充电电缆光效与 `DormEV Aero 1` 泊车衔接区。

**空间相机与交互细节**：
- **精准拾取优先级**：场景点击遵循 `设备 > 人物 > 车辆 > 房间` 优先级，选中设备后相机平滑聚焦并高亮对应面板卡片。
- **360° 自由环绕与 5 秒自动跟随**：支持拖拽旋转、滚轮/双指及滑块缩放与房间聚焦；无有效操作 5 秒后由 `IdleAutoFollowController` 平滑切回「自主跟随林栖」模式；若用户显式切换为手动控制并调整场景/人/车状态，系统自动锁定手动观察不被打断。

### 3. 虚拟居民「林栖」双模式与 24 小时日程 · Virtual Resident & 24h Schedule

- **双控制模式**：支持 **手动控制**（指定前往任一房间或切换活动状态）与 **自主行动**（按 24 小时日程自动流转）。
- **7 态可解释行为状态机**：`idle`（居家待机）· `walking`（室内移动）· `studying`（专注学习）· `resting`（休憩睡眠）· `leaving`（准备出门）· `driving`（驾车外出）· `returning`（返程归家）。
- **室内寻路与家具互动**：基于 2D 家具碰撞体系实现避障寻路，支持客厅 L 型沙发落座、书房人体工学椅办公、卧室床边平滑卧床/起身及经由玄关大门前往专属车位主驾门上车。

<details>
<summary>点击展开查看 24 小时完整自主日程表（共 11 段）</summary>

| 时段 | 日程标签 | 目标空间 | 行为状态 | 触发核心事件 |
| :--- | :--- | :--- | :--- | :--- |
| `07:00 – 08:00` | 07:00 晨起舒展 | 客厅 | `idle` | `Human.WokeUp` |
| `08:00 – 11:30` | 08:00 书房专注学习 | 书房 | `studying` | `Human.StartedStudying` |
| `11:30 – 13:30` | 11:30 客厅午间休闲 | 客厅 | `idle` | — |
| `13:30 – 15:00` | 13:30 卧室午后小憩 | 卧室 | `resting` | — |
| `15:00 – 15:10` | 15:00 经玄关准备出门 | 玄关 | `leaving` | `Human.LeftHome` |
| `15:10 – 15:20` | 15:10 前往车位上车就绪 | 专属车位 | `leaving`（车内） | `Human.EnteredCar` |
| `15:20 – 18:00` | 15:20 驾车外出办事 | 外出 | `driving`（车内） | `Human.EnteredCar` |
| `18:00 – 18:30` | 18:00 驾车返程近家 | 专属车位 | `returning`（车内） | `Car.ApproachingHome` |
| `18:30 – 20:30` | 18:30 回家客厅放松 | 客厅 | `idle` | `Human.ArrivedHome` |
| `20:30 – 22:30` | 20:30 书房晚间阅读 | 书房 | `studying` | `Human.StartedStudying` |
| `22:30 – 07:00` | 22:30 卧室夜间睡眠 | 卧室 | `resting` | `Human.EnteredBedroomSleep` |

</details>

### 4. 人车家联动与事件驱动自动化引擎 · Event-Driven Automation Engine

系统通过 `DormEventBus` 与 `runEventPipeline` 将人物活动、车辆行程与家居设备统一接入事件总线，内置 **8 条人车家联动规则** 与多重安全护栏：

| 规则名称 | 触发事件 | 默认优先级 | 联动动作摘要 |
| :--- | :--- | :--- | :--- |
| 晨起自然唤醒 | `Human.WokeUp` | `P10` | 拉开窗帘至 85%，卧室与客厅灯光调为自然晨光 |
| 书房专注学习照明 | `Human.StartedStudying` | `P20` | 开启书房 5400K 护眼灯（88%）并通电书桌智能插座（42W） |
| 离家自动节能 | `Human.LeftHome` | `P10` | 关闭灯光 / 电视 / 插座，空调待机，切换离家模式 |
| 上车座舱就绪 | `Human.EnteredCar` | `P20` | 自动开启座舱空调至设定温度，做好行车准备 |
| 归途提前迎宾 | `Car.ApproachingHome` | `P20` | 提前启动客厅 23°C 空调与玄关迎宾灯，做好到家准备 |
| 回家舒适场景 | `Human.ArrivedHome` | `P10` | 关闭座舱空调并锁定车辆，家庭切换回家舒适场景 |
| 归家自动家充补能 | `Human.ArrivedHome` | `P30` | 回家停稳后若电量未满，自动接通家充桩补能 |
| 卧室夜间睡眠 | `Human.EnteredBedroomSleep` | `P10` | 关闭公共区照明与电视，窗帘全合，切换静音睡眠模式 |

**工程可靠性护栏**：
- 规则冷却防抖（`2500ms`），避免同规则高频重复触发；
- 事件递归深度上限 `MAX_EVENT_DEPTH = 4` 与单链队列上限 `MAX_EVENTS_PER_CHAIN = 32`，精准拦截真循环并放行合法下游事件；
- 单监听器异常隔离（`invokeListenerSafely`），最近 50 条日志本地持久化至 `localStorage`（`dormos:v1:state`）；
- 全链路基于 `document.visibilitychange` 感知切后台状态，后台自动暂停模拟时钟并重置帧差；损坏或超限缓存自动清洗恢复，不白屏。

---

## 项目截图与功能展示 · Screenshots & Visual Showcase

> 以下展示图片均取自仓库 `docs/audit/screenshots/` 中的真实浏览器实测截图（已整理至 `docs/images/`）。

### 空间交互与 360° 多视角 · 3D Apartment & Orbit Views

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/images/living-sofa-charging.png" alt="客厅交互、空调气流、智能电视与家充桩充电" />
      <br />
      <sub><strong>客厅交互与家充状态</strong>：沙发落座交互、空调气流粒子、智能电视画面与 EV 充电电缆动态效果</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/images/orbit-360-study.png" alt="360度自由环绕反视角俯瞰书房" />
      <br />
      <sub><strong>360° 自由环绕反视角</strong>：旋转 180° 俯瞰书房工位、卧室与玄关的完整立体建筑关系</sub>
    </td>
  </tr>
</table>

### 人车家闭环交互 · Human-Car-Home Linkage

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/images/car-home-linkage.png" alt="人物行至车位旁并展开车控快捷面板" />
      <br />
      <sub><strong>人车衔接与家充联动</strong>：林栖由室内行至专属车位旁，右侧面板实时切换为 DormEV 车控卡</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/images/car-return-welcome.png" alt="车辆返程前向入位与归家迎宾联动" />
      <br />
      <sub><strong>返程进库与提前迎宾</strong>：车辆前向入库、大灯点亮，同步联动客厅空调与玄关迎宾灯开启</sub>
    </td>
  </tr>
</table>

### 昼夜光影与天气氛围 · Day-Night & Weather Ambiance

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/images/night-lighting-ambiance.png" alt="夜间 23:00 全屋暖光照明与玄关人体存在感知" />
      <br />
      <sub><strong>夜间光影（23:00）</strong>：多光源点亮与暖色温氛围，玄关人体存在传感器实时响应</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/images/rainy-weather-ambiance.png" alt="细雨天气室内照明与电视联动" />
      <br />
      <sub><strong>细雨天气氛围</strong>：雨滴天气渲染与室外自然光衰减，室内护眼灯与智能电视同步照亮空间</sub>
    </td>
  </tr>
</table>

### 多端响应式与 2D 降级容错 · Mobile, PAD & 2D SVG Fallback

<table>
  <tr>
    <td width="25%" align="center">
      <img src="./docs/images/mobile-portrait-collapsed.png" alt="移动端竖屏控制抽屉收起态" />
      <br />
      <sub><strong>手机竖屏（收起态）</strong><br />390×844 聚焦书房学习</sub>
    </td>
    <td width="25%" align="center">
      <img src="./docs/images/mobile-portrait-expanded.png" alt="移动端竖屏底部抽屉展开态" />
      <br />
      <sub><strong>手机竖屏（展开态）</strong><br />底部可拖拽玻璃抽屉调光控电</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/images/tablet-pad-autonomous.png" alt="PAD端1024x768自主日程视角" />
      <br />
      <sub><strong>PAD 端（1024×768）</strong>：左侧导航轨 + 右上角紧凑状态浮窗，人物自主在书房专注学习</sub>
    </td>
  </tr>
  <tr>
    <td colspan="3" align="center">
      <img src="./docs/images/fallback-2d-svg.png" alt="2D 等距矢量 SVG 交互降级视图" width="72%" />
      <br />
      <sub><strong>2D 等距矢量 SVG 视图</strong>：支持用户主动开启节能模式或 WebGL 异常时自动平滑降级，完整保留房间、设备、人物与车辆同步交互</sub>
    </td>
  </tr>
</table>

---

## 技术栈与架构设计 · Tech Stack & Architecture

### 技术栈清单

| 技术层级 | 选型与版本 | 在 DormOS 中的工程实践 |
| :--- | :--- | :--- |
| 前端框架 | `react ^19.0.0`、`react-dom ^19.0.0` | 函数式组件 + KeepAlive 首页视图，拆分为 Core / Clock / Actions Context 降低高频重渲染 |
| 类型系统 | `typescript ^5.7.3` | 严格定义人、车、家、环境、事件与自动化状态契约（`src/types/dormos.ts`） |
| 3D 渲染引擎 | `three ^0.187.0` | 自研 `DormScene3DEngine`：支持 `GLTFLoader` 动态按需加载、`GlbAssetRegistry` 引用计数共享与同材质静态网格合并 |
| 2D 空间渲染 | 原生等距矢量 SVG + CSS Transitions | 零外部图形依赖的 `ApartmentIsoSvg`，作为低功耗选项与 WebGL 容错降级方案 |
| 构建与打包 | `vite ^6.1.0`、`@vitejs/plugin-react ^4.3.4` | `base: './'` 相对路径构建；`manualChunks` 拆分 `three-core` 与 `three-gltf-loader`；`Apartment3DViewport` 懒加载 |
| 样式方案 | 原生 CSS Variables + Glassmorphism | 分层 `tokens.css` / `global.css` / `scene3d.css`，覆盖移动端安全区与横竖屏自适应 |
| 核心回归测试 | `esbuild`（Vite 传递依赖）+ `node:assert/strict` | `tests/core_regression.test.ts` 覆盖存储自愈、状态机、事件防循环、相机矩阵与 3D 资产契约（共 144 项断言） |

### 系统数据流架构

```mermaid
flowchart LR
  Input["用户交互 / 24h自主日程 / 环境时钟"] --> Pipeline["DormEventBus & EventPipeline (深度<=4 / 队列<=32)"]
  Pipeline --> Automation["AutomationEngine (8条规则 P10/P20/P30 + 2500ms冷却)"]
  Automation --> Store["React Unified Store (单一数据源)"]
  Store --> Scene3D["DormScene3DEngine (Three.js WebGL + 本地GLB资产)"]
  Store --> Scene2D["ApartmentIsoSvg (2D矢量降级 / 节能视图)"]
  Store --> Pages["五大页面与悬浮控制面板"]
  Store --> Storage["localStorage 容错持久化 (dormos:v1:state)"]
```

---

## 快速开始 · Getting Started

### 环境要求

- **Node.js**：建议 `18.x` 及以上（支持原生 ESM）
- **包管理器**：`npm`

### 安装与开发运行

```bash
# 1. 安装依赖
npm install

# 2. 启动本地开发服务器（默认 http://127.0.0.1:5173）
npm run dev

# 3. 若需使用手机或平板在局域网真机调试（监听 0.0.0.0:5173）
npm run dev:lan
```

### 类型检查、核心回归测试与构建

```bash
# TypeScript 静态类型检查（tsc --noEmit）
npm run typecheck

# 运行核心回归测试套件（144 项断言）
npm run test:core

# 生产构建（执行 tsc -b && vite build，产物输出至 dist/）
npm run build

# 本地预览生产构建结果（默认 http://127.0.0.1:4173，或使用 preview:lan）
npm run preview
```

> **子路径部署说明**：`vite.config.ts` 已固定 `base: './'`，可直接将 `dist/` 部署于静态服务器根目录或任意二级子路径下运行。

---

## 项目目录结构 · Project Structure

```text
DormOS/
├── index.html                           # 应用入口（viewport-fit=cover，锁定亮色主题，零外链）
├── package.json                         # 脚本命令与依赖声明
├── vite.config.ts                       # Vite 构建配置（base: './'、three 分包策略）
├── tsconfig.json / tsconfig.app.json    # TypeScript 编译配置
├── ASSET_LICENSES.md                    # 3D 美术资产来源与授权台账
├── README.md                            # 项目说明文档
├── public/
│   ├── favicon.svg                      # 本地矢量应用图标
│   └── models/                          # 本地离线托管的 18 个 .glb 3D 模型（共约 3.50 MiB）
│       ├── appliances/                  # 壁挂空调、智能电视外壳、家充桩
│       ├── characters/                  # 骨骼绑定虚拟人物 linqi_human.glb
│       ├── decor/                       # 客厅绿植、露台竹丛绿植
│       ├── furniture/                   # 沙发、茶几、床、床头柜、书桌、人体工学椅、电视柜、鞋柜、地垫
│       ├── lighting/                    # 吸顶灯、台灯
│       └── vehicles/                    # 智能纯电轿跑 dorm_ev_aero.glb
├── src/
│   ├── main.tsx                         # React 挂载入口
│   ├── App.tsx                          # 应用外壳（导航轨、顶部栏、首页 KeepAlive、页面路由）
│   ├── types/dormos.ts                  # 全量人/车/家/环境/事件/自动化类型定义
│   ├── core/                            # 核心领域逻辑（状态机、事件总线、自动化、相机、持久化）
│   │   ├── store.tsx                    # 统一状态容器（Core / Clock / Actions Context 分离）
│   │   ├── initialState.ts              # 初始公寓、10 设备、8 规则与传感器计算
│   │   ├── humanEngine.ts               # 7 态行为状态机与 24h 日程规划器
│   │   ├── eventBus.ts                  # 事件总线（MAX_EVENT_DEPTH = 4，订阅异常隔离）
│   │   ├── eventPipeline.ts             # FIFO 级联事件管道（队列上限 32）
│   │   ├── automationEngine.ts          # 规则优先级调度、冷却防抖与防循环拦截
│   │   ├── cameraController.ts          # 相机视图控制器（总览 / 聚焦 / 跟随）
│   │   ├── camera3DAdapter.ts           # 2D 等距坐标与 3D 透视相机映射适配
│   │   ├── cameraContext.tsx            # 相机会话状态上下文
│   │   ├── idleAutoFollowController.ts  # 5 秒无操作自动切回跟随控制器
│   │   ├── tripDemoController.ts        # 一键人车家出行闭环演示编排器
│   │   ├── renderModeContext.tsx        # 3D/2D 渲染状态机与 WebGL 上下文恢复管理
│   │   ├── entityVisibility.ts          # 实体可见性与外出离家判定
│   │   └── storage.ts                   # localStorage 读写节流、字段清洗与损坏自愈
│   ├── scene3d/                         # Three.js 3D 场景引擎与资产管理
│   │   ├── DormScene3DEngine.ts         # 3D 引擎核心（渲染、灯光、天气、动画与释放）
│   │   ├── assets/gltfAssetLoader.ts    # GlbAssetRegistry 缓存去重、引用计数与同材质合并
│   │   ├── builders/                    # 公寓建筑、设备与人车实体构建器
│   │   ├── collision/                   # 2D 家具碰撞世界与交互安全区
│   │   ├── input/                       # 射线拾取与 3D 拖拽/缩放/微旋转输入控制器
│   │   └── labels/                      # 3D 锚点屏幕投影标签系统
│   ├── components/                      # 通用 UI 与视口组件
│   ├── pages/                           # 五大功能页面
│   └── styles/                          # tokens.css / global.css / scene3d.css
├── scripts/                             # 可复现 3D GLB 资产生成脚本（generate_*.mjs）
├── tests/
│   └── core_regression.test.ts          # 核心回归测试套件（144 项断言）
└── docs/
    ├── phase-0-design.md                # 阶段 0 项目设计与技术验证文档
    ├── images/                          # README 展示配图（整理自实测截图）
    └── audit/                           # 审计报告、核验清单与 52 张原始实测截图
```

---

## 第三方素材与授权说明 · Assets & Licensing

DormOS 坚持 **100% 离线本地托管** 与 **来源可追溯** 原则，完整资产清单与规格校验详见 [ASSET_LICENSES.md](./ASSET_LICENSES.md)：

1. **项目原创自研 3D 模型（17 个 `.glb` 资产，MIT / 参赛作品原创）**
   - 涵盖公寓家具（沙发、茶几、睡床、床头柜、书桌、人体工学椅、电视柜、鞋柜、迎宾地垫）、智能家电与照明（壁挂空调、电视边框、家充桩、吸顶灯、台灯）、生态绿植以及虚拟纯电轿跑 `DormEV Aero 1`（`dorm_ev_aero.glb`）。
   - 均由仓库 `scripts/generate_ac_glb.mjs`、`scripts/generate_m6_a1b_assets.mjs`、`scripts/generate_m6_a2_assets.mjs` 与 `scripts/generate_m6_a3_ev_asset.mjs` 经 Three.js `GLTFExporter` 可复现生成，无第三方商标或未授权品牌模型风险。
2. **第三方 CC0 1.0 开源角色资产（1 个 `.glb` 资产）**
   - 资产路径：`public/models/characters/linqi_human.glb`
   - 原作来源：**Kenney `Animated Characters 1`**（作者：Kenney / Kay Lousberg，[Kenney.nl](https://kenney.nl/)）
   - 授权协议：**CC0 1.0 Universal（Public Domain）**，免署名、可商用、可二次修改。项目已将其衍生商务正装贴图以 PNG 形式内嵌于自包含 GLB 文件中，零外部链接。
3. **代码与图标**
   - 项目内全部 UI 图标均位于 `src/components/Icons.tsx`，采用自绘内联 SVG，未引入第三方图标字体或在线矢量库。
