// 真实调用一次完整规划流程（会用到 config.local.js 里的模型与高德 Key）
// 用法：npm run build:modules && NODE_PATH=./node_modules/@fsiaonma/elpis/node_modules node scripts/try-plan.js "广州 半天 带10月龄宝宝 预算300"
const path = require('path');
const { TripEngineService } = require('../dist/modules/trip/trip.engine');
const { MapProviderService } = require('../dist/modules/trip/map.provider');
const { TripOrchestratorService } = require('../dist/modules/trip/trip.orchestrator');

function merge(a, b) {
  const out = { ...a };
  for (const k of Object.keys(b || {})) {
    out[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? merge(a[k] || {}, b[k]) : b[k];
  }
  return out;
}
let cfg = require(path.resolve(__dirname, '../config/config.default.js'));
try {
  cfg = merge(cfg, require(path.resolve(__dirname, '../config/config.local.js')));
} catch {}
if (process.env.NO_LLM) cfg.ai.llm.models = {};
if (process.env.NO_AMAP) cfg.wayplay.map.amapWebKey = '';
const configService = { get: (p) => p.split('.').reduce((o, k) => (o == null ? o : o[k]), cfg) };

const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
(async () => {
  const repo = { save: (p) => p, findById: () => undefined };
  const orch = new TripOrchestratorService(new TripEngineService(), new MapProviderService(configService), repo, configService);
  const prompt = process.argv[2];
  const previousSpots = process.argv[3] ? process.argv[3].split(',') : [];
  const t0 = Date.now();
  try {
    const plan = await orch.generateStream(prompt, (ev, d) => {
      if (ev === 'agent_status') console.log(`  [${((Date.now() - t0) / 1000).toFixed(1)}s] ${d.message}`);
    }, { previousSpots });
    const { poiPool, prompt: _p, ...c } = { ...plan.constraints };
    console.log('理解：', JSON.stringify(c));
    for (const d of plan.days) {
      console.log(`Day ${d.dayIndex} · ${d.theme} · ¥${d.metrics.cost} · ${(d.metrics.distanceM / 1000).toFixed(1)}km`);
      d.stops.forEach((s, i) => {
        const leg = d.legs[i - 1];
        if (leg) console.log(`      ↓ ${leg.mode} ${(leg.distanceM / 1000).toFixed(1)}km ${leg.durationMin}min ¥${leg.cost}`);
        console.log(`    ${fmt(s.startMin)} ${s.poi.name} [${s.poi.category} ${s.poi.costUnknown ? "?" : s.poi.costEstimated ? "约" : ""}¥${s.totalCost}] ${s.note || ''}`);
      });
    }
    console.log("合计：", JSON.stringify(plan.summary)); (plan.constraints.warnings || []).forEach((w) => console.log("  ! " + w));
  } catch (e) {
    console.log('ERROR:', e.constructor.name, e.message);
  }
})();
