# DormOS · 3D 美术资产来源与授权台账（Asset Licenses & Provenance）

> 本文件记录 `public/models/` 下所有真实 3D 模型（`.glb` / `.gltf`）及配套解码器的来源、作者、许可证、文件信息、修改说明与署名要求。
> **核心原则**：所有资产均采用离线本地托管（0 外部 CDN 请求），严格如实记录来源，不冒充官方资产，不隐瞒第三方署名义务。

---

## 一、已入库 3D 模型清单

| 资产路径 | 绑定业务设备 | 来源类型 | 作者 / 出品方 | 许可证与许可链接 | 原始文件规格与校验 | 署名与使用说明 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `public/models/appliances/ac_wall_unit.glb` | `ac_living` + `ac_bedroom`（M6-A1b 起双实例共享；M6-A2 起启用 `mergeStaticSameMaterialMeshes` 运行期同材质合并：`13→5` 网格，经 `GlbAssetRegistry` 引用计数复用同一几何缓冲，材质按实例克隆） | **项目原创自研（glTF 2.0 二进制）**；由可复现脚本 `scripts/generate_ac_glb.mjs` 经 Three.js `GLTFExporter` 生成 | DormOS 开发团队（原创建模） | 项目原创（MIT / 参赛作品原创资产） | 大小 `79,688 B`（`77.82 KB`）；磁盘 `13` 网格 / `9` 几何体 / `5` 材质 / `1,108` tris（运行期同材质合并为 `5` 网格）；真实米制尺寸 `0.92m × 0.278m × 0.213m`，前向 `+Z`、背面贴墙 `-Z` | 100% 离线自研，无第三方版权/商标/署名风险；运行时经 `fetch + 动态 import GLTFLoader.parseAsync` 异步加载并执行等比 AABB 归一化与墙面贴合（客厅 `wall_north`，卧室旋转 90° 后 `wall_west`）。 |
| `public/models/furniture/sofa_l_living.glb` | 客厅 L 型沙发（`furniture_sofa_main` + `furniture_sofa_chaise` 契约区） | 项目原创自研；`scripts/generate_m6_a1b_assets.mjs` | DormOS 开发团队 | 项目原创（MIT） | `280,868 B`；M6-A2 合并优化为 `1` 网格 / `1` 顶点色 PBR 材质 / `3,760` tris；`3.12 × 0.857 × 2.27 m` | 无署名义务 |
| `public/models/furniture/coffee_table_living.glb` | 客厅茶几（`furniture_coffee_table`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `176,964 B`；M6-A2 合并为 `2` 网格（金属/层板合并 + 玻璃顶面）/ `2` 材质 / `2,088` tris；`1.72 × 0.539 × 0.90 m` | 无署名义务 |
| `public/models/furniture/bed_bedroom.glb` | 卧室床（`furniture_bed`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `368,800 B`；M6-A2 合并优化为 `1` 网格 / `1` 材质 / `4,872` tris；`3.02 × 1.15 × 2.52 m` | 无署名义务 |
| `public/models/furniture/nightstand_bedroom.glb` | 卧室床头柜（`furniture_nightstand`，顶面 `y≈0.66` 承载台灯） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `67,208 B`；M6-A2 合并优化为 `1` 网格 / `1` 材质 / `932` tris；`0.74 × 0.61 × 0.724 m` | 无署名义务 |
| `public/models/furniture/desk_study.glb` | 书房书桌 + 显示器外壳（`furniture_study_desk`，玻璃台面顶 `y≈0.975` 承载插座/台灯） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `234,944 B`；M6-A2 合并为 `2` 网格（支架/外设合并 + `desk_aero_glass_top`）/ `2` 材质 / `2,892` tris；`3.04 × 2.10 × 1.30 m` | 无署名义务 |
| `public/models/furniture/chair_study.glb` | 书房人体工学椅（`furniture_study_chair`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `236,924 B`；M6-A2 合并优化为 `1` 网格 / `1` 材质 / `3,012` tris；`0.70 × 1.18 × 0.677 m` | 无署名义务 |
| `public/models/lighting/lamp_table_aero.glb` | `light_bedroom` + `light_study`（双实例共享） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `29,580 B`；`2` 网格 / `2` 材质 / `704` tris；`0.40 × 0.481 × 0.40 m` | 灯罩材质 `lamp_emissive_shade` 按实例克隆并随亮度/色温联动 |
| `public/models/lighting/lamp_pendant_aero.glb` | `light_living` + `light_entryway`（双实例共享） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `47,472 B`；`2` 网格 / `2` 材质 / `1,068` tris；`0.68 × 0.205 × 0.68 m` | 同上 |
| `public/models/furniture/tv_console_living.glb` | 客厅电视柜（`furniture_tv_console`，顶面 `y≈0.52` 承载 `tv_living`） | 项目原创自研（M6-A2）；`scripts/generate_m6_a2_assets.mjs` | DormOS 开发团队 | 项目原创（MIT） | `115,912 B`；`1` 网格 / `1` 材质 / `1,632` tris；`0.845 × 0.47 × 2.12 m` | 无署名义务 |
| `public/models/appliances/tv_living_frame.glb` | 客厅智能电视支架与超窄边框外壳（`tv_living`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `107,092 B`；`1` 网格 / `1` 材质 / `1,484` tris；`0.44 × 1.35 × 2.049 m` | 与合并双面 `CanvasTexture` 屏幕协同，零遮挡零 Z-fighting |
| `public/models/furniture/shoe_cabinet_entryway.glb` | 玄关百叶鞋柜（`furniture_entryway_shoe_cabinet`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `184,276 B`；`1` 网格 / `1` 材质 / `2,568` tris；`1.78 × 1.03 × 0.528 m` | 严格避开玄关门洞与 25 组跨房间寻路路径 |
| `public/models/furniture/welcome_mat_entryway.glb` | 玄关迎宾地垫（`welcome_mat_entryway`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `91,032 B`；`1` 网格 / `1` 材质 / `1,252` tris；`1.34 × 0.0365 × 1.44 m` | 无署名义务 |
| `public/models/decor/planter_living_aero.glb` | 客厅生态陶瓷绿植（`furniture_living_planter`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `200,852 B`；`1` 网格 / `1` 材质 / `2,520` tris；`0.716 × 1.171 × 0.701 m` | 无署名义务 |
| `public/models/decor/balcony_greenery_aero.glb` | 阳台露台竹丛与生态绿植（`balcony_greenery`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `224,224 B`；`1` 网格 / `1` 材质 / `2,764` tris；`1.74 × 1.208 × 2.433 m` | 严格贴合露台西北侧，零侵入 `eco_water_pond` 水面 |
| `public/models/appliances/wallbox_ev_charger.glb` | 车库智能充电桩外壳（`furniture_ev_wallbox`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `82,968 B`；`1` 网格 / `1` 材质 / `1,144` tris；`0.52 × 1.32 × 0.255 m` | 保留既有 `wallboxLed` 与充电电缆接口对齐 |
| `public/models/vehicles/dorm_ev_aero.glb` | 专属车位智能纯电轿跑 `DormEV Aero 1`（`entity_dorm_ev_root`） | 项目原创自研（M6-A3 P0）；`scripts/generate_m6_a3_ev_asset.mjs` | DormOS 开发团队 | 项目原创（MIT） | `326,188 B`（`318.54 KB`）；`7` 网格（`ev_aero_body` + `ev_aero_glass_canopy` + `ev_aero_headlights` + 4 独立轮毂 `ev_wheel_{fl,fr,rl,rr}`）/ `4` 唯一几何体 / `4` 材质 / `6,604` tris；`3.54 × 1.23 × 1.528 m`，前向 `-X`、轮胎底面贴地 `Y=0` | 100% 原创无品牌版权/商标风险；兼容既有车内乘员、座舱空调气流、大灯锁车反馈、4 轮行进旋转与充电口电缆衔接 |
| `public/models/characters/linqi_human.glb` | 住宅虚拟人物“林栖”骨骼绑定角色（`entity_human_root`） | Kenney `Animated Characters 1`（`Model/characterMedium.fbx` + `Animations/{idle,run}.fbx` + `Skins/Source/survivorMaleB.svg` 衍生商务正装贴图，已将 `1024×1024` PNG 皮肤内嵌于 GLB，零外链） | Kenney / Kay Lousberg（Kenney.nl） | **CC0 1.0**（Public Domain，免署名、可商用、可改绘） | `810,292 B`（`791.30 KB`）；`1` `SkinnedMesh`（`characterMedium`）/ `45` 原生人形骨骼关节 / `1` 材质 / `1,604` tris / `5` `AnimationClip`s（`static`/`idle`/`walk`/`sit`/`drive`）；真实高度 `1.62 m`（脚底贴地 `Y=0`） | 保留原生 45 骨人形骨骼、Rest Pose 与蒙皮权重，消除早期小方块角色风格；加载失败时自动回退程序化人物，全状态机及沙发/书房椅/睡床/车位锚点均已适配验证 |

> **M6-A1b / M6-A2 / M6-A3 / REQ-02 资产来源与合并优化说明**：全库 18 个 `.glb` 资产（合计 `3,665,284 B` ≈ `3.50 MiB`，驱动 21 个场景实例）中，17 个建筑家居车库与整车资产采用**项目原创、可复现脚本生成**（`scripts/generate_ac_glb.mjs`、`scripts/generate_m6_a1b_assets.mjs`、`scripts/generate_m6_a2_assets.mjs`、`scripts/generate_m6_a3_ev_asset.mjs`），1 个虚拟人物资产 `linqi_human.glb` 采用 **CC0 1.0 公有领域 Kenney Animated Characters 1（Kay Lousberg）** 并将商务正装贴图内嵌为自包含 GLB；通过单网格合并与运行期同材质合并将 PC 实测 Draw Calls 保持在 `74–81 < 90`（`characterMedium` 单网格更进一步降低了人物 Draw Call）。第二节外部候选仍保留，如后续获得授权文件可单文件替换。

---

## 二、已核验外部备选资源（尚未入库，供后续替换或 M6-A1b 参考）

| 类别 | 候选名称 | 作者 | 直达页面 URL | 授权协议 | 说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 壁挂空调（可选替换件） | `Indoor air conditioner unit` | Rylae Shylna (`@risteralline`) | `https://sketchfab.com/3d-models/indoor-air-conditioner-unit-d93c5557a9ba46afbb00e35f48343077` | CC Attribution 4.0 (`https://creativecommons.org/licenses/by/4.0/`) | `528` tris / `294` verts；需 Sketchfab 免费账号手动下载。若后续手动下载替换 `ac_wall_unit.glb`，须保留署名：`"Indoor air conditioner unit" (URL) by Rylae Shylna is licensed under CC BY 4.0`。 |
| 现代沙发（M6-A1b 候选） | `Furniture Kit` | Kenney (`KenneyNL`) | `https://kenney.nl/assets/furniture-kit` | CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`) | 140 件低面家具包（含 `.glb`），免署名。 |
| 现代台灯（M6-A1b 候选） | `modern desk lamp` | Jampre | `https://sketchfab.com/3d-models/modern-desk-lamp-bc675034cd454655938fc2973167b5e4` | CC Attribution 4.0 (`https://creativecommons.org/licenses/by/4.0/`) | `148` tris；采用时须署名。 |
| 动画人物（后续专项） | `Universal Base Characters` + `Universal Animation Library` | Quaternius（Tomás Laulhé） | `https://quaternius.com` / `https://quaternius.itch.io/` | CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`) | 原生 `.glb`，免署名。 |
| 小米 SU7（后续专项，排除 Ultra） | `2024_xiaomi_su7_max`（参考） | `007` (`@tangwang920`) | `https://sketchfab.com/3d-models/2024-xiaomi-su7-max-6f09ad1379b34384b6f0e97669d0d3b6` | CC Attribution 4.0 (`https://creativecommons.org/licenses/by/4.0/`) | 第三方社区作品（`~84.6k` tris，需减面并核查来源），**不得冒充小米官方模型**；采用时须保留原作者署名与协议说明。 |
