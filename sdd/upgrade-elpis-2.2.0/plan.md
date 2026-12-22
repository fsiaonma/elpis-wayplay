# 实施计划

1. 在隔离副本用原锁文件执行 `npm ci` 并建立基线。
2. 精确固定框架版本，由 npm 更新锁文件，复跑 `npm run build:modules && npm run build:prod && npm run test:engine`。保留原链接信息以便恢复，切换后核对框架实际路径在项目内。验证生产模板与重庆种子行程重排。
3. 核对正式包内容和工作区差异，在框架仓库执行 `npm run compat -- --project elpis-wayplay`。若升级失败，恢复原清单、锁文件和依赖目录。
