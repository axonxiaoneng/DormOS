# DormOS 交付后维护报告 v1.0

维护分支为 `codex/dormos-post-delivery-maintenance`，交付基线为 `702a307`。本轮完成 M01、M02、M03，评估 M04 并交付 M05 真机清单。运行结果见 [测试记录](MAINTENANCE_TEST_REPORT.md)。

| 任务 | Git Commit | 交付状态 |
| --- | --- | --- |
| M01 后台与事件历史 | `33cc974`（分析）、`86a4175`（实现） | 产品已批准。已修复并通过核心回归与桌面 Chrome 真标签页切换。 |
| M02 视觉一致性 | `90fa040` | 已修复并通过核心回归与桌面 Chrome 生产包交互。物理设备体验待复测。 |
| M03 3D 加载 | `04248df` | 已修复并通过核心回归与桌面 Chrome 的联网、加载故障、上下文释放和恢复检查。手机加载耗时和 GPU 表现待复测。 |
| M04 车位外围路径 | `d2895d4` | 已评估，保持业务锚点和路径。 |
| M05 真机清单 | `07f03d7` | 可直接执行。五项均为 `PENDING_DEVICE_VERIFICATION`。 |

## M01 后台与事件历史

原协调器的计时器独立于页面可见性，后台可能继续改变人物、车辆和自动化状态。现在进后台时暂停待执行步并保存剩余前台等待时间。返回后从该步继续，已发生的动作及联动保留，后台时间不补算。应用内导航可继续观看演示。模拟时钟和充电回调在执行前也检查当前页面可见性。

原重置重建 Store 却沿用旧事件历史。现在派发器处理重置时，在上一批事件发完后清空领域事件历史，从本次 `System.Initialized` 起重新记录。监听异常诊断和订阅仍跨重置保留，自动化配置与运行日志按原重置规则回到默认值。方案背景见 [维护计划](MAINTENANCE_PLAN.md#m01-产品决策报告)。

修改文件为 `src/core/tripDemoController.ts`、`src/core/store.tsx`、`src/core/eventBus.ts`、`tests/core_regression.test.ts`。

## M02 视觉一致性

| 编号 | 修改前 | 修改后 |
| --- | --- | --- |
| ART-01 | SVG 窗景和地面光束只用固定晴天渐变。 | SVG 的窗景按昼夜、晨昏及天气上色，雨天加静态雨线，夜间消隐日照光束。时钟订阅局限于 SVG 环境定义小组件，时段和天气相同则复用渐变，保留 SVG 的平面构图、设备灯光与轻量渲染。 |
| ART-02 | SVG 三个播放频道共用同一张渐变，暂停时改成单色。 | 两种渲染复用频道映射。SVG 用三套渐变，暂停保留所选画面并弱化亮度，关机则息屏。 |
| ART-03 | SVG 功率标记锚点在书桌边界外。3D 插座已经通过 ADV-11。 | 平面锚点与 3D 共用 `(10.22, 1.88)`，功率胶囊底部落在 SVG 桌面，保留点选、选中态及通断电时显示器联动。3D 高度和拾取范围沿用原值。 |

修改文件为 `src/components/ApartmentIsoSvg.tsx`、`src/core/sceneAppearance.ts`、`src/scene3d/builders/apartmentBuilder.ts`、`src/scene3d/builders/devicesBuilder.ts`、`tests/core_regression.test.ts`。

## M03 3D 加载

基线已有动态导入和三个可分开的 3D JS chunk。实际 2D 冷启动已跳过 Three.js 和 GLB。问题出现在两个入口。切「环境 → 自动 3D 视图」时，后台保活 Home 提前下载 3D 模块。3D chunk 拉取失败时，原 `React.lazy` 将拒绝传播到应用树，生产浏览器出现空白页。

动态导入现由 Home 的可见条件启动。首次选择 3D 后，回到「全屋」才发起场景代码请求。场景组件加载成功后可复用，切往其他页面的现有实例停帧保活。切 2D 后卸载场景并释放上下文。模块下载失败时进入现有 SVG 交互视图，提供「重新加载页面」重试，借新文档重新解析失败的模块。WebGL 初始化或上下文丢失沿用原有降级行为。

保留 Vite、Three.js 和 GLTF Loader 的现有分包。默认 3D 首页仍需下载这些运行时代码。主入口构建尺寸略增，收益集中在 2D/非 Home 路径和下载失败时的可用性。硬件移动端加载、耗电和发热待 BV-09 实测。

修改文件为 `src/pages/HomePage.tsx`、`src/pages/EnvironmentPage.tsx`、`src/core/renderModeContext.tsx`、`tests/core_regression.test.ts`。本地模型、授权清单与 LocalStorage 键和结构沿用基线。

## M04 / M05

M04 的 `(10.6, 11.2)` 在停车时有可复现的路径缺口。当前交互仅用固定锚点，因此选择保留既有实现。探针矩阵与新增节点的成本见 [维护计划](MAINTENANCE_PLAN.md#m04-车位外围寻路评估)。

M05 的设备条件、操作、预期、失败判据和记录表见 [真机验收清单](MAINTENANCE_DEVICE_CHECKLIST.md)。项目发起人负责物理设备签核。
