<template>
  <div
    class="wp-stop-card"
    :class="{
      'is-active': active,
      'is-replaced': stop.status === 'replaced',
      'is-warning': stop.status === 'warning',
      'is-rest': stop.poi.category === 'rest',
    }"
    :style="{ '--accent': accentColor }"
    draggable="true"
    @dragstart="onDragStart"
    @dragover.prevent
    @drop.prevent="onDrop"
    @click="$emit('select', stop)"
    @mouseenter="$emit('hover', stop.stopId)"
    @mouseleave="$emit('hover', null)"
  >
    <div class="wp-stop-top">
      <span class="wp-stop-time">{{ formatMin(stop.startMin) }}</span>
      <span class="wp-stop-cat">{{ stop.depart ? '出发' : catMeta.label }}</span>
      <span v-if="stop.poi.indoor" class="wp-badge wp-badge-indoor">室内</span>
      <span v-if="stop.poi.slopeLevel === 3" class="wp-badge wp-badge-steep">陡坡</span>
      <span v-if="stop.status === 'replaced'" class="wp-badge wp-badge-swap">已替换</span>
      <button
        class="wp-stop-del"
        title="移除节点（自动重算）"
        @click.stop="$emit('remove', stop)"
      >
        ×
      </button>
    </div>

    <div class="wp-stop-name" :title="stop.poi.name">
      {{ stop.poi.name }}
    </div>

    <div v-if="stop.note" class="wp-stop-note" :title="stop.note">
      {{ stop.note }}
    </div>

    <div v-if="!stop.depart" class="wp-stop-foot">
      <div class="wp-stop-dur">
        <button class="wp-dur-btn" title="减少 15 分钟" @click.stop="adjustDur(-15)">−</button>
        <span>{{ stop.durationMin }}m</span>
        <button class="wp-dur-btn" title="拉长 15 分钟" @click.stop="adjustDur(15)">+</button>
      </div>
      <span v-if="stop.poi.category === 'food'" class="wp-stop-rating">★{{ stop.poi.rating }}</span>
      <span class="wp-stop-cost">
        {{
          stop.totalCost > 0
            ? `${stop.poi.costEstimated ? '约 ' : ''}¥${stop.totalCost}`
            : stop.poi.costUnknown
            ? '门票未知'
            : '免费'
        }}
      </span>
    </div>

    <!-- Right-edge drag handle to stretch duration -->
    <div
      v-if="!stop.depart"
      class="wp-resize-handle"
      title="左右拖动调整停留时长"
      @mousedown.stop="startResize"
    ></div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { CATEGORY_META, formatMin, getDayColor } from '../engine/constants';

const props = defineProps({
  stop: { type: Object, required: true },
  dayIndex: { type: Number, required: true },
  index: { type: Number, required: true },
  active: { type: Boolean, default: false },
});

const emit = defineEmits(['select', 'hover', 'remove', 'resize', 'reorder']);

const catMeta = computed(() => CATEGORY_META[props.stop.poi.category] || CATEGORY_META.attraction);
const accentColor = computed(() => {
  if (props.stop.status === 'replaced') return '#2dd4bf';
  if (props.stop.poi.category === 'food') return '#fb923c';
  if (props.stop.poi.category === 'rest') return '#4ade80';
  return getDayColor(props.dayIndex);
});

function adjustDur(delta) {
  const next = Math.max(20, Math.min(300, props.stop.durationMin + delta));
  emit('resize', { stop: props.stop, durationMin: next });
}

function onDragStart(e) {
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData(
    'application/json',
    JSON.stringify({
      stopId: props.stop.stopId,
      fromDay: props.dayIndex,
      fromIndex: props.index,
    }),
  );
}

function onDrop(e) {
  try {
    const raw = e.dataTransfer.getData('application/json');
    if (!raw) return;
    const data = JSON.parse(raw);
    emit('reorder', {
      ...data,
      toDay: props.dayIndex,
      toIndex: props.index,
    });
  } catch {
    // ignore
  }
}

function startResize(e) {
  const startX = e.clientX;
  const startDur = props.stop.durationMin;
  let lastDur = startDur;

  const onMove = (ev) => {
    const dx = ev.clientX - startX;
    const steps = Math.round(dx / 18) * 15;
    lastDur = Math.max(20, Math.min(300, startDur + steps));
    props.stop.durationMin = lastDur;
  };
  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    if (lastDur !== startDur) {
      emit('resize', { stop: props.stop, durationMin: lastDur });
    }
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}
</script>
