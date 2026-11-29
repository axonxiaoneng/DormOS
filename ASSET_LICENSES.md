# DormOS · 3D 美术资产来源与授权台账（Asset Licenses & Provenance）

> 本文件记录 `public/models/` 下所有真实 3D 模型（`.glb` / `.gltf`）及配套解码器的来源、作者、许可证、文件信息、修改说明与署名要求。
> **核心原则**：所有资产均采用离线本地托管（0 外部 CDN 请求），严格如实记录来源，不冒充官方资产，不隐瞒第三方署名义务。

---

## 一、已入库 3D 模型清单

| 资产路径 | 绑定业务设备 | 来源类型 | 作者 / 出品方 | 许可证与许可链接 | 原始文件规格与校验 | 署名与使用说明 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `public/models/appliances/ac_wall_unit.glb` | `ac_living`（客厅壁挂智能空调 · M6-A1a 单资产试点） | **项目原创自研（glTF 2.0 二进制）**；由可复现脚本 `scripts/generate_ac_glb.mjs` 经 Three.js `GLTFExporter` 生成 | DormOS 开发团队（原创建模） | 项目原创（MIT / 参赛作品原创资产） | 大小 `79,688 B`（`77.82 KB`）；`13` 个网格、`9` 个唯一几何体（含共享进风格栅几何体）、`5` 个共享 PBR 材质、`1,108` 三角面；真实米制尺寸 `0.92m × 0.278m × 0.213m`，前向 `+Z`、背面贴墙 `-Z` | 100% 离线自研，无第三方版权/商标/署名风险；运行时经 `fetch + GLTFLoader.parseAsync` 异步加载并执行等比 AABB 归一化与墙面贴合。如需替换为第三方模型，直接替换本 `.glb` 文件并同步更新本表即可。 |

---

## 二、已核验外部备选资源（尚未入库，供后续替换或 M6-A1b 参考）

| 类别 | 候选名称 | 作者 | 直达页面 URL | 授权协议 | 说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 壁挂空调（可选替换件） | `Indoor air conditioner unit` | Rylae Shylna (`@risteralline`) | `https://sketchfab.com/3d-models/indoor-air-conditioner-unit-d93c5557a9ba46afbb00e35f48343077` | CC Attribution 4.0 (`https://creativecommons.org/licenses/by/4.0/`) | `528` tris / `294` verts；需 Sketchfab 免费账号手动下载。若后续手动下载替换 `ac_wall_unit.glb`，须保留署名：`"Indoor air conditioner unit" (URL) by Rylae Shylna is licensed under CC BY 4.0`。 |
| 现代沙发（M6-A1b 候选） | `Furniture Kit` | Kenney (`KenneyNL`) | `https://kenney.nl/assets/furniture-kit` | CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`) | 140 件低面家具包（含 `.glb`），免署名。 |
| 现代台灯（M6-A1b 候选） | `modern desk lamp` | Jampre | `https://sketchfab.com/3d-models/modern-desk-lamp-bc675034cd454655938fc2973167b5e4` | CC Attribution 4.0 (`https://creativecommons.org/licenses/by/4.0/`) | `148` tris；采用时须署名。 |
| 动画人物（后续专项） | `Universal Base Characters` + `Universal Animation Library` | Quaternius（Tomás Laulhé） | `https://quaternius.com` / `https://quaternius.itch.io/` | CC0 1.0 (`https://creativecommons.org/publicdomain/zero/1.0/`) | 原生 `.glb`，免署名。 |
| 小米 SU7（后续专项，排除 Ultra） | `2024_xiaomi_su7_max`（参考） | `007` (`@tangwang920`) | `https://sketchfab.com/3d-models/2024-xiaomi-su7-max-6f09ad1379b34384b6f0e97669d0d3b6` | CC Attribution 4.0 (`https://creativecommons.org/licenses/by/4.0/`) | 第三方社区作品（`~84.6k` tris，需减面并核查来源），**不得冒充小米官方模型**；采用时须保留原作者署名与协议说明。 |
