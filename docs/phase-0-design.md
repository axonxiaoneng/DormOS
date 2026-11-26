# DormOS 阶段 0：项目设计与技术验证文档

> **项目名称**：DormOS — 人车家全生态智能生活模拟器  
> **运行平台**：小米浏览器（手机竖屏优先，同时适配 PAD 与 PC 大屏）  
> **当前阶段**：阶段 0（项目设计与技术验证）

---

## 一、技术方案

### 1.1 技术栈选型

严格遵循轻量化与小米浏览器移动优先原则，不引入重型 3D 引擎、外部 CDN 字体或远程服务依赖：

| 层级 | 选型 | 理由与约束 |
| --- | --- | --- |
| UI 框架 | React 19 + TypeScript 5 | 组件化清晰、强类型保障人车家状态契约一致 |
| 构建工具 | Vite 6 (`base: './'`) | 相对路径输出，确保部署在 `/<作品标识>/` 子路径下正常运行；关闭 `sourcemap` |
| 空间渲染 | 原生等距视角 SVG + CSS 过渡 | 零额外渲染库开销、矢量清晰、支持精细触控命中、移动端低功耗 |
| 样式体系 | 原生 CSS Variables + 响应式布局 | Frutiger Aero 玻璃质感与天空/光影渐变，支持 `backdrop-filter` 降级回退 |
| 状态与事件 | React Context + Reducer + 统一 `DormEventBus` | 单一数据源，禁止页面各自维护设备副本；内置事件深度与冷却防循环 |
| 本地持久化 | `localStorage`（键名 `dormos:v1:state`） | 按作品标识隔离，全链路 `try/catch` 处理配额不足、隐私模式与损坏数据 |

### 1.2 项目目录结构

```text
dormos/
├── index.html                  # viewport-fit=cover，零外链
├── public/
│   └── favicon.svg             # 本地矢量图标
├── docs/
│   └── phase-0-design.md       # 阶段 0 技术方案与架构设计文档
└── src/
    ├── main.tsx                # 应用入口
    ├── App.tsx                 # 主框架：顶部状态栏、页面切换与响应导航
    ├── types/
    │   └── dormos.ts           # 人/车/家/环境/自动化/事件完整 TypeScript 类型定义
    ├── core/
    │   ├── initialState.ts     # 初始公寓、设备、人物、车辆与 6 条核心联动规则
    │   ├── eventBus.ts         # 统一事件总线（带 correlationId 与 depth 防循环保护）
    │   ├── storage.ts          # 命名空间隔离与容错的 LocalStorage 持久化层
    │   └── store.tsx           # 统一状态容器（含 visibilitychange 切后台状态感知）
    ├── components/
    │   ├── Icons.tsx           # 全部内联 SVG 图标（零外部图标库）
    │   ├── TopBar.tsx          # 顶部生态状态胶囊栏（时间、模式、人物/车状态）
    │   ├── Navigation.tsx      # 移动端底部导航栏 / PAD&PC 左侧悬浮导航轨
    │   └── ApartmentIsoSvg.tsx # 阶段 0 等距视角 SVG 智能公寓空间原型
    ├── pages/
    │   ├── HomePage.tsx        # 全屋视图（默认首页）
    │   ├── ControlCenterPage.tsx # 控制中心（统一状态总览框架）
    │   ├── CarPage.tsx         # 车辆页（虚拟电车状态原型）
    │   ├── AutomationPage.tsx  # 自动化页（6 大联动规则与事件总线架构预览）
    │   └── EnvironmentPage.tsx # 环境实验室（模拟时钟、传感器与存储诊断）
    └── styles/
        ├── tokens.css          # Frutiger Aero 设计变量与安全区变量
        └── global.css          # 响应式布局、玻璃卡片、触控热区规范
```

### 1.3 小米浏览器兼容性与接入规范对齐（SKILL.md v1.4.0）

| 规范要求 | 阶段 0 验证与落地方式 |
| --- | --- |
| 相对路径部署 | `vite.config.ts` 固定 `base: './'`，所有静态资源相对引用 |
| 零外部依赖 | 零外链 CDN、零 Google Fonts、零统计/登录/广告脚本，图标全部内联 SVG |
| 手机竖屏优先 + PAD/PC 适配 | 移动端 (`≤ 760px`) 底部安全区导航 + 单栏布局；PAD/PC (`> 760px`) 左侧玻璃导航轨 + 最大宽度 `1200px` 居中容器，避免宽屏拉伸与操作区过远 |
| 安全区与触控 | `viewport-fit=cover` + `env(safe-area-inset-*)`；可点击元素最小命中尺寸 `≥ 44×44px`，兼容 Touch 与 Mouse，不依赖 `:hover` |
| 切后台与稳定性 | 在 `store.tsx` 监听 `document.visibilitychange`，切后台标记 `isPageVisible = false`（后续阶段供时钟、动画与状态机暂停并重置帧差） |
| 本地存储容错 | `storage.ts` 捕获读写异常、校验 `schemaVersion`，数据异常时自动回退至默认状态不白屏 |
| 包体与安全 | 关闭 `sourcemap`，生产产物极轻量化（阶段 0 预计 `< 250KB`），无服务端脚本或禁止文件 |

---

## 二、页面结构与视觉规范

### 2.1 五大核心页面架构

| 页面路由 Key | 中文名称 | 核心定位 | 阶段 0 实现范围 | 后续演进阶段 |
| --- | --- | --- | --- | --- |
| `home`（默认） | 全屋视图 | 空间入口：观察公寓、房间、设备与人物 | 等距 SVG 智能公寓（客厅/卧室/书房/玄关/车库位）、房间点击选中与空间设备位点预览 | 阶段 1 完整设备交互、阶段 3 人物移动动画 |
| `control` | 控制中心 | 全局入口：人车家一屏总览与快捷场景 | 绑定统一 Store 展示人/车/家/环境实时只读快照，验证单数据源 | 阶段 2 双向同步控制与快捷场景按钮 |
| `car` | 车辆 | 生态延伸：虚拟电动汽车状态与控制 | 绑定统一 `CarState` 展示 EV 矢量车体、电量/续航/位置/车锁状态 | 阶段 4 远程控车、充电、上下车与出行闭环 |
| `automation` | 自动化 | 生态大脑：规则管理与触发记录 | 展示 6 条人车家核心联动规则蓝图与事件流管道状态 | 阶段 5 规则引擎执行、开关切换与日志流 |
| `environment` | 环境实验室 | 模拟调控：时钟、天气与传感器 | 展示模拟时钟、天气、温湿度/光照/人体存在传感器及存储重置自检 | 阶段 3/5 实时调节时间倍率、天气与传感器注入 |

### 2.2 Frutiger Aero 视觉规范

- **主色盘**：
  - 天空清透蓝：`#0ea5e9` / `#38bdf8` / `#e0f4ff`
  - 阳光嫩叶绿：`#22c55e` / `#4ade80` / `#dcfce7`
  - 银白金属玻璃：`#f8fbff` / `rgba(255, 255, 255, 0.72)`
  - 晨曦暖光（灯光/晴天点缀）：`#f59e0b` / `#fef3c7`
- **质感层次**：
  - 背景层：天空蓝到薄荷白的自然光照渐变 + 柔和散景光斑（纯 CSS，无重模糊性能负担）。
  - 容器层：半透明磨砂玻璃面板（`rgba(255,255,255,0.74)` + `1px solid rgba(255,255,255,0.85)` 顶部高光描边 + 轻度阴影），在不支持 `backdrop-filter` 的旧浏览器中仍保持清晰可读。
  - 空间层：采用 **2:1 等距投影 SVG** 绘制五区域公寓（客厅、卧室、书房、玄关、地面车库位），内置绿植、玻璃落地窗、阳光投影与水域/蓝天氛围元素。

---

## 三、核心数据结构设计

所有页面严禁自行维护独立状态副本，统一消费 `DormOSState`：

```ts
export interface DormOSState {
  schemaVersion: 1;
  human: HumanState;
  home: HomeState;
  car: CarState;
  environment: EnvironmentState;
  automation: AutomationState;
}
```

### 3.1 `HumanState`（人 — 生态中心）

- `name`: 人物昵称（如 `"林栖"`）
- `roomId`: 当前所在区域 `'living' | 'bedroom' | 'study' | 'entryway' | 'garage' | 'outside'`
- `position`: SVG 空间坐标 `{ x: number; y: number }`
- `activity`: 状态机节点 `'idle' | 'walking' | 'studying' | 'resting' | 'leaving' | 'driving' | 'returning'`
- `controlMode`: `'manual' | 'autonomous'`
- `isPaused`: 自主模式是否暂停
- `inCar`: 是否位于车内
- `scheduleLabel`: 当前日程描述（如 `"07:30 晨起准备"`）

### 3.2 `HomeState`（家 — 生态主体）

- `activeScene`: `'none' | 'morning' | 'home' | 'away' | 'sleep'`
- `devices`: 字典映射（覆盖 5 类核心设备）：
  - `SmartLightDevice`：开关、亮度 (`0-100`)、色温 (`2700-6500K`)
  - `AirConditionerDevice`：开关、目标温度 (`16-30°C`)、模式 (`cool | heat | fan | eco`)、运行态 (`idle | cooling | heating`)
  - `SmartCurtainDevice`：开合比例 (`0-100%`)
  - `SmartTvDevice`：开关、播放状态、频道名
  - `SmartPlugDevice`：开关、实时模拟功率 (`W`)

### 3.3 `CarState`（车 — 生态延伸）

- `modelName`: 虚拟车型名（如 `"DormEV Aero 1"`）
- `location`: `'home' | 'away' | 'approaching'`
- `batteryPercent`: `0-100`
- `estimatedRangeKm`: 续航估算（km）
- `charging`: 是否充电中
- `locked`: 车门是否上锁
- `cabinAcOn` / `cabinTargetTemp`: 车内空调远程状态
- `tripStatus`: `'parked' | 'driving_out' | 'at_destination' | 'returning'`

### 3.4 `EnvironmentState`（环境与传感器）

- `simMinutes`: 模拟时间（`0-1439` 分钟，07:30 = `450`）
- `timeScale`: 模拟流速（`1 | 5 | 15`）
- `isClockRunning`: 时钟是否运行
- `weather`: `'sunny' | 'cloudy' | 'rainy'`
- `outdoorTemp`: 室外温度 (°C)
- `sensors`:
  - `indoorTemp`: 室内温度 (°C)
  - `ambientLux`: 环境光照 (lux)
  - `presence`: 是否检测到有人在家
  - `presentRoomId`: 检测到人体存在的房间

### 3.5 `AutomationState`（自动化与记录）

- `engineEnabled`: 全局自动化开关
- `rules`: `AutomationRule[]`，每条规则包含 `id`、`name`、`enabled`、`triggerEvent`、`priority`（数值越小优先级越高）、`cooldownMs`、`actionSummary`、`lastTriggeredAt`
- `logs`: `AutomationLogEntry[]`（上限 50 条循环队列，含时间、规则名、触发事件、执行结果）

---

## 四、人车家状态与事件关系设计

### 4.1 人物行为状态机

```text
           [起床 / 日程触发]
  Resting ───────────────────▶ Idle ◀───────────────────────┐
     ▲                          │                           │
     │ [入睡/休息]               ▼ [前往目标房间]              │
     └─────────────────────── Walking ──▶ Studying          │
                                │                           │
                                │ [出门指令 / 行程时间]        │
                                ▼                           │
                             Leaving                        │
                                │ [进入车库上车]              │
                                ▼                           │
                             Driving                        │
                                │ [返程接近家中]              │
                                ▼                           │
                            Returning ──────────────────────┘
                                      [进门回到玄关]
```

### 4.2 统一事件流与六大核心联动

所有状态驱动统一经由 `DormEventBus` 派发，页面按钮与人物状态机只发射语义事件，不把跨实体联动逻辑写死在组件中：

| 序号 | 触发事件 (`DormEventType`) | 优先级 | 自动化规则 | 跨实体生态响应 |
| --- | --- | --- | --- | --- |
| 1 | `Human.WokeUp` | P1 (10) | 晨起唤醒场景 | 打开卧室与客厅窗帘至 80%，卧室灯光调为柔和晨光 (4000K / 55%) |
| 2 | `Human.LeftHome` | P1 (10) | 自动离家节能 | 全屋灯光/电视/插座关闭，空调待机，窗帘合拢至 20%，家状态切换为 `away` |
| 3 | `Human.EnteredCar` | P2 (20) | 出行座舱就绪 | 车辆解锁并断开充电，开启座舱空调，车辆进入 `driving_out` 状态 |
| 4 | `Car.ApproachingHome` | P2 (20) | 归途提前迎宾 | 客厅空调提前启动调温，玄关/客厅灯预亮，准备迎接人物到家 |
| 5 | `Human.ArrivedHome` | P1 (10) | 回家舒适场景 | 客厅灯光调至舒适亮度，窗帘按天色调整，家状态切换为 `home`，车回位上锁 |
| 6 | `Human.EnteredBedroomSleep` | P1 (10) | 夜间睡眠模式 | 关闭公共区灯光与电视，拉合窗帘至 0%，空调转静音睡眠温控，家状态切为 `sleep` |

### 4.3 优先级与防循环触发机制（阶段 5 架构预埋）

1. **事件来源标记 (`source`)**：每条事件携带 `source: 'user' | 'human_ai' | 'automation' | 'system'`；自动化产生的动作默认不再次触发普通规则，除非显式声明允许链式触发。
2. **传播深度上限 (`MAX_EVENT_DEPTH = 4`)**：`DormEventBus` 自动跟踪 `correlationId` 与 `depth`，超过深度阈值直接拦截并记录告警，彻底杜绝 `A → B → A` 死循环。
3. **规则优先级 + 冷却窗口 (`priority` + `cooldownMs`)**：同一事件命中多条规则时按 `priority` 升序稳定执行；每条规则在 `cooldownMs` 冷却期内不会重复触发。
4. **幂等更新**：动作执行前比对目标状态，状态已满足时不重复发射 `Device.Changed` 事件。

---

## 五、阶段 0 验收自检

- [x] 技术方案、目录架构与小米浏览器接入规范对齐
- [x] 5 大页面结构与手机/PAD 响应式导航落地
- [x] `HumanState` / `HomeState` / `CarState` / `EnvironmentState` / `AutomationState` 统一类型与单数据源 Store 就绪
- [x] `DormEventBus` 事件契约与防循环结构就绪
- [x] 等距 SVG 智能公寓基础空间可在浏览器正常渲染与交互选中房间
- [x] 生产构建通过，零外链 CDN，支持相对路径静态服务访问
