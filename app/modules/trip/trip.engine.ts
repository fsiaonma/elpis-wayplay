import { Injectable } from '@nestjs/common';
import type {
  DayMetrics,
  LegSegment,
  PoiItem,
  TightenResult,
  TransportMode,
  Travelers,
  TripConstraints,
  TripDay,
  TripPlan,
  TripStop,
  TripSummary,
  WeatherReplanResult,
  WeatherType,
} from '../../contracts/trip.types';

const DAY_START_MIN = 9 * 60; // 09:00
const DAY_OVERTIME_MIN = 22 * 60; // 22:00

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

export function haversineM(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function buildSmoothPolyline(
  from: [number, number],
  to: [number, number],
  mode: TransportMode,
): [number, number][] {
  const [x1, y1] = from;
  const [x2, y2] = to;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.0005) return [from, to];

  // Slight perpendicular bend so overlapping legs read clearly
  const bendFactor = mode === 'walk' ? 0.08 : mode === 'subway' ? -0.14 : 0.16; // taxi / drive
  const nx = -dy * bendFactor;
  const ny = dx * bendFactor;
  const cx = (x1 + x2) / 2 + nx;
  const cy = (y1 + y2) / 2 + ny;

  const pts: [number, number][] = [];
  const segments = 14;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const inv = 1 - t;
    const lng = inv * inv * x1 + 2 * inv * t * cx + t * t * x2;
    const lat = inv * inv * y1 + 2 * inv * t * cy + t * t * y2;
    pts.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  }
  return pts;
}

export function totalHeadcount(t: Travelers): number {
  return Math.max(1, t.adults + t.seniors + t.kids);
}

export function hasSensitiveTravelers(t: Travelers): boolean {
  return t.seniors > 0 || t.kids > 0;
}

export function formatMinutes(min: number): string {
  const h = Math.floor(min / 60) % 24;
  const m = Math.round(min % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

const CN_WAN: Record<string, number> = {
  一: 1,
  两: 2,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

/** 解析「1w / 1万 / 一万 / 1.5万 / 10k / 10000」等预算写法，解析不到返回 null */
/** 用户明确说不需要安排住宿 */
export const NO_LODGING_RE =
  /不用?(?:需要|要)?(?:安排|订|定|找)?(?:住宿|酒店|宾馆)|不住(?:宿|酒店|外面)?|住(?:自己)?家|住亲戚|住朋友|本地人|(?:住宿|酒店)(?:已经?|自己)(?:订|定|解决|安排)|(?:订|定)好了?(?:住宿|酒店)/;

/** 用户明确希望把预算花够，而不只是当上限 */
export const SPEND_UP_RE = /花够|花完|花光|花掉|花满|用完|用光|用足|用满|不用省|别省|不差钱|尽量多?花|多花点|往贵/;

export function parseBudgetFromPrompt(text: string): number | null {
  const raw = (text || '').trim();
  if (!raw) return null;

  const wanNum = raw.match(/(?:预算|¥|￥|RMB)?\s*(\d+(?:\.\d+)?)\s*(?:万|w|W)/);
  if (wanNum) {
    const n = Math.round(Number(wanNum[1]) * 10000);
    if (n >= 50) return n;
  }

  const wanCn = raw.match(/(?:预算)?\s*([一两二三四五六七八九十])\s*万/);
  if (wanCn && CN_WAN[wanCn[1]]) {
    return CN_WAN[wanCn[1]] * 10000;
  }

  const qian = raw.match(/(?:预算|¥|￥|RMB)?\s*(\d+(?:\.\d+)?)\s*(?:千|k|K)/);
  if (qian) {
    const n = Math.round(Number(qian[1]) * 1000);
    if (n >= 50) return n;
  }

  const plain =
    raw.match(/(?:预算|¥|￥|RMB)\s*(\d{2,7})/i) || raw.match(/(\d{2,7})\s*(?:元|块|以内|左右)/);
  if (plain) {
    const n = Number(plain[1]);
    if (n >= 50) return n;
  }
  return null;
}

export function dailyBudgetPerPerson(constraints: TripConstraints): number {
  const heads = totalHeadcount(constraints.travelers);
  return constraints.budget / Math.max(1, constraints.days) / heads;
}

@Injectable()
export class TripEngineService {
  /**
   * 纯规则的兜底解析：只提取原文里写明的内容。
   * 没写城市时 city 为空串，由调用方提示用户补充，绝不默认成某个城市。
   */
  parseConstraints(prompt: string): TripConstraints {
    const text = (prompt || '').trim();

    const cityMatch = text.match(
      /(重庆|成都|西安|北京|上海|杭州|南京|广州|深圳|长沙|武汉|厦门|青岛|苏州|昆明|大理|丽江|三亚|哈尔滨|天津|珠海|佛山|东莞|桂林|贵阳|南宁|福州|济南|郑州|合肥|南昌|洛阳|拉萨|西宁|兰州|沈阳|大连|宁波|无锡|扬州|泉州|海口|香港|澳门)/,
    );
    const city = cityMatch ? cityMatch[1] : '';

    const halfDayWord = /半天|半日|上午|下午/.test(text);
    const cnNumMap: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7 };
    const daysMatch = text.match(/(\d+|[一两二三四五六七])\s*(?:天|日游|日)/);
    const days = daysMatch ? clamp(cnNumMap[daysMatch[1]] ?? Number(daysMatch[1]), 1, 7) : 1;
    const halfDay = halfDayWord && !daysMatch;

    const parsedBudget = parseBudgetFromPrompt(text);

    const adults = 2;
    let seniors = 0;
    let kids = 0;
    if (/爸妈|父母|双亲|长辈|老人/.test(text)) {
      const m = text.match(/(\d+)\s*(?:个|位)?(?:爸妈|父母|老人|长辈)/);
      seniors = m ? Number(m[1]) : 2;
    }
    if (/娃|孩子|小孩|宝宝|儿童|儿子|女儿|婴儿/.test(text)) {
      const m = text.match(/(\d+)\s*(?:个|位)(?:娃|孩子|小孩|宝宝|儿童)/);
      kids = m ? Number(m[1]) : 1;
    }
    const adultMatch = text.match(/(\d+)\s*(?:个|位)?(?:大人|成人)/);

    let pace: TripConstraints['pace'] = 'balanced';
    if (/慢节奏|轻松|不赶|休闲/.test(text) || seniors > 0 || kids > 0) pace = 'relaxed';
    else if (/特种兵|暴走|紧凑/.test(text)) pace = 'packed';

    const kidNote = text.match(/\d+\s*(?:个)?月(?:龄)?\s*(?:的)?(?:宝宝|婴儿|娃)|\d+\s*岁\s*(?:的)?(?:娃|孩子|小孩|宝宝|儿童)/);

    return {
      prompt: text,
      city,
      days,
      halfDay,
      travelers: {
        adults: adultMatch ? clamp(Number(adultMatch[1]), 1, 10) : adults,
        seniors: clamp(seniors, 0, 10),
        kids: clamp(kids, 0, 10),
      },
      budget: parsedBudget ?? 0,
      budgetSpecified: parsedBudget != null,
      pace,
      transport: /自驾|开车|有车/.test(text) ? 'drive' : /地铁|公交|公共交通|没车|不开车/.test(text) ? 'public' : undefined,
      dayStartMin: /下午/.test(text) && halfDay ? 14 * 60 : undefined,
      travelerNote: kids > 0 && kidNote ? kidNote[0] : undefined,
      meals: 'auto',
      lodging: NO_LODGING_RE.test(text) ? 'none' : 'auto',
      spendUp: SPEND_UP_RE.test(text),
      parsedBy: 'rule',
    };
  }

  calcStopCost(poi: PoiItem, travelers: Travelers, isOvernightHotel = false): number {
    if (poi.category === 'hotel') {
      if (!isOvernightHotel) return 0;
      const rooms = Math.max(1, Math.ceil((travelers.adults + travelers.seniors) / 2));
      const nightly = poi.avgCost > 0 ? poi.avgCost : 380;
      return rooms * nightly;
    }
    if (poi.avgCost <= 0) return 0;
    if (poi.category === 'food' || poi.category === 'rest') {
      return Math.round(
        poi.avgCost * (travelers.adults + travelers.seniors * 0.9 + travelers.kids * 0.5),
      );
    }
    // Attraction / indoor_alt tickets (seniors half/discount, kids discount)
    return Math.round(
      poi.avgCost * (travelers.adults + travelers.seniors * 0.5 + travelers.kids * 0.5),
    );
  }

  chooseTransportMode(
    distanceM: number,
    from: PoiItem,
    to: PoiItem,
    constraints: TripConstraints,
    weather: WeatherType,
    preferSubway = false,
  ): TransportMode {
    const sensitive = hasSensitiveTravelers(constraints.travelers);
    const steep = from.slopeLevel === 3 || to.slopeLevel === 3;
    const premium = dailyBudgetPerPerson(constraints) >= 800;
    const walkLimit = weather === 'rain' ? 420 : premium ? 380 : sensitive && steep ? 480 : sensitive ? 780 : 1050;

    if (distanceM <= walkLimit) return 'walk';
    if (constraints.transport === 'drive') return 'drive';
    if (constraints.transport === 'public' && weather !== 'rain' && distanceM <= 20000) return 'subway';
    if (weather === 'rain' || premium) return 'taxi';
    if (preferSubway && distanceM <= 9000) return 'subway';
    if (distanceM <= 5500 && !(sensitive && steep)) return 'subway';
    return 'taxi';
  }

  estimateLeg(
    fromStop: TripStop,
    toStop: TripStop,
    constraints: TripConstraints,
    weather: WeatherType,
    forcedMode?: TransportMode,
    override?: { distanceM?: number; durationMin?: number; polyline?: [number, number][] },
  ): LegSegment {
    const from = fromStop.poi;
    const to = toStop.poi;
    const rawM = haversineM(from.lng, from.lat, to.lng, to.lat);
    const detour = constraints.city === '重庆' ? 1.38 : 1.22;
    const distanceM = Math.max(80, Math.round(override?.distanceM ?? rawM * detour));

    const mode =
      forcedMode ?? this.chooseTransportMode(distanceM, from, to, constraints, weather);

    const sensitive = hasSensitiveTravelers(constraints.travelers);
    const headcount = totalHeadcount(constraints.travelers);

    let durationMin: number;
    let cost: number;
    let steps: number;

    if (mode === 'walk') {
      const speed = sensitive ? 52 : 66;
      durationMin = Math.max(4, Math.round(override?.durationMin ?? distanceM / speed));
      cost = 0;
      steps = Math.round(distanceM * 1.48);
    } else if (mode === 'subway') {
      durationMin = Math.max(
        12,
        Math.round(override?.durationMin ?? distanceM / 460 + (sensitive ? 12 : 9)),
      );
      const farePerPerson = distanceM <= 4000 ? 3 : distanceM <= 9000 ? 4 : 5;
      cost = Math.round(farePerPerson * (constraints.travelers.adults + constraints.travelers.seniors * 0.5));
      steps = sensitive ? 520 : 680;
    } else if (mode === 'drive') {
      // 自驾：含找车位与停车步行的时间；费用只估油费，停车费因地而异不计入
      durationMin = Math.max(
        8,
        Math.round(override?.durationMin ?? distanceM / 500 + (weather === 'rain' ? 10 : 7)),
      );
      cost = Math.round((distanceM / 1000) * 0.8);
      steps = 260;
    } else {
      // taxi
      durationMin = Math.max(
        7,
        Math.round(override?.durationMin ?? distanceM / 520 + (weather === 'rain' ? 8 : 5)),
      );
      const cars = Math.max(1, Math.ceil(headcount / 4));
      const km = distanceM / 1000;
      const singleCar = Math.max(10, 10 + Math.max(0, km - 3) * 2.2) * (weather === 'rain' ? 1.15 : 1);
      cost = Math.round(singleCar * cars);
      steps = 110;
    }

    const polyline =
      override?.polyline && override.polyline.length >= 2
        ? override.polyline
        : buildSmoothPolyline([from.lng, from.lat], [to.lng, to.lat], mode);

    return {
      fromStopId: fromStop.stopId,
      toStopId: toStop.stopId,
      mode,
      distanceM,
      durationMin,
      cost,
      steps,
      polyline,
    };
  }

  recalcDay(
    day: TripDay,
    constraints: TripConstraints,
    options?: {
      preferSubway?: boolean;
      routeCache?: Map<string, { distanceM: number; durationMin: number; polyline: [number, number][] }>;
    },
  ): TripDay {
    const next = deepClone(day);
    const activeStops = next.stops.filter((s) => s.status !== 'removed');
    const legs: LegSegment[] = [];
    const dayStart = clamp(Math.round(constraints.dayStartMin ?? DAY_START_MIN), 5 * 60, 20 * 60);
    let cursorMin = dayStart;

    for (let i = 0; i < activeStops.length; i++) {
      const stop = activeStops[i];
      if (i > 0) {
        const prev = activeStops[i - 1];
        const rawM = haversineM(prev.poi.lng, prev.poi.lat, stop.poi.lng, stop.poi.lat);
        const detour = constraints.city === '重庆' ? 1.38 : 1.22;
        const estM = rawM * detour;
        const mode = this.chooseTransportMode(
          estM,
          prev.poi,
          stop.poi,
          constraints,
          next.weather,
          options?.preferSubway,
        );
        const cacheKey = `${prev.poi.id}->${stop.poi.id}:${mode}`;
        const cached = options?.routeCache?.get(cacheKey);
        const leg = this.estimateLeg(prev, stop, constraints, next.weather, mode, cached);
        legs.push(leg);
        cursorMin += leg.durationMin;
      }

      if (typeof stop.earliestMin === 'number' && cursorMin < stop.earliestMin) {
        cursorMin = stop.earliestMin;
      }
      // 还没开门就等到开门（只处理早上开门时间，避免把 10:00 才开的商场排在 09:00）
      const open = (stop.poi.openTime || '').match(/^(\d{1,2}):(\d{2})-/);
      if (open) {
        const openMin = Number(open[1]) * 60 + Number(open[2]);
        if (openMin > cursorMin && openMin - cursorMin <= 180) cursorMin = openMin;
      }
      stop.startMin = cursorMin;
      // 「从酒店出发」只在排在当天第一个时才算出发点：不停留；被拖到别处就当普通停留
      const isDepart = stop.depart === true && i === 0;
      stop.durationMin = isDepart ? 0 : clamp(Math.round(stop.durationMin || stop.poi.durationMin || 60), 20, 300);
      // 住宿费只算在当天最后一个酒店点上（代表当晚入住；最后一天不住）。早上的出发点不计费
      let lastHotelIdx = -1;
      activeStops.forEach((s, idx) => {
        if (s.poi.category === 'hotel' && !(s.depart === true && idx === 0)) lastHotelIdx = idx;
      });
      const isOvernight = stop.poi.category === 'hotel' && next.dayIndex < constraints.days && i === lastHotelIdx;
      stop.totalCost = this.calcStopCost(stop.poi, constraints.travelers, isOvernight);
      cursorMin += stop.durationMin;
    }

    next.stops = activeStops;
    next.legs = legs;
    next.metrics = this.calcDayMetrics(activeStops, legs, constraints);
    return next;
  }

  calcDayMetrics(
    stops: TripStop[],
    legs: LegSegment[],
    constraints: TripConstraints,
  ): DayMetrics {
    const stopCost = stops.reduce((sum, s) => sum + s.totalCost, 0);
    const legCost = legs.reduce((sum, l) => sum + l.cost, 0);
    const legSteps = legs.reduce((sum, l) => sum + l.steps, 0);

    // Add in-venue walking steps
    const venueSteps = stops.reduce((sum, s) => {
      if (s.poi.category === 'hotel' || s.poi.category === 'rest') return sum + 120;
      if (s.poi.category === 'food') return sum + 200;
      const base = s.poi.indoor ? 14 : 20;
      return sum + Math.round(s.durationMin * base);
    }, 0);

    const steps = legSteps + venueSteps;
    const distanceM = legs.reduce((sum, l) => sum + l.distanceM, 0);
    const endMin =
      stops.length > 0
        ? stops[stops.length - 1].startMin + stops[stops.length - 1].durationMin
        : DAY_START_MIN;
    const firstStart = stops.length > 0 ? stops[0].startMin : DAY_START_MIN;
    const activeHours = Math.max(0, (endMin - firstStart) / 60);

    const { seniors, kids } = constraints.travelers;
    const stepLimit =
      seniors > 0 && kids > 0 ? 8500 : seniors > 0 || kids > 0 ? 10000 : 16000;
    const sensitive = hasSensitiveTravelers(constraints.travelers);

    const slopeWeightSum = stops.reduce((sum, s) => {
      if (s.poi.slopeLevel === 3) return sum + (sensitive ? 3.2 : 1.5);
      if (s.poi.slopeLevel === 2) return sum + (sensitive ? 1.0 : 0.4);
      return sum;
    }, 0);

    const hasRest = stops.some((s) => s.poi.category === 'rest' || s.poi.category === 'hotel');
    const noRestPenalty = sensitive && activeHours > 7 && !hasRest ? 10 : 0;

    const rawStamina =
      (steps / stepLimit) * 46 +
      slopeWeightSum * 7.5 +
      (activeHours / 11) * 18 +
      noRestPenalty;

    return {
      cost: Math.round(stopCost + legCost),
      steps,
      distanceM,
      staminaScore: clamp(Math.round(rawStamina), 12, 100),
      overtime: endMin > DAY_OVERTIME_MIN,
      endMin,
    };
  }

  recalcSummary(days: TripDay[], constraints: TripConstraints): TripSummary {
    const totalCost = days.reduce((sum, d) => sum + d.metrics.cost, 0);
    const totalSteps = days.reduce((sum, d) => sum + d.metrics.steps, 0);
    const totalDistanceM = days.reduce((sum, d) => sum + d.metrics.distanceM, 0);
    const avgStamina =
      days.length > 0
        ? Math.round(days.reduce((sum, d) => sum + d.metrics.staminaScore, 0) / days.length)
        : 0;
    return {
      totalCost,
      budgetDiff: constraints.budgetSpecified === false ? 0 : constraints.budget - totalCost,
      totalSteps,
      avgStamina,
      totalDistanceM,
    };
  }

  recalcPlan(plan: TripPlan): TripPlan {
    const next = deepClone(plan);
    next.days = next.days
      .sort((a, b) => a.dayIndex - b.dayIndex)
      .map((d) => this.recalcDay(d, next.constraints));
    next.summary = this.recalcSummary(next.days, next.constraints);
    next.version = (next.version || 0) + 1;
    next.updatedAt = new Date().toISOString();
    return next;
  }

  replanWeather(
    plan: TripPlan,
    dayIndex: number,
    weather: WeatherType,
    poiPool: PoiItem[],
  ): WeatherReplanResult {
    const next = deepClone(plan);
    if (!next.weatherSnapshots) next.weatherSnapshots = {};

    const targetIdx = next.days.findIndex((d) => d.dayIndex === dayIndex);
    if (targetIdx < 0) {
      throw new Error(`Day ${dayIndex} not found`);
    }

    const beforeDay = next.days[targetIdx];
    const beforeCost = next.summary.totalCost;
    const beforeSteps = next.summary.totalSteps;

    // Restore sunny snapshot if switching back
    if (weather === 'sunny') {
      const snap = next.weatherSnapshots[dayIndex];
      if (snap) {
        next.days[targetIdx] = this.recalcDay(deepClone(snap), next.constraints);
        delete next.weatherSnapshots[dayIndex];
      } else {
        next.days[targetIdx].weather = 'sunny';
        next.days[targetIdx].stops.forEach((s) => {
          if (s.status === 'replaced') s.status = 'normal';
        });
        next.days[targetIdx] = this.recalcDay(next.days[targetIdx], next.constraints);
      }
      next.summary = this.recalcSummary(next.days, next.constraints);
      next.version += 1;
      next.updatedAt = new Date().toISOString();

      return {
        plan: next,
        changes: {
          dayIndex,
          weather: 'sunny',
          replacedCount: 0,
          upgradedLegs: 0,
          costDelta: next.summary.totalCost - beforeCost,
          stepsDelta: next.summary.totalSteps - beforeSteps,
          replacedStopIds: [],
          summaryText: `第 ${dayIndex} 天已恢复晴天时的安排`,
        },
      };
    }

    // Switching to rain: snapshot before modifying
    if (!next.weatherSnapshots[dayIndex]) {
      next.weatherSnapshots[dayIndex] = deepClone(beforeDay);
    }

    const usedIds = new Set<string>();
    next.days.forEach((d) => d.stops.forEach((s) => usedIds.add(s.poi.id)));

    const replacedStopIds: string[] = [];
    const sensitive = hasSensitiveTravelers(next.constraints.travelers);
    const updatedDay = deepClone(beforeDay);
    updatedDay.weather = 'rain';

    const beforeWalkCount = beforeDay.legs.filter((l) => l.mode === 'walk').length;

    for (let i = 0; i < updatedDay.stops.length; i++) {
      const stop = updatedDay.stops[i];
      if (stop.poi.indoor || stop.poi.category === 'hotel' || stop.poi.category === 'food' || stop.poi.category === 'rest') {
        continue;
      }
      // 用户点名要去的地方，下雨也不替换，只提醒
      if (stop.pinned) {
        stop.status = 'warning';
        stop.note = '这是你点名要去的地方，下雨也保留了，建议带伞';
        continue;
      }

      const anchor = i > 0 ? updatedDay.stops[i - 1].poi : stop.poi;
      const candidates = poiPool.filter((p) => {
        if (!p.indoor || usedIds.has(p.id)) return false;
        if (p.category !== 'indoor_alt' && p.category !== 'attraction') return false;
        // 拒绝跨城/过远替换（例如广州行程误用重庆种子点）
        const distKm = haversineM(anchor.lng, anchor.lat, p.lng, p.lat) / 1000;
        return distKm <= 18;
      });

      if (candidates.length === 0) {
        stop.status = 'warning';
        stop.note = '下雨时附近没有合适的室内替代，建议带伞或缩短停留';
        continue;
      }

      candidates.sort((a, b) => {
        const distA = haversineM(anchor.lng, anchor.lat, a.lng, a.lat) / 1000;
        const distB = haversineM(anchor.lng, anchor.lat, b.lng, b.lat) / 1000;
        const friendlyA = sensitive ? (a.seniorFriendly ? 1.5 : 0) + (a.kidFriendly ? 1.5 : 0) : 0;
        const friendlyB = sensitive ? (b.seniorFriendly ? 1.5 : 0) + (b.kidFriendly ? 1.5 : 0) : 0;
        const costPenaltyA = a.avgCost > 100 ? 1.2 : 0;
        const costPenaltyB = b.avgCost > 100 ? 1.2 : 0;
        const scoreA = a.rating * 2 + friendlyA - distA * 0.45 - costPenaltyA;
        const scoreB = b.rating * 2 + friendlyB - distB * 0.45 - costPenaltyB;
        return scoreB - scoreA;
      });

      const best = candidates[0];
      const oldName = stop.poi.name;
      usedIds.add(best.id);
      updatedDay.stops[i] = {
        ...stop,
        poi: best,
        durationMin: best.durationMin,
        status: 'replaced',
        replacedFromName: oldName,
        note: `下雨调整：原本是户外的「${oldName}」，换成了室内的「${best.name}」`,
      };
      replacedStopIds.push(stop.stopId);
    }

    const recalcedDay = this.recalcDay(updatedDay, next.constraints);
    const afterWalkCount = recalcedDay.legs.filter((l) => l.mode === 'walk').length;
    const upgradedLegs = Math.max(0, beforeWalkCount - afterWalkCount);

    next.days[targetIdx] = recalcedDay;
    next.summary = this.recalcSummary(next.days, next.constraints);
    next.version += 1;
    next.updatedAt = new Date().toISOString();

    const costDelta = next.summary.totalCost - beforeCost;
    const stepsDelta = next.summary.totalSteps - beforeSteps;
    const costSign = costDelta >= 0 ? `+¥${costDelta}` : `-¥${Math.abs(costDelta)}`;
    const summaryText = `第 ${dayIndex} 天已按下雨调整：${replacedStopIds.length} 个户外点换成室内 · ${upgradedLegs} 段步行改为乘车 · 花费 ${costSign}`;

    return {
      plan: next,
      changes: {
        dayIndex,
        weather: 'rain',
        replacedCount: replacedStopIds.length,
        upgradedLegs,
        costDelta,
        stepsDelta,
        replacedStopIds,
        summaryText,
      },
    };
  }

  tightenBudget(plan: TripPlan, poiPool: PoiItem[]): TightenResult {
    let next = this.recalcPlan(plan);
    const initialCost = next.summary.totalCost;
    const actions: string[] = [];

    if (next.summary.budgetDiff >= 0) {
      return { plan: next, actions: ['当前方案已在预算内，无需收紧'], savedCost: 0 };
    }

    const usedIds = new Set<string>();
    next.days.forEach((d) => d.stops.forEach((s) => usedIds.add(s.poi.id)));

    // Step 1: downgrade expensive restaurants to cheaper nearby ones
    for (let guard = 0; guard < 10 && next.summary.budgetDiff < 0; guard++) {
      let bestTarget: { dayIdx: number; stopIdx: number; saving: number; replacement: PoiItem } | null = null;
      for (let di = 0; di < next.days.length; di++) {
        const day = next.days[di];
        for (let si = 0; si < day.stops.length; si++) {
          const stop = day.stops[si];
          if (stop.poi.category !== 'food' || stop.poi.avgCost <= 40) continue;
          const cheaper = poiPool
            .filter((p) => {
              if (p.category !== 'food' || usedIds.has(p.id)) return false;
              if (p.avgCost >= stop.poi.avgCost - 18 || p.rating < 4.4) return false;
              const distKm = haversineM(stop.poi.lng, stop.poi.lat, p.lng, p.lat) / 1000;
              return distKm <= 8;
            })
            .sort((a, b) => a.avgCost - b.avgCost);
          if (cheaper.length === 0) continue;
          const rep = cheaper[0];
          const newCost = this.calcStopCost(rep, next.constraints.travelers);
          const saving = stop.totalCost - newCost;
          if (saving > 0 && (!bestTarget || saving > bestTarget.saving)) {
            bestTarget = { dayIdx: di, stopIdx: si, saving, replacement: rep };
          }
        }
      }
      if (!bestTarget) break;
      const oldStop = next.days[bestTarget.dayIdx].stops[bestTarget.stopIdx];
      usedIds.add(bestTarget.replacement.id);
      next.days[bestTarget.dayIdx].stops[bestTarget.stopIdx] = {
        ...oldStop,
        poi: bestTarget.replacement,
        durationMin: bestTarget.replacement.durationMin,
        status: 'replaced',
        replacedFromName: oldStop.poi.name,
        note: `预算收紧：替换为平价口碑「${bestTarget.replacement.name}」（省 ¥${bestTarget.saving}）`,
      };
      actions.push(`餐饮「${oldStop.poi.name}」→「${bestTarget.replacement.name}」（-¥${bestTarget.saving}）`);
      next = this.recalcPlan(next);
    }

    // Step 2: downgrade non-rain taxi legs to subway
    if (next.summary.budgetDiff < 0) {
      let taxiSaved = 0;
      next.days = next.days.map((d) => {
        if (d.weather === 'rain') return d;
        const before = d.metrics.cost;
        const updated = this.recalcDay(d, next.constraints, { preferSubway: true });
        if (updated.metrics.cost < before) {
          taxiSaved += before - updated.metrics.cost;
          return updated;
        }
        return d;
      });
      if (taxiSaved > 0) {
        actions.push(`部分非雨天打车切换为地铁/轻轨（-¥${taxiSaved}）`);
        next.summary = this.recalcSummary(next.days, next.constraints);
      }
    }

    // Step 3: swap paid attractions for free attractions/indoor_alt
    for (let guard = 0; guard < 6 && next.summary.budgetDiff < 0; guard++) {
      let target: { dayIdx: number; stopIdx: number; stop: TripStop } | null = null;
      for (let di = 0; di < next.days.length; di++) {
        for (let si = 0; si < next.days[di].stops.length; si++) {
          const s = next.days[di].stops[si];
          if ((s.poi.category === 'attraction' || s.poi.category === 'indoor_alt') && s.totalCost > 0 && !s.pinned) {
            if (!target || s.totalCost > target.stop.totalCost) {
              target = { dayIdx: di, stopIdx: si, stop: s };
            }
          }
        }
      }
      if (!target) break;
      const tgt = target.stop.poi;
      const freeAlt = poiPool
        .filter(
          (p) =>
            (p.category === 'attraction' || p.category === 'indoor_alt') && p.avgCost === 0 && !usedIds.has(p.id),
        )
        .map((p) => ({ p, km: haversineM(tgt.lng, tgt.lat, p.lng, p.lat) / 1000 }))
        .filter((x) => x.km <= 18)
        .sort((x, y) => x.km - y.km)[0]?.p;
      if (freeAlt) {
        usedIds.add(freeAlt.id);
        next.days[target.dayIdx].stops[target.stopIdx] = {
          ...target.stop,
          poi: freeAlt,
          status: 'replaced',
          replacedFromName: target.stop.poi.name,
          note: `预算收紧：替换为免费景点「${freeAlt.name}」（省 ¥${target.stop.totalCost}）`,
        };
        actions.push(`门票「${target.stop.poi.name}」→ 免费「${freeAlt.name}」（-¥${target.stop.totalCost}）`);
      } else {
        next.days[target.dayIdx].stops.splice(target.stopIdx, 1);
        actions.push(`移除高门票「${target.stop.poi.name}」（-¥${target.stop.totalCost}）`);
      }
      next = this.recalcPlan(next);
    }

    if (next.summary.budgetDiff < 0) {
      actions.push(`已尽力收紧，仍超出预算 ¥${Math.abs(next.summary.budgetDiff)}（可考虑降低住宿标准或减少天数）`);
    }

    return {
      plan: next,
      actions,
      savedCost: Math.max(0, initialCost - next.summary.totalCost),
    };
  }
}
