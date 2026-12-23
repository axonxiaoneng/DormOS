# DormOS 交付后维护报告 v1.0

维护分支为 `codex/dormos-post-delivery-maintenance`，交付基线为 `702a307`。本轮完成 M02、M03，评估 M04 并交付 M05 真机清单。M01 的代码实施取决于产品决策。运行结果见 [测试记录](MAINTENANCE_TEST_REPORT.md)。

| 任务 | Git Commit | 交付状态 |
| --- | --- | --- |
| M01 后台与事件历史 | `33cc974` | 已提交现状分析、影响评估、建议语义与预定回归。需要产品决策。 |
| M02 视觉一致性 | `90fa040` | 已修复并通过核心回归与桌面 Chrome 生产包交互。物理设备体验待复测。 |
| M03 3D 加载 | `04248df` | 已修复并通过核心回归与桌面 Chrome 的联网、加载故障、上下文释放和恢复检查。手机加载耗时和 GPU 表现待复测。 |
| M04 车位外围路径 | `d2895d4` | 已评估，保持业务锚点和路径。 |
| M05 真机清单 | `07f03d7` | 可直接执行。五项均为 `PENDING_DEVICE_VERIFICATION`。 |

## M01 待决策

建议在浏览器进后台时暂停车辆演示，回前台按剩余等待时间继续。应用内导航继续保留演示。建议重置时清除旧领域事件，从本次初始化事件开始，同时保留会话级监听异常诊断与订阅。方案、现有规则的影响与回归范围见 [维护计划](MAINTENANCE_PLAN.md#m01-产品决策报告)。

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
