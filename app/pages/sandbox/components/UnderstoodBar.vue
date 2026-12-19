<template>
  <!-- 「我是这样理解你的需求的」：让用户一眼看出系统按什么在规划，以及哪些没做到 -->
  <section v-if="visible" class="wp-understood" :class="{ 'is-hidden': store.playback.active }">
    <div v-if="store.errorMessage" class="wp-understood-error">
      <span>{{ store.errorMessage }}</span>
      <button class="wp-banner-close" @click="store.errorMessage = ''">×</button>
    </div>

    <template v-if="c">
      <div class="wp-understood-chips">
        <span class="wp-understood-label">我的理解</span>
        <span v-for="chip in chips" :key="chip.text" class="wp-chip" :class="chip.kind && `is-${chip.kind}`">
          {{ chip.text }}
        </span>
      </div>
      <ul v-if="warnings.length" class="wp-understood-warnings">
        <li v-for="w in warnings" :key="w">{{ w }}</li>
      </ul>
      <div v-if="!store.generating" class="wp-understood-hint">理解得不对？直接改上面那句话，再点「重新规划」。</div>
    </template>
  </section>
</template>

<script setup>
import { computed } from 'vue';
import { useTripStore } from '../stores/trip.store';

const store = useTripStore();

const c = computed(() => store.plan?.constraints || null);
const visible = computed(() => Boolean(store.errorMessage || c.value));
const warnings = computed(() => c.value?.warnings || []);

function formatClock(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

const chips = computed(() => {
  const v = c.value;
  if (!v) return [];
  const list = [{ text: v.city }, { text: v.halfDay ? '半天' : `${v.days} 天` }];

  const t = v.travelers || {};
  const people = [];
  if (t.adults) people.push(`${t.adults} 成人`);
  if (t.seniors) people.push(`${t.seniors} 长辈`);
  if (t.kids) people.push(`${t.kids} 儿童`);
  if (people.length) list.push({ text: people.join(' + ') });
  if (v.travelerNote) list.push({ text: v.travelerNote });

  list.push({ text: v.budgetSpecified === false ? '未提预算' : `预算 ¥${v.budget}` });
  if (v.transport === 'drive') list.push({ text: '自驾' });
  if (v.transport === 'public') list.push({ text: '公共交通' });
  if (typeof v.dayStartMin === 'number') list.push({ text: `${formatClock(v.dayStartMin)} 出发` });
  list.push({ text: { relaxed: '轻松节奏', balanced: '适中节奏', packed: '紧凑节奏' }[v.pace] || '适中节奏' });
  if (v.meals === 'none') list.push({ text: '不安排吃饭' });
  if (v.spendUp && v.budgetSpecified !== false) list.push({ text: '尽量把预算花够' });
  if (v.days > 1) list.push({ text: v.lodging === 'none' ? '不安排住宿' : '含住宿' });

  for (const m of v.mustInclude || []) list.push({ text: `必去：${m}`, kind: 'must' });
  for (const a of v.avoid || []) list.push({ text: `不去：${a}`, kind: 'avoid' });
  for (const o of v.otherRequirements || []) list.push({ text: o, kind: 'other' });
  return list;
});
</script>
