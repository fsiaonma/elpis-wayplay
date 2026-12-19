import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { ElMessage } from 'element-plus';

export const useTripStore = defineStore('wayplayTrip', () => {
  const config = ref({
    mapMode: 'fallback',
    amapJsKey: '',
    amapSecurityJsCode: '',
    hasWebKey: false,
    rivers: null,
  });

  const presets = ref([]);
  const prompt = ref('');
  const errorMessage = ref('');
  const plan = ref(null);
  const activeDay = ref(0); // 0 = 全部, 1..N = 单日
  const rainTargetDay = ref(2); // 暴雨开关默认作用第 2 天（模拟明天）

  const generating = ref(false);
  const replanning = ref(false);
  const selectedStopId = ref(null);
  const hoveredStopId = ref(null);
  const rainSummary = ref('');
  const budgetActions = ref([]);

  const agentStates = ref({
    planner: 'idle',
    router: 'idle',
    foodie: 'idle',
    stamina: 'idle',
  });

  // 最多 3 条单行进度提示
  const feed = ref([]);
  let feedClearTimer = null;

  const playback = ref({
    active: false,
    playing: false,
    progress: 0,
    speed: 1,
    dayIndex: 1,
    currentMin: 540,
    costSoFar: 0,
    stepsSoFar: 0,
    skyPhase: 'day',
    activeStopName: '',
  });

  const isTargetDayRaining = computed(() => {
    if (!plan.value) return false;
    const d = plan.value.days.find((x) => x.dayIndex === rainTargetDay.value);
    return d?.weather === 'rain';
  });

  const anyDayRaining = computed(() => {
    if (!plan.value) return false;
    if (activeDay.value > 0) {
      const d = plan.value.days.find((x) => x.dayIndex === activeDay.value);
      return d?.weather === 'rain';
    }
    return plan.value.days.some((d) => d.weather === 'rain');
  });

  function pushFeed(role, text, level = 'info') {
    if (!text) return;
    feed.value = [...feed.value, { id: Date.now() + Math.random(), role, text, level }].slice(-3);
    // 非规划过程中的提示（下雨调整、预算收紧）几秒后自动收起
    if (!generating.value) {
      clearTimeout(feedClearTimer);
      feedClearTimer = setTimeout(() => {
        if (!generating.value) feed.value = [];
      }, 6000);
    }
  }

  function resetAgents() {
    agentStates.value = { planner: 'idle', router: 'idle', foodie: 'idle', stamina: 'idle' };
    feed.value = [];
  }

  async function init() {
    try {
      const [cfgRes, presetRes] = await Promise.all([
        fetch('/api/trip/config').then((r) => r.json()),
        fetch('/api/trip/presets').then((r) => r.json()),
      ]);
      if (cfgRes?.success && cfgRes.data) {
        config.value = cfgRes.data;
      }
      if (presetRes?.success && Array.isArray(presetRes.data)) {
        presets.value = presetRes.data;
      }
    } catch (err) {
      console.error('init failed', err);
    }
  }

  async function generateTrip(onEvent, options = {}) {
    if (generating.value) return;
    generating.value = true;
    rainSummary.value = '';
    budgetActions.value = [];
    activeDay.value = 0;
    selectedStopId.value = null;
    errorMessage.value = '';
    clearTimeout(feedClearTimer);
    resetAgents();

    // 把当前方案里的地点告诉后端：只有这次明确说「换一批 / 不要重复」时才会被排除
    const previousSpots = plan.value
      ? plan.value.days.flatMap((d) => d.stops.filter((s) => s.poi.category !== 'food' && s.poi.category !== 'hotel').map((s) => s.poi.name))
      : [];

    try {
      const resp = await fetch('/api/trip/generate/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: prompt.value, mode: 'auto', previousSpots, budget: options.budget }),
      });
      if (!resp.ok || !resp.body) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';

        for (const chunk of chunks) {
          const lines = chunk.split('\n');
          let eventName = 'message';
          let dataStr = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          try {
            const payload = JSON.parse(dataStr);
            if (eventName === 'agent_status') {
              agentStates.value[payload.role] = payload.state;
              pushFeed(payload.role, payload.message);
            } else if (eventName === 'plan_sync' && payload.plan) {
              plan.value = payload.plan;
              if (payload.plan.days.length < rainTargetDay.value) {
                rainTargetDay.value = Math.max(1, payload.plan.days.length);
              }
            } else if (eventName === 'done' && payload.plan) {
              plan.value = payload.plan;
            } else if (eventName === 'error') {
              errorMessage.value = payload.message || '规划失败，请重试。';
            }
            if (onEvent) onEvent(eventName, payload);
          } catch {
            // ignore malformed sse chunk
          }
        }
      }
    } catch (err) {
      errorMessage.value = `规划失败：连接服务器出错（${err.message}），请重试。`;
    } finally {
      generating.value = false;
      // 规划过程的提示在结束后自动收起，不长期占着屏幕
      feedClearTimer = setTimeout(() => {
        if (!generating.value) feed.value = [];
      }, 6000);
    }
  }

  async function toggleWeather(targetRain, dayIdx) {
    if (!plan.value || replanning.value) return null;
    const dayIndex = dayIdx || rainTargetDay.value;
    rainTargetDay.value = dayIndex;
    replanning.value = true;
    const weather = targetRain ? 'rain' : 'sunny';

    try {
      const resp = await fetch('/api/trip/replan-weather', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: plan.value.id, dayIndex, weather }),
      }).then((r) => r.json());

      if (!resp?.success) throw new Error(resp?.message || '重排失败');
      plan.value = resp.data.plan;
      activeDay.value = dayIndex;
      rainSummary.value = resp.data.changes.summaryText;
      pushFeed('router', resp.data.changes.summaryText, targetRain ? 'warn' : 'info');
      return resp.data;
    } catch (err) {
      ElMessage.error(err.message);
      return null;
    } finally {
      replanning.value = false;
    }
  }

  async function recalc(days, options = {}) {
    if (!plan.value) return null;
    try {
      const resp = await fetch('/api/trip/recalc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: plan.value.id,
          days: days || plan.value.days,
          budget: options.budget,
          tightenBudget: Boolean(options.tightenBudget),
        }),
      }).then((r) => r.json());
      if (!resp?.success) throw new Error(resp?.message || '重算失败');
      plan.value = resp.data.plan;
      if (resp.data.actions && resp.data.actions.length > 0) {
        budgetActions.value = resp.data.actions;
        pushFeed('stamina', resp.data.actions[0]);
      }
      return resp.data;
    } catch (err) {
      ElMessage.error(err.message);
      return null;
    }
  }

  return {
    config,
    presets,
    prompt,
    errorMessage,
    plan,
    activeDay,
    rainTargetDay,
    generating,
    replanning,
    selectedStopId,
    hoveredStopId,
    rainSummary,
    budgetActions,
    agentStates,
    feed,
    playback,
    isTargetDayRaining,
    anyDayRaining,
    init,
    pushFeed,
    generateTrip,
    toggleWeather,
    recalc,
  };
});
