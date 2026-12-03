# DormOS · 3D 美术资产来源与授权台账（Asset Licenses & Provenance）

> 本文件记录 `public/models/` 下所有真实 3D 模型（`.glb` / `.gltf`）及配套解码器的来源、作者、许可证、文件信息、修改说明与署名要求。
> **核心原则**：所有资产均采用离线本地托管（0 外部 CDN 请求），严格如实记录来源，不冒充官方资产，不隐瞒第三方署名义务。

---

## 一、已入库 3D 模型清单

| 资产路径 | 绑定业务设备 | 来源类型 | 作者 / 出品方 | 许可证与许可链接 | 原始文件规格与校验 | 署名与使用说明 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `public/models/appliances/ac_wall_unit.glb` | `ac_living` + `ac_bedroom`（M6-A1b 起双实例共享，经 `GlbAssetRegistry` 引用计数复用同一几何缓冲，材质按实例克隆） | **项目原创自研（glTF 2.0 二进制）**；由可复现脚本 `scripts/generate_ac_glb.mjs` 经 Three.js `GLTFExporter` 生成 | DormOS 开发团队（原创建模） | 项目原创（MIT / 参赛作品原创资产） | 大小 `79,688 B`（`77.82 KB`）；`13` 个网格、`9` 个唯一几何体（含共享进风格栅几何体）、`5` 个共享 PBR 材质、`1,108` 三角面；真实米制尺寸 `0.92m × 0.278m × 0.213m`，前向 `+Z`、背面贴墙 `-Z` | 100% 离线自研，无第三方版权/商标/署名风险；运行时经 `fetch + 动态 import GLTFLoader.parseAsync` 异步加载并执行等比 AABB 归一化与墙面贴合（客厅 `wall_north`，卧室旋转 90° 后 `wall_west`）。 |
| `public/models/furniture/sofa_l_living.glb` | 客厅 L 型沙发（`furniture_sofa_main` + `furniture_sofa_chaise` 契约区） | 项目原创自研；`scripts/generate_m6_a1b_assets.mjs` | DormOS 开发团队 | 项目原创（MIT） | `266,880 B`；3 网格 / 3 材质 / `3,760` tris；`3.12 × 0.857 × 2.27 m` | 无署名义务 |
| `public/models/furniture/coffee_table_living.glb` | 客厅茶几（`furniture_coffee_table`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `147,708 B`；3 网格 / 3 材质 / `2,088` tris；`1.72 × 0.54 × 0.90 m` | 无署名义务 |
| `public/models/furniture/bed_bedroom.glb` | 卧室床（`furniture_bed`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `371,012 B`；3 网格 / 3 材质 / `4,872` tris；`3.02 × 1.15 × 2.52 m` | 无署名义务 |
| `public/models/furniture/nightstand_bedroom.glb` | 卧室床头柜（`furniture_nightstand`，顶面 `y≈0.66` 承载台灯） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `63,996 B`；2 网格 / 2 材质 / `932` tris；`0.74 × 0.61 × 0.72 m` | 无署名义务 |
| `public/models/furniture/desk_study.glb` | 书房书桌 + 显示器外壳（`furniture_study_desk`，玻璃台面顶 `y≈0.975` 承载插座/台灯） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `197,036 B`；3 网格 / 3 材质 / `2,892` tris；`3.04 × 2.10 × 1.30 m` | 无署名义务 |
| `public/models/furniture/chair_study.glb` | 书房人体工学椅（`furniture_study_chair`） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `238,060 B`；2 网格 / 2 材质 / `3,012` tris；`0.70 × 1.18 × 0.68 m` | 无署名义务 |
| `public/models/lighting/lamp_table_aero.glb` | `light_bedroom` + `light_study`（双实例共享） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `29,580 B`；2 网格 / 2 材质 / `704` tris；`0.40 × 0.48 × 0.40 m` | 灯罩材质 `lamp_emissive_shade` 按实例克隆并随亮度/色温联动 |
| `public/models/lighting/lamp_pendant_aero.glb` | `light_living` + `light_entryway`（双实例共享） | 同上 | DormOS 开发团队 | 项目原创（MIT） | `47,472 B`；2 网格 / 2 材质 / `1,068` tris；`0.68 × 0.21 × 0.68 m` | 同上 |

> **M6-A1b 资产来源说明（如实记录）**：本批次检索了 Kenney Furniture Kit（CC0）、Poly Haven（CC0）、Sketchfab（CC-BY）等来源。Sketchfab 下载需要账号登录（未绕过）；Kenney/Poly Pizza 低模风格偏方块卡通、Poly Haven 偏写实贴图，与现有 Frutiger Aero 程序化建筑及配色难以统一，且需额外贴图内存。因此本批次 6 件家具 + 2 种灯具均采用**项目原创、可复现脚本生成**的 GLB，统一共享色板（珠光白 / Aero 天蓝 / 薄荷绿 / 低金属度拉丝银）、零贴图（顶点色 PBR），每件 2–3 个 Draw Call。第二节外部候选仍保留，如后续获得授权文件可单文件替换。

---

## 二、已核验外部备选资源（尚未入库，供后续替换或 M6-A1b 参考）

| 类别 | 候选名称 | 作者 | 直达页面 URL | 授权协议 | 说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 壁挂空调（可选替换件） | `Indoor air conditioner unit` | Rylae Shylna (`@risteralline`) | `https://sketchfab.com/3d-models/indoor-air-conditioner-unit-d93c5557a9ba46afbb00e35f48343077` | CC Attribution 4.0 (`https://creativecommons.org/licenses/by/4.0/`) | `528` tris / `294` verts；需 Sketchfab 免费账号手动下载。若后续手动下载替换 `ac_wall_unit.glb`，须保留署名：`"Indoor air conditioner unit" (URL) by Rylae Shylna is licensed under CC BY 4.0`。 |
| 现代沙发（M6-A1b 候选） | `Furniture Kit` | Kenney (`KenneyNL`) | `https://kenney.nl/assets/furniture-kit` | CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`) | 140 件低面家具包（含 `.glb`），免署名。 |
| 现代台灯（M6-A1b 候选） | `modern desk lamp` | Jampre | `https://sketchfab.com/3d-models/modern-desk-lamp-bc675034cd454655938fc2973167b5e4` | CC Attribution 4.0 (`https://creativecommons.org/licenses/by/4.0/`) | `148` tris；采用时须署名。 |
| 动画人物（后续专项） | `Universal Base Characters` + `Universal Animation Library` | Quaternius（Tomás Laulhé） | `https://quaternius.com` / `https://quaternius.itch.io/` | CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`) | 原生 `.glb`，免署名。 |
| 小米 SU7（后续专项，排除 Ultra） | `2024_xiaomi_su7_max`（参考） | `007` (`@tangwang920`) | `https://sketchfab.com/3d-models/2024-xiaomi-su7-max-6f09ad1379b34384b6f0e97669d0d3b6` | CC Attribution 4.0 (`https://creativecommons.org/licenses/by/4.0/`) | 第三方社区作品（`~84.6k` tris，需减面并核查来源），**不得冒充小米官方模型**；采用时须保留原作者署名与协议说明。 |
