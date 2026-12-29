<div align="center">

<img src="docs/site/icon.svg" width="72" height="72" alt="途演图标">

# 途演 Wayplay

**行程规划：说一句话，排好整段行程。**

说清楚去哪、几天、和谁、预算多少，<br>
途演就在地图上按天排好行程：真实存在的地点、顺路的餐厅、住的地方。排完还能拖拽调整、看看下雨怎么办、按预算收紧。基于 [Elpis](https://github.com/fsiaonma/elpis)。

[English](README.md) · **简体中文**

[![官网](https://img.shields.io/badge/官网-elpis--wayplay-38bdf8?style=flat-square)](https://fsiaonma.github.io/elpis-wayplay/)
[![线上体验](https://img.shields.io/badge/线上体验-浏览器直接用-3fc48f?style=flat-square)](https://fsiaonma.github.io/elpis-wayplay/demo/)
[![Pages](https://img.shields.io/github/actions/workflow/status/fsiaonma/elpis-wayplay/pages.yml?branch=main&style=flat-square&label=Pages)](https://github.com/fsiaonma/elpis-wayplay/actions/workflows/pages.yml)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.12-5fa04e?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![基于 Elpis](https://img.shields.io/badge/基于-Elpis-8b7bff?style=flat-square)](https://github.com/fsiaonma/elpis)

[官网](https://fsiaonma.github.io/elpis-wayplay/) · [线上体验](https://fsiaonma.github.io/elpis-wayplay/demo/) · [功能](#功能) · [工作原理](#工作原理) · [快速开始](#快速开始) · [配置](#配置) · [HTTP 接口](#http-接口)

</div>

---

<p align="center">
  <a href="https://fsiaonma.github.io/elpis-wayplay/demo/">
    <img src="docs/screenshots/plan.jpg" alt="途演：重庆四天的行程，每天的路线都从酒店出发再回到酒店" width="100%">
  </a>
</p>

| 下雨重排 | 把预算花够 |
| :---: | :---: |
| [![杭州下雨的一天，户外点换成了室内点](docs/screenshots/rain.jpg)](https://fsiaonma.github.io/elpis-wayplay/demo/?example=hz-drive-3d) | [![广州四天，按一万五的预算来排](docs/screenshots/spend.jpg)](https://fsiaonma.github.io/elpis-wayplay/demo/?example=gz-spend-4d) |

> 界面和规划用的提示词都是中文，地点数据来自高德地图，所以途演规划的是中国大陆境内的行程。

---

## Elpis 3.0.0 · 提取家庭出行约束

行程编排 → 约束提取 → 规划参数

重庆 3 天，带 60 岁爸妈和 5 岁娃，预算 4000 元。重庆三日游应识别两位长辈、一名儿童和总预算 4000 元，不能把年龄当人数。

[`trip.constraints`](https://fsiaonma.github.io/elpis-wayplay/site/business.html) · [业务依据](sdd/elpis-3/business.md) · [业务实现](app/modules/trip/trip.engine.ts) · [运行回放](scripts/business/replay.cjs)

在本仓库根目录使用 Node.js 22.12+ 和 `@fsiaonma/elpis@3.0.0`。合成数据与固定模型用于验证授权拒绝和回答修复。生产授权和模型质量需要另行验证。

```sh
npm ci --ignore-scripts
npm run build:modules
npm run verify:impact
npm run verify:business
```

## 为什么做途演

多数 AI 行程规划给你的是一大段读起来很有把握的文字：哪些地方真的存在、每天能不能接上、它悄悄忽略了什么，都看不出来。途演围绕三条规则来做：

- **按你说的排。** 城市、天数、同行的人、预算、出行方式、必去、不去、要不要安排吃饭和住宿，都从你的句子里读出来，再以标签的形式摆给你看，读错了在采信方案之前就能发现。没写城市会提示你补充，不会替你选一个。
- **地点都是真实的。** 候选地点来自地图搜索，模型只能按序号从候选里挑，编不出不存在的地方。距离、顺序、开门时间和预算，再由确定的规则代码复核一遍。
- **做不到的会明说。** 哪个点因为太远被去掉、哪张门票没查到价格、酒店房价只是估算，都列在方案下面。估算的价格会标出来，查不到的标为未知，不会悄悄填一个数字。

## 功能

| | |
| --- | --- |
| **一句话输入** | 一句话解析成结构化的约束。装不进固定字段的要求保留原话，交给选点环节。 |
| **按人群选真实地点** | 带婴儿要能推车、最好在室内；有老人要少走路、少台阶。每个点附一句为什么选它。 |
| **配餐与住宿** | 午餐晚餐在当天路线附近找，排在饭点。多日行程在各游玩点的中心附近选一家酒店，房价按档次估算并标明。 |
| **天与天连得上** | 从第二天起，每天从酒店出发、晚上回到酒店，路线跨天衔接，播放时不会跳。 |
| **拖拽时间轴** | 调整顺序、挪到另一天、增减停留时间或删除，时间、路段、花费和步数立刻重算。 |
| **下雨重排** | 把某一天切成下雨：户外的点换成附近的室内点，步行改为乘车，你点名要去的地方会保留。切回来就恢复晴天的安排。 |
| **预算控制** | 预算默认是上限，超支时一键换成更便宜的选择。说「把预算花够」，它会改为优先选收费项目、更好的餐厅和更高档的酒店。 |
| **30 秒快进** | 在地图上把整段行程走一遍，同步显示时间、花费和步数。 |
| **不配 Key 也能跑** | 什么 Key 都不配时，用内置的重庆地点库规划，底图用 OpenStreetMap。配上 Key 后可以规划国内任意城市。 |

## 工作原理

```mermaid
flowchart LR
    A["一句话"] --> B["1 · 理解需求<br/>模型 → 约束"]
    B --> C["2 · 找候选<br/>高德地点搜索"]
    C --> D["3 · 选点<br/>模型按序号挑"]
    D --> E["4 · 住宿与配餐<br/>先定酒店，再找餐厅"]
    E --> F["5 · 复核<br/>规则：坡度、距离、<br/>时间、预算"]
    F --> G["行程 + 没满足的地方"]
```

1. **理解需求。** 模型把一句话拆成约束，只提取你说过的内容。没有配模型 Key 时，由关键词解析读出城市、天数、人数和预算，并在方案里说明。
2. **找候选。** 按城市和人群查出最多 45 个真实地点。
3. **选点。** 模型按序号把地点分到每一天。随后由代码去掉离当天其他点太远的地点，并把每天排成从酒店出发再回酒店的最短路线。
4. **住宿与配餐。** 先定酒店，算出还剩多少餐费，再沿每天的路线找餐厅。
5. **复核。** 坡度、距离、时间和预算用规则检查，没满足的写在方案下面。

规划过程通过 Server-Sent Events 推给浏览器，所以地点是一个个出现在地图上的。生成之后的所有操作（拖拽、下雨、预算）都由 [`trip.engine.ts`](app/modules/trip/trip.engine.ts) 里的确定性引擎处理，不再调用模型。

## 线上体验

**[fsiaonma.github.io/elpis-wayplay/demo](https://fsiaonma.github.io/elpis-wayplay/demo/)**：不用安装，不用账号，不用 Key。

线上体验和正式版是同一份前端代码，只是把后端换成了运行在浏览器里的模拟后端。规划过程回放的是五次真实规划的录制结果；拖拽、下雨重排和收紧预算用的是真实的引擎。输入自己的句子时，会载入同一城市里最接近的录制示例，不会调用模型；没有录制过的城市在线上体验里不可用。

| 示例 | 行程点数 |
| --- | :---: |
| [重庆四天，经典全走到](https://fsiaonma.github.io/elpis-wayplay/demo/?example=cq-classic-4d) | 30 |
| [杭州三天，自驾](https://fsiaonma.github.io/elpis-wayplay/demo/?example=hz-drive-3d) | 23 |
| [重庆四天，带爸妈和孩子](https://fsiaonma.github.io/elpis-wayplay/demo/?example=cq-family-4d) | 22 |
| [成都三天，熊猫和火锅](https://fsiaonma.github.io/elpis-wayplay/demo/?example=cd-panda-3d) | 21 |
| [广州四天，把一万五花够](https://fsiaonma.github.io/elpis-wayplay/demo/?example=gz-spend-4d) | 21 |

## 快速开始

需要 **Node.js 22.12 或更高版本**。

```bash
git clone https://github.com/fsiaonma/elpis-wayplay.git
cd elpis-wayplay
npm install
npm run dev        # 一条命令同时启动前后端
```

打开 <http://localhost:8030/view/sandbox>，试试 `重庆 2 天，带爸妈，预算 2000`。

> 请用 `npm run dev`，不要用 `npm start`。`npm start` 只启动后端，并且要求前端已经构建过，所以刚克隆下来时页面会是空白的。

不开界面，直接在终端里跑一遍规划：

```bash
npm run try:plan -- "重庆 2 天，带爸妈，预算 2000"
```

## 配置

几个 Key 都是可选的，互不依赖，可以只配其中一部分。在 `npm run dev` 之前导出：

```bash
export LLM_API_KEY=sk-...            # 模型：理解需求和选点
export AMAP_WEB_KEY=...              # 高德 Web 服务 Key：地点搜索和路线
export AMAP_JS_KEY=...               # 高德 JS API Key：浏览器里的底图
export AMAP_SECURITY_JS_CODE=...     # 和 JS Key 配套的安全密钥
```

| 变量 | 用途 | 不配时 |
| --- | --- | --- |
| `LLM_API_KEY` | 解析句子、挑选地点 | 由关键词解析读出城市、天数、人数和预算；地点按评分和距离挑选 |
| `AMAP_WEB_KEY` | 搜索地点、餐厅和酒店；计算路段 | 只能规划重庆（用内置地点库）；路段按直线距离估算 |
| `AMAP_JS_KEY`、`AMAP_SECURITY_JS_CODE` | 高德底图 | 底图改用 OpenStreetMap 瓦片；瓦片加载不了时显示网格 |
| `PORT` | HTTP 端口 | `8030` |

也可以写进 `config/config.local.js`，它会覆盖 [`config/config.default.js`](config/config.default.js)，并且不进 git：

```js
module.exports = {
  wayplay: { map: { amapWebKey: '...', amapJsKey: '...', amapSecurityJsCode: '...' } },
  ai: { llm: { models: { qwen: { apiKey: 'sk-...' } } } },
};
```

### 换用其他模型

模型客户端使用 OpenAI 兼容的对话接口，默认是阿里云百炼（DashScope）上的 `qwen-plus`。换用其他服务商时，在 `config/config.local.js` 里覆盖 `baseURL` 和 `model`：

```js
module.exports = {
  ai: {
    llm: {
      models: {
        qwen: { baseURL: 'https://api.example.com/v1', model: 'your-model', apiKey: 'sk-...' },
      },
    },
  },
};
```

模型需要能稳定地输出 JSON 对象；提示词是中文写的。

## HTTP 接口

所有接口都在 `/api/trip` 下，除流式接口外都返回 `{ success, data }`。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `POST` | `/api/trip/generate/stream` | 规划行程。请求体：`{ prompt, budget?, previousSpots? }`，以 Server-Sent Events 返回。 |
| `POST` | `/api/trip/recalc` | 修改后重算。请求体：`{ id, days?, budget?, tightenBudget? }`。 |
| `POST` | `/api/trip/replan-weather` | 把某一天在下雨和晴天之间切换。请求体：`{ id, dayIndex, weather }`。 |
| `GET` | `/api/trip/detail?id=` | 读取已保存的行程。 |
| `GET` | `/api/trip/presets` | 界面上展示的示例句子。 |
| `GET` | `/api/trip/config` | 地图模式和浏览器端用的地图 Key。 |

```bash
curl -N -X POST http://localhost:8030/api/trip/generate/stream \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"重庆 2 天，带爸妈，预算 2000"}'
```

流式事件：

| 事件 | 内容 |
| --- | --- |
| `agent_status` | 当前进行到哪一步，以及一句给人看的说明 |
| `agent_action` | 一个地图动作：添加地点、画路线、替换地点、标记警告 |
| `plan_sync` | 到目前为止的行程 |
| `done` | 最终行程，其中 `constraints.warnings` 是没满足的地方 |
| `error` | `{ code, message }`；`400` 表示这句需求按原样排不出来 |

行程、地点、路段和约束的类型定义在 [`app/contracts/trip.types.ts`](app/contracts/trip.types.ts)。

## 目录结构

```text
app/
  modules/trip/
    trip.orchestrator.ts   五步规划流程和模型提示词
    trip.engine.ts         确定性引擎：时间、花费、下雨重排、预算
    map.provider.ts        高德搜索与路线，内置的重庆地点库兜底
    trip.controller.ts     HTTP 与 SSE 接口
    trip.repository.ts     行程以 JSON 保存在 data/trips/
  contracts/               前后端共用的 TypeScript 类型
  pages/sandbox/           Vue 3 单页界面（地图适配器、时间轴、快进播放）
  agents/, skills/         Elpis 的 Agent 与 Skill 声明
config/                    config.default.js，以及你自己的 config.local.js（不进 git）
data/seeds/                内置的重庆地点和示例句子
demo/                      线上体验用的浏览器模拟后端和录制数据
docs/                      GitHub Pages：官网、构建好的线上体验、截图
scripts/                   引擎测试、录制示例、构建和截图
```

## 开发

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 后端自动重启，前端构建和 TypeScript 都处于监听模式 |
| `npm run test:engine` | 引擎测试：解析、重算、下雨重排、预算、酒店衔接 |
| `npm run try:plan -- "<一句话>"` | 完整跑一遍规划并打印结果。`NO_LLM=1`、`NO_AMAP=1` 可以强制走降级路径 |
| `npm run demo:record [-- <id>]` | 用你自己的 Key 重新录制示例（会调用模型和高德） |
| `npm run demo:build` | 把线上体验构建到 `docs/demo/` |
| `npm run demo:shots` | 用无界面 Chrome 重新截 `docs/screenshots/` 里的图 |
| `npm run demo:dev` | 在本地 `http://localhost:9010` 预览线上体验，支持热更新 |

把 `docs/` 下的改动推到 `main`，[`.github/workflows/pages.yml`](.github/workflows/pages.yml) 会自动部署官网和线上体验。

## 已知限制

- **只支持中国大陆，界面是中文。** 地点数据、路线和提示词都以高德地图和中文输入为前提。
- **价格仅供参考。** 高德不提供房价，酒店花费按档次估算。查不到门票价格时，采用模型给出的估算并标明，或者标为未知且不计入总花费。
- **室内还是户外是推断出来的**，依据是地点的名称和类型，所以下雨换点偶尔不太合适。
- **没有账号，也没有鉴权。** 接口是开放的，行程以本地 JSON 文件保存。不要原样暴露到公网。
- **效果取决于模型。** 选点有时会在同一片区选出相近的地点，节奏轻松的行程下午可能留空。

## 相关项目

- [Elpis](https://github.com/fsiaonma/elpis)：途演底层的 NestJS + Vue 框架，模块加载、配置、服务启动和前端构建都来自它。
- [官网](https://fsiaonma.github.io/elpis-wayplay/)：项目介绍和使用指南，中英双语。
