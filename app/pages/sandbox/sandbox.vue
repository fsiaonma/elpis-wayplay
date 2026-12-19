<template>
  <div class="wp-root">
    <!-- Full-screen Map Layer -->
    <div ref="mapEl" class="wp-map-canvas"></div>

    <!-- Atmosphere (Sky Tint / Rain / Summary Banner) -->
    <RainOverlay />

    <!-- Floating Top HUD -->
    <TopHud
      @generate="handleGenerate"
      @toggle-rain="handleToggleRain"
      @toggle-play="handleTogglePlay"
      @fit-all="fitAllPoints"
    />

    <!-- 系统对需求的理解 + 没做到的地方 -->
    <UnderstoodBar />

    <!-- 规划过程中的进度提示 -->
    <AgentFeed />

    <!-- Right-side Stop Detail Drawer (opens when clicking a stop) -->
    <StopDetailCard
      :detail="selectedStopDetail"
      @close="closeStopDetail"
      @focus="handleFocusStop"
      @resize="handleResizeStop"
      @remove="handleRemoveStop"
    />

    <!-- Playback Controller (visible only during 30s playback) -->
    <PlaybackBar
      @toggle-pause="togglePause"
      @seek="seekPlayback"
      @toggle-speed="toggleSpeed"
      @stop="stopPlayback"
    />

    <!-- Floating Bottom Draggable Timeline Dock -->
    <TimelineDock
      @select-day="handleSelectDay"
      @select-stop="handleSelectStop"
      @hover-stop="handleHoverStop"
      @remove-stop="handleRemoveStop"
      @resize-stop="handleResizeStop"
      @reorder-stop="handleReorderStop"
      @budget-change="handleBudgetChange"
      @tighten-budget="handleTightenBudget"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import './brand';
import { useTripStore } from './stores/trip.store';
import { CanvasMapAdapter } from './engine/canvas-adapter';
import { AmapMapAdapter } from './engine/amap-adapter';
import { ActionQueue } from './engine/action-queue';
import { PlaybackEngine } from './engine/playback-engine';
import { getDayColor } from './engine/constants';
import TopHud from './components/TopHud.vue';
import AgentFeed from './components/AgentFeed.vue';
import UnderstoodBar from './components/UnderstoodBar.vue';
import RainOverlay from './components/RainOverlay.vue';
import PlaybackBar from './components/PlaybackBar.vue';
import TimelineDock from './components/TimelineDock.vue';
import StopDetailCard from './components/StopDetailCard.vue';

const store = useTripStore();
const mapEl = ref(null);

const selectedStopDetail = computed(() => {
  if (!store.plan || !store.selectedStopId || store.playback.active) return null;
  for (const day of store.plan.days) {
    const idx = day.stops.findIndex((s) => s.stopId === store.selectedStopId);
    if (idx >= 0) {
      const stop = day.stops[idx];
      const prevLeg = (day.legs || []).find((l) => l.toStopId === stop.stopId) || null;
      return { stop, dayIndex: day.dayIndex, prevLeg };
    }
  }
  return null;
});

function handleKeyDown(e) {
  if (e.key === 'Escape' && store.selectedStopId) {
    closeStopDetail();
  }
}

// Keep map adapter & engines strictly outside Vue deep reactivity!
let mapAdapter = null;
let actionQueue = null;
let playbackEngine = null;
let lastHudTick = 0;
let lastPlaybackDay = 0;
let lastPlaybackStopId = null;
let lastPlaybackPos = null;

// Temporary staged markers/routes during RTS generation choreography
let stagedMarkers = [];
let stagedRoutes = [];

onMounted(async () => {
  window.addEventListener('keydown', handleKeyDown);
  await store.init();
  await mountMap();

  actionQueue = new ActionQueue(async (evt) => handleAgentAction(evt), { defaultDelay: 220 });

  playbackEngine = new PlaybackEngine(
    (frame) => {
      if (mapAdapter) {
        mapAdapter.setTraveler({
          lng: frame.lng,
          lat: frame.lat,
          label: frame.label,
          dayIndex: frame.dayIndex,
        });
        const dayChanged = lastPlaybackDay !== frame.dayIndex;
        if (dayChanged) {
          mapAdapter.setSelectedDay(frame.dayIndex);
          lastPlaybackDay = frame.dayIndex;
        }
        const sid = frame.activeStop?.stopId || null;
        if (sid !== lastPlaybackStopId) {
          mapAdapter.setHighlightedStop(sid);
          lastPlaybackStopId = sid;
        }
        const moved =
          !lastPlaybackPos ||
          Math.abs(frame.lng - lastPlaybackPos[0]) > 1e-6 ||
          Math.abs(frame.lat - lastPlaybackPos[1]) > 1e-6;
        // 播放及跨天切换时仅跟随中心点，不重置用户当前的放大/缩放级别
        if (dayChanged || moved) {
          mapAdapter.flyTo([frame.lng, frame.lat], undefined, { immediate: true });
          lastPlaybackPos = [frame.lng, frame.lat];
        }
      }

      // Throttle reactive HUD updates to ~15fps for buttery 60fps canvas
      const now = performance.now();
      if (now - lastHudTick > 65 || frame.progress >= 1 || frame.progress === 0) {
        lastHudTick = now;
        store.playback.progress = frame.progress;
        store.playback.dayIndex = frame.dayIndex;
        store.playback.currentMin = frame.currentMin;
        store.playback.costSoFar = frame.costSoFar;
        store.playback.stepsSoFar = frame.stepsSoFar;
        store.playback.skyPhase = frame.skyPhase;
        store.playback.activeStopName = frame.activeStop?.poi.name || '';
      }
    },
    () => {
      store.playback.playing = false;
      setTimeout(() => {
        if (!store.playback.playing && store.playback.active) {
          stopPlayback();
        }
      }, 1000);
    },
  );

  // 配置里带了默认示例时（演示版会带），进来就直接规划，不让页面空着
  if (store.config.autoPrompt && !store.plan) {
    store.prompt = store.config.autoPrompt;
    handleGenerate();
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeyDown);
  if (playbackEngine) playbackEngine.stop();
  if (actionQueue) actionQueue.aborted = true;
  if (mapAdapter) mapAdapter.destroy();
});

watch(
  () => store.anyDayRaining,
  (val) => {
    if (mapAdapter) mapAdapter.setRainMode(val);
  },
);

async function mountMap() {
  const callbacks = {
    onStopClick: (m) => {
      store.selectedStopId = m.stopId;
      store.activeDay = m.dayIndex;
      if (mapAdapter) {
        mapAdapter.setSelectedDay(m.dayIndex);
        mapAdapter.setHighlightedStop(m.stopId);
        panToStop(m.stop.poi.lng, m.stop.poi.lat, 13.6);
      }
    },
    onStopHover: (stopId) => {
      store.hoveredStopId = stopId;
    },
    onMapClick: () => {
      closeStopDetail();
    },
  };

  if (store.config.mapMode === 'amap' && store.config.amapJsKey) {
    try {
      const amap = new AmapMapAdapter({
        amapJsKey: store.config.amapJsKey,
        amapSecurityJsCode: store.config.amapSecurityJsCode,
        ...callbacks,
      });
      await amap.mount(mapEl.value);
      mapAdapter = amap;
      return;
    } catch {
      store.config.mapMode = 'fallback';
    }
  }

  const canvas = new CanvasMapAdapter({
    rivers: store.config.rivers,
    ...callbacks,
  });
  canvas.mount(mapEl.value);
  mapAdapter = canvas;
}

function syncMapFromPlan(plan, shouldFit = false) {
  if (!mapAdapter || !plan) return;
  const markers = [];
  const routes = [];
  const pts = [];

  for (const day of plan.days) {
    let order = 1;
    for (const stop of day.stops) {
      markers.push({
        stopId: stop.stopId,
        dayIndex: day.dayIndex,
        stop,
        order: stop.poi.category === 'attraction' || stop.poi.category === 'indoor_alt' ? order++ : null,
      });
      if (store.activeDay === 0 || store.activeDay === day.dayIndex) {
        pts.push([stop.poi.lng, stop.poi.lat]);
      }
    }
    routes.push({ dayIndex: day.dayIndex, legs: day.legs || [] });
  }

  stagedMarkers = markers;
  stagedRoutes = routes;
  mapAdapter.setRoutes(routes);
  mapAdapter.setMarkers(markers);
  mapAdapter.setSelectedDay(store.activeDay);
  mapAdapter.setRainMode(store.anyDayRaining);

  if (shouldFit && pts.length > 0) {
    mapAdapter.fitPoints(pts);
  }
}

function fitAllPoints() {
  if (!store.plan) {
    mapAdapter?.flyTo([106.562, 29.556], 12.2);
    return;
  }
  store.activeDay = 0;
  syncMapFromPlan(store.plan, true);
}

async function handleGenerate(options) {
  // 作为点击事件的回调时，参数是事件对象，不是选项
  const genOptions = options && typeof options.budget === 'number' ? { budget: options.budget } : {};
  stopPlayback();
  actionQueue.clear();
  stagedMarkers = [];
  stagedRoutes = [];
  mapAdapter?.setMarkers([]);
  mapAdapter?.setRoutes([]);
  mapAdapter?.setSelectedDay(0);

  await store.generateTrip((eventName, payload) => {
    if (eventName === 'agent_action') {
      const delay =
        payload.action === 'flag_warning'
          ? 420
          : payload.action === 'replace_stop'
          ? 360
          : payload.action === 'draw_route'
          ? 240
          : 150;
      actionQueue.push(payload, delay);
    } else if (eventName === 'done') {
      actionQueue.push({ action: '__finish__', payload }, 0);
    }
  }, genOptions);

  // 规划失败时把地图恢复成当前方案（开始时已清空了标记）
  if (store.errorMessage && store.plan) {
    actionQueue.clear();
    syncMapFromPlan(store.plan, true);
  }
}

function handleAgentAction(evt) {
  if (!mapAdapter) return;
  if (evt.message) {
    store.pushFeed(evt.role, evt.message, evt.action === 'flag_warning' ? 'warn' : 'info');
  }

  if (evt.action === 'focus' && evt.payload?.center) {
    mapAdapter.flyTo(evt.payload.center, evt.payload.zoom || 12.2);
    mapAdapter.addPulse(evt.payload.center[0], evt.payload.center[1], '#38bdf8', { maxRadius: 85 });
    return;
  }

  if (evt.action === 'add_stop' || evt.action === 'insert_rest') {
    const stop = evt.payload.stop;
    if (!stop) return;
    const sameDayCount = stagedMarkers.filter(
      (m) => m.dayIndex === evt.dayIndex && (m.stop.poi.category === 'attraction' || m.stop.poi.category === 'indoor_alt'),
    ).length;
    stagedMarkers = [
      ...stagedMarkers.filter((m) => m.stopId !== stop.stopId),
      {
        stopId: stop.stopId,
        dayIndex: evt.dayIndex,
        stop,
        order: stop.poi.category === 'attraction' || stop.poi.category === 'indoor_alt' ? sameDayCount + 1 : null,
      },
    ];
    mapAdapter.setMarkers(stagedMarkers);
    const pulseColor = evt.role === 'foodie' ? '#fb923c' : evt.role === 'stamina' ? '#4ade80' : getDayColor(evt.dayIndex);
    mapAdapter.addPulse(stop.poi.lng, stop.poi.lat, pulseColor, { maxRadius: 36 });
    return;
  }

  if (evt.action === 'draw_route') {
    stagedRoutes = [
      ...stagedRoutes.filter((r) => r.dayIndex !== evt.dayIndex),
      { dayIndex: evt.dayIndex, legs: evt.payload.legs || [] },
    ];
    mapAdapter.setRoutes(stagedRoutes);
    return;
  }

  if (evt.action === 'flag_warning') {
    const { stopId, poi } = evt.payload;
    stagedMarkers = stagedMarkers.map((m) =>
      m.stopId === stopId ? { ...m, stop: { ...m.stop, status: 'warning' } } : m,
    );
    mapAdapter.setMarkers(stagedMarkers);
    mapAdapter.setHighlightedStop(stopId);
    if (poi) {
      mapAdapter.addPulse(poi.lng, poi.lat, '#ef4444', {
        maxRadius: 72,
        duration: 1400,
        label: '坡陡台阶多',
      });
    }
    return;
  }

  if (evt.action === 'replace_stop') {
    const { stopId, newStop } = evt.payload;
    if (!newStop) return;
    stagedMarkers = stagedMarkers.map((m) =>
      m.stopId === stopId ? { ...m, stop: newStop } : m,
    );
    mapAdapter.setMarkers(stagedMarkers);
    mapAdapter.setHighlightedStop(null);
    mapAdapter.addPulse(newStop.poi.lng, newStop.poi.lat, '#2dd4bf', {
      maxRadius: 62,
      label: '已换平路',
    });
    return;
  }

  if (evt.action === '__finish__' && store.plan) {
    syncMapFromPlan(store.plan, true);
  }
}

async function handleToggleRain(targetRain) {
  stopPlayback();
  const res = await store.toggleWeather(targetRain, store.rainTargetDay);
  if (!res) return;
  syncMapFromPlan(res.plan, true);

  // Domino pulse wave for replaced outdoor stops
  if (targetRain && res.changes.replacedStopIds.length > 0 && mapAdapter) {
    const day = res.plan.days.find((d) => d.dayIndex === res.changes.dayIndex);
    res.changes.replacedStopIds.forEach((sid, idx) => {
      const s = day?.stops.find((x) => x.stopId === sid);
      if (!s) return;
      setTimeout(() => {
        mapAdapter?.addPulse(s.poi.lng, s.poi.lat, '#2dd4bf', {
          maxRadius: 64,
          label: '室内替换',
        });
      }, idx * 240);
    });
  }
}

function handleSelectDay(dayIndex) {
  if (!store.plan || !mapAdapter) return;
  mapAdapter.setSelectedDay(dayIndex);
  syncMapFromPlan(store.plan, true);
}

function closeStopDetail() {
  store.selectedStopId = null;
  mapAdapter?.setHighlightedStop(store.hoveredStopId || null);
}

function panToStop(lng, lat, minZoom) {
  if (!mapAdapter) return;
  const cur = mapAdapter.getZoom?.();
  // 如果用户已经放大到 >= minZoom，保留当前缩放级别只平移
  const nextZoom = typeof cur === 'number' && Number.isFinite(cur) && cur >= minZoom ? undefined : minZoom;
  mapAdapter.flyTo([lng, lat], nextZoom);
}

function handleFocusStop({ stop, dayIndex }) {
  mapAdapter?.setHighlightedStop(stop.stopId);
  panToStop(stop.poi.lng, stop.poi.lat, 14.0);
  mapAdapter?.addPulse(stop.poi.lng, stop.poi.lat, getDayColor(dayIndex), { maxRadius: 48 });
}

function handleSelectStop({ stop, dayIndex }) {
  store.selectedStopId = stop.stopId;
  if (store.activeDay !== 0 && store.activeDay !== dayIndex) {
    store.activeDay = dayIndex;
  }
  mapAdapter?.setHighlightedStop(stop.stopId);
  panToStop(stop.poi.lng, stop.poi.lat, 13.7);
}

function handleHoverStop(stopId) {
  store.hoveredStopId = stopId;
  mapAdapter?.setHighlightedStop(stopId || store.selectedStopId);
}

function cloneDays() {
  return JSON.parse(JSON.stringify(store.plan.days));
}

async function handleRemoveStop({ stop, dayIndex }) {
  if (store.selectedStopId === stop.stopId) {
    store.selectedStopId = null;
  }
  const days = cloneDays();
  const d = days.find((x) => x.dayIndex === dayIndex);
  if (!d) return;
  d.stops = d.stops.filter((s) => s.stopId !== stop.stopId);
  const res = await store.recalc(days);
  if (res) syncMapFromPlan(res.plan, false);
}

async function handleResizeStop({ stop, durationMin, dayIndex }) {
  const days = cloneDays();
  const d = days.find((x) => x.dayIndex === dayIndex);
  const target = d?.stops.find((s) => s.stopId === stop.stopId);
  if (!target) return;
  target.durationMin = durationMin;
  const res = await store.recalc(days);
  if (res) syncMapFromPlan(res.plan, false);
}

async function handleReorderStop({ stopId, fromDay, toDay, toIndex }) {
  const days = cloneDays();
  const srcDay = days.find((x) => x.dayIndex === fromDay);
  const dstDay = days.find((x) => x.dayIndex === toDay);
  if (!srcDay || !dstDay) return;

  const srcIdx = srcDay.stops.findIndex((s) => s.stopId === stopId);
  if (srcIdx < 0) return;
  const [moved] = srcDay.stops.splice(srcIdx, 1);

  const insertAt = Math.max(0, Math.min(dstDay.stops.length, toIndex));
  dstDay.stops.splice(insertAt, 0, moved);

  const res = await store.recalc(days);
  if (res) {
    if (fromDay !== toDay) store.activeDay = toDay;
    syncMapFromPlan(res.plan, fromDay !== toDay);
  }
}

// 拖完预算滑块：把句子里的预算改成新数字，并按新预算重新规划
const BUDGET_IN_TEXT = /预算\s*[:：为是]?\s*(?:¥|￥)?\s*\d+(?:\.\d+)?\s*(?:万|w|W|千|k|K)?\s*(?:元|块)?/i;

async function handleBudgetChange(newBudget) {
  if (store.generating) return;
  const text = (store.prompt || '').trim() || (store.plan?.prompt || '').trim();
  if (!text) return;
  store.prompt = BUDGET_IN_TEXT.test(text)
    ? text.replace(BUDGET_IN_TEXT, `预算${newBudget}`)
    : `${text}，预算${newBudget}`;
  await handleGenerate({ budget: newBudget });
}

async function handleTightenBudget(newBudget) {
  const res = await store.recalc(undefined, { budget: newBudget, tightenBudget: true });
  if (res) syncMapFromPlan(res.plan, false);
}

// 30s Playback
function handleTogglePlay() {
  if (store.playback.active) {
    stopPlayback();
  } else {
    startPlayback();
  }
}

function startPlayback() {
  if (!store.plan || !playbackEngine) return;
  closeStopDetail();
  lastPlaybackDay = 0;
  lastPlaybackStopId = null;
  lastPlaybackPos = null;
  store.playback.active = true;
  store.playback.playing = true;
  store.playback.speed = 1;
  playbackEngine.setSpeed(1);
  playbackEngine.load(store.plan);
  playbackEngine.start();
}

function togglePause() {
  if (!playbackEngine) return;
  if (store.playback.playing) {
    playbackEngine.pause();
    store.playback.playing = false;
  } else {
    playbackEngine.start();
    store.playback.playing = true;
  }
}

function seekPlayback(p) {
  playbackEngine?.seek(p);
  store.playback.progress = p;
}

function toggleSpeed() {
  const next = store.playback.speed === 1 ? 2 : 1;
  store.playback.speed = next;
  playbackEngine?.setSpeed(next);
}

function stopPlayback() {
  if (!store.playback.active) return;
  playbackEngine?.stop();
  store.playback.active = false;
  store.playback.playing = false;
  mapAdapter?.setTraveler(null);
  mapAdapter?.setHighlightedStop(null);
  store.activeDay = 0;
  if (store.plan) syncMapFromPlan(store.plan, false);
}
</script>

<style lang="less">
@import './styles/sandbox.less';
</style>
