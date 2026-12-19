// 演示版在浏览器里直接复用后端的计算引擎（trip.engine.ts）。
// 引擎只用到 NestJS 的 @Injectable 装饰器，这里换成一个什么都不做的替身，避免把 NestJS 打进前端包。
export function Injectable() {
  return () => {};
}
