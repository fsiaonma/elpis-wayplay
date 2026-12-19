import type { SkillDefinition, SkillContext } from '@fsiaonma/elpis';
import { haversineM } from '../modules/trip/trip.engine';

const skill: SkillDefinition = {
  name: 'calc-route',
  description: '计算两个经纬度点之间的估算路线距离（米）',
  inputSchema: {
    type: 'object',
    properties: {
      fromLng: { type: 'number' },
      fromLat: { type: 'number' },
      toLng: { type: 'number' },
      toLat: { type: 'number' },
    },
    required: ['fromLng', 'fromLat', 'toLng', 'toLat'],
  },
  async execute(input: unknown, ctx: SkillContext): Promise<unknown> {
    void ctx;
    const p = (input || {}) as { fromLng: number; fromLat: number; toLng: number; toLat: number };
    const distanceM = Math.round(haversineM(p.fromLng, p.fromLat, p.toLng, p.toLat) * 1.38);
    return { distanceM };
  },
};

export default skill;
