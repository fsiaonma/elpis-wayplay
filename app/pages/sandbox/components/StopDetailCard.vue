<template>
  <transition name="wp-detail-slide">
    <aside
      v-if="detail"
      class="wp-detail-card"
      :style="{ '--accent': accentColor }"
    >
      <div class="wp-detail-head">
        <div class="wp-detail-badges">
          <span class="wp-detail-day">Day {{ detail.dayIndex }}</span>
          <span class="wp-detail-cat">{{ catMeta.label }}</span>
          <span class="wp-badge" :class="poi.indoor ? 'wp-badge-indoor' : 'wp-badge-outdoor'">
            {{ poi.indoor ? '室内' : '户外' }}
          </span>
          <span v-if="stop.status === 'replaced'" class="wp-badge wp-badge-swap">已替换</span>
          <span v-if="stop.status === 'warning'" class="wp-badge wp-badge-steep">需关注</span>
        </div>
        <button class="wp-detail-close" title="关闭详情 (Esc)" @click="$emit('close')">×</button>
      </div>

      <div class="wp-detail-title-row">
        <h3 class="wp-detail-title">{{ poi.name }}</h3>
        <span v-if="poi.rating" class="wp-detail-rating">★ {{ Number(poi.rating).toFixed(1) }}</span>
      </div>

      <div v-if="stop.replacedFromName" class="wp-detail-replaced">
        已从「{{ stop.replacedFromName }}」替换
      </div>

      <div v-if="stop.note" class="wp-detail-note">
        <span v-if="agentMeta" class="wp-detail-agent" :style="{ color: agentMeta.color }">
          [{{ agentMeta.name }}]
        </span>
        {{ stop.note }}
      </div>

      <div class="wp-detail-grid">
        <div class="wp-detail-row">
          <span class="wp-detail-label">行程时间</span>
          <span class="wp-detail-val wp-detail-time">
            {{ formatMin(stop.startMin) }} – {{ formatMin(stop.startMin + stop.durationMin) }}
            <span class="wp-detail-dur-ctrl">
              <button class="wp-dur-btn" title="减少 15 分钟" @click="adjustDur(-15)">−</button>
              <span>{{ stop.durationMin }}m</span>
              <button class="wp-dur-btn" title="拉长 15 分钟" @click="adjustDur(15)">+</button>
            </span>
          </span>
        </div>

        <div class="wp-detail-row">
          <span class="wp-detail-label">预计费用</span>
          <span class="wp-detail-val">
            <strong>{{ stop.totalCost > 0 ? `¥${stop.totalCost}` : poi.costUnknown ? '门票未知' : '免费' }}</strong>
            <small v-if="poi.avgCost > 0">（{{ poi.category === 'hotel' ? '每间每晚约' : '人均约' }} ¥{{ poi.avgCost }}{{ poi.costEstimated ? '，估算价' : '' }}）</small>
          </span>
        </div>

        <div v-if="poi.openTime" class="wp-detail-row">
          <span class="wp-detail-label">开放时间</span>
          <span class="wp-detail-val">{{ poi.openTime }}</span>
        </div>

        <div v-if="poi.district || poi.address" class="wp-detail-row">
          <span class="wp-detail-label">位置地址</span>
          <span class="wp-detail-val">
            <template v-if="poi.district">{{ poi.district }}</template>
            <template v-if="poi.district && poi.address"> · </template>
            <template v-if="poi.address">{{ poi.address }}</template>
          </span>
        </div>

        <div class="wp-detail-row">
          <span class="wp-detail-label">路况友好</span>
          <span class="wp-detail-val wp-detail-chips">
            <span class="wp-chip" :class="slopeClass">{{ slopeLabel }}</span>
            <span v-if="poi.kidFriendly" class="wp-chip is-ok">亲子友好</span>
            <span v-if="poi.seniorFriendly" class="wp-chip is-ok">长辈友好</span>
          </span>
        </div>

        <div v-if="detail.prevLeg" class="wp-detail-row">
          <span class="wp-detail-label">上一站过来</span>
          <span class="wp-detail-val">
            {{ modeMeta.icon }} {{ modeMeta.label }} {{ detail.prevLeg.durationMin }} 分钟
            · {{ formatDist(detail.prevLeg.distanceM) }}
            <template v-if="detail.prevLeg.cost > 0"> · ¥{{ detail.prevLeg.cost }}</template>
            <template v-else> · 免费</template>
          </span>
        </div>
      </div>

      <div v-if="poi.tags && poi.tags.length > 0" class="wp-detail-tags">
        <span v-for="t in poi.tags" :key="t" class="wp-detail-tag"># {{ t }}</span>
      </div>

      <div class="wp-detail-foot">
        <button class="wp-btn wp-detail-btn" @click="$emit('focus', detail)">
          📍 定位地图
        </button>
        <button class="wp-btn wp-detail-btn is-danger" @click="$emit('remove', detail)">
          移除该点
        </button>
      </div>
    </aside>
  </transition>
</template>

<script setup>
import { computed } from 'vue';
import { AGENT_META, CATEGORY_META, MODE_META, formatMin, getDayColor } from '../engine/constants';

const props = defineProps({
  detail: { type: Object, default: null },
});

const emit = defineEmits(['close', 'focus', 'resize', 'remove']);

const stop = computed(() => props.detail?.stop || {});
const poi = computed(() => props.detail?.stop?.poi || {});

const catMeta = computed(() => CATEGORY_META[poi.value.category] || CATEGORY_META.attraction);
const agentMeta = computed(() => (stop.value.addedBy ? AGENT_META[stop.value.addedBy] : null));
const modeMeta = computed(() => MODE_META[props.detail?.prevLeg?.mode] || MODE_META.walk);

const accentColor = computed(() => {
  if (stop.value.status === 'replaced') return '#2dd4bf';
  if (stop.value.status === 'warning') return '#ef4444';
  if (poi.value.category === 'food') return '#fb923c';
  if (poi.value.category === 'rest') return '#4ade80';
  return getDayColor(props.detail?.dayIndex || 1);
});

const slopeLabel = computed(() => {
  if (poi.value.slopeLevel === 3) return '陡坡多阶梯';
  if (poi.value.slopeLevel === 2) return '少量坡道/台阶';
  return '平路好走';
});

const slopeClass = computed(() => {
  if (poi.value.slopeLevel === 3) return 'is-danger';
  if (poi.value.slopeLevel === 2) return 'is-warn';
  return 'is-ok';
});

function formatDist(m) {
  if (!m) return '0m';
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m)}m`;
}

function adjustDur(delta) {
  if (!props.detail) return;
  const next = Math.max(20, Math.min(300, stop.value.durationMin + delta));
  emit('resize', {
    stop: props.detail.stop,
    dayIndex: props.detail.dayIndex,
    durationMin: next,
  });
}
</script>
