// 演示版的「假后端」：拦截页面发往 /api/trip/* 的请求，全部在浏览器里处理。
//   - 生成行程：回放事先用真实 AI + 高德录好的规划过程（demo/scenarios/*.json）
//   - 拖拽、删点、下雨重排、收紧预算：直接运行和后端同一份计算引擎，是真实计算
import { TripEngineService } from '../app/modules/trip/trip.engine.ts';
import rivers from '../data/seeds/chongqing.rivers.json';
import scenarioList from './scenario-list.json';

// 每个示例单独成一个文件，用到时才下载
const scenarioLoaders = import.meta.glob('./scenarios/*.json', { import: 'default' });

const engine = new TripEngineService();
const plans = new Map();
let planSeq = 0;

const clone = (v) => JSON.parse(JSON.stringify(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const normalize = (s) => (s || '').replace(/[\s，,。.、；;！!]/g, '');
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const ok = (data) => json({ success: true, data });
const fail = (message, code) => json({ success: false, message, code });

const DEFAULT_EXAMPLE = 'cq-classic-4d';
const CITIES = Array.from(new Set(scenarioList.map((s) => s.city)));

/** 按输入的句子挑一个最接近的内置示例；没有对应城市时返回 null */
function matchScenario(prompt) {
  const text = normalize(prompt);
  const exact = scenarioList.find((s) => normalize(s.prompt) === text);
  if (exact) return { scenario: exact, exact: true };

  const sameCity = scenarioList.filter((s) => text.includes(s.city));
  if (sameCity.length === 0) return null;
  const halfDay = /半天|上午|下午/.test(text);
  const spend = /花够|花完|花光|不用省|别省/.test(text);
  const days = Number((text.match(/(\d+)天/) || [])[1]) || (halfDay ? 1 : 0);
  const score = (s) => {
    const p = normalize(s.prompt);
    const sDays = Number((p.match(/(\d+)天/) || [])[1]) || 1;
    return (
      (/半天/.test(p) === halfDay ? 2 : 0) + (/花够/.test(p) === spend ? 2 : 0) + (days && sDays === days ? 1 : 0)
    );
  };
  return { scenario: sameCity.slice().sort((a, b) => score(b) - score(a))[0], exact: false };
}

async function loadScenario(id) {
  const loader = scenarioLoaders[`./scenarios/${id}.json`];
  if (!loader) throw new Error(`缺少示例数据 ${id}`);
  return loader();
}

function sseResponse(run) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event, data) =>
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      try {
        await run(emit);
      } catch (err) {
        emit('error', { code: 500, message: `演示数据加载失败：${err.message}` });
      }
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

function handleGenerate(body) {
  const prompt = (body?.prompt || '').trim();
  return sseResponse(async (emit) => {
    if (!prompt) {
      emit('error', { code: 400, message: '请先输入出行需求，或点「示例」选一个。' });
      return;
    }
    const matched = matchScenario(prompt);
    if (!matched) {
      await sleep(400);
      emit('error', {
        code: 400,
        message: `这是演示版，没有接入真实的 AI 和地图，只内置了${CITIES.join('、')}的示例。请点「示例」选一个，或把城市换成其中之一。`,
      });
      return;
    }

    const recorded = await loadScenario(matched.scenario.id);
    const planId = `trip-demo-${++planSeq}`;
    const budgetOverride = typeof body?.budget === 'number' && body.budget >= 50 ? Math.round(body.budget) : null;
    const notes = [];
    if (!matched.exact) {
      notes.push(
        `演示版没有接入真实 AI：下面是内置示例「${matched.scenario.label}」的规划结果，不会按你改动的文字重新规划。`,
      );
    }
    if (budgetOverride != null) notes.push('演示版不会按新预算重新选点，这里只更新了预算对比。');

    const patchPlan = (plan) => {
      let next = clone(plan);
      next.id = planId;
      if (budgetOverride != null) {
        next.constraints.budget = budgetOverride;
        next.constraints.budgetSpecified = true;
        next = engine.recalcPlan(next);
      }
      if (notes.length > 0) next.constraints.warnings = [...notes, ...(next.constraints.warnings || [])];
      return next;
    };

    let lastT = 0;
    for (const item of recorded.events) {
      // 真实规划要 20~40 秒，回放时压缩到几秒
      const gap = Math.min(900, Math.max(40, (item.t - lastT) * 0.2));
      lastT = item.t;
      await sleep(gap);
      const data = item.data && item.data.plan ? { ...item.data, plan: patchPlan(item.data.plan) } : item.data;
      if (item.event === 'done') {
        data.planId = planId;
        plans.set(planId, clone(data.plan));
      }
      emit(item.event, data);
    }
  });
}

/** 和后端 MapProviderService.buildActionPool 的离线部分一致：候选池 + 行程里已有的点 */
function actionPool(plan) {
  const merged = new Map();
  for (const p of plan.poiPool || []) if (p?.id && !merged.has(p.id)) merged.set(p.id, p);
  for (const day of plan.days) for (const stop of day.stops) if (!merged.has(stop.poi.id)) merged.set(stop.poi.id, stop.poi);
  return Array.from(merged.values());
}

function handleRecalc(body) {
  const existing = plans.get(body?.id);
  if (!existing) return fail('trip not found', 404);
  const budgetGiven = typeof body?.budget === 'number' && body.budget >= 50;
  const next = {
    ...existing,
    constraints: {
      ...existing.constraints,
      budget: budgetGiven ? Math.round(body.budget) : existing.constraints.budget,
      budgetSpecified: budgetGiven ? true : existing.constraints.budgetSpecified,
    },
    days: Array.isArray(body?.days) ? body.days : existing.days,
  };
  let actions = [];
  let savedCost = 0;
  let updated = engine.recalcPlan(next);
  if (body?.tightenBudget) {
    const pool = actionPool(updated);
    const tight = engine.tightenBudget(updated, pool);
    updated = tight.plan;
    updated.poiPool = pool;
    actions = tight.actions;
    savedCost = tight.savedCost;
  }
  plans.set(updated.id, clone(updated));
  return ok({ plan: updated, actions, savedCost });
}

function handleReplanWeather(body) {
  const plan = plans.get(body?.id);
  if (!plan) return fail('trip not found', 404);
  const dayIndex = Number(body?.dayIndex) || 1;
  const weather = body?.weather === 'rain' ? 'rain' : 'sunny';
  const pool = actionPool(plan);
  const result = engine.replanWeather(clone(plan), dayIndex, weather, pool);
  result.plan.poiPool = pool;
  plans.set(result.plan.id, clone(result.plan));
  return ok(result);
}

function handleConfig() {
  // 默认用内置的离线画布地图（不需要任何 Key）。
  // 构建时提供 DEMO_AMAP_JS_KEY 才会用高德底图——那个 Key 会公开在页面里，务必在高德后台绑定域名白名单。
  const amapJsKey = __DEMO_AMAP_JS_KEY__;
  // 进入页面自动跑一个示例：默认重庆三天；?example=<示例 id> 可指定，?example=none 则不自动跑
  const wanted = new URLSearchParams(window.location.search).get('example');
  const auto = wanted === 'none' ? null : scenarioList.find((s) => s.id === wanted) || scenarioList.find((s) => s.id === DEFAULT_EXAMPLE);
  return ok({
    autoPrompt: auto ? auto.prompt : '',
    // 点左上角的项目名回到官网首页（docs/index.html，在 demo/ 的上一级）
    homeUrl: '../',
    mapMode: amapJsKey ? 'amap' : 'fallback',
    amapJsKey,
    amapSecurityJsCode: __DEMO_AMAP_SECURITY_JS_CODE__,
    hasWebKey: false,
    rivers,
  });
}

function handlePresets() {
  return ok(
    scenarioList.map((s) => ({ id: s.id, label: s.label, shortLabel: s.label, prompt: s.prompt, city: s.city, tags: [] })),
  );
}

export function installMockApi() {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    const m = url.match(/\/api\/trip\/([a-z/-]+)/);
    if (!m) return realFetch(input, init);

    let body = null;
    try {
      body = init?.body ? JSON.parse(init.body) : null;
    } catch {
      body = null;
    }
    switch (m[1]) {
      case 'config':
        return handleConfig();
      case 'presets':
        return handlePresets();
      case 'generate/stream':
        return handleGenerate(body);
      case 'recalc':
        await sleep(60);
        return handleRecalc(body);
      case 'replan-weather':
        await sleep(350);
        return handleReplanWeather(body);
      case 'detail': {
        const id = new URL(url, window.location.href).searchParams.get('id');
        const plan = plans.get(id);
        return plan ? ok(plan) : fail('trip not found', 404);
      }
      default:
        return fail(`演示版不支持接口 ${m[1]}`, 404);
    }
  };
}
