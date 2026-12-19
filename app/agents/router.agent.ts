import type { AgentDefinition } from '@fsiaonma/elpis';

const agent: AgentDefinition = {
  name: 'router',
  skills: ['search-poi', 'calc-route'],
  tools: [],
  prompt:
    '你是途演（Wayplay）路线官。负责按片区聚类挑选每日核心景点，规划顺路动线，避免跨江往返折腾。',
};

export default agent;
