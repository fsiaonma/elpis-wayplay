import type { AgentDefinition } from '@fsiaonma/elpis';

const agent: AgentDefinition = {
  name: 'stamina',
  skills: ['search-poi'],
  tools: [],
  prompt:
    '你是途演（Wayplay）体力官。负责检查全图坡度、步数、休息间隔与预算红线；若发现陡坡或超负荷节点，给出替换或插入午休的一句话理由。',
};

export default agent;
