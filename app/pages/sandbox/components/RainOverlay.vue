<template>
  <div class="wp-atmosphere">
    <!-- Sky tint for 30s playback -->
    <div
      v-if="store.playback.active"
      class="wp-sky-tint"
      :class="`phase-${store.playback.skyPhase}`"
    ></div>

    <!-- Rain effect overlay -->
    <div v-if="store.anyDayRaining" class="wp-rain-layer" aria-hidden="true">
      <span
        v-for="n in 42"
        :key="n"
        class="wp-raindrop"
        :style="dropStyle(n)"
      ></span>
    </div>

    <!-- Replan summary toast -->
    <transition name="wp-fade">
      <div v-if="store.rainSummary" class="wp-summary-banner">
        <span>{{ store.rainSummary }}</span>
        <button class="wp-banner-close" @click="store.rainSummary = ''">×</button>
      </div>
    </transition>
  </div>
</template>

<script setup>
import { useTripStore } from '../stores/trip.store';

const store = useTripStore();

function dropStyle(n) {
  const left = (n * 37) % 100;
  const delay = ((n * 19) % 100) / 100;
  const duration = 0.55 + ((n * 13) % 35) / 100;
  return {
    left: `${left}%`,
    animationDelay: `${delay}s`,
    animationDuration: `${duration}s`,
  };
}
</script>
