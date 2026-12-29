# 3.0 复验

[规格](spec.md) · [计划](plan.md)

按 APP-07 升级 → APP-12 业务 → APP-13 影响 → APP-14 运行 → APP-17 展示 → APP-19 重装 → APP-20 公开验收推进。

## APP-07

原锁 2.2.0 下 node scripts/verify-elpis.cjs 如期拒绝。更新清单和锁，npm ci --ignore-scripts、node scripts/verify-elpis.cjs、npm run build:modules、npm run build:prod、npm run test:engine 通过。2 张模板，约束解析、降雨重排、预算缩减和路线引擎通过。固定路线节省 495 元，未调用真实地图与模型。
