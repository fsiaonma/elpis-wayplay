<template>
  <header class="wp-hud">
    <div class="wp-hud-left">
      <!-- 在线体验里点项目名回官网；本地运行时点它回到全览视角 -->
      <a v-if="store.config.homeUrl" class="wp-brand" :href="store.config.homeUrl" title="回到官网首页">
        <svg class="wp-brand-icon" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#38bdf8"/><g fill="none" stroke="#04121f" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8.9" cy="22.6" r="2.3"/><path d="M11.9 22.6h6.4a3.3 3.3 0 0 0 0-6.6h-4.6a3.1 3.1 0 0 1 0-6.2h3.6"/></g><path d="M19.2 6.4v6.8a.7.7 0 0 0 1.06.6l5.6-3.4a.7.7 0 0 0 0-1.2l-5.6-3.4a.7.7 0 0 0-1.06.6z" fill="#04121f"/></svg>
        <span class="wp-brand-cn">途演</span>
      </a>
      <div v-else class="wp-brand" @click="$emit('fit-all')" title="回到全览视角">
        <svg class="wp-brand-icon" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#38bdf8"/><g fill="none" stroke="#04121f" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8.9" cy="22.6" r="2.3"/><path d="M11.9 22.6h6.4a3.3 3.3 0 0 0 0-6.6h-4.6a3.1 3.1 0 0 1 0-6.2h3.6"/></g><path d="M19.2 6.4v6.8a.7.7 0 0 0 1.06.6l5.6-3.4a.7.7 0 0 0 0-1.2l-5.6-3.4a.7.7 0 0 0-1.06.6z" fill="#04121f"/></svg>
        <span class="wp-brand-cn">途演</span>
      </div>

      <div ref="commandBoxEl" class="wp-command-box">
        <input
          v-model="store.prompt"
          class="wp-command-input"
          placeholder="说说你的出行需求：去哪、多久、和谁、预算、其他要求"
          :disabled="store.generating"
          @keydown.enter="handleEnter"
          @keydown.escape="closePresets"
        />
        <span
          v-if="store.presets.length && !store.generating"
          class="wp-preset-trigger"
          @click="showPresets = !showPresets"
        >
          示例
        </span>
        <button
          class="wp-btn wp-btn-primary"
          :disabled="store.generating || !store.prompt.trim()"
          @click="handleEnter"
        >
          <span v-if="store.generating" class="wp-spin"></span>
          {{ store.generating ? '规划中…' : store.plan ? '重新规划' : '开始规划' }}
        </button>

        <div v-if="showPresets && store.presets.length" class="wp-preset-menu">
          <div
            v-for="item in store.presets"
            :key="item.id"
            class="wp-preset-item"
            @mousedown.prevent="pickPreset(item)"
          >
            <div class="wp-preset-title">{{ item.prompt }}</div>
          </div>
        </div>
      </div>
    </div>

    <div v-if="store.plan" class="wp-hud-metrics">
      <div class="wp-kpi" :class="{ 'is-danger': budgetDiff < 0 }">
        <span class="wp-kpi-label">
          {{ store.playback.active ? '已花费' : hasBudget ? '预计花费 / 预算' : '预计花费' }}
        </span>
        <span class="wp-kpi-val">
          ¥{{ displayCost.toLocaleString('zh-CN') }}
          <small v-if="hasBudget">/ ¥{{ store.plan.constraints.budget.toLocaleString('zh-CN') }}</small>
        </span>
      </div>

      <div class="wp-kpi-divider"></div>

      <div class="wp-kpi">
        <span class="wp-kpi-label">{{ store.playback.active ? '累计步数' : '总步数' }}</span>
        <span class="wp-kpi-val">{{ formatSteps(displaySteps) }}</span>
      </div>

      <div class="wp-kpi-divider"></div>

      <div class="wp-kpi" :class="staminaClass" title="0 最轻松，100 最累">
        <span class="wp-kpi-label">劳累程度</span>
        <span class="wp-kpi-val">
          {{ store.plan.summary.avgStamina }}<small>/100</small>
        </span>
      </div>
    </div>

    <!-- 次要功能收进「更多」，默认不占首屏 -->
    <div v-if="store.plan" ref="moreEl" class="wp-hud-right">
      <button
        class="wp-btn wp-btn-more"
        :class="{ 'is-active': showMore || store.playback.active || store.isTargetDayRaining }"
        :disabled="store.generating"
        @click="showMore = !showMore"
      >
        更多 ▾
      </button>

      <div v-if="showMore" class="wp-more-menu">
        <div class="wp-more-row">
          <div class="wp-more-text">
            <strong>如果下雨</strong>
            <small>把这一天的户外点换成室内的</small>
          </div>
          <div class="wp-rain-group">
            <select
              v-model.number="store.rainTargetDay"
              class="wp-day-select"
              :disabled="store.replanning"
              title="选择哪一天下雨"
            >
              <option v-for="d in store.plan.days" :key="d.dayIndex" :value="d.dayIndex">
                第 {{ d.dayIndex }} 天
              </option>
            </select>
            <button
              class="wp-btn wp-btn-rain"
              :class="{ 'is-active': store.isTargetDayRaining }"
              :disabled="store.replanning"
              @click="$emit('toggle-rain', !store.isTargetDayRaining)"
            >
              {{ store.replanning ? '调整中…' : store.isTargetDayRaining ? '恢复晴天' : '试试看' }}
            </button>
          </div>
        </div>

        <div class="wp-more-row">
          <div class="wp-more-text">
            <strong>快进预览</strong>
            <small>30 秒在地图上走一遍行程</small>
          </div>
          <button
            class="wp-btn wp-btn-play"
            :class="{ 'is-active': store.playback.active }"
            @click="togglePlay"
          >
            {{ store.playback.active ? '停止' : '播放' }}
          </button>
        </div>
      </div>
    </div>
  </header>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { useTripStore } from '../stores/trip.store';
import { formatSteps } from '../engine/constants';

const emit = defineEmits(['generate', 'toggle-rain', 'toggle-play', 'fit-all']);
const store = useTripStore();
const showPresets = ref(false);
const showMore = ref(false);
const commandBoxEl = ref(null);
const moreEl = ref(null);

const hasBudget = computed(() => store.plan?.constraints.budgetSpecified !== false);
const displayCost = computed(() =>
  store.playback.active ? store.playback.costSoFar : store.plan?.summary.totalCost || 0,
);
const displaySteps = computed(() =>
  store.playback.active ? store.playback.stepsSoFar : store.plan?.summary.totalSteps || 0,
);
const budgetDiff = computed(() => store.plan?.summary.budgetDiff ?? 0);

const staminaClass = computed(() => {
  const s = store.plan?.summary.avgStamina || 0;
  if (s > 80) return 'is-danger';
  if (s > 60) return 'is-warn';
  return 'is-ok';
});

function closePresets() {
  showPresets.value = false;
}

function onDocPointerDown(e) {
  if (showPresets.value && commandBoxEl.value && !commandBoxEl.value.contains(e.target)) {
    closePresets();
  }
  if (showMore.value && moreEl.value && !moreEl.value.contains(e.target)) {
    showMore.value = false;
  }
}

function handleEnter() {
  closePresets();
  showMore.value = false;
  if (store.generating || !store.prompt.trim()) return;
  emit('generate');
}

function pickPreset(item) {
  store.prompt = item.prompt;
  closePresets();
}

function togglePlay() {
  showMore.value = false;
  emit('toggle-play');
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocPointerDown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointerDown);
});
</script>
