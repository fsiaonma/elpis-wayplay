# trip.constraints · 提取家庭出行约束

重庆三日游应识别两位长辈、一名儿童和总预算 4000 元，不能把年龄当人数。

Read two seniors, one child and a total budget of 4,000 yuan for three days in Chongqing.

## Decision

以 [trip.orchestrator.ts](../../app/modules/trip/trip.orchestrator.ts) 调用的 [TripEngineService.parseConstraints](../../app/modules/trip/trip.engine.ts) 为依据。
[合成样例](../../scripts/business/sample.cjs) 只选择 trip-01，实际调用本项目业务函数，限定输出字段。
[独立断言](../../scripts/business/check.cjs) 按上述规则固定预期，修改前需复核业务含义。

在仓库根用 Node.js 22.12+ 执行 `npm ci --ignore-scripts`、`npm run build:modules` 和 `npm run verify:business`。
`node_modules/.bin/elpis capability show trip.constraints` 查看声明。check-wayplay 为验收用 Skill 名称。声明不注册线上接口，离线校验不能证明生产授权或模型质量。
