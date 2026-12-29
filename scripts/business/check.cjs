const assert = require('node:assert/strict');
const { run, sample } = require('./sample.cjs');

// Independent acceptance criteria. The runtime never reads these to produce its answer.
const expected = {
  "city": "重庆",
  "days": 3,
  "budget": 4000,
  "seniors": 2,
  "kids": 1
};

if (require.main === module) {
  run(sample).then(actual => {
    assert.deepEqual(actual, expected);
    console.log('trip.constraints business checks passed');
  }).catch(error => { console.error(error); process.exitCode = 1; });
}
module.exports = { expected };
