const assert = require('node:assert/strict');
const sample = 'trip-01';

async function run(target) {
  assert.equal(target, sample);
  const { TripEngineService } = require('../../dist/modules/trip/trip.engine');
  const engine = new TripEngineService();
  assert.equal(engine.parseConstraints('广州一天 预算1万').budget, 10000);
  const { city, days, budget, travelers } = engine.parseConstraints('重庆 3 天，带 60 岁爸妈和 5 岁娃，预算 4000');
  return { city, days, budget, seniors: travelers.seniors, kids: travelers.kids };
}

module.exports = { run, sample };
