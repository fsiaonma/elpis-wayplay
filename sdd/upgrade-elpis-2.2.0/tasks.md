# 升级任务

依据[规格](spec.md)和[计划](plan.md)执行。

- [x] 核对旧依赖并记录基线。
- [x] 更新依赖，核对锁文件、实际安装和正式包。
- [x] 对照构建与业务回归，记录 T07 结果和未覆盖项。

## 验收记录 · 2026-12-22

- 原声明 `^2.1.5`，原锁定 `2.1.6`。清单精确固定为 2.2.0，已核验 npm 官方地址、SHA-512、工作区实际安装路径和 432 个框架文件。
- v22.22.0，npm 10.9.4。升级前后均在隔离副本按锁文件执行 `npm ci --offline --ignore-scripts`。`npm run build:modules`、`npm run build:prod` 通过。核对 2 个生产模板。test:engine 通过。
- 使用框架 T07 的 verify 与正式归档隔离复验，入口、最小 Job、构建及可用测试通过。报告在 Elpis 本地 `outputs/compat/2026-12-22T09-12-07-385Z-hiHIDA/report.md`。未连接真实外部模型。
- 原链接 `../../../elpis` 已切换为 npm 包。原 TypeScript 解析命中相邻框架的 Nest 声明，已改为项目内解析并验证。
