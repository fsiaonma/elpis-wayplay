# v1 MVP · 途演（Wayplay）— 任务排期（tasks）

> 回答「按什么顺序做」。规格见 [spec.md](./spec.md)；技术方案见 [plan.md](./plan.md)。

---

## 任务表（T01–T10）

| 任务 | 名称 | 核心产出 | 完成标准（可验证事实） |
|------|------|----------|------------------------|
| **T01** | **项目骨架与 Elpis 启动** | `package.json`、`tsconfig.json`、`server.js`、`build.js`、`.gitignore`、`config/config.default.js`、`config/config.local.example.js`、空壳 `/view/sandbox` | ① `npm install` 成功（依赖 `@fsiaonma/elpis`）；② `npm run build:modules` 零 error；③ 启动 `dev` 与 `build:dev` 后访问 `http://localhost:8080/view/sandbox` 正常渲染占位页，无控制台报错 |
| **T02** | **共享合同与重庆种子库** | `app/contracts/trip.types.ts`、`data/seeds/chongqing.pois.json`（≥30 条含室内备选/坡度/人群标记）、`data/seeds/chongqing.rivers.json`、`data/seeds/presets.json` | ① 所有 POI 具备合法经纬度、`indoor`、`slopeLevel`、`avgCost`、`durationMin`；② 室内备选景点 ≥8 个，美食 ≥10 个（覆盖低/中/高三档人均）；③ `tsc` 编译通过 |
| **T03** | **确定性计算引擎** | `app/modules/trip/trip.engine.ts` + 单元测试脚本 | ① 给定重庆 3 天节点，准确输出每段交通方式/距离/耗时/步数/费用与每日 `staminaScore`；② `replanWeather(dayIndex, 'rain')` 将户外点替换为室内点、升级短途步行为打车，耗时 **< 100ms**；③ `replanWeather(dayIndex, 'sunny')` 完整还原快照；④ `tightenBudget` 能把超支方案压回预算内或明确返回剩余差额 |
| **T04** | **地理适配器与仓库层** | `map.provider.ts`（`AmapAdapter` + `SeedAdapter` + 缓存）、`trip.repository.ts`（内存 + JSON 落盘） | ① 无 Key 时 `MapProvider` 返回重庆种子 POI 与估算折线；② 有高德 Key 时可查 POI/路径并命中缓存；③ `save` / `findById` 读写 `data/trips/<id>.json` 正常 |
| **T05** | **4 Agent 编排与 HTTP/SSE 接口** | `app/agents/*.agent.ts`、`app/skills/*.skill.ts`、`trip.orchestrator.ts`、`trip.controller.ts`、`trip.module.ts` | ① `GET /api/trip/presets` 与 `GET /api/trip/config` 返回正确；② `curl -N -X POST /api/trip/generate/stream` 依次输出 `agent_status` / `agent_action` / `plan_sync` / `done`，包含 `planner → router → foodie → stamina` 四角色且至少有 1 次 `flag_warning` + 调整动作；③ `/replan/weather` 与 `/recalc` 实测通过 |
| **T06** | **全屏双模式地图引擎** | `engine/map-adapter.ts`、`canvas-adapter.ts`、`amap-adapter.ts`、`sandbox.vue` 底图挂载 | ① 无 Key 时自动渲染暗色 `CanvasAdapter`（含重庆两江轮廓、缩放/拖拽、经纬度投影）；② 有高德 JS Key 时加载暗色高德底图；③ 支持 `flyTo`、添加/更新/移除分类图钉、绘制发光折线、脉冲高亮、清除图层 |
| **T07** | **HUD、战况条与时间轴 UI** | `TopHud.vue`、`AgentFeed.vue`、`TimelineDock.vue`、`StopCard.vue`、`stores/trip.store.ts`、`sandbox.less` | ① 100vw × 100vh 全屏无滚动条、无聊天框、无后台侧边栏；② 顶部展示输入条、预设下拉、三指标仪表盘（预算/步数/体力）、暴雨开关、播放按钮；③ 左下角最多 3 行战况条；④ 底部按天切换并展示节点卡片与交通路段 |
| **T08** | **RTS 排兵布阵与 SSE 联动** | `engine/action-queue.ts` + 前端 SSE 消费串联 | ① 点击「排兵布阵」后 1.5s 内开始演出；② 地图依次呈现飞镜、发光轨迹逐段绘制、美食图钉逐颗落下、体力官标红闪烁并挪动/替换节点；③ 左下角战况条与顶部仪表盘同步滚动更新；④ 演出完成后时间轴完整呈现 3 天行程 |
| **T09** | **暴雨重排动画 + 拖拽/滑块联动** | `RainOverlay.vue`、时间轴拖拽（同天/跨天）、删点、时长拉伸、预算滑块 | ① 打开「模拟暴雨」后雨幕生效，**≤ 3 秒**完成受影响日节点多米诺替换并展示变更摘要条；② 关闭开关无损还原；③ 删除节点、拖拽排序/跨天、拉长午休时长、向左拉预算滑块并点击「按新预算收紧」均实时触发 `/recalc` 并同步更新地图轨迹与 HUD |
| **T10** | **30 秒快进播放与收口验收** | `engine/playback-engine.ts`、`PlaybackBar.vue`、全流程端到端验证 | ① 点击「播放」后 30 秒内小人沿 3 天折线平滑移动，视角跟随；② 天色滤镜随模拟时间在晨曦/晴昼/黄昏/夜幕间平滑过渡；③ 顶部累计花费与步数实时累加；④ 支持暂停/恢复/拖动进度条/倍速；⑤ 按 [spec.md §8](./spec.md#8-验收标准v1-完成口径) 逐条跑通 6 项验收并修复发现的边界问题 |

---

## 依赖关系

```text
T01 ──→ T02 ──→ T03 ──→ T04 ──→ T05
         │                       │
         └──────→ T06 ──→ T07 ───┴──→ T08 ──→ T09 ──→ T10
```

- **后端主线**：`T01 → T02 → T03 → T04 → T05`
- **前端主线**：`T02 → T06 → T07`（与 `T03–T05` 可并行推进）
- **联调与炸场体验**：`T08 → T09 → T10`

---

## 不在本期任务

- 付费墙（免费第 1 天 / ¥9.9 解锁）与支付回调
- 分享链接与家人协作投票
- `app/jobs/` 出行前真实天气/闭馆定时预警
- 登录注册与多租户权限
- 多城市自动爬虫与 MySQL 迁移脚本
