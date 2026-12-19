const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { TripEngineService } = require('../dist/modules/trip/trip.engine');

const engine = new TripEngineService();
const pois = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../data/seeds/chongqing.pois.json'), 'utf8'),
);

assert.ok(pois.length >= 30, `expected >=30 seed pois, got ${pois.length}`);
assert.ok(pois.filter((p) => p.category === 'indoor_alt').length >= 8, 'expected >=8 indoor_alt');
assert.ok(pois.filter((p) => p.category === 'food').length >= 10, 'expected >=10 food');

// 1. parseConstraints
const c = engine.parseConstraints('重庆 3 天，带 60 岁爸妈和 5 岁娃，预算 4000');
assert.strictEqual(c.city, '重庆');
assert.strictEqual(c.days, 3);
assert.strictEqual(c.budget, 4000);
assert.strictEqual(c.travelers.seniors, 2);
assert.strictEqual(c.travelers.kids, 1);
assert.strictEqual(engine.parseConstraints('广州一天 预算1w').budget, 10000);
assert.strictEqual(engine.parseConstraints('广州一天 预算1万').budget, 10000);
assert.strictEqual(engine.parseConstraints('广州一天 预算一万').budget, 10000);
assert.strictEqual(engine.parseConstraints('广州一天 预算10000').budget, 10000);

// 2. recalcPlan & replanWeather
const byId = (id) => pois.find((p) => p.id === id);
const plan = engine.recalcPlan({
  id: 'test-1',
  version: 0,
  constraints: c,
  days: [
    {
      dayIndex: 1,
      theme: 'Day 1',
      weather: 'sunny',
      stops: [
        { stopId: 's1', poi: byId('cq-jfb'), startMin: 540, durationMin: 60, totalCost: 0, status: 'normal' },
        { stopId: 's2', poi: byId('cq-hyd'), startMin: 600, durationMin: 90, totalCost: 0, status: 'normal' },
        { stopId: 's3', poi: byId('cq-food-zjhg'), startMin: 700, durationMin: 75, totalCost: 0, status: 'normal' },
      ],
      legs: [],
      metrics: { cost: 0, steps: 0, distanceM: 0, staminaScore: 0, overtime: false, endMin: 540 },
    },
    {
      dayIndex: 2,
      theme: 'Day 2',
      weather: 'sunny',
      stops: [
        { stopId: 's4', poi: byId('cq-lzb'), startMin: 540, durationMin: 50, totalCost: 0, status: 'normal' },
        { stopId: 's5', poi: byId('cq-cjsd'), startMin: 600, durationMin: 60, totalCost: 0, status: 'normal' },
        { stopId: 's6', poi: byId('cq-nbl'), startMin: 700, durationMin: 70, totalCost: 0, status: 'normal' },
      ],
      legs: [],
      metrics: { cost: 0, steps: 0, distanceM: 0, staminaScore: 0, overtime: false, endMin: 540 },
    },
  ],
  summary: { totalCost: 0, budgetDiff: 0, totalSteps: 0, avgStamina: 0, totalDistanceM: 0 },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});

assert.ok(plan.days[0].legs.length === 2, 'day 1 should have 2 legs');
assert.ok(plan.summary.totalSteps > 0, 'steps > 0');
assert.ok(plan.summary.totalCost > 0, 'cost > 0');

const t0 = Date.now();
const rainRes = engine.replanWeather(plan, 2, 'rain', pois);
const elapsed = Date.now() - t0;
assert.ok(elapsed < 100, `rain replan should be <100ms, got ${elapsed}ms`);
assert.strictEqual(rainRes.changes.replacedCount, 3, 'all 3 outdoor stops on day 2 replaced');
assert.ok(rainRes.plan.days[1].stops.every((s) => s.poi.indoor), 'all day 2 stops should be indoor');

const sunnyRes = engine.replanWeather(rainRes.plan, 2, 'sunny', pois);
assert.strictEqual(sunnyRes.plan.days[1].stops[0].poi.id, 'cq-lzb', 'sunny snapshot restored');

// 3. tightenBudget
const tightPlan = { ...plan, constraints: { ...c, budget: 200 } };
const tightRes = engine.tightenBudget(tightPlan, pois);
assert.ok(tightRes.savedCost > 0, 'tightenBudget saved cost');
assert.ok(tightRes.actions.length > 0, 'tightenBudget recorded actions');

// 4. 多日行程的衔接：第 2 天从酒店出发（不停留、不计费），住宿费算在当晚回酒店的那个点上
const hotelPoi = { ...byId('cq-jfb'), id: 'test-hotel', name: '测试酒店', category: 'hotel', avgCost: 300, indoor: true };
const stay = (id, extra = {}) => ({ stopId: id, poi: hotelPoi, startMin: 540, durationMin: 30, totalCost: 0, status: 'normal', ...extra });
const linked = engine.recalcPlan({
  ...plan,
  days: [
    { ...plan.days[0], stops: [...plan.days[0].stops, stay('h1')] },
    { ...plan.days[1], stops: [stay('h2', { depart: true, durationMin: 0 }), ...plan.days[1].stops, stay('h3')] },
    { ...plan.days[1], dayIndex: 3, stops: [stay('h4', { depart: true, durationMin: 0 }), ...plan.days[1].stops.map((x) => ({ ...x, stopId: `${x.stopId}b` }))] },
  ],
});
const [d1, d2, d3] = linked.days;
const rooms = Math.ceil((c.travelers.adults + c.travelers.seniors) / 2);
assert.strictEqual(d2.stops[0].durationMin, 0, 'depart stop does not take time');
assert.strictEqual(d2.stops[0].totalCost, 0, 'depart stop is free');
assert.strictEqual(d2.stops[1].startMin, d2.stops[0].startMin + d2.legs[0].durationMin, 'day 2 starts by leaving the hotel');
assert.strictEqual(d1.stops[d1.stops.length - 1].totalCost, 300 * rooms, 'night 1 charged on the evening hotel stop');
assert.strictEqual(d2.stops[d2.stops.length - 1].totalCost, 300 * rooms, 'night 2 charged on the evening hotel stop');
assert.strictEqual(d3.stops[0].totalCost, 0, 'last day: no night charged');
assert.strictEqual(d1.stops[d1.stops.length - 1].poi.id, d2.stops[0].poi.id, 'day 2 starts where day 1 ended');

console.log(`ALL ENGINE TESTS PASSED (rain replan: ${elapsed}ms, saved: ¥${tightRes.savedCost})`);
