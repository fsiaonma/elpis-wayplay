import type { SkillDefinition, SkillContext } from '@fsiaonma/elpis';
import { MapProviderService } from '../modules/trip/map.provider';
import type { PoiItem } from '../contracts/trip.types';

const skill: SkillDefinition = {
  name: 'search-poi',
  description: '按城市、关键词与类别查询 POI 候选（有高德 Key 查高德，否则使用内置精选种子库）',
  inputSchema: {
    type: 'object',
    properties: {
      city: { type: 'string' },
      keyword: { type: 'string' },
      category: { type: 'string' },
    },
    required: ['city'],
  },
  async execute(input: unknown, ctx: SkillContext): Promise<unknown> {
    const params = (input || {}) as { city?: string; keyword?: string; category?: PoiItem['category'] };
    const provider = (ctx as unknown as { get?: <T>(t: new (...args: never[]) => T) => T }).get?.(
      MapProviderService,
    );
    if (!provider) return [];
    return provider.searchPois(params.city || '重庆', params.keyword || '', params.category);
  },
};

export default skill;
