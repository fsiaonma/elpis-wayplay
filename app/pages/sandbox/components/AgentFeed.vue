<template>
  <aside
    v-if="store.generating || store.feed.length"
    class="wp-agent-panel"
    :class="{ 'is-hidden': store.playback.active }"
  >
    <!-- 规划步骤（仅规划过程中显示） -->
    <div v-if="store.generating" class="wp-agent-roster">
      <div
        v-for="(meta, role) in AGENT_META"
        :key="role"
        class="wp-agent-chip"
        :class="`is-${store.agentStates[role] || 'idle'}`"
      >
        <span class="wp-agent-dot" :style="{ background: meta.color }"></span>
        <span>{{ meta.name }}</span>
      </div>
    </div>

    <!-- Max 3-line tactical feed (no chat bubbles) -->
    <transition-group name="wp-feed" tag="div" class="wp-feed-list">
      <div
        v-for="item in store.feed"
        :key="item.id"
        class="wp-feed-line"
        :class="`is-${item.level}`"
      >
        <span
          class="wp-feed-tag"
          :style="{ color: AGENT_META[item.role]?.color || '#38bdf8' }"
        >
          {{ AGENT_META[item.role]?.badge || '提示' }}
        </span>
        <span class="wp-feed-text">{{ item.text }}</span>
      </div>
    </transition-group>
  </aside>
</template>

<script setup>
import { useTripStore } from '../stores/trip.store';
import { AGENT_META } from '../engine/constants';

const store = useTripStore();
</script>
