import { Injectable } from '@nestjs/common';
import { ConfigService } from '@fsiaonma/elpis/nest';
import * as fs from 'fs';
import * as path from 'path';
import type { PoiItem, TransportMode, TripPreset } from '../../contracts/trip.types';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface RiverMapData {
  city: string;
  center: [number, number];
  rivers: Array<{ name: string; width: number; points: [number, number][] }>;
  districts: Array<{ name: string; lng: number; lat: number }>;
}

interface AmapRawPoi {
  id: string;
  name: string;
  location: string;
  address: string | string[];
  adname: string;
  cityname?: string;
  type: string;
  biz_ext?: { rating?: string | string[]; cost?: string | string[]; open_time?: string | string[]; opentime2?: string | string[] };
}

const CACHE_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class MapProviderService {
  private seedPois: PoiItem[] = [];
  private riverData: RiverMapData | null = null;
  private presets: TripPreset[] = [];
  private cache = new Map<string, CacheEntry<unknown>>();

  constructor(private readonly configService: ConfigService) {
    this.loadSeeds();
  }

  private resolveDataPath(...segments: string[]): string {
    return path.resolve(process.cwd(), 'data', 'seeds', ...segments);
  }

  private loadSeeds(): void {
    try {
      const poiRaw = fs.readFileSync(this.resolveDataPath('chongqing.pois.json'), 'utf8');
      this.seedPois = JSON.parse(poiRaw) as PoiItem[];
    } catch {
      this.seedPois = [];
    }

    try {
      const riverRaw = fs.readFileSync(this.resolveDataPath('chongqing.rivers.json'), 'utf8');
      this.riverData = JSON.parse(riverRaw) as RiverMapData;
    } catch {
      this.riverData = null;
    }

    try {
      const presetRaw = fs.readFileSync(this.resolveDataPath('presets.json'), 'utf8');
      this.presets = JSON.parse(presetRaw) as TripPreset[];
    } catch {
      this.presets = [];
    }
  }

  getClientConfig(): {
    mapMode: 'amap' | 'fallback';
    amapJsKey: string;
    amapSecurityJsCode: string;
    hasWebKey: boolean;
    rivers: RiverMapData | null;
  } {
    const amapJsKey = (this.configService.get('wayplay.map.amapJsKey') as string) || '';
    const amapSecurityJsCode =
      (this.configService.get('wayplay.map.amapSecurityJsCode') as string) || '';
    const amapWebKey = (this.configService.get('wayplay.map.amapWebKey') as string) || '';

    return {
      mapMode: amapJsKey ? 'amap' : 'fallback',
      amapJsKey,
      amapSecurityJsCode,
      hasWebKey: Boolean(amapWebKey),
      rivers: this.riverData,
    };
  }

  getPresets(): TripPreset[] {
    return this.presets;
  }

  hasWebKey(): boolean {
    return Boolean((this.configService.get('wayplay.map.amapWebKey') as string) || '');
  }

  getSeedPool(): PoiItem[] {
    return this.seedPois;
  }

  getPoiById(id: string): PoiItem | undefined {
    return this.seedPois.find((p) => p.id === id);
  }

  private nextAmapSlot = 0;

  /**
   * 所有高德请求都走这里：按固定间隔错开发出（个人 Key 每秒只允许约 3 次），
   * 被限流时等一下重试一次，超时或出错抛出带原因的异常。
   */
  private async amapGet<T extends { status?: string; info?: string }>(url: URL, timeoutMs = 7000): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const now = Date.now();
      const slot = Math.max(now, this.nextAmapSlot);
      this.nextAmapSlot = slot + 380;
      if (slot > now) await new Promise((r) => setTimeout(r, slot - now));

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetch(url.toString(), { signal: controller.signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const json = (await resp.json()) as T;
        if (json.status !== '1') {
          if (attempt === 0 && /QPS|CUQPS/.test(json.info || '')) {
            this.nextAmapSlot = Date.now() + 1100;
            continue;
          }
          throw new Error(`高德返回错误：${json.info || '未知'}`);
        }
        return json;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw new Error(`高德请求超时（${timeoutMs / 1000}s）`);
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  private getCached<T>(key: string): T | undefined {
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  private setCached<T>(key: string, value: T): void {
    this.cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  }

  async searchPois(city: string, keyword: string, category?: PoiItem['category']): Promise<PoiItem[]> {
    const cacheKey = `poi:${city}:${keyword}:${category || 'all'}`;
    const cached = this.getCached<PoiItem[]>(cacheKey);
    if (cached) return cached;

    const amapWebKey = (this.configService.get('wayplay.map.amapWebKey') as string) || '';
    if (amapWebKey) {
      try {
        const res = await this.fetchAmapPois(amapWebKey, city, keyword, category, 20);
        if (res.length > 0) {
          this.setCached(cacheKey, res);
          return res;
        }
      } catch (err) {
        console.warn(`[wayplay] 高德搜索失败 city=${city} keyword=${keyword}:`, (err as Error)?.message || err);
      }
    }

    // 离线种子库目前只有重庆；其他城市查不到就返回空，绝不串城。
    // 空结果不缓存：一次超时不应该让这个关键词 10 分钟都查不到。
    if (city !== '重庆') {
      return [];
    }

    const kw = keyword.trim().toLowerCase();
    const filtered = this.seedPois.filter((p) => {
      if (category && p.category !== category) return false;
      if (!kw) return true;
      return (
        p.name.toLowerCase().includes(kw) ||
        p.district.toLowerCase().includes(kw) ||
        p.tags.some((t) => t.toLowerCase().includes(kw))
      );
    });
    this.setCached(cacheKey, filtered);
    return filtered;
  }

  async findPoiByName(
    city: string,
    name: string,
    category: PoiItem['category'] = 'attraction',
  ): Promise<PoiItem | undefined> {
    const clean = (name || '').trim();
    if (!clean) return undefined;
    const cacheKey = `exact:${city}:${clean}:${category}`;
    const cached = this.getCached<PoiItem | null>(cacheKey);
    if (cached !== undefined) return cached || undefined;

    const amapWebKey = (this.configService.get('wayplay.map.amapWebKey') as string) || '';
    if (amapWebKey) {
      try {
        const res = await this.fetchAmapPois(amapWebKey, city, clean, category, 5);
        if (res.length > 0) {
          // 优先选名称最接近且不是停车场/售票处/卫生间/医院/子设施的 POI
          const badSuffix =
            /停车场|售票处|洗手间|卫生间|出入口|大门|南门|北门|东门|西门|公交站|地铁站|ATM|便利店|办事处|医院|医疗中心|保健院|门诊|诊所|放映点|办公室|物业|宿舍|保安|垃圾站/;
          const cleanRes = res.filter((p) => !badSuffix.test(p.name));
          if (cleanRes.length === 0) return undefined;
          const exact =
            cleanRes.find((p) => p.name === clean) ||
            cleanRes
              .filter((p) => p.name.includes(clean) || clean.includes(p.name))
              .sort((a, b) => a.name.length - b.name.length)[0] ||
            cleanRes[0];
          this.setCached(cacheKey, exact);
          return exact;
        }
      } catch (err) {
        console.warn(`[wayplay] 高德按名称查找失败 ${city} ${clean}:`, (err as Error)?.message || err);
      }
    }

    if (city !== '重庆') return undefined;

    const seedHit = this.seedPois.find(
      (p) => p.name === clean || p.name.includes(clean) || clean.includes(p.name),
    );
    this.setCached(cacheKey, seedHit || null);
    return seedHit;
  }

  /**
   * 为暴雨重排 / 预算收紧准备本城候选池：
   * 优先用行程自带 poiPool，再补周边室内点与平价餐厅，最后才回退重庆种子库。
   */
  async buildActionPool(plan: {
    constraints: { city: string };
    days: Array<{ stops: Array<{ poi: PoiItem }> }>;
    poiPool?: PoiItem[];
  }): Promise<PoiItem[]> {
    const city = plan.constraints.city;
    const merged = new Map<string, PoiItem>();
    const addAll = (items: PoiItem[]) => {
      for (const p of items) {
        if (p?.id && !merged.has(p.id)) merged.set(p.id, p);
      }
    };

    addAll(plan.poiPool || []);
    for (const day of plan.days) {
      for (const stop of day.stops) addAll([stop.poi]);
    }

    // 生成行程时已经把候选地点和周边餐厅存进了 poiPool；够用就不再联网，重排才能秒回
    const usedIds = new Set(plan.days.flatMap((d) => d.stops.map((s) => s.poi.id)));
    const spare = Array.from(merged.values()).filter((p) => !usedIds.has(p.id));
    const spareIndoor = spare.filter((p) => p.indoor && p.category !== 'food').length;
    const spareFood = spare.filter((p) => p.category === 'food').length;
    if (spareIndoor >= 4 && spareFood >= 4) {
      return Array.from(merged.values());
    }

    const anchors = plan.days
      .flatMap((d) => d.stops.map((s) => s.poi))
      .filter((p) => Number.isFinite(p.lng) && Number.isFinite(p.lat));

    const nearbyJobs: Array<Promise<PoiItem[]>> = [];
    for (const anchor of anchors.slice(0, 3)) {
      nearbyJobs.push(this.searchNearbyPois(anchor.lng, anchor.lat, '博物馆', 'indoor_alt', 4500));
      nearbyJobs.push(this.searchNearbyPois(anchor.lng, anchor.lat, '商场', 'indoor_alt', 4500));
      nearbyJobs.push(this.searchNearbyPois(anchor.lng, anchor.lat, '美食', 'food', 3000));
    }
    const nearbyChunks = await Promise.all(nearbyJobs);
    for (const chunk of nearbyChunks) addAll(chunk);

    if (city !== '重庆') {
      const [indoor, food] = await Promise.all([
        this.searchPois(city, '博物馆', 'indoor_alt'),
        this.searchPois(city, '美食', 'food'),
      ]);
      addAll(indoor);
      addAll(food);
    } else if (merged.size < 8) {
      addAll(this.seedPois);
    }

    return Array.from(merged.values());
  }

  async searchNearbyPois(
    lng: number,
    lat: number,
    keyword: string,
    category: PoiItem['category'] = 'food',
    radiusM = 2500,
  ): Promise<PoiItem[]> {
    const amapWebKey = (this.configService.get('wayplay.map.amapWebKey') as string) || '';
    if (!amapWebKey || !Number.isFinite(lng) || !Number.isFinite(lat)) return [];

    const cacheKey = `around:${lng.toFixed(3)},${lat.toFixed(3)}:${keyword}:${radiusM}`;
    const cached = this.getCached<PoiItem[]>(cacheKey);
    if (cached) return cached;

    try {
      const url = new URL('https://restapi.amap.com/v3/place/around');
      url.searchParams.set('key', amapWebKey);
      url.searchParams.set('location', `${lng},${lat}`);
      url.searchParams.set('keywords', keyword || '餐厅');
      if (category === 'food') {
        url.searchParams.set('types', '050000'); // 高德餐饮服务大类
      } else if (category === 'indoor_alt' || category === 'attraction') {
        url.searchParams.set('types', '140000|060000|080000'); // 科教文化 / 购物 / 体育休闲
      }
      url.searchParams.set('radius', String(radiusM));
      url.searchParams.set('sortrule', 'weight');
      url.searchParams.set('offset', '20');
      url.searchParams.set('extensions', 'all');

      const json = await this.amapGet<{ status?: string; info?: string; pois?: AmapRawPoi[] }>(url);
      const items = (json.pois || [])
        .filter((p) => typeof p.location === 'string' && p.location.includes(','))
        .filter((p) => !this.isJunkPoi(p.name, p.type || ''))
        // 找室内备选时，周边搜索会混进餐饮类结果，不能当景点用
        .filter((p) => category === 'food' || !/餐饮/.test(p.type || ''))
        .map((p) => this.mapAmapPoi(p, p.cityname || '', category));
      if (items.length > 0) this.setCached(cacheKey, items);
      return items;
    } catch (err) {
      console.warn(`[wayplay] 高德周边搜索失败 keyword=${keyword}:`, (err as Error)?.message || err);
      return [];
    }
  }

  /**
   * 搜索某个位置附近的酒店。高德不返回房价，这里按酒店档次给一个每晚估价，并标记为估算。
   */
  async searchHotels(lng: number, lat: number, keyword = '酒店', radiusM = 6000): Promise<PoiItem[]> {
    const amapWebKey = (this.configService.get('wayplay.map.amapWebKey') as string) || '';
    if (!amapWebKey || !Number.isFinite(lng) || !Number.isFinite(lat)) return [];

    const cacheKey = `hotel:${lng.toFixed(3)},${lat.toFixed(3)}:${keyword}:${radiusM}`;
    const cached = this.getCached<PoiItem[]>(cacheKey);
    if (cached) return cached;

    try {
      const url = new URL('https://restapi.amap.com/v3/place/around');
      url.searchParams.set('key', amapWebKey);
      url.searchParams.set('location', `${lng},${lat}`);
      url.searchParams.set('keywords', keyword);
      url.searchParams.set('types', '100000'); // 高德住宿服务大类
      url.searchParams.set('radius', String(radiusM));
      url.searchParams.set('sortrule', 'weight');
      url.searchParams.set('offset', '25');
      url.searchParams.set('extensions', 'all');

      const json = await this.amapGet<{ status?: string; info?: string; pois?: AmapRawPoi[] }>(url);
      const items = (json.pois || [])
        .filter((p) => typeof p.location === 'string' && p.location.includes(','))
        .filter((p) => !/钟点|青年旅舍|青旅|招待所|旅馆|旅社|公寓|民宿|出租|售楼/.test(p.name + (p.type || '')))
        .map((p) => {
          const base = this.mapAmapPoi(p, p.cityname || '', 'hotel');
          return {
            ...base,
            avgCost: this.inferHotelNightly(p.name, p.type || ''),
            costUnknown: undefined,
            costEstimated: true,
            durationMin: 30,
            indoor: true,
            slopeLevel: 1 as const,
            seniorFriendly: true,
            kidFriendly: true,
            openTime: undefined,
          };
        });
      if (items.length > 0) this.setCached(cacheKey, items);
      return items;
    } catch (err) {
      console.warn(`[wayplay] 高德酒店搜索失败 keyword=${keyword}:`, (err as Error)?.message || err);
      return [];
    }
  }

  /** 每间每晚的估价（元）：按品牌和星级分四档，只是量级参考 */
  private inferHotelNightly(name: string, type: string): number {
    const s = name + type;
    if (/柏悦|四季|丽思|瑰丽|文华东方|康莱德|华尔道夫|瑞吉|宝格丽|半岛酒店|安缦|悦榕庄|嘉佩乐/.test(s)) return 2000;
    if (/希尔顿花园|欢朋|惠庭|假日|亚朵|万怡|福朋|诺富特|美居|全季|桔子|丽呈|智选|维也纳|丽枫|四星级/.test(s)) return 500;
    if (
      /五星级|洲际|香格里拉|威斯汀|万豪|君悦|索菲特|凯宾斯基|朗廷|费尔蒙|W酒店|喜来登|希尔顿|凯悦|铂尔曼|皇冠|万丽|艾美|富力君|白天鹅/.test(
        s,
      )
    )
      return 1100;
    if (/如家|汉庭|7天|七天|速8|格林豪泰|锦江之星|城市便捷|快捷|经济型/.test(s)) return 220;
    return 320;
  }

  private mapAmapPoi(
    p: {
      id: string;
      name: string;
      location: string;
      address: string | string[];
      adname: string;
      type: string;
      biz_ext?: { rating?: string | string[]; cost?: string | string[]; open_time?: string | string[]; opentime2?: string | string[] };
    },
    fallbackDistrict: string,
    category?: PoiItem['category'],
  ): PoiItem {
    const [lngStr, latStr] = p.location.split(',');
    const ratingRaw = Array.isArray(p.biz_ext?.rating) ? '' : p.biz_ext?.rating || '';
    const costRaw = Array.isArray(p.biz_ext?.cost) ? '' : p.biz_ext?.cost || '';
    const isFood = category === 'food' || /餐饮|美食|火锅|茶楼|餐厅|小吃/.test(p.type || '');
    const isIndoor =
      isFood || /博物馆|科技馆|美术馆|图书馆|剧院|商场|展馆|室内|海洋馆|书店|购物中心/.test(p.name + (p.type || ''));
    // 只对景点按名称粗略判断坡度；餐厅、商场名字里带「山」不算
    const isSteep =
      !isFood && !isIndoor && /山|岭|峰|峡|谷|步道|栈道/.test(p.name) && !/公园|广场|路|站|店|街/.test(p.name);
    const openRaw = [p.biz_ext?.open_time, p.biz_ext?.opentime2]
      .map((v) => (typeof v === 'string' ? v : ''))
      .join(' ');
    const openMatch = openRaw.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
    const inferredMeal = isFood ? this.inferMealCost(p.name, p.type || '') : 0;
    return {
      id: `amap-${p.id}`,
      name: p.name,
      category: category || (isFood ? 'food' : isIndoor ? 'indoor_alt' : 'attraction'),
      lng: Number(lngStr),
      lat: Number(latStr),
      address: Array.isArray(p.address) ? '' : p.address || '',
      rating: Number(ratingRaw) || 4.5,
      // 餐厅没有人均时给一个大众消费的默认值；景点没有价格就如实标记为未知，不按名字猜
      avgCost: Number(costRaw) || inferredMeal,
      costUnknown: !isFood && !Number(costRaw) ? true : undefined,
      costEstimated: isFood && !Number(costRaw) ? true : undefined,
      durationMin: isFood ? 60 : 90,
      indoor: isIndoor,
      slopeLevel: isSteep ? 3 : 1,
      seniorFriendly: !isSteep,
      kidFriendly: !isSteep,
      district: p.adname || fallbackDistrict,
      tags: (p.type || '').split(';').slice(0, 3).filter(Boolean),
      openTime: openMatch ? `${openMatch[1]}-${openMatch[2]}` : undefined,
      source: 'amap',
    };
  }

  private isJunkPoi(name: string, type: string): boolean {
    return /停车场|售票处|洗手间|卫生间|出入口|公交站|地铁站|ATM|便利店|办事处|医院|诊所|垃圾站|地面停车/.test(
      `${name}${type}`,
    );
  }

  private inferMealCost(name: string, type: string): number {
    if (/米其林|黑珍珠|法餐|怀石|Omakase|omakase/.test(name + type)) return 680;
    if (/景观餐厅|私房菜|会所|酒店.*餐厅|丽思|文华|四季|柏悦|瑰丽/.test(name + type)) return 420;
    if (/酒楼|酒家|海鲜|牛排|日料|烧肉/.test(name + type)) return 180;
    return 65;
  }

  private async fetchAmapPois(
    key: string,
    city: string,
    keyword: string,
    category?: PoiItem['category'],
    offset = 12,
  ): Promise<PoiItem[]> {
    const url = new URL('https://restapi.amap.com/v3/place/text');
    url.searchParams.set('key', key);
    url.searchParams.set('keywords', keyword || '景点');
    url.searchParams.set('city', city);
    url.searchParams.set('citylimit', 'true');
    url.searchParams.set('offset', String(offset));
    url.searchParams.set('extensions', 'all');

    const json = await this.amapGet<{ status?: string; info?: string; pois?: AmapRawPoi[] }>(url);
    return (json.pois || [])
      .filter((p) => typeof p.location === 'string' && p.location.includes(','))
      .filter((p) => !this.isJunkPoi(p.name, p.type || ''))
      .map((p) => this.mapAmapPoi(p, city, category));
  }

  async getRoute(
    from: PoiItem,
    to: PoiItem,
    mode: TransportMode,
    city: string,
  ): Promise<{ distanceM: number; durationMin: number; polyline: [number, number][] } | undefined> {
    const amapWebKey = (this.configService.get('wayplay.map.amapWebKey') as string) || '';
    if (!amapWebKey) return undefined;

    const cacheKey = `route:${from.id}:${to.id}:${mode}`;
    const cached = this.getCached<{ distanceM: number; durationMin: number; polyline: [number, number][] }>(cacheKey);
    if (cached) return cached;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    try {
      const endpoint =
        mode === 'walk'
          ? 'https://restapi.amap.com/v3/direction/walking'
          : mode === 'subway'
          ? 'https://restapi.amap.com/v3/direction/transit/integrated'
          : 'https://restapi.amap.com/v3/direction/driving';
      const url = new URL(endpoint);
      url.searchParams.set('key', amapWebKey);
      url.searchParams.set('origin', `${from.lng},${from.lat}`);
      url.searchParams.set('destination', `${to.lng},${to.lat}`);
      if (mode === 'subway') url.searchParams.set('city', city);

      const resp = await fetch(url.toString(), { signal: controller.signal });
      if (!resp.ok) return undefined;
      const json = (await resp.json()) as {
        status?: string;
        route?: {
          paths?: Array<{ distance: string; duration: string; steps?: Array<{ polyline: string }> }>;
          transits?: Array<{ distance: string; duration: string }>;
        };
      };
      if (json.status !== '1' || !json.route) return undefined;

      if (mode === 'subway' && json.route.transits?.[0]) {
        const t = json.route.transits[0];
        const val = {
          distanceM: Number(t.distance) || 0,
          durationMin: Math.max(10, Math.round((Number(t.duration) || 900) / 60)),
          polyline: [] as [number, number][],
        };
        if (val.distanceM > 0) this.setCached(cacheKey, val);
        return val.distanceM > 0 ? val : undefined;
      }

      const p = json.route.paths?.[0];
      if (!p) return undefined;
      const polyline: [number, number][] = [];
      for (const step of p.steps || []) {
        for (const pair of (step.polyline || '').split(';')) {
          const [lng, lat] = pair.split(',').map(Number);
          if (Number.isFinite(lng) && Number.isFinite(lat)) {
            polyline.push([lng, lat]);
          }
        }
      }
      // Downsample long polylines for lighter SSE payloads
      const sampled =
        polyline.length > 60
          ? polyline.filter((_, idx) => idx % Math.ceil(polyline.length / 60) === 0 || idx === polyline.length - 1)
          : polyline;

      const val = {
        distanceM: Number(p.distance) || 0,
        durationMin: Math.max(4, Math.round((Number(p.duration) || 300) / 60)),
        polyline: sampled,
      };
      if (val.distanceM > 0) this.setCached(cacheKey, val);
      return val.distanceM > 0 ? val : undefined;
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }
}
