# v1 MVP · 途演（Wayplay）— 规格说明（spec）

> 回答「做成什么样」。技术方案见 [plan.md](./plan.md)；任务排期见 [tasks.md](./tasks.md)。
> 项目名：**途演（Wayplay）**，仓库名 `elpis-wayplay`。

---

## 1. 目标与核心定位

**目标：** 基于 `@fsiaonma/elpis` 打造一个**无聊天框**的「活体旅行沙盘」Web 应用。输入一句模糊出行需求后，4 个 Agent 在全屏地图上像 RTS 游戏一样协作排布行程；支持一键切换暴雨天气在 3 秒内全图自动重排、30 秒快进演练整趟行程，以及手势拖拽/改午休/拉预算实时联动重算。

**一句话用户故事：**

> 告诉我「去哪、几天、和谁去、预算多少」，别给我吐 2000 字攻略——直接在地图上排给我看；下雨了点一下自动重排，拖走一个点立刻告诉我晚饭吃什么、多花多少钱、走多少步。

**核心差异化（为什么不是普通 AI 对话）：**

| 普通对话式 AI | 途演（Wayplay） |
|---------------|-----------------|
| 输出纯文本，距离/顺路/坡度全靠脑补 | 真实地理坐标 + 发光轨迹 + 距离/耗时/步数实时量化 |
| 改一个点需要重新对话生成全文 | 拖拽/删点/改午休/拉预算，局部确定性联动重算 |
| 黑盒等待十几秒 | 4 个 Agent 分步在地图上打点、连线、标红、挪动，过程可视化 |
| 静态攻略 | 一键「如果下雨」重排 + 30 秒日出日落快进推演 |

---

## 2. 界面形态（无聊天框）

独立全屏页面 `/view/sandbox`（不挂载传统后台侧边栏菜单），仅由 4 个悬浮层覆盖在 100vw × 100vh 地图之上：

1. **全屏地图层（底图）**
   - 深色/高级质感主题（暗色地图衬托发光轨迹与暖色图钉）。
   - 支持平滑 `flyTo` / 视角聚焦、发光路线折线、分类图钉（景点/美食/酒店/室内备选）、Agent 实时操作光标/脉冲波纹、雨幕粒子覆盖层、日出日落天色滤镜。
2. **顶部仪表盘（HUD）**
   - 左侧：极简指令输入条（无多轮聊天气泡）+ 快捷演示预设（如「重庆 3 天 · 爸妈+5 岁娃 · ¥4000」）+ 「排兵布阵」主按钮。
   - 中间：核心三指标实时数字滚动——**总预算 / 已用（¥）**、**日均/总步数**、**体力负荷评分（0–100，绿/黄/红）**。
   - 右侧：**「🌧️ 模拟暴雨」** 开关（可按天选择，默认选中次日）+ **「▶ 播放」** 按钮（30 秒推演）。
3. **左下角 Agent 战况播报条（极简非聊天）**
   - 最多显示最近 3 条单行行动日志（如 `体力官：洪崖洞→鹅岭二厂爬坡过高，已标红移至 Day 2 下午`），配合地图上的实体动画，**绝不展开为聊天框**。
4. **底部可拖拽时间轴（Timeline Dock）**
   - 按天 Tab 切换（Day 1 / Day 2 / Day 3 / 全部），也可跨天拖拽卡片。
   - 横向展示当天节点卡片（到达时间、停留时长、费用、类别、是否室内/坡度标记、节点间交通方式与耗时）。
   - 支持交互：**同天拖动排序**、**跨天拖动**、**删除节点**、**拖动卡片边缘拉长/缩短停留或午休时长**、**拖动预算滑块**。

---

## 3. 五大核心场景

### 场景 A：一键「排兵布阵」（多 Agent RTS 编排）
1. 用户输入/选择「重庆 3 天，带 60 岁爸妈和 5 岁娃，预算 4000」，点击「排兵布阵」。
2. 后端通过 SSE 持续推送 `agent_action` / `plan_patch` 事件，地图按真实步骤实时演出：
   - **主帅（Planner）**：解析约束（城市、天数、人群、预算、体力上限），切分每日区域主题。
   - **路线官（Router）**：确定每日核心景点，拉出分日发光轨迹，计算节点间距离与交通耗时。
   - **美食官（Foodie）**：在午餐/晚餐时段与动线 1.5km 内，把带评分、人均的馆子图钉逐颗钉入。
   - **体力官（Stamina）**：扫描全图坡度、步行步数、老人/儿童友好度与预算；将超标节点标红闪烁，执行调整（挪到其他天 / 替换为低坡度点 / 插入午休 / 建议打车）并附一句可审计理由。
3. 目标体感：首屏动作 **≤ 1.5 秒** 内出现在地图上（离线/演示模式 **≤ 0.5 秒**）。

### 场景 B：一键「模拟明天突然下暴雨」（3 秒全图重排）
1. 用户打开右上角「🌧️ 模拟暴雨」开关（默认作用 Day 2，可切换任意天）。
2. 地图立即出现雨幕氛围与受影响提示。
3. **3 秒内（目标 ≤ 3000ms，纯规则部分 ≤ 500ms）** 完成受影响天及关联天的联动重排：
   - 标记所有户外/高坡度暴露节点为受影响状态。
   - 优先从同城候选池替换为**室内且距离合理**的景点/馆子，或与晴朗日互换。
   - 步行超过 800m 的路段自动升级为打车/地铁，重新计算打车费与总预算。
   - 节点切换伴随多米诺式逐个翻转/飞入动画，并弹出变更摘要（例如：`替换 2 个户外点 · 步行升级打车 3 段 · 预算 +¥68`）。
4. 关闭开关可一键恢复晴天原方案（支持无损对比）。

### 场景 C：30 秒快进「播放」演练
1. 点击「▶ 播放」，系统将整趟多日行程压缩为固定 **30 秒**（可暂停/恢复/拖动进度条/选 1x·2x）。
2. 地图视角平滑跟随移动小人（标记点）沿折线行进，每到一个节点短暂高亮卡片并弹出微标签（时间 + 地点 + 花费）。
3. 天色滤镜随模拟时间（07:00 → 22:00）在「晨曦 → 晴昼 → 黄昏 → 夜幕」间平滑过渡。
4. 顶部仪表盘实时累加当前模拟时间点的**累计花费**与**累计步数**；播放完毕自动回到全览视角。

### 场景 D：直接操纵与全图联动重算
用户在无聊天介入的前提下直接操作：
- **拖走/删除一个节点**：轨迹重连，自动移除无主路段，重算时间轴起止时间、步数、打车费、总预算；若删掉的是正餐前的唯一核心点且附近无餐馆，给出「一键补推荐」浮标。
- **同天/跨天拖拽节点**：重算涉及日期的路线、时间、交通与体力分。
- **拉长午休 / 停留时长**：后续节点自动顺延；若超出当天结束阈值（默认 22:00），在卡片上标黄/红提示超时。
- **向左拉动预算滑块**：实时标红超出预算的部分；点击「按新预算收紧」触发自动降级（如高价馆子换平价、部分打车换地铁、移除高门票非核心点）。

### 场景 E：离线/无 Key 演示兜底
- 任何时候即使未配置高德 API Key 或外部 LLM 不可用，切换 `mock` / `demo` 模式即可完整跑通场景 A–D（内置**重庆**完整精选 POI 池与室内雨天备选池），保证直播/开发零白屏、零冷场。

---

## 4. 产品边界（v1 vs v2）

| 能力 | v1 MVP（本次） | v2 后续 |
|------|----------------|---------|
| 全屏地图 + 4 Agent 排兵布阵 | 做 | 增强更多城市 |
| 一键「模拟暴雨」3 秒重排 | 做 | 接入真实天气预报 API |
| 30 秒快进播放（小人+天色+数值） | 做 | 导出短视频/长图 |
| 拖拽/删点/改时长/预算滑块联动 | 做 | 多人实时协同编辑 |
| 预设演示城市 | 优先做透 **重庆**（含地形坡度+室内备选）；其他城市支持通用模式 | 扩展成都/西安/京都等 |
| 免费第 1 天 / ¥9.9 付费墙 | **不做**（仅在数据结构预留 `locked` / `tier` 字段） | 做 |
| 分享链接 + 家人打卡投票 | **不做**（预留只读 `shareId` 概念） | 做 |
| Elpis Job 出行前天气/闭馆自动预警 | **不做**（仅保留 `app/jobs/` 扩展位） | 做 |
| 用户登录注册体系 | **不做**（v1 零门槛直接进沙盘） | 复用 Elpis 鉴权 |

---

## 5. 锁定产品决策

1. **确定性的计算一律不交给 LLM**：距离、耗时、步数、打车费、总预算、体力评分、时间顺延、超预算标记全部由后端/前端共享的确定性规则引擎计算，保证可复现、毫秒级响应、无幻觉算术错误。
2. **「3 秒暴雨重排」以规则引擎为主引擎**：重排时不重新跑完整 4 Agent 串行 LLM；先由规则引擎 ≤500ms 产出合法替换方案并推送动画，LLM 仅做可选的异步润色（如替换理由文案），且超时 1500ms 自动放弃不阻塞。
3. **无聊天框铁律**：页面上禁止出现聊天气泡流、多轮对话窗口；所有 Agent 状态只通过地图实体变化 + 左下角 ≤3 行战况条表达。
4. **双模式地图与 POI 源**：后端通过统一的 `MapProvider` 接口屏蔽数据源；配置高德 Key 时调用真实高德 Web 服务（POI + 路径规划），未配置或超时时自动降级到内置种子库 + Haversine 地形系数估算。
5. **v1 轻量持久化**：方案保存在服务端内存 + 本地 JSON 文件（`data/trips/`，不进 git），不强依赖 MySQL 启动门槛；接口层保留 Repository 抽象以便 v2 平滑切入 MySQL。

---

## 6. 稳定面合同

### 6.1 核心领域模型（TypeScript 语义）

```ts
export type StopCategory = 'attraction' | 'food' | 'hotel' | 'rest' | 'indoor_alt';
export type TransportMode = 'walk' | 'subway' | 'taxi';
export type AgentRole = 'planner' | 'router' | 'foodie' | 'stamina';

export interface TripConstraints {
  prompt: string;          // 原始一句需求
  city: string;            // 城市，如 "重庆"
  days: number;            // 1..7
  travelers: {
    adults: number;
    seniors: number;       // >= 60 岁
    kids: number;          // <= 12 岁
  };
  budget: number;          // 总预算（元）
  pace: 'relaxed' | 'balanced' | 'packed';
}

export interface PoiItem {
  id: string;
  name: string;
  category: StopCategory;
  lng: number;
  lat: number;
  address: string;
  rating: number;          // 0..5
  avgCost: number;         // 人均（元）
  durationMin: number;     // 建议停留（分钟）
  indoor: boolean;         // 是否室内（暴雨判定核心）
  slopeLevel: 1 | 2 | 3;   // 1平路 2缓坡 3陡坡/多阶梯
  seniorFriendly: boolean;
  kidFriendly: boolean;
  district: string;        // 商圈/片区，如 "渝中区"
  tags: string[];
  openTime?: string;       // "09:00-21:00"
  source: 'amap' | 'seed';
}

export interface LegSegment {
  fromStopId: string;
  toStopId: string;
  mode: TransportMode;
  distanceM: number;
  durationMin: number;
  cost: number;            // 合计交通费（元）
  steps: number;           // 估算步数
  polyline: [number, number][]; // [lng, lat][]
}

export interface TripStop {
  stopId: string;
  poi: PoiItem;
  startMin: number;        // 距离当日 00:00 的分钟数，如 9*60=540
  durationMin: number;
  totalCost: number;       // 按同行人数折算的费用
  status: 'normal' | 'warning' | 'replaced' | 'removed';
  note?: string;           // Agent/规则给出的一句理由
  addedBy?: AgentRole;
}

export interface TripDay {
  dayIndex: number;        // 1-based
  theme: string;           // 如 "渝中经典 · 轻松半日"
  weather: 'sunny' | 'rain';
  stops: TripStop[];
  legs: LegSegment[];
  metrics: DayMetrics;
  locked?: boolean;        // v2 付费墙预留
}

export interface DayMetrics {
  cost: number;
  steps: number;
  distanceM: number;
  staminaScore: number;    // 0..100，越高越累
  overtime: boolean;       // 是否超过 22:00
}

export interface TripPlan {
  id: string;
  version: number;
  constraints: TripConstraints;
  days: TripDay[];
  summary: {
    totalCost: number;
    budgetDiff: number;    // budget - totalCost，负数为超支
    totalSteps: number;
    avgStamina: number;
  };
  weatherSnapshot?: TripDay[]; // 开启暴雨前的晴天快照，用于一键还原
  createdAt: string;
  updatedAt: string;
}
```

### 6.2 HTTP API（沿用 Elpis `BaseController` 响应格式）

| 方法 | 路径 | 说明 |
|------|------|------|
| `POST` | `/api/trip/generate/stream` | SSE 流式生成行程（排兵布阵），入参 `{ prompt, mode?: 'auto' \| 'demo' }` |
| `GET` | `/api/trip/detail?id=<id>` | 获取当前完整 `TripPlan` |
| `POST` | `/api/trip/replan-weather` | 暴雨/晴天一键重排，入参 `{ id, dayIndex, weather: 'rain' \| 'sunny' }` |
| `POST` | `/api/trip/recalc` | 拖拽/删点/改时长/改预算后的确定性联动重算，入参 `{ id, days, budget?, tightenBudget?: boolean }` |
| `GET` | `/api/trip/presets` | 获取演示预设（如重庆 3 天家庭游） |
| `GET` | `/api/trip/config` | 返回前端所需非敏感配置（地图模式 `amap \| fallback`、高德 JS Key & securityJsCode 若已配置） |

### 6.3 SSE 事件契约（`/api/trip/generate/stream`）

每条事件为标准 SSE `event: <type>\ndata: <json>\n\n`：

| event | payload | 用途 |
|-------|---------|------|
| `agent_status` | `{ role, state: 'thinking' \| 'acting' \| 'done', message }` | 更新左下角战况条与 Agent 徽章 |
| `agent_action` | `{ role, action: 'focus' \| 'add_stop' \| 'draw_route' \| 'flag_warning' \| 'move_stop' \| 'replace_stop' \| 'insert_rest', dayIndex, payload }` | 驱动地图 RTS 实时动画（飞镜、打钉、拉线、标红、挪动） |
| `plan_sync` | `{ plan: TripPlan }` | 同步当前阶段完整/修正后的 `TripPlan`（保证前后一致） |
| `done` | `{ planId, plan: TripPlan }` | 流结束 |
| `error` | `{ code, message }` | 错误提示（不白屏） |

---

## 7. 禁止清单

1. **禁止**在前端页面出现聊天对话框、消息气泡流。
2. **禁止**让 LLM 直接计算距离、步数、打车费、总预算或体力评分。
3. **禁止**将高德 API Key / LLM API Key 硬编码或提交到 git。
4. **禁止**将地图实例或高频动画点位放入 Vue 深度响应式 `ref` / `reactive`（必须 `shallowRef` / 普通实例管理）。
5. **禁止**在外部 API 失败或未配置 Key 时导致页面白屏或 500 崩溃；必须给出可读提示并支持降级演示模式。
6. **禁止**在 v1 提前引入支付、登录、微信分享、MySQL 强依赖或复杂后台菜单。

---

## 8. 验收标准（v1 完成口径）

1. **零聊天框全屏入口**：打开 `/view/sandbox` 即可看到全屏地图 + 顶部 HUD + 底部时间轴，无后台侧边栏与聊天框。
2. **排兵布阵**：点击预设「重庆 3 天 · 爸妈+5 岁娃 · ¥4000」并点击「排兵布阵」，4 个 Agent 依次在地图上完成聚焦、打钉、拉发光轨迹、体力官标红并调整至少 1 个高坡度节点；全程无报错。
3. **3 秒暴雨重排**：开启「模拟暴雨」后，**3 秒内**完成目标日室内替换与交通升级，地图出现雨幕与多米诺更新动画，顶部预算/步数变化与摘要一致；关闭开关后无损恢复晴天方案。
4. **30 秒快进播放**：点击「播放」，小人沿 3 天轨迹平滑行进，天色随模拟时间变化，顶部花费/步数实时累加，支持暂停/继续。
5. **拖拽与滑块联动**：删除 1 个节点、跨天拖动 1 个节点、拉长 1 个节点时长、向左拉预算滑块并触发收紧——每次操作后路线、时间、预算、步数、体力分均准确重算且无闪烁卡顿。
6. **双模式可用**：未配置任何外部 API Key 时，使用内置演示模式通过以上 1–5 全部验收；配置高德 Key 后能自动切换为真实高德底图与 POI/路径能力。

---

## 9. 2026-12-19 修订：规划流程与首页

本节覆盖前文中与之冲突的描述（§3 场景 A 的「4 个 Agent」、§2 的 HUD 布局）。

**规划流程**（`trip.orchestrator.ts`，一条直线，没有按城市写死的特例）：

1. **理解需求**：模型把一句话拆成结构化约束；装不下的要求原样保留在 `otherRequirements`。没写城市直接报错，不默认任何城市；没提预算就是「未提预算」，不默认金额。
2. **找候选**：按约束去高德查真实地点。模型不能凭空给地名。
3. **选点**：模型只能从候选里按序号挑，并给出理由。输出用扁平 JSON（该模型服务的 JSON 模式会写坏「数组里套对象数组」，所以不开 JSON 模式、也不用嵌套结构）。
4. **配餐**：在当天动线附近找餐厅；午餐不早于 11:30，晚餐不早于 17:30。
5. **校验**：同一天的距离、陡坡、预算、游览顺序由确定性规则复核。没做到的要求写进 `constraints.warnings`，首页「我的理解」条会显示。

**不再做的事**：全局「避开上次地点」列表（改为前端把当前方案的地点随请求带上，只有用户明确说换一批才排除）；按预算强行替换景点；按城市/区名写死的正则；按景点名字猜门票（查不到就标「门票未知」，模型给的价格标「约」）。

**失败时的行为**：模型或地图服务失败会重试一次，仍失败则在 `warnings` 或错误提示里说明原因，不静默降级。

**首页**：只保留输入框、「我的理解」、三项指标、时间轴。「如果下雨」「快进预览」收进右上角「更多」。示例改为点「示例」才展开。

**本地验证**：`npm run try:plan -- "广州 半天 带10月龄宝宝 预算300"` 会真实调用模型和高德并打印结果。
