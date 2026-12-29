<div align="center">

<img src="docs/site/icon.svg" width="72" height="72" alt="Wayplay icon">

# Wayplay

**Trip Planner — one sentence in, a whole trip out.**

Say where, how long, who is coming and how much you want to spend.<br>
Wayplay lays out every day on a map with real places, meals on the way and a hotel, then lets you drag it around, make it rain, and tighten the budget. Built on [Elpis](https://github.com/fsiaonma/elpis).

**English** · [简体中文](README.zh-CN.md)

[![Website](https://img.shields.io/badge/Website-elpis--wayplay-38bdf8?style=flat-square)](https://fsiaonma.github.io/elpis-wayplay/)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-Try%20in%20Browser-3fc48f?style=flat-square)](https://fsiaonma.github.io/elpis-wayplay/demo/)
[![Pages](https://img.shields.io/github/actions/workflow/status/fsiaonma/elpis-wayplay/pages.yml?branch=main&style=flat-square&label=Pages)](https://github.com/fsiaonma/elpis-wayplay/actions/workflows/pages.yml)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.12-5fa04e?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Built on Elpis](https://img.shields.io/badge/Built%20on-Elpis-8b7bff?style=flat-square)](https://github.com/fsiaonma/elpis)

[Website](https://fsiaonma.github.io/elpis-wayplay/) · [Live Demo](https://fsiaonma.github.io/elpis-wayplay/demo/) · [Features](#features) · [How It Works](#how-it-works) · [Quick Start](#quick-start) · [Configuration](#configuration) · [HTTP API](#http-api)

</div>

---

<p align="center">
  <a href="https://fsiaonma.github.io/elpis-wayplay/demo/">
    <img src="docs/screenshots/plan.jpg" alt="Wayplay: four days in Chongqing, with each day's route leaving from and returning to the hotel" width="100%">
  </a>
</p>

| Rain replan | Spend the budget |
| :---: | :---: |
| [![A rainy day in Hangzhou swapped to indoor stops](docs/screenshots/rain.jpg)](https://fsiaonma.github.io/elpis-wayplay/demo/?example=hz-drive-3d) | [![Four days in Guangzhou planned to use a ¥15,000 budget](docs/screenshots/spend.jpg)](https://fsiaonma.github.io/elpis-wayplay/demo/?example=gz-spend-4d) |

> The interface and the planning prompts are in Chinese, and place data comes from AMap (高德), so Wayplay plans trips in mainland China.

---

## Elpis 3.0.0 · Parse family travel constraints

Itinerary orchestration → constraint parser → planning inputs

Three days in Chongqing with two parents aged 60 and a child aged five. Budget 4,000 yuan. Read two seniors, one child and a total budget of 4,000 yuan for three days in Chongqing.

[`trip.constraints`](https://fsiaonma.github.io/elpis-wayplay/site/business.html) · [Rules](sdd/elpis-3/business.md) · [Implementation](app/modules/trip/trip.engine.ts) · [Replay](scripts/business/replay.cjs)

From the repository root with Node.js 22.12+ and `@fsiaonma/elpis@3.0.0`, run the following checks. The replay uses synthetic data and a fixed model. It covers denial and answer correction. Production access and model quality need separate verification.

```sh
npm ci --ignore-scripts
npm run build:modules
npm run verify:impact
npm run verify:business
```

## Why Wayplay?

Most AI trip planners return a confident wall of text. You cannot tell which places exist, whether the days fit together, or what the plan quietly ignored. Wayplay is built around three rules:

- **It plans what you said.** City, days, party, budget, transport, must-sees, things to avoid, meals and lodging are all read from your sentence and shown back as chips, so a wrong reading is visible before you trust the plan. If you do not name a city, it asks instead of picking one.
- **Every place is real.** Candidates come from a map search. The model may only choose from that list by index, so it cannot invent a venue. Distance, order, opening time and budget are then checked by deterministic code.
- **It says what it could not do.** A place dropped for being too far, a ticket price it could not find, a hotel rate that is only an estimate: each is listed under the plan. Estimated prices are marked, unknown ones are labelled unknown, and nothing is filled in silently.

## Features

| | |
| --- | --- |
| **Natural-language input** | One sentence is parsed into structured constraints. Requirements that do not fit a field are kept verbatim and passed to the selection step. |
| **Real places, picked for the party** | Stroller-friendly and indoor for a baby, less walking and fewer stairs for seniors. Each stop carries a one-line reason. |
| **Meals and lodging** | Lunch and dinner are found near the day's route and placed at mealtime. Multi-day trips get one hotel near the centre of the stops; its rate is a tiered estimate and is labelled as such. |
| **Continuous days** | From day two, each day starts at the hotel and ends there, so routes connect across days and the playback never jumps. |
| **Drag-and-drop timeline** | Reorder stops, move them to another day, change a stay or delete one. Times, legs, cost and step count are recalculated immediately. |
| **Rain replan** | Switch a day to rain: outdoor stops become nearby indoor ones and walks become rides. Places you named are kept. Switch back to restore the sunny plan. |
| **Budget control** | The budget is a ceiling by default, and one click swaps in cheaper options when the plan is over. Say "spend the budget" and it prefers paid attractions, better restaurants and a higher hotel tier instead. |
| **30-second playback** | Replays the whole trip on the map with a running clock, cost and step count. |
| **Runs without keys** | With no keys it plans Chongqing from a built-in place list on an OpenStreetMap basemap. Add keys for any city in mainland China. |

## How It Works

```mermaid
flowchart LR
    A["One sentence"] --> B["1 · Understand<br/>LLM → constraints"]
    B --> C["2 · Candidates<br/>AMap place search"]
    C --> D["3 · Select<br/>LLM picks by index"]
    D --> E["4 · Lodging & meals<br/>hotel, then restaurants"]
    E --> F["5 · Verify<br/>rules: slope, distance,<br/>time, budget"]
    F --> G["Plan + what was not met"]
```

1. **Understand.** The model turns the sentence into constraints and extracts only what was said. Without a model key, a keyword parser covers city, days, party and budget, and the plan says so.
2. **Candidates.** Up to 45 real places are fetched for the city and the party.
3. **Select.** The model assigns places to days by index. Code then drops places that are too far from the rest of their day and orders each day for the shortest route from the hotel and back.
4. **Lodging and meals.** The hotel is chosen first so the remaining food budget is known, then restaurants are placed along each day's route.
5. **Verify.** Slope, distance, time and budget are checked by rules. Anything unmet is written under the plan.

Progress is streamed to the browser over Server-Sent Events, so stops appear on the map as they are chosen. Everything after generation (drag, rain, budget) is handled by a deterministic engine in [`trip.engine.ts`](app/modules/trip/trip.engine.ts) and does not call the model.

## Live Demo

**[fsiaonma.github.io/elpis-wayplay/demo](https://fsiaonma.github.io/elpis-wayplay/demo/)** — no install, no account, no keys.

The demo is the same front-end code as the app, with the backend replaced by a mock that runs in the browser. Generation replays five runs recorded from the real pipeline; dragging, rain replan and budget tightening run the real engine on that data. Typing a sentence of your own loads the closest recorded example for that city rather than calling a model; cities without a recording are not available in the demo.

| Example | Stops |
| --- | :---: |
| [Chongqing, 4 days, the classics](https://fsiaonma.github.io/elpis-wayplay/demo/?example=cq-classic-4d) | 30 |
| [Hangzhou, 3 days by car](https://fsiaonma.github.io/elpis-wayplay/demo/?example=hz-drive-3d) | 23 |
| [Chongqing, 4 days with grandparents and a child](https://fsiaonma.github.io/elpis-wayplay/demo/?example=cq-family-4d) | 22 |
| [Chengdu, 3 days, pandas and hotpot](https://fsiaonma.github.io/elpis-wayplay/demo/?example=cd-panda-3d) | 21 |
| [Guangzhou, 4 days, spend ¥15,000](https://fsiaonma.github.io/elpis-wayplay/demo/?example=gz-spend-4d) | 21 |

## Quick Start

Requires **Node.js 22.12 or later**.

```bash
git clone https://github.com/fsiaonma/elpis-wayplay.git
cd elpis-wayplay
npm install
npm run dev        # frontend + backend, one command
```

Open <http://localhost:8030/view/sandbox> and try `重庆 2 天，带爸妈，预算 2000`.

> Use `npm run dev`, not `npm start`. `npm start` runs only the backend and expects a front-end build to exist already, so on a fresh clone the page is blank.

To run the pipeline from the terminal without the UI:

```bash
npm run try:plan -- "重庆 2 天，带爸妈，预算 2000"
```

## Configuration

Keys are optional and independent; set any subset. Export them before `npm run dev`:

```bash
export LLM_API_KEY=sk-...            # model: understanding and selection
export AMAP_WEB_KEY=...              # AMap Web Service key: place search and routes
export AMAP_JS_KEY=...               # AMap JS API key: basemap in the browser
export AMAP_SECURITY_JS_CODE=...     # security code paired with the JS key
```

| Variable | Used for | Without it |
| --- | --- | --- |
| `LLM_API_KEY` | Parsing the sentence and choosing places | A keyword parser reads city, days, party and budget only; places are chosen by rating and distance |
| `AMAP_WEB_KEY` | Place, restaurant and hotel search; route legs | Only Chongqing can be planned, from a built-in list; route legs are estimated from straight-line distance |
| `AMAP_JS_KEY`, `AMAP_SECURITY_JS_CODE` | AMap basemap | The map uses OpenStreetMap tiles; if those cannot load, a plain grid |
| `PORT` | HTTP port | `8030` |

Keys can also go in `config/config.local.js`, which overrides [`config/config.default.js`](config/config.default.js) and is git-ignored:

```js
module.exports = {
  wayplay: { map: { amapWebKey: '...', amapJsKey: '...', amapSecurityJsCode: '...' } },
  ai: { llm: { models: { qwen: { apiKey: 'sk-...' } } } },
};
```

### Using another model

The model client speaks the OpenAI-compatible chat API. The default is `qwen-plus` on DashScope. To use another provider, override `baseURL` and `model` in `config/config.local.js`:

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

The model must be able to return a JSON object reliably; the prompts are written in Chinese.

## HTTP API

All endpoints are under `/api/trip` and return `{ success, data }`, except the stream.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/trip/generate/stream` | Plan a trip. Body: `{ prompt, budget?, previousSpots? }`. Responds with Server-Sent Events. |
| `POST` | `/api/trip/recalc` | Recalculate after an edit. Body: `{ id, days?, budget?, tightenBudget? }`. |
| `POST` | `/api/trip/replan-weather` | Switch a day between rain and sun. Body: `{ id, dayIndex, weather }`. |
| `GET` | `/api/trip/detail?id=` | Fetch a saved plan. |
| `GET` | `/api/trip/presets` | Example sentences shown in the UI. |
| `GET` | `/api/trip/config` | Map mode and browser-side map keys. |

```bash
curl -N -X POST http://localhost:8030/api/trip/generate/stream \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"重庆 2 天，带爸妈，预算 2000"}'
```

Stream events:

| Event | Payload |
| --- | --- |
| `agent_status` | Which step is running and a human-readable message |
| `agent_action` | A map action: add a stop, draw a route, replace a stop, flag a warning |
| `plan_sync` | The plan so far |
| `done` | The final plan, including `constraints.warnings` |
| `error` | `{ code, message }`; `400` means the request could not be planned as written |

Types for plans, stops, legs and constraints are in [`app/contracts/trip.types.ts`](app/contracts/trip.types.ts).

## Project Structure

```text
app/
  modules/trip/
    trip.orchestrator.ts   the five-step pipeline and model prompts
    trip.engine.ts         deterministic engine: timing, cost, rain replan, budget
    map.provider.ts        AMap search and routes, built-in Chongqing fallback
    trip.controller.ts     HTTP and SSE endpoints
    trip.repository.ts     plans saved as JSON under data/trips/
  contracts/               shared TypeScript types
  pages/sandbox/           the Vue 3 single-page UI (map adapters, timeline, playback)
  agents/, skills/         Elpis agent and skill declarations
config/                    config.default.js, plus your git-ignored config.local.js
data/seeds/                built-in Chongqing places and example sentences
demo/                      browser mock backend and recorded runs for the live demo
docs/                      GitHub Pages: website, built demo, screenshots
scripts/                   engine tests, demo recording, build and screenshots
```

## Development

| Command | What it does |
| --- | --- |
| `npm run dev` | Backend with reload, front-end build in watch mode, TypeScript in watch mode |
| `npm run test:engine` | Engine tests: parsing, recalculation, rain replan, budget, hotel continuity |
| `npm run try:plan -- "<sentence>"` | Run the full pipeline once and print the plan. `NO_LLM=1` and `NO_AMAP=1` force the fallbacks |
| `npm run demo:record [-- <id>]` | Re-record demo examples with your own keys (calls the model and AMap) |
| `npm run demo:build` | Build the static demo into `docs/demo/` |
| `npm run demo:shots` | Retake the screenshots in `docs/screenshots/` with headless Chrome |
| `npm run demo:dev` | Serve the demo locally at `http://localhost:9010` with hot reload |

Pushing changes under `docs/` to `main` deploys the website and demo through [`.github/workflows/pages.yml`](.github/workflows/pages.yml).

## Limitations

- **Mainland China, Chinese UI.** Place data, routing and prompts all assume AMap and Chinese input.
- **Prices are indicative.** AMap does not return room rates, so hotel cost is estimated by tier. When a ticket price is missing, the model's estimate is used and marked, or the price is shown as unknown and left out of the total.
- **Indoor or outdoor is inferred** from a place's name and type, so a rain swap is occasionally a poor match.
- **No accounts and no authentication.** The API is open and plans are stored as local JSON files. Do not expose an instance to the public internet as is.
- **Quality follows the model.** Selection can include near-duplicate stops in the same area, and relaxed itineraries may leave afternoons open.

## Related

- [Elpis](https://github.com/fsiaonma/elpis) — the NestJS + Vue framework Wayplay runs on. Module loading, configuration, server start and the front-end build all come from it.
- [Website](https://fsiaonma.github.io/elpis-wayplay/) — overview and guide, in English and Chinese.
