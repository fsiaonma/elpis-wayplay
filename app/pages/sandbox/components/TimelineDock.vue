<template>
  <section v-if="store.plan" class="wp-dock" :class="{ 'is-collapsed': store.playback.active }">
    <!-- Header row: Day tabs (also cross-day drop targets!) + Budget slider -->
    <div class="wp-dock-head">
      <div class="wp-day-tabs">
        <button
          class="wp-day-tab"
          :class="{ 'is-active': store.activeDay === 0 }"
          @click="selectDay(0)"
        >
          全部
        </button>

        <button
          v-for="day in store.plan.days"
          :key="day.dayIndex"
          class="wp-day-tab"
          :class="{
            'is-active': store.activeDay === day.dayIndex,
            'is-drop-over': dropHoverDay === day.dayIndex,
          }"
          :style="{ '--day-color': getDayColor(day.dayIndex) }"
          @click="selectDay(day.dayIndex)"
          @dragover.prevent="dropHoverDay = day.dayIndex"
          @dragleave="dropHoverDay = null"
          @drop.prevent="onDropToDay($event, day.dayIndex)"
        >
          <span class="wp-tab-dot"></span>
          <span>第 {{ day.dayIndex }} 天</span>
          <span v-if="day.weather === 'rain'" class="wp-tab-rain">🌧️</span>
          <small>¥{{ day.metrics.cost }}</small>
          <small v-if="day.metrics.overtime" class="wp-overtime-tag">超时</small>
        </button>
      </div>

      <div class="wp-budget-ctrl">
        <span class="wp-budget-label">
          预算
          <strong :class="{ 'is-over': store.plan.summary.budgetDiff < 0 }">
            {{ budgetTouched || hasBudget ? `¥${localBudget.toLocaleString('zh-CN')}` : '未设' }}
          </strong>
        </span>
        <!-- 范围变了就重建滑块：否则浏览器会按旧上限截断当前值，滑块位置和数字对不上 -->
        <input
          :key="`${sliderMax}-${sliderStep}`"
          type="range"
          :min="sliderStep * 2"
          :max="sliderMax"
          :step="sliderStep"
          v-model.number="localBudget"
          class="wp-budget-slider"
          :disabled="store.generating"
          title="松手后按新预算重新规划"
          @input="budgetTouched = true"
          @change="onBudgetCommit"
        />
        <small v-if="budgetTouched && !store.generating" class="wp-budget-hint">松手后重新规划</small>
        <button
          v-if="store.plan.summary.budgetDiff < 0"
          class="wp-btn wp-btn-tighten"
          @click="$emit('tighten-budget', localBudget)"
        >
          超支 ¥{{ Math.abs(store.plan.summary.budgetDiff) }} · 一键收紧
        </button>
      </div>
    </div>

    <!-- Active day theme & hint -->
    <div v-if="currentDayObj" class="wp-day-meta">
      <span class="wp-day-theme">{{ currentDayObj.theme }}</span>
      <span>结束 {{ formatMin(currentDayObj.metrics.endMin) }}</span>
      <span>步数 {{ formatSteps(currentDayObj.metrics.steps) }}</span>
      <span>劳累程度 {{ currentDayObj.metrics.staminaScore }}/100</span>
      <span class="wp-drag-hint">拖动卡片可调整顺序，拖到上方的天数标签可挪到另一天</span>
    </div>

    <!-- Horizontal Timeline Cards -->
    <div class="wp-timeline-scroll">
      <template v-for="day in visibleDays" :key="day.dayIndex">
        <div v-if="store.activeDay === 0" class="wp-day-divider" :style="{ borderColor: getDayColor(day.dayIndex) }">
          <strong>D{{ day.dayIndex }}</strong>
          <span>{{ day.weather === 'rain' ? '🌧️' : '☀️' }}</span>
        </div>

        <template v-for="(stop, idx) in day.stops" :key="stop.stopId">
          <StopCard
            :stop="stop"
            :day-index="day.dayIndex"
            :index="idx"
            :active="store.selectedStopId === stop.stopId || store.hoveredStopId === stop.stopId"
            @select="$emit('select-stop', { stop, dayIndex: day.dayIndex })"
            @hover="$emit('hover-stop', $event)"
            @remove="$emit('remove-stop', { stop, dayIndex: day.dayIndex })"
            @resize="$emit('resize-stop', { ...$event, dayIndex: day.dayIndex })"
            @reorder="$emit('reorder-stop', $event)"
          />

          <div v-if="day.legs[idx]" class="wp-leg-pill">
            <span>{{ MODE_META[day.legs[idx].mode]?.icon || '→' }}</span>
            <span>{{ day.legs[idx].durationMin }}m</span>
            <small v-if="day.legs[idx].cost > 0">¥{{ day.legs[idx].cost }}</small>
          </div>
        </template>
      </template>
    </div>
  </section>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useTripStore } from '../stores/trip.store';
import { formatMin, formatSteps, getDayColor, MODE_META } from '../engine/constants';
import StopCard from './StopCard.vue';

const emit = defineEmits([
  'select-day',
  'select-stop',
  'hover-stop',
  'remove-stop',
  'resize-stop',
  'reorder-stop',
  'budget-change',
  'tighten-budget',
]);

const store = useTripStore();
const dropHoverDay = ref(null);
const localBudget = ref(4000);
const budgetTouched = ref(false);

const hasBudget = computed(() => store.plan?.constraints.budgetSpecified !== false);

watch(
  () => [store.plan?.id, store.plan?.constraints.budget, store.plan?.constraints.budgetSpecified],
  ([, val, specified]) => {
    budgetTouched.value = false;
    // 用户没提预算时，滑块从当前预计花费起步
    if (specified === false) {
      localBudget.value = Math.max(200, Math.ceil((store.plan?.summary.totalCost || 0) / 100) * 100);
    } else if (typeof val === 'number') {
      localBudget.value = val;
    }
  },
  { immediate: true },
);

// 滑块范围跟着这次行程的量级走：上限约为当前预算（或预计花费）的 4 倍
// 只在换了方案时重算，拖动过程中范围不变
const sliderBase = ref(1000);
watch(
  () => [store.plan?.id, store.generating],
  () => {
    if (store.generating) return;
    const c = store.plan?.constraints;
    const cost = store.plan?.summary.totalCost || 0;
    sliderBase.value = Math.max(c?.budgetSpecified !== false ? c?.budget || 0 : 0, cost, 500);
  },
  { immediate: true },
);
const sliderStep = computed(() => (sliderBase.value * 4 <= 4000 ? 50 : sliderBase.value * 4 <= 20000 ? 100 : 500));
const sliderMax = computed(() => Math.ceil((sliderBase.value * 4) / 1000) * 1000);

const visibleDays = computed(() => {
  if (!store.plan) return [];
  if (store.activeDay === 0) return store.plan.days;
  return store.plan.days.filter((d) => d.dayIndex === store.activeDay);
});

const currentDayObj = computed(() => {
  if (!store.plan || store.activeDay === 0) return null;
  return store.plan.days.find((d) => d.dayIndex === store.activeDay) || null;
});

function selectDay(d) {
  store.activeDay = d;
  emit('select-day', d);
}

// 松手才提交：按新预算重新规划（拖动过程中只更新数字）
function onBudgetCommit() {
  const c = store.plan?.constraints;
  if (c && c.budgetSpecified !== false && c.budget === localBudget.value) {
    budgetTouched.value = false;
    return;
  }
  emit('budget-change', localBudget.value);
}

function onDropToDay(e, toDay) {
  dropHoverDay.value = null;
  try {
    const raw = e.dataTransfer.getData('application/json');
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data.fromDay === toDay) return;
    emit('reorder-stop', { ...data, toDay, toIndex: 999 });
  } catch {
    // ignore
  }
}
</script>
