// 录制演示数据：对每个示例真实跑一遍规划流程（会用到 config.local.js 里的模型与高德 Key），
// 把过程中的事件存成 demo/scenarios/*.json，供纯静态的演示版回放。
// 用法：npm run demo:record            （全部重录）
//       npm run demo:record -- gz-baby-halfday   （只录某一个）
const fs = require('fs');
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
const configService = { get: (p) => p.split('.').reduce((o, k) => (o == null ? o : o[k]), cfg) };

// 示例清单只维护在 demo/scenario-list.json 一处，演示页面也读它
const SCENARIOS = require('../demo/scenario-list.json');

const outDir = path.resolve(__dirname, '../demo/scenarios');
fs.mkdirSync(outDir, { recursive: true });

(async () => {
  const only = process.argv[2];
  const list = only ? SCENARIOS.filter((s) => s.id === only) : SCENARIOS;
  if (list.length === 0) {
    console.error(`没有叫「${only}」的示例。可选：${SCENARIOS.map((s) => s.id).join('、')}`);
    process.exit(1);
  }
  let failed = 0;
  for (const sc of list) {
    const repo = { save: (p) => p, findById: () => undefined };
    const orch = new TripOrchestratorService(
      new TripEngineService(),
      new MapProviderService(configService),
      repo,
      configService,
    );
    const events = [];
    const t0 = Date.now();
    try {
      const plan = await orch.generateStream(
        sc.prompt,
        (event, data) => {
          // 中间过程的 plan_sync 不带候选池，只有 done 带，减小体积
          const copy = JSON.parse(JSON.stringify(data));
          if (event === 'plan_sync' && copy.plan) delete copy.plan.poiPool;
          events.push({ t: Date.now() - t0, event, data: copy });
        },
        { previousSpots: [] },
      );
      if (plan.constraints.parsedBy !== 'llm') {
        throw new Error('这次没有用上 AI 模型（只按关键词理解），不适合作为演示数据');
      }
      const file = path.join(outDir, `${sc.id}.json`);
      fs.writeFileSync(file, JSON.stringify({ id: sc.id, label: sc.label, prompt: sc.prompt, events }));
      console.log(
        `✓ ${sc.id}：${plan.days.map((d) => d.stops.length).join('+')} 个点，¥${plan.summary.totalCost}，` +
          `${events.length} 个事件，${Math.round(fs.statSync(file).size / 1024)} KB，用时 ${Math.round((Date.now() - t0) / 1000)} 秒`,
      );
      (plan.constraints.warnings || []).forEach((w) => console.log(`    ! ${w}`));
    } catch (e) {
      failed++;
      console.log(`✗ ${sc.id} 录制失败：${e.message}`);
    }
  }
  process.exit(failed > 0 ? 1 : 0);
})();
