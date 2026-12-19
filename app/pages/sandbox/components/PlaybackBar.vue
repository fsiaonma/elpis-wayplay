<template>
  <transition name="wp-fade">
    <div v-if="store.playback.active" class="wp-playback-bar">
      <button class="wp-pb-btn" @click="$emit('toggle-pause')">
        {{ store.playback.playing ? '⏸' : '▶' }}
      </button>

      <div class="wp-pb-meta">
        <span class="wp-pb-day" :style="{ background: getDayColor(store.playback.dayIndex) }">
          DAY {{ store.playback.dayIndex }}
        </span>
        <span class="wp-pb-clock">{{ formatMin(store.playback.currentMin) }}</span>
        <span class="wp-pb-phase">{{ phaseLabel }}</span>
      </div>

      <input
        type="range"
        min="0"
        max="1000"
        :value="Math.round(store.playback.progress * 1000)"
        class="wp-pb-slider"
        @input="$emit('seek', Number($event.target.value) / 1000)"
      />

      <button class="wp-pb-speed" @click="$emit('toggle-speed')">
        {{ store.playback.speed }}x
      </button>
      <button class="wp-pb-exit" @click="$emit('stop')">退出</button>
    </div>
  </transition>
</template>

<script setup>
import { computed } from 'vue';
import { useTripStore } from '../stores/trip.store';
import { formatMin, getDayColor } from '../engine/constants';

defineEmits(['toggle-pause', 'seek', 'toggle-speed', 'stop']);
const store = useTripStore();

const phaseLabel = computed(() => {
  const map = { dawn: '🌅 晨曦', day: '☀️ 白昼', sunset: '🌇 黄昏', night: '🌃 夜幕' };
  return map[store.playback.skyPhase] || '☀️ 白昼';
});
</script>
