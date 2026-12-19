# v1 MVP · 途演（Wayplay）— 实施计划（plan）

> 回答「准备怎么做」。规格与合同见 [spec.md](./spec.md)；任务排期见 [tasks.md](./tasks.md)。

---

## 1. 总体架构

基于 `@fsiaonma/elpis` 2.1.5 单体全栈运行（NestJS 12 + Vite 8 + Vue 3 + Pinia + LangGraph）：

```text
┌──────────────────────────────────────────────────────────────────┐
│                     Browser · /view/sandbox                      │
│  ┌────────────────┐  ┌──────────────────┐  ┌──────────────────┐  │
│  │  MapEngine     │  │  Pinia Store     │  │  PlaybackEngine  │  │
│  │ (AMap / Canvas │◀─┤  (tripStore)     │◀─┤  (rAF 30s loop + │  │
│  │  fallback)     │  │  SSE consumer    │  │   sky filter)    │  │
│  └────────────────┘  └────────▲─────────┘  └──────────────────┘  │
│         ▲                     │ HTTP / SSE                       │
│  HUD / Timeline Dock / Agent Feed (Vue 3, no chatbox)            │
└───────────────────────────────┼──────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────┐
│                     Elpis Server (NestJS 12)                     │
│  TripController (/api/trip/*)  ──▶  apiSignVerify 兼容/白名单     │
│        │                                                         │
│        ├──▶ TripOrchestratorService (4 Agent SSE 流编排)          │
│        │      ├── Planner / Router / Foodie / Stamina            │
│        │      └── Elpis LangGraph Agents (app/agents/*.agent.ts) │
│        │          (有 LLM Key 走真实模型，无 Key/demo 走规则编排)  │
│        │                                                         │
│        ├──▶ TripEngineService (纯函数确定性引擎)                  │
│        │      ├── 路径/时间/步数/打车费/预算/体力分计算            │
│        │      ├── 暴雨一键重排 (≤500ms 室内替换 + 交通升级)       │
│        │      └── 预算收紧 + 拖拽/顺延联动重算                    │
│        │                                                         │
│        ├──▶ MapProviderService (双模式地理适配器)                 │
│        │      ├── AmapAdapter (高德 Web API + 内存缓存)           │
│        │      └── SeedAdapter (重庆精选 POI + 室内备选 + 估算)    │
│        │                                                         │
│        └──▶ TripRepository (内存 + data/trips/*.json 落盘)       │
└──────────────────────────────────────────────────────────────────┘
```

---

## 2. 关键技术决策

| # | 决策 | 理由 |
|---|------|------|
| 1 | **独立全屏页面 `app/pages/sandbox/entry.sandbox.js`** | 直接走 Elpis `boot(sandbox)` 映射 `/view/sandbox`，不经过 dashboard 侧边栏与 schema 壳子，实现 100% 全屏沉浸式地图 |
| 2 | **地图引擎双层抽象（`MapAdapter`）** | 默认优先加载 **高德地图 JS API 2.0**（暗色主题 `amap://styles/darkblue` / `grey`，国内坐标无偏移）；若未配置 Key 或离线，自动降级为 **Canvas 2D / SVG 矢量沙盘底图**（真实经纬度投影 + 重庆两江轮廓），保证无 Key 也能完整演示全部动画 |
| 3 | **确定性引擎与 LLM 解耦** | 3 秒暴雨重排、拖拽重算、预算收紧全部由 `TripEngineService` 在毫秒级完成；LLM 只负责自然语言约束解析（`planner`）与可选的推荐/替换理由润色，避免 15 秒冷场与算术幻觉 |
| 4 | **4 Agent 复用 Elpis `app/agents/` + `app/skills/` 声明** | 保持与 Elpis 框架一致的目录约定；同时在 `TripOrchestratorService` 中提供 `demo`（零延迟确定性剧本）与 `auto`（LLM 增强 + 失败自动降级 `demo`）两种执行路径 |
| 5 | **RTS 动画队列（前端 `ActionQueue`）** | 后端 SSE 推送 `agent_action` 后，前端按最小演出间隔（如 350–650ms）依次消费：飞镜 → 脉冲光标 → 打钉/拉线/标红 → 更新战况条，既不因后端太快导致一闪而过，也不因后端太慢卡死 UI |
| 6 | **地图实例与 Vue 响应式彻底隔离** | `MapAdapter` 实例和 `requestAnimationFrame` 播放状态保存在普通 TS 模块或 `shallowRef` 中；只有仪表盘数字（节流更新）与时间轴列表走 Pinia 响应式 |
| 7 | **路径规划与 POI 缓存** | `AmapAdapter` 对同一 `(city, keyword)` 和 `(from, to, mode)` 做进程内 TTL 缓存，降低高德 QPS 消耗并避免反复拖拽拖拽时触发大量网络请求 |
| 8 | **签名白名单与 SSE 兼容性** | Elpis 对 `/api` 默认启用 `apiSignVerify`；普通 JSON 请求走 `$curl` 或在 `config/config.default.js` 的 `apiSignVerify.whiteList` 显式放行 `/api/trip/generate/stream` 等 SSE 端点（EventSource/fetch 流式读取更简洁） |
| 9 | **重庆种子数据精做** | 精选 30–40 个重庆真实经纬度 POI：涵盖核心景点（洪崖洞、解放碑、李子坝、鹅岭二厂、长江索道、磁器口、南山一棵树、白象居等）、室内雨天备选（重庆中国三峡博物馆、重庆科技馆、来福士探索舱室内段、建川博物馆、钟书阁、罗中立美术馆、1949 大剧院等）、口碑美食（不同人均档位火锅/小面/江湖菜/茶馆）与推荐住宿点 |

---

## 3. 确定性算法口径（`TripEngineService`）

### 3.1 距离、耗时与交通方式
- **有高德 Key**：调用路径规划接口并缓存；若单次超时（>2000ms）自动降级为公式估算。
- **公式估算（Haversine × 地形系数）**：
  - 重庆地形迂回系数 `1.38`（普通平原城市 `1.22`）。
  - **步行**：`distanceM ≤ 900m`（雨天或有老人/小孩且陡坡时缩至 `≤ 500m`），速度 `65 m/min`（有老人/小孩 `52 m/min`），步数 `distanceM * 1.45`。
  - **地铁/轻轨**：`900m < distanceM ≤ 6000m` 且非陡坡雨天直达场景，耗时 `distanceM / 450 + 10 min`，费用 `人数 * 3–5 元`，步数约 `600` 步。
  - **打车**：其余情况（雨天自动优先），耗时 `distanceM / 550 + 5 min`，费用 `max(10, 10 + (distanceM/1000 - 3) * 2.2)`（每 4 人 1 车），步数约 `120` 步。

### 3.2 体力负荷评分（`staminaScore`，0–100）
```text
raw = (steps / stepLimit) * 50
    + (slopeWeightSum * 8)
    + (activeHours / 10) * 20
    + (noRestPenalty)
```
- `stepLimit`：普通成人 `16000`，含老人或 5 岁娃 `9500`，两者都有 `8000`。
- `slopeLevel === 3` 在含老人/小孩时权重加倍（×2），并在 `Stamina` 检查阶段直接触发 `warning` 与调整。
- 阈值：`≤ 60` 绿（轻松），`61–80` 黄（适中偏累），`> 80` 红（超负荷）。

### 3.3 暴雨重排算法（`replanWeather`）
1. 首次切换 `rain` 时保存 `weatherSnapshot = deepClone(days)`。
2. 扫描目标日 `dayIndex` 的所有 `stops`：
   - 保留 `indoor === true` 或 `category === 'hotel'` 的节点。
   - 若 `indoor === false` 且 `category === 'attraction'`：
     - 从候选池筛选同城 `indoor === true`、未在行程中、符合人群友好度（尽量 `seniorFriendly && kidFriendly`）的 POI，按「与前序节点距离 + 预算匹配度 + 评分」综合打分取 Top 1 替换。
     - 标记 `status: 'replaced'` 与清晰 `note`（如 `暴雨预警：已将户外陡坡「鹅岭二厂」替换为室内「重庆中国三峡博物馆」`）。
3. 将目标日 `weather` 设为 `'rain'`，重新调用 `recalcDay`（自动将超 500m 步行升级为打车并重算费用与步数）。
4. 切换回 `'sunny'` 时直接从 `weatherSnapshot` 还原目标日并重算总览。

### 3.4 预算收紧算法（`tightenBudget`）
当 `summary.budgetDiff < 0` 时按优先级循环执行直到达标或无可降级项：
1. 将人均最高的美食节点替换为同片区/顺路低一档人均美食（保留评分 ≥ 4.3）。
2. 将非雨天、距离 1.5–6km 的打车路段降级为地铁。
3. 移除门票/花费最高且非核心的次要景点（或替换为免费室内/地标点）。

---

## 4. 目录规划

```text
elpis-wayplay/
├── package.json
├── tsconfig.json
├── server.js                              # serverStart({ name: 'Wayplay', homePage: '/view/sandbox' })
├── build.js                               # frontendBuild(process.env._ENV)
├── .gitignore                             # 忽略 node_modules, dist, data/trips, config.local.js
├── config/
│   ├── config.default.js                  # 默认配置 + apiSignVerify.whiteList + map 默认项
│   └── config.local.example.js            # 模板：AMAP_WEB_KEY / AMAP_JS_KEY / LLM 配置（进 git）
├── data/
│   ├── seeds/
│   │   ├── chongqing.pois.json            # 重庆 30-40 精选 POI（含室内备选）
│   │   ├── chongqing.rivers.json          # 简化两江轮廓（Canvas 降级底图用）
│   │   └── presets.json                   # 快捷演示预设
│   └── trips/                             # 运行时方案落盘（不进 git，.gitkeep 占位）
├── sdd/
│   ├── README.md
│   └── v1-mvp/
│       ├── spec.md
│       ├── plan.md
│       └── tasks.md
└── app/
    ├── contracts/
    │   └── trip.types.ts                  # 前后端共享领域类型与 SSE 契约
    ├── agents/                            # Elpis Agent 声明（4 角色）
    │   ├── planner.agent.ts
    │   ├── router.agent.ts
    │   ├── foodie.agent.ts
    │   └── stamina.agent.ts
    ├── skills/                            # Elpis Skill 声明
    │   ├── search-poi.skill.ts
    │   └── calc-route.skill.ts
    ├── jobs/                              # v2 预警任务预留目录（.gitkeep）
    ├── modules/
    │   └── trip/
    │       ├── trip.module.ts
    │       ├── trip.controller.ts         # HTTP + SSE 端点
    │       ├── trip.orchestrator.ts       # 4 Agent 编排与 SSE 事件流
    │       ├── trip.engine.ts             # 确定性计算 / 暴雨重排 / 预算收紧
    │       ├── map.provider.ts            # AmapAdapter + SeedAdapter
    │       └── trip.repository.ts         # 内存 + JSON 文件持久化
    └── pages/
        └── sandbox/
            ├── entry.sandbox.js           # Elpis 独立页面入口
            ├── sandbox.vue                # 全屏主壳（组合 4 个悬浮层）
            ├── styles/
            │   └── sandbox.less           # 暗色玻璃拟态 + 发光动效 + 雨幕 CSS
            ├── stores/
            │   └── trip.store.ts          # Pinia 状态 + SSE 消费 + 节流指标
            ├── engine/
            │   ├── map-adapter.ts         # 统一地图接口
            │   ├── amap-adapter.ts        # 高德 JS API 2.0 实现
            │   ├── canvas-adapter.ts      # 离线矢量沙盘底图实现（兜底）
            │   ├── action-queue.ts        # RTS 动画演出队列
            │   └── playback-engine.ts     # 30 秒快进播放器（rAF 插值）
            └── components/
                ├── TopHud.vue             # 输入条 + 指标仪表盘 + 暴雨/播放开关
                ├── AgentFeed.vue          # 左下角 ≤3 行战况播报条
                ├── TimelineDock.vue       # 底部可拖拽时间轴 + 预算滑块
                ├── StopCard.vue           # 单个行程节点卡片（含时长拉伸手柄）
                ├── RainOverlay.vue        # 雨幕粒子层 + 重排变更摘要条
                └── PlaybackBar.vue        # 播放中浮现的进度条/暂停/倍速控件
```

---

## 5. 状态落点

| 数据 | 落点 | 是否进 git | 说明 |
|------|------|------------|------|
| 精选城市 POI / 轮廓 / 预设 | `data/seeds/*.json` | **是** | 离线演示与验收真源 |
| 生成的旅行方案 | `data/trips/<id>.json` | **否** | 运行时数据 |
| 本地 API Key（高德/LLM） | `config/config.local.js` | **否** | 从 `config.local.example.js` 复制 |
| 配置文件模板 | `config/config.local.example.js` | **是** | 无真实密钥 |

---

## 6. 风险与降级矩阵

| 风险 | 触发条件 | 降级策略 |
|------|----------|----------|
| 高德 JS Key 未配置或加载失败 | 离线/无 Key/域名白名单错误 | 自动切换 `CanvasAdapter`，保留完整发光轨迹、打钉、雨幕与 30 秒播放 |
| 高德 REST API 限流/超时 | QPS 超限或网络波动 | 命中内存缓存优先；超时 >2s 回退 `SeedAdapter` + Haversine 地形估算 |
| LLM 未配置或响应超时 | 无 Key / 模型抖动 | `TripOrchestrator` 自动走确定性 `demo` 编排路径，4 Agent 依然产出真实可用的 SSE 动作流 |
| 拖拽/滑块高频触发请求 | 用户连续拖动 | 前端对预算滑块做 150ms debounce；拖拽松手后先乐观更新 UI，再以 `/recalc` 返回结果校正 |
| 暴雨重排超过 3 秒 | 候选池不足或误调外部 API | 暴雨重排强制纯本地规则 + 缓存候选池，不发起阻塞式 LLM 调用 |
