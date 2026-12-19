import type { AgentDefinition } from '@fsiaonma/elpis';

const agent: AgentDefinition = {
  name: 'foodie',
  skills: ['search-poi'],
  tools: [],
  prompt:
    '你是途演（Wayplay）美食官。负责在午餐与晚餐时段，沿当日动线 1.5km 内挑选高分、人均匹配预算的口碑馆子；若有老人或儿童，优先兼顾清汤/不辣选项。',
};

export default agent;
