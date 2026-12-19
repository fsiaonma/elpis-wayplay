module.exports = {
  name: 'elpis-wayplay',
  // Elpis ApiSignGuard 使用精确路径匹配；SSE 与沙盘固定接口放行
  apiSignVerify: {
    whiteList: [
      '/api/trip/generate/stream',
      '/api/trip/detail',
      '/api/trip/replan-weather',
      '/api/trip/recalc',
      '/api/trip/presets',
      '/api/trip/config',
    ],
  },
  wayplay: {
    map: {
      // 留空时自动降级为内置离线 Canvas 两江沙盘与重庆精选种子库
      amapWebKey: process.env.AMAP_WEB_KEY || '',
      amapJsKey: process.env.AMAP_JS_KEY || '',
      amapSecurityJsCode: process.env.AMAP_SECURITY_JS_CODE || '',
    },
  },
  ai: {
    llm: {
      default: 'qwen',
      models: {
        qwen: {
          provider: 'openai-compatible',
          baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
          model: 'qwen-plus',
          apiKey: process.env.LLM_API_KEY || '',
        },
      },
    },
  },
};
