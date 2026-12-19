export const DAY_COLORS = ['#38bdf8', '#f59e0b', '#a78bfa', '#34d399', '#f472b6', '#fb7185', '#60a5fa'];

export function getDayColor(dayIndex) {
  return DAY_COLORS[(Math.max(1, dayIndex) - 1) % DAY_COLORS.length];
}

export const CATEGORY_META = {
  attraction: { label: '景点', icon: '◆', color: '#38bdf8' },
  food: { label: '美食', icon: '●', color: '#fb923c' },
  indoor_alt: { label: '室内', icon: '■', color: '#2dd4bf' },
  rest: { label: '歇脚', icon: '▲', color: '#4ade80' },
  hotel: { label: '住宿', icon: '⌂', color: '#e2e8f0' },
};

export const AGENT_META = {
  planner: { name: '理解需求', color: '#e2e8f0', badge: '需求' },
  router: { name: '选地点', color: '#38bdf8', badge: '地点' },
  foodie: { name: '找餐厅', color: '#fb923c', badge: '餐厅' },
  stamina: { name: '检查', color: '#4ade80', badge: '检查' },
};

export const MODE_META = {
  walk: { label: '步行', icon: '🚶' },
  subway: { label: '地铁', icon: '🚇' },
  taxi: { label: '打车', icon: '🚕' },
  drive: { label: '自驾', icon: '🚗' },
};

export function formatMin(min) {
  const safe = Math.max(0, Math.round(min || 0));
  const h = Math.floor(safe / 60) % 24;
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatSteps(steps) {
  const n = Math.round(steps || 0);
  if (n >= 10000) return `${(n / 10000).toFixed(2)}万`;
  return n.toLocaleString('zh-CN');
}
