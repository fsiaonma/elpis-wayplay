import { Injectable } from '@nestjs/common';
import { ConfigService } from '@fsiaonma/elpis/nest';
import * as crypto from 'crypto';
import type {
  AgentActionEvent,
  AgentStatusEvent,
  PoiItem,
  TripConstraints,
  TripPlan,
  TripStop,
} from '../../contracts/trip.types';
import {
  formatMinutes,
  hasSensitiveTravelers,
  haversineM,
  parseBudgetFromPrompt,
  TripEngineService,
} from './trip.engine';
import { MapProviderService } from './map.provider';
import { TripRepository } from './trip.repository';

export type SseEmitter = (event: string, data: unknown) => void;

export interface GenerateOptions {
  mode?: 'auto' | 'demo';
  /** 页面上当前方案里的地点名。仅当用户明确说「换一批 / 不要重复」时才会被排除 */
  previousSpots?: string[];
  /** 用户在页面上拖预算滑块指定的预算，优先于句子里写的数字 */
  budgetOverride?: number;
}

/** 会直接展示给用户的错误（需求不完整、外部服务不可用等） */
export class TripPlanError extends Error {}

interface Understanding {
  constraints: TripConstraints;
  searchKeywords: string[];
  foodKeywords: string[];
}

interface DaySelection {
  theme?: string;
  stops: Array<{ poi: PoiItem; reason?: string; stayMin?: number; evening?: boolean }>;
}

const LUNCH_EARLIEST_MIN = 11 * 60 + 30;
const DINNER_EARLIEST_MIN = 17 * 60 + 30;
const EVENING_EARLIEST_MIN = 19 * 60;
/** 选点阶段给每人每顿饭预留的最低餐费，保证门票不会把预算占满 */
const MEAL_RESERVE_PER_PERSON = 30;
const MAX_CANDIDATES = 45;
/** 酒店每间每晚的价位档（元，从高到低），与 MapProviderService 的估价档一致 */
const HOTEL_TIERS = [2000, 1100, 500, 320, 220];

function uid(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function strList(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim())
    .filter((x) => x.length > 0)
    .slice(0, max);
}

function nameMatches(name: string, pattern: string): boolean {
  const a = name.trim();
  const b = pattern.trim();
  if (!a || !b) return false;
  return a.includes(b) || b.includes(a);
}

/**
 * 行程生成流程（一条直线，没有按城市写死的特例）：
 *   1. 理解需求：模型把一句话拆成结构化约束，原话里无法结构化的要求原样保留
 *   2. 找候选：按约束去地图服务查真实存在的地点
 *   3. 选点：模型只能从候选里挑，并给出每个点适合这组人的理由
 *   4. 配餐：在当天动线附近找餐厅
 *   5. 校验：距离、坡度、预算用确定性规则复核；没满足的要求写进 warnings 告诉用户
 */
@Injectable()
export class TripOrchestratorService {
  constructor(
    private readonly engine: TripEngineService,
    private readonly mapProvider: MapProviderService,
    private readonly repo: TripRepository,
    private readonly configService: ConfigService,
  ) {}

  async generateStream(prompt: string, emit: SseEmitter, options?: GenerateOptions): Promise<TripPlan> {
    const emitStatus = (payload: AgentStatusEvent) => emit('agent_status', payload);
    const emitAction = (payload: AgentActionEvent) => emit('agent_action', payload);

    // ---------- 1. 理解需求 ----------
    emitStatus({ role: 'planner', state: 'thinking', message: '正在理解你的需求…' });
    const { constraints, searchKeywords, foodKeywords } = await this.understand(prompt, options);
    const warnings: string[] = constraints.warnings ? [...constraints.warnings] : [];
    constraints.warnings = warnings;

    const plan: TripPlan = {
      id: uid('trip'),
      version: 1,
      constraints,
      days: Array.from({ length: constraints.days }, (_, idx) => ({
        dayIndex: idx + 1,
        theme: `第 ${idx + 1} 天`,
        weather: 'sunny' as const,
        stops: [],
        legs: [],
        metrics: { cost: 0, steps: 0, distanceM: 0, staminaScore: 12, overtime: false, endMin: 540 },
        locked: false,
      })),
      summary: { totalCost: 0, budgetDiff: 0, totalSteps: 0, avgStamina: 0, totalDistanceM: 0 },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    // recalcPlan 会深拷贝 plan，所以每次同步/保存前都把最新的 warnings 挂回去
    const attachWarnings = () => {
      plan.constraints.warnings = Array.from(new Set(warnings));
    };
    emitStatus({ role: 'planner', state: 'done', message: `已理解：${this.describe(constraints)}` });
    emit('plan_sync', { plan: this.engine.recalcPlan(plan) });

    // ---------- 2. 找候选 ----------
    emitStatus({ role: 'router', state: 'thinking', message: `正在查找${constraints.city}适合的地点…` });
    const { candidates, mustPois } = await this.loadCandidates(constraints, searchKeywords, warnings);
    if (candidates.length === 0) {
      throw new TripPlanError(
        this.mapProvider.hasWebKey()
          ? `没能查到「${constraints.city}」的地点，可能是地图服务暂时不可用，请稍后再试。`
          : `未配置高德 Key，离线模式只内置了重庆的地点，暂时无法规划「${constraints.city}」。`,
      );
    }
    // 单个地点就超过门票预算的，直接不进候选（用户点名的除外）
    const ticketCap = this.ticketBudget(constraints);
    if (ticketCap != null) {
      const mustIds = new Set(mustPois.map((p) => p.id));
      const affordable = candidates.filter(
        (p) => mustIds.has(p.id) || this.engine.calcStopCost(p, constraints.travelers) <= ticketCap,
      );
      if (affordable.length >= 3) candidates.splice(0, candidates.length, ...affordable);
    }
    emitAction({
      role: 'router',
      action: 'focus',
      dayIndex: 1,
      payload: { center: this.centerOf(candidates), zoom: 11.5 },
    });

    // ---------- 3. 选点 ----------
    emitStatus({
      role: 'router',
      state: 'acting',
      message: `找到 ${candidates.length} 个候选地点，正在按你的要求挑选…`,
    });
    const selection = await this.selectStops(constraints, candidates, mustPois, warnings);

    // ---------- 3.5 住宿（多日行程）：先定下来——每天从酒店出发、晚上回酒店，路线才连得上；餐费也才知道还剩多少 ----------
    const lodging = this.lodgingTarget(constraints);
    let hotel: PoiItem | undefined;
    let lodgingCost = 0;
    if (lodging && lodging.nightly > 0) {
      emitStatus({ role: 'router', state: 'acting', message: '正在找住的地方…' });
      hotel = await this.pickHotel(
        selection.flatMap((d) => d.stops.map((s) => s.poi)),
        lodging.nightly,
      );
      if (hotel) {
        lodgingCost = hotel.avgCost * lodging.rooms * lodging.nights;
        this.orderAroundHotel(selection, hotel);
      }
    }

    for (let di = 0; di < plan.days.length; di++) {
      const sel = selection[di];
      if (!sel || sel.stops.length === 0) continue;
      if (sel.theme) plan.days[di].theme = sel.theme;
      // 第 2 天起从酒店出发：和前一天晚上回到的地方接上
      if (hotel && di > 0) {
        const depart: TripStop = {
          stopId: uid('stop'),
          poi: hotel,
          startMin: 540,
          durationMin: 0,
          totalCost: 0,
          status: 'normal',
          addedBy: 'router',
          depart: true,
          note: '从酒店出发',
        };
        plan.days[di].stops.push(depart);
        plan.days[di] = this.engine.recalcDay(plan.days[di], constraints);
        emitAction({
          role: 'router',
          action: 'add_stop',
          dayIndex: di + 1,
          message: `第 ${di + 1} 天：从「${hotel.name}」出发`,
          payload: { stop: plan.days[di].stops.find((s) => s.stopId === depart.stopId) || depart },
        });
      }
      for (const item of sel.stops) {
        const stop: TripStop = {
          stopId: uid('stop'),
          poi: item.poi,
          startMin: 540,
          durationMin: item.stayMin ?? item.poi.durationMin,
          totalCost: 0,
          status: 'normal',
          addedBy: 'router',
          note: item.reason,
          earliestMin: item.evening ? EVENING_EARLIEST_MIN : undefined,
          pinned: mustPois.some((p) => p.id === item.poi.id) ? true : undefined,
        };
        plan.days[di].stops.push(stop);
        plan.days[di] = this.engine.recalcDay(plan.days[di], constraints);
        emitAction({
          role: 'router',
          action: 'add_stop',
          dayIndex: di + 1,
          message: `第 ${di + 1} 天：${item.poi.name}`,
          payload: { stop: plan.days[di].stops.find((s) => s.stopId === stop.stopId) || stop },
        });
      }
      emitAction({
        role: 'router',
        action: 'draw_route',
        dayIndex: di + 1,
        payload: { legs: plan.days[di].legs, dayIndex: di + 1 },
      });
    }
    const emptyDays = plan.days.filter((d) => d.stops.length === 0).map((d) => d.dayIndex);
    if (emptyDays.length === plan.days.length) {
      throw new TripPlanError('候选地点里没有符合你要求的，可以放宽一些条件再试。');
    }
    if (emptyDays.length > 0) {
      warnings.push(`第 ${emptyDays.join('、')} 天没有找到足够合适的地点，暂时留空。`);
    }
    Object.assign(plan, this.engine.recalcPlan(plan));

    // 门票先过预算这一关（留出餐费），再去找餐厅；否则餐厅会围着一个随后被换掉的点来找
    const ticketBudget = this.ticketBudget(constraints);
    if (ticketBudget != null && plan.summary.totalCost > ticketBudget) {
      const tight = this.engine.tightenBudget(
        { ...plan, constraints: { ...constraints, budget: ticketBudget, budgetSpecified: true } },
        candidates,
      );
      plan.days = tight.plan.days;
      Object.assign(plan, this.engine.recalcPlan(plan));
      for (const a of tight.actions.filter((x) => /→|移除/.test(x))) warnings.push(`为了不超预算：${a}`);
    }
    emitStatus({ role: 'router', state: 'done', message: '地点和顺序已排好' });
    attachWarnings();
    emit('plan_sync', { plan });

    // ---------- 4. 配餐 ----------
    const foodPool: PoiItem[] = [];
    if (constraints.meals !== 'none') {
      emitStatus({ role: 'foodie', state: 'thinking', message: '正在动线附近找餐厅…' });
      const mealCount = await this.addMeals(plan, foodKeywords, foodPool, emitAction, lodgingCost);
      Object.assign(plan, this.engine.recalcPlan(plan));
      emitStatus({
        role: 'foodie',
        state: 'done',
        message: mealCount > 0 ? `已安排 ${mealCount} 顿饭` : '附近没有找到合适的餐厅，未安排用餐',
      });
      if (mealCount === 0) warnings.push('动线附近没有找到合适的餐厅，用餐需自行安排。');
      attachWarnings();
      emit('plan_sync', { plan });
    }

    // 住宿排在每天最后（最后一天不住）
    if (hotel && lodging) {
      for (let di = 0; di < plan.days.length - 1; di++) {
        if (plan.days[di].stops.length === 0) continue;
        const stop: TripStop = {
          stopId: uid('stop'),
          poi: hotel,
          startMin: 540,
          durationMin: 30,
          totalCost: 0,
          status: 'normal',
          addedBy: 'router',
          note: `住宿 · 约 ¥${hotel.avgCost}/晚${lodging.rooms > 1 ? ` × ${lodging.rooms} 间` : ''}（按酒店档次估算）`,
        };
        plan.days[di].stops.push(stop);
        plan.days[di] = this.engine.recalcDay(plan.days[di], constraints);
        emitAction({
          role: 'router',
          action: 'add_stop',
          dayIndex: di + 1,
          message: di === 0 ? `住宿：${hotel.name}（约 ¥${hotel.avgCost}/晚）` : undefined,
          payload: { stop: plan.days[di].stops.find((s) => s.stopId === stop.stopId) || stop },
        });
        emitAction({
          role: 'router',
          action: 'draw_route',
          dayIndex: di + 1,
          payload: { legs: plan.days[di].legs, dayIndex: di + 1 },
        });
      }
      Object.assign(plan, this.engine.recalcPlan(plan));
      warnings.push(
        `住宿按「${hotel.name}」约 ¥${hotel.avgCost}/晚 × ${lodging.nights} 晚${lodging.rooms > 1 ? ` × ${lodging.rooms} 间` : ''}估算；地图服务不提供房价，实际以预订平台为准。`,
      );
    } else if (lodging) {
      warnings.push(
        lodging.nightly > 0
          ? '附近没有查到合适的酒店，预计花费不含住宿。'
          : '这个预算不够再覆盖住宿，预计花费不含住宿。',
      );
    }

    // ---------- 5. 校验 ----------
    emitStatus({ role: 'stamina', state: 'thinking', message: '正在检查强度和预算…' });
    const adjusted = this.guardSlopes(plan, candidates, emitAction);
    Object.assign(plan, this.engine.recalcPlan(plan));

    if (constraints.budgetSpecified !== false && plan.summary.budgetDiff < 0) {
      const tight = this.engine.tightenBudget(plan, [...foodPool, ...candidates]);
      Object.assign(plan, tight.plan);
      if (plan.summary.budgetDiff < 0) {
        warnings.push(
          `按 ¥${constraints.budget} 的预算排不下，当前预计 ¥${plan.summary.totalCost}，超出 ¥${-plan.summary.budgetDiff}。`,
        );
      }
    }
    for (const day of plan.days) {
      if (day.metrics.overtime) warnings.push(`第 ${day.dayIndex} 天预计 22:00 之后才结束，可以删掉一个点。`);
    }
    const allStops = plan.days.flatMap((d) => d.stops);
    const unknownCost = allStops.filter((s) => s.poi.costUnknown).map((s) => s.poi.name);
    if (unknownCost.length > 0) warnings.push(`「${unknownCost.join('、')}」的门票价格没查到，未计入预计花费。`);
    if (allStops.some((s) => s.poi.costEstimated)) warnings.push('带「约」的价格是估算值，以现场为准。');

    // 预算用了多少，如实说明
    if (constraints.budgetSpecified !== false && plan.summary.budgetDiff > 0) {
      const { totalCost } = plan.summary;
      if (this.wantsSpendUp(constraints) && totalCost < constraints.budget * 0.85) {
        warnings.push(
          `你希望花够 ¥${constraints.budget}，按查到的地点和价格目前排到 ¥${totalCost}，还差 ¥${constraints.budget - totalCost}。` +
            '已经优先选了收费项目、更好的餐厅和酒店；想再往上，可以加天数，或点名想去的高消费项目。',
        );
      } else if (!this.wantsSpendUp(constraints) && totalCost < constraints.budget * 0.5) {
        warnings.push(
          `预算还剩 ¥${constraints.budget - totalCost} 没用上。预算在这里是上限；想尽量花够，可以在句子里写「把预算花够」。`,
        );
      }
    }

    emitStatus({
      role: 'stamina',
      state: 'done',
      message:
        `检查完成${adjusted > 0 ? `（替换了 ${adjusted} 个陡坡点）` : ''}：预计 ¥${plan.summary.totalCost}` +
        (constraints.budgetSpecified !== false ? ` / 预算 ¥${constraints.budget}` : ''),
    });

    const poolMap = new Map<string, PoiItem>();
    for (const p of [...candidates, ...foodPool]) poolMap.set(p.id, p);
    for (const day of plan.days) for (const stop of day.stops) poolMap.set(stop.poi.id, stop.poi);
    plan.poiPool = Array.from(poolMap.values());
    attachWarnings();

    const saved = this.repo.save(plan);
    emit('plan_sync', { plan: saved });
    emit('done', { planId: saved.id, plan: saved });
    return saved;
  }

  // ======================================================================
  // 1. 理解需求
  // ======================================================================

  private async understand(prompt: string, options?: GenerateOptions): Promise<Understanding> {
    const text = (prompt || '').trim();
    if (!text) throw new TripPlanError('请先输入出行需求，例如「广州 半天，带 10 个月宝宝，预算 300」。');

    const rule = this.engine.parseConstraints(text);
    const override =
      typeof options?.budgetOverride === 'number' && options.budgetOverride >= 50
        ? Math.round(options.budgetOverride)
        : null;
    if (override != null) {
      rule.budget = override;
      rule.budgetSpecified = true;
    }
    const llmReady = options?.mode !== 'demo' && this.getLlmConfig();

    let parsed: Record<string, unknown> | null = null;
    let llmError = '';
    if (llmReady) {
      const previous = (options?.previousSpots || []).filter(Boolean).slice(0, 20);
      const system =
        '你负责把用户的一句出行需求拆成结构化 JSON。只提取用户说了的内容，没说的填 null 或空数组，不要替用户编造偏好。' +
        '只输出一个 JSON 对象，字段如下：\n' +
        '- city: string | null（目的地城市，不带"市"；没提就填 null）\n' +
        '- days: number | null（1~7 的整数；半天填 1）\n' +
        '- halfDay: boolean（只玩半天/一个上午/一个下午）\n' +
        '- startTime: string | null（出发时间 "HH:MM"；说"下午"填 "14:00"，没提填 null）\n' +
        '- adults: number | null, seniors: number | null, kids: number | null（人数；婴儿、宝宝都算 kids）\n' +
        '- travelerNote: string | null（孩子或老人的关键情况，如"10 个月宝宝，需要推车和母婴室"）\n' +
        '- budget: number | null（总预算，人民币整数；1w/1万=10000；没提填 null）\n' +
        '- pace: "relaxed" | "balanced" | "packed" | null\n' +
        '- transport: "drive" | "public" | null（说有车/自驾/开车填 drive；说坐地铁公交/没车填 public）\n' +
        '- mustInclude: string[]（用户点名要去的具体地点）\n' +
        '- avoid: string[]（用户明确不想去的地点或类型）\n' +
        '- meals: "auto" | "none"（用户明确说不用安排吃饭才填 none）\n' +
        '- lodging: "auto" | "none"（用户明确说不用安排住宿、住家里、酒店已订好才填 none）\n' +
        '- spendUp: boolean（用户明确表示要把预算花够、花完、不用省钱才填 true，否则 false）\n' +
        '- otherRequirements: string[]（上面字段装不下、且用户原话里确实写了的其他要求，保留原话；没有就填空数组）\n' +
        '- searchKeywords: string[]（5~8 个用于在地图上搜索候选地点的词。其中 2~4 个是这座城市里最适合这组人、这个预算的具体地点名称（地标、景区、乐园等），' +
        '其余是贴合需求的地点类型词。不要假设用户没提过的兴趣：没说购物就不要搜商场，没带孩子就不要搜亲子；' +
        '用户没有特别偏好时，就用这座城市最有代表性的地标、景区、博物馆。不要带城市名前缀）\n' +
        '- foodKeywords: string[]（1~3 个餐厅搜索词，贴合人群、口味和预算）\n' +
        (previous.length > 0
          ? `\n用户上一次看到的方案包含这些地点：${previous.join('、')}。` +
            '只有当用户这次明确表示要换一批、不要重复、不想去这些地方时，才把它们放进 avoid；否则忽略。'
          : '');
      try {
        parsed = await this.callLlmJson(system, text, 0.1);
      } catch (err) {
        llmError = (err as Error)?.message || '未知错误';
        console.warn('[wayplay] 需求理解调用模型失败：', llmError);
      }
    }

    if (!parsed) {
      if (!rule.city) {
        throw new TripPlanError(
          llmReady
            ? `AI 暂时没有响应（${llmError}），并且没能从文字里识别出城市。请稍后再试，或把城市写在最前面。`
            : '没有识别到目的地城市，请写明要去哪里，例如「广州 半天，带 10 个月宝宝」。',
        );
      }
      rule.warnings = [
        llmReady
          ? `AI 暂时没有响应（${llmError}），这次只按关键词理解了城市、天数、人数和预算，其他要求没有生效。`
          : '未配置 AI 模型，只按关键词理解了城市、天数、人数和预算，其他要求没有生效。',
      ];
      return { constraints: rule, searchKeywords: this.defaultKeywords(rule), foodKeywords: [] };
    }

    const city =
      typeof parsed.city === 'string' && parsed.city.trim() ? parsed.city.trim().replace(/市$/, '') : rule.city;
    if (!city) {
      throw new TripPlanError('没有识别到目的地城市，请写明要去哪里，例如「广州 半天，带 10 个月宝宝」。');
    }

    const intOr = (v: unknown, def: number, min: number, max: number) => {
      const n = Number(v);
      return v != null && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : def;
    };
    const rawDays = Number(parsed.days);
    const halfDay = parsed.halfDay === true || (rawDays > 0 && rawDays < 1);
    const days = halfDay ? 1 : intOr(parsed.days, rule.days, 1, 7);

    // 预算以原文里能直接读出的数字为准，避免模型把「1w」读成 1
    const explicit = override ?? parseBudgetFromPrompt(text);
    const llmBudget = Number(parsed.budget);
    const budget = explicit ?? (parsed.budget != null && Number.isFinite(llmBudget) && llmBudget >= 50 ? Math.round(llmBudget) : null);

    let dayStartMin: number | undefined;
    if (typeof parsed.startTime === 'string') {
      const m = parsed.startTime.match(/^(\d{1,2}):(\d{2})$/);
      if (m) dayStartMin = Number(m[1]) * 60 + Number(m[2]);
    }

    const kids = intOr(parsed.kids, rule.travelers.kids, 0, 10);
    const seniors = intOr(parsed.seniors, rule.travelers.seniors, 0, 10);
    const pace =
      parsed.pace === 'relaxed' || parsed.pace === 'balanced' || parsed.pace === 'packed'
        ? parsed.pace
        : kids > 0 || seniors > 0
        ? 'relaxed'
        : 'balanced';

    const constraints: TripConstraints = {
      prompt: text,
      city,
      days,
      halfDay,
      travelers: { adults: intOr(parsed.adults, rule.travelers.adults, 1, 10), seniors, kids },
      budget: budget ?? 0,
      budgetSpecified: budget != null,
      pace,
      transport: parsed.transport === 'drive' || parsed.transport === 'public' ? parsed.transport : rule.transport,
      dayStartMin,
      travelerNote:
        typeof parsed.travelerNote === 'string' && parsed.travelerNote.trim()
          ? parsed.travelerNote.trim()
          : undefined,
      mustInclude: strList(parsed.mustInclude, 6),
      avoid: strList(parsed.avoid, 20),
      meals: parsed.meals === 'none' ? 'none' : 'auto',
      lodging: parsed.lodging === 'none' || rule.lodging === 'none' ? 'none' : 'auto',
      spendUp: parsed.spendUp === true || rule.spendUp === true,
      otherRequirements: strList(parsed.otherRequirements, 6),
      parsedBy: 'llm',
    };

    const searchKeywords = strList(parsed.searchKeywords, 6);
    return {
      constraints,
      searchKeywords: Array.from(new Set([...searchKeywords, ...this.defaultKeywords(constraints)])).slice(0, 10),
      foodKeywords: strList(parsed.foodKeywords, 3),
    };
  }

  /**
   * 不依赖模型也一定会搜的词：通用的「景点」保证代表性地点在候选里，
   * 再按同行人群的构成（不是按原话里的字眼）补充适合他们的类型。
   */
  private defaultKeywords(c: TripConstraints): string[] {
    const base = ['景点'];
    if (c.travelers.kids > 0) base.push('亲子乐园', '儿童公园');
    if (c.travelers.seniors > 0) base.push('公园');
    if (c.travelers.kids === 0 && c.travelers.seniors === 0) base.push('博物馆');
    // 想把预算花够时，保证候选里有收费的体验项目可选
    if (this.wantsSpendUp(c)) base.push('主题乐园', '海洋馆');
    return base;
  }

  private describe(c: TripConstraints): string {
    const parts = [c.city, c.halfDay ? '半天' : `${c.days} 天`, this.formatTravelers(c)];
    if (c.budgetSpecified !== false) parts.push(`预算 ¥${c.budget}`);
    if (c.transport === 'drive') parts.push('自驾');
    if (c.transport === 'public') parts.push('公共交通');
    return parts.join(' · ');
  }

  private formatTravelers(c: TripConstraints): string {
    const parts: string[] = [];
    if (c.travelers.adults > 0) parts.push(`${c.travelers.adults} 成人`);
    if (c.travelers.seniors > 0) parts.push(`${c.travelers.seniors} 长辈`);
    if (c.travelers.kids > 0) parts.push(`${c.travelers.kids} 儿童`);
    return parts.join(' + ');
  }

  // ======================================================================
  // 2. 找候选
  // ======================================================================

  private async loadCandidates(
    c: TripConstraints,
    keywords: string[],
    warnings: string[],
  ): Promise<{ candidates: PoiItem[]; mustPois: PoiItem[] }> {
    const avoid = c.avoid || [];
    const isAvoided = (p: PoiItem) => avoid.some((a) => nameMatches(p.name, a));

    const [chunks, mustLookups] = await Promise.all([
      Promise.all(keywords.map((kw) => this.mapProvider.searchPois(c.city, kw, 'attraction'))),
      Promise.all(
        (c.mustInclude || []).map(async (name) => ({
          name,
          poi: await this.mapProvider.findPoiByName(c.city, name, 'attraction'),
        })),
      ),
    ]);

    const mustPois: PoiItem[] = [];
    for (const { name, poi } of mustLookups) {
      if (poi) mustPois.push(poi);
      else warnings.push(`没有在地图上找到你点名的「${name}」。`);
    }

    // 各关键词结果轮流取，保证每类都有代表，而不是被第一个关键词占满
    const seenId = new Set<string>();
    const seenName = new Set<string>();
    const candidates: PoiItem[] = [];
    const add = (p: PoiItem | undefined) => {
      if (!p || seenId.has(p.id) || seenName.has(p.name)) return;
      if (p.category === 'food' || p.category === 'hotel' || p.category === 'rest') return;
      if (!Number.isFinite(p.lng) || !Number.isFinite(p.lat) || isAvoided(p)) return;
      seenId.add(p.id);
      seenName.add(p.name);
      candidates.push(p);
    };
    mustPois.forEach(add);
    const longest = Math.max(0, ...chunks.map((ch) => ch.length));
    for (let i = 0; i < longest && candidates.length < MAX_CANDIDATES; i++) {
      for (const ch of chunks) {
        if (candidates.length >= MAX_CANDIDATES) break;
        add(ch[i]);
      }
    }

    // 离线兜底：只有重庆有内置地点（内置库按关键词搜到的很少，直接整库作为候选）
    if (candidates.length < 8 && c.city === '重庆') {
      this.mapProvider.getSeedPool().forEach(add);
      if (candidates.length > 0 && this.mapProvider.hasWebKey()) {
        warnings.push('地图服务暂时不可用，这次使用的是内置的重庆地点库。');
      }
    }
    return { candidates, mustPois };
  }

  private centerOf(pool: PoiItem[]): [number, number] {
    const lng = pool.reduce((s, p) => s + p.lng, 0) / pool.length;
    const lat = pool.reduce((s, p) => s + p.lat, 0) / pool.length;
    return [Number(lng.toFixed(5)), Number(lat.toFixed(5))];
  }

  // ======================================================================
  // 3. 选点
  // ======================================================================

  private mealsPerDay(c: TripConstraints): { lunch: boolean; dinner: boolean } {
    if (c.meals === 'none') return { lunch: false, dinner: false };
    const dayStart = c.dayStartMin ?? 540;
    return { lunch: dayStart < 12 * 60 + 30, dinner: !c.halfDay || dayStart >= 13 * 60 };
  }

  private eaters(c: TripConstraints): number {
    return c.travelers.adults + c.travelers.seniors * 0.9 + c.travelers.kids * 0.5;
  }

  /** 门票（含景点间交通）可用的预算上限；用户没提预算时返回 null */
  private ticketBudget(c: TripConstraints): number | null {
    if (c.budgetSpecified === false) return null;
    const m = this.mealsPerDay(c);
    const meals = ((m.lunch ? 1 : 0) + (m.dinner ? 1 : 0)) * c.days;
    const lodging = this.lodgingTarget(c);
    return Math.max(
      0,
      Math.round(c.budget - meals * this.eaters(c) * MEAL_RESERVE_PER_PERSON - (lodging ? lodging.total : 0)),
    );
  }

  private wantsSpendUp(c: TripConstraints): boolean {
    return c.spendUp === true && c.budgetSpecified !== false;
  }

  /**
   * 多日行程的住宿目标：住几晚、几间、每间每晚大约什么价位。
   * 不需要住宿（单日 / 用户说不用）返回 null；预算连最便宜一档都不够时 nightly 为 0。
   */
  private lodgingTarget(c: TripConstraints): { nights: number; rooms: number; nightly: number; total: number } | null {
    if (c.days <= 1 || c.lodging === 'none') return null;
    const nights = c.days - 1;
    const rooms = Math.max(1, Math.ceil((c.travelers.adults + c.travelers.seniors) / 2));
    if (c.budgetSpecified === false) return { nights, rooms, nightly: 320, total: 320 * nights * rooms };

    const heads = Math.max(1, c.travelers.adults + c.travelers.seniors + c.travelers.kids);
    const perPersonPerDay = c.budget / c.days / heads;
    // 住宿最多占总预算的 45%
    const cap = (c.budget * 0.45) / nights / rooms;
    const wanted = this.wantsSpendUp(c)
      ? cap
      : perPersonPerDay >= 1500
      ? 2000
      : perPersonPerDay >= 700
      ? 1100
      : perPersonPerDay >= 350
      ? 500
      : perPersonPerDay >= 180
      ? 320
      : 220;
    const nightly = HOTEL_TIERS.find((t) => t <= Math.min(wanted, cap)) || 0;
    return { nights, rooms, nightly, total: nightly * nights * rooms };
  }

  /** 在所有游玩点的中心附近选一家价位最接近目标的酒店（全程住同一家） */
  private async pickHotel(spots: PoiItem[], nightly: number): Promise<PoiItem | undefined> {
    if (spots.length === 0) return undefined;
    const [lng, lat] = this.centerOf(spots);
    const pools = await Promise.all([
      this.mapProvider.searchHotels(lng, lat, '酒店', 6000),
      nightly >= 1100 ? this.mapProvider.searchHotels(lng, lat, '五星级酒店', 12000) : Promise.resolve([]),
    ]);
    const seen = new Set<string>();
    const pool = pools.flat().filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
    if (pool.length === 0) return undefined;
    const affordable = pool.filter((p) => p.avgCost <= nightly * 1.1);
    const score = (p: PoiItem) =>
      p.rating - (Math.abs(p.avgCost - nightly) / nightly) * 4 - (haversineM(lng, lat, p.lng, p.lat) / 1000) * 0.12;
    return (affordable.length > 0 ? affordable : pool).sort((a, b) => score(b) - score(a))[0];
  }

  /**
   * 住处定下来后，把每天的游玩顺序按「从哪出发、回到哪」重新理顺，让相邻两天接得上：
   * 第 1 天最后回酒店，中间几天从酒店出发再回酒店，最后一天从酒店出发。
   * 每天最多五六个点，直接枚举所有顺序取总路程最短的。晚间项目仍固定排在最后。
   */
  private orderAroundHotel(selection: DaySelection[], hotel: PoiItem): void {
    const km = (a: { lng: number; lat: number }, b: { lng: number; lat: number }) =>
      haversineM(a.lng, a.lat, b.lng, b.lat);
    selection.forEach((sel, di) => {
      const daytime = sel.stops.filter((x) => !x.evening);
      const evening = sel.stops.filter((x) => x.evening);
      if (daytime.length < 2 || daytime.length > 7) return;
      const startAtHotel = di > 0;
      // 晚上有项目时，白天的最后一站后面接的是晚间项目，不是酒店
      const endPoint = evening.length > 0 ? evening[0].poi : di < selection.length - 1 ? hotel : null;

      let best: typeof daytime = daytime;
      let bestLen = Infinity;
      const walk = (path: typeof daytime, rest: typeof daytime, len: number) => {
        if (len >= bestLen) return;
        if (rest.length === 0) {
          const total = len + (endPoint ? km(path[path.length - 1].poi, endPoint) : 0);
          if (total < bestLen) {
            bestLen = total;
            best = path;
          }
          return;
        }
        rest.forEach((next, i) => {
          const from = path.length > 0 ? path[path.length - 1].poi : startAtHotel ? hotel : null;
          walk([...path, next], [...rest.slice(0, i), ...rest.slice(i + 1)], len + (from ? km(from, next.poi) : 0));
        });
      };
      walk([], daytime, 0);
      sel.stops = [...best, ...evening];
    });
  }

  private maxStopsPerDay(c: TripConstraints): number {
    if (c.halfDay) return c.pace === 'packed' ? 3 : 2;
    return c.pace === 'relaxed' ? 3 : c.pace === 'packed' ? 5 : 4;
  }

  /** 同一天内，任一点离当天第一个点的最大直线距离 */
  private maxSpreadKm(c: TripConstraints): number {
    if (c.transport === 'drive') return c.halfDay ? 20 : 35;
    return c.halfDay || c.pace === 'relaxed' ? 10 : 18;
  }

  private async selectStops(
    c: TripConstraints,
    candidates: PoiItem[],
    mustPois: PoiItem[],
    warnings: string[],
  ): Promise<DaySelection[]> {
    const maxPerDay = this.maxStopsPerDay(c);
    const spreadKm = this.maxSpreadKm(c);
    const mustIds = new Set(mustPois.map((p) => p.id));
    const ticketBudget = this.ticketBudget(c);
    const minPerDay = c.halfDay ? 1 : Math.min(maxPerDay, c.pace === 'relaxed' ? 2 : c.pace === 'packed' ? 4 : 3);

    let raw: Record<string, unknown> | null = null;
    if (c.parsedBy === 'llm' && this.getLlmConfig()) {
      const list = candidates
        .map(
          (p, i) =>
            `${i + 1}|${p.name}|${p.district}|${p.tags.join('/') || '-'}|评分${p.rating}|` +
            `${p.avgCost > 0 ? `这组人合计约¥${this.engine.calcStopCost(p, c.travelers)}` : p.costUnknown ? '门票未知' : '免费'}|${p.indoor ? '室内' : '户外'}|` +
            `${p.lng.toFixed(3)},${p.lat.toFixed(3)}`,
        )
        .join('\n');
      const brief = {
        原话: c.prompt,
        城市: c.city,
        时长: c.halfDay ? '半天' : `${c.days} 天`,
        出发时间: formatMinutes(c.dayStartMin ?? 540),
        同行: this.formatTravelers(c),
        人群说明: c.travelerNote || null,
        预算:
          ticketBudget != null
            ? `总预算 ¥${c.budget}（人均每天约 ¥${Math.round(c.budget / c.days / Math.max(1, c.travelers.adults + c.travelers.seniors + c.travelers.kids))}），其中所选地点的花费合计不能超过 ¥${ticketBudget}`
            : '未提',
        节奏: c.pace,
        出行方式: c.transport === 'drive' ? '自驾' : c.transport === 'public' ? '公共交通' : '未提',
        必须包含: c.mustInclude || [],
        不想去: c.avoid || [],
        其他要求: c.otherRequirements || [],
      };
      // 输出用扁平结构：实测该模型服务在 JSON 模式下输出「数组里套对象数组」会写坏
      const example = JSON.stringify({
        needs: '先用一句话写出这组人最需要什么样的地点',
        themes: ['老城骑楼与早茶'],
        picks: [
          { day: 1, id: 3, why: '一句话说明为什么适合他们', minutes: 90, evening: false, ticket: 0 },
          { day: 1, id: 17, why: '一句话说明为什么适合他们', minutes: 60, evening: true, ticket: 80 },
        ],
        unmet: [],
      });
      const system =
        '你是熟悉当地的旅行规划师。请按用户需求，从候选地点里挑选并排好顺序。先想清楚这组人最需要什么（写进 needs），再选点。\n' +
        '规则：\n' +
        '1. 只能用候选列表里的序号（id），不能添加列表外的地点；不要选餐厅，吃饭另行安排。\n' +
        `2. 每天 ${minPerDay} 到 ${maxPerDay} 个地点${c.halfDay ? '' : '，把上午、下午（以及合适的话晚上）都安排上'}；同一天的地点彼此直线距离不超过 ${spreadKm} 公里（每行末尾是经纬度），顺序要顺路。\n` +
        '3. 每个地点都要适合这组人：带婴幼儿要能推车、少台阶、最好是室内或有母婴设施；有老人要少走路少爬坡。' +
        '名字或类型明显不合适的不要选（例如给婴儿排寺庙、陵园、纪念馆、夜游、刺激类游乐项目）。\n' +
        '4. 预算是上限，不是越省越好：所选地点花费合计不能超过需求里给出的上限；人均每天预算充裕（约 ¥500 以上）说明用户愿意为好的体验付费，' +
        '应优先选这座城市最值得的付费体验，而不是只挑免费的。\n' +
        (this.wantsSpendUp(c) && ticketBudget != null
          ? `用户明确要求把预算花够：每天至少安排一个门票较贵、体验好的收费项目（主题乐园、海洋馆、动物园、登塔观光、演出、游船等），` +
            `所选地点花费合计尽量接近上限 ¥${ticketBudget}；不要选免费的广场、普通公园和普通商场来凑数。\n`
          : '') +
        '5. 只适合晚上的项目（夜游、夜景、灯光秀、演出）把 evening 设为 true 并排在当天最后；半天行程且不是下午出发时不要选这类项目；带婴幼儿或老人时，除非用户自己提出，否则不要安排晚间项目。其余为 false。\n' +
        '6. "必须包含"里的地点一定要排进去；"不想去"里的地点或类型一律不选。\n' +
        '9. ticket 填成人门票的大致单价（元，数字）：免费开放的填 0；知名景点请按你了解的常见票价填；只有完全没有概念时才填 null。\n' +
        '7. 优先选这座城市值得专程去的地方；普通商场只在确实符合需求时才选（例如带婴儿需要室内和母婴室）。\n' +
        '8. 每天都必须从候选里选出最合适的地点，不能留空。只有当用户明确提出的某条要求在候选里完全找不到对应地点时，才把它简短写进 unmet；否则 unmet 为空数组。\n' +
        `只输出一个 JSON 对象，不要 Markdown。共 ${c.days} 天，day 从 1 开始，picks 按游玩先后排列，themes 每天一条。格式与下面的例子一致：\n${example}`;
      try {
        raw = await this.callLlmJson(system, `用户需求：${JSON.stringify(brief)}\n\n候选地点（序号|名称|区|类型|评分|花费|室内外|经纬度）：\n${list}`, 0.2);
      } catch (err) {
        const msg = (err as Error)?.message || '未知错误';
        console.warn('[wayplay] 选点调用模型失败：', msg);
        warnings.push(`AI 选点没有响应（${msg}），这次是按评分和距离自动挑的，可能不完全贴合你的要求。`);
      }
    }

    const result: DaySelection[] = [];
    const used = new Set<string>();

    if (raw && Array.isArray(raw.picks)) {
      const dropped: string[] = [];
      const themes = strList(raw.themes, c.days).map((t) => t.replace(/^第\s*\d+\s*天[：:，,\s]*/, ''));
      for (let di = 0; di < c.days; di++) result.push({ theme: themes[di], stops: [] });
      for (const s of raw.picks as Array<Record<string, unknown>>) {
        const sel = result[Math.round(Number(s?.day)) - 1];
        const poi = candidates[Math.round(Number(s?.id)) - 1];
        if (!sel || !poi || used.has(poi.id) || sel.stops.length >= maxPerDay) continue;
        const anchor = sel.stops[0]?.poi;
        if (anchor && !mustIds.has(poi.id)) {
          const km = haversineM(anchor.lng, anchor.lat, poi.lng, poi.lat) / 1000;
          if (km > spreadKm) {
            dropped.push(poi.name);
            continue;
          }
        }
        used.add(poi.id);
        const stay = Number(s?.minutes);
        // 地图上没有价格的景点：采用模型给出的门票价并标记为估算；模型也不确定就保持未知
        let pickedPoi = poi;
        if (poi.costUnknown && s?.ticket != null && Number.isFinite(Number(s.ticket))) {
          const ticket = Math.max(0, Math.min(2000, Math.round(Number(s.ticket))));
          pickedPoi = { ...poi, avgCost: ticket, costUnknown: undefined, costEstimated: ticket > 0 ? true : undefined };
        }
        sel.stops.push({
          poi: pickedPoi,
          reason: typeof s?.why === 'string' && s.why.trim() ? s.why.trim() : undefined,
          stayMin: Number.isFinite(stay) && stay >= 20 ? Math.min(300, Math.round(stay)) : undefined,
          evening: s?.evening === true,
        });
      }
      if (dropped.length > 0) {
        warnings.push(`「${dropped.join('、')}」离当天其他地点太远，已去掉。`);
      }
      for (const u of strList(raw.unmet, 5)) warnings.push(`没能满足：${u}`);
    }

    // 模型不可用或一个点都没选出来：按评分 + 就近成团兜底
    if (result.length === 0 || result.every((d) => d.stops.length === 0)) {
      if (raw) {
        warnings.push('AI 选点返回的结果无法使用，这次是按评分和距离自动挑的，可能不完全贴合你的要求。');
      }
      result.length = 0;
      used.clear();
      // 有老人孩子时先排除陡坡和不友好的点（剩余不够再放宽）
      const sensitive = hasSensitiveTravelers(c.travelers);
      const gentle = candidates.filter((p) => p.slopeLevel < 3 && (!c.travelers.seniors || p.seniorFriendly) && (!c.travelers.kids || p.kidFriendly));
      const base = sensitive && gentle.length >= c.days * 2 ? gentle : candidates;
      const ranked = [...base].sort((a, b) => b.rating - a.rating);
      const perDay = Math.min(maxPerDay, c.halfDay ? 2 : 3);
      for (let di = 0; di < c.days; di++) {
        const seed = mustPois.find((p) => !used.has(p.id)) || ranked.find((p) => !used.has(p.id));
        const sel: DaySelection = { stops: [] };
        if (seed) {
          const cluster = [seed, ...ranked.filter((p) => p.id !== seed.id)]
            .filter((p) => !used.has(p.id))
            .filter((p) => haversineM(seed.lng, seed.lat, p.lng, p.lat) / 1000 <= spreadKm)
            .slice(0, perDay);
          for (const poi of cluster) {
            used.add(poi.id);
            sel.stops.push({ poi });
          }
        }
        result.push(sel);
      }
    }

    // 用户点名的地点必须出现：模型漏掉时补进离它最近的一天
    for (const must of mustPois) {
      if (used.has(must.id)) continue;
      let bestDay = 0;
      let bestKm = Infinity;
      result.forEach((d, i) => {
        const anchor = d.stops[0]?.poi;
        const km = anchor ? haversineM(anchor.lng, anchor.lat, must.lng, must.lat) / 1000 : 0;
        if (km < bestKm) {
          bestKm = km;
          bestDay = i;
        }
      });
      used.add(must.id);
      result[bestDay].stops.push({ poi: must, reason: '你点名要去的地方' });
    }

    // 顺序用确定性规则理顺：白天的点从第一个出发依次去最近的下一个，晚间项目固定排在最后
    for (const sel of result) {
      const daytime = sel.stops.filter((x) => !x.evening);
      const ordered = daytime.splice(0, 1);
      while (daytime.length > 0) {
        const last = ordered[ordered.length - 1].poi;
        let best = 0;
        for (let i = 1; i < daytime.length; i++) {
          if (
            haversineM(last.lng, last.lat, daytime[i].poi.lng, daytime[i].poi.lat) <
            haversineM(last.lng, last.lat, daytime[best].poi.lng, daytime[best].poi.lat)
          ) {
            best = i;
          }
        }
        ordered.push(...daytime.splice(best, 1));
      }
      sel.stops = [...ordered, ...sel.stops.filter((x) => x.evening)];
    }


    return result;
  }

  // ======================================================================
  // 4. 配餐
  // ======================================================================

  private async addMeals(
    plan: TripPlan,
    foodKeywords: string[],
    foodPool: PoiItem[],
    emitAction: (payload: AgentActionEvent) => void,
    lodgingCost = 0,
  ): Promise<number> {
    const c = plan.constraints;
    const spendUp = this.wantsSpendUp(c);
    const { lunch: wantLunch, dinner: wantDinner } = this.mealsPerDay(c);
    const mealsPerDay = (wantLunch ? 1 : 0) + (wantDinner ? 1 : 0);
    if (mealsPerDay === 0) return 0;

    // 每顿饭的人均目标：预算扣掉门票后平摊；没提预算就按大众消费
    const eaters = this.eaters(c);
    const ticketCost = plan.summary.totalCost;
    // 每顿饭的人均目标：按预算档次取一个常见水平，但不超过「剩余预算平摊到每顿」的八成
    const heads = Math.max(1, c.travelers.adults + c.travelers.seniors + c.travelers.kids);
    const perPersonPerDay = c.budgetSpecified !== false ? c.budget / c.days / heads : 0;
    const typical = perPersonPerDay >= 2000 ? 400 : perPersonPerDay >= 800 ? 200 : 80;
    const remainingPerMeal = (share: number) =>
      Math.round(((c.budget - ticketCost - lodgingCost) * share) / (mealsPerDay * c.days) / Math.max(1, eaters));
    // 想把预算花够时，餐标直接按剩余预算平摊（封顶 800），不再套用「常见水平」
    const targetPerPerson =
      c.budgetSpecified === false
        ? typical
        : spendUp
        ? Math.max(20, Math.min(800, remainingPerMeal(0.95)))
        : Math.max(20, Math.min(typical, remainingPerMeal(0.8)));

    const avoid = c.avoid || [];
    const usedFood = new Set<string>();
    const sensitive = hasSensitiveTravelers(c.travelers);
    let count = 0;

    const pick = async (anchor: PoiItem, keywordIdx: number): Promise<PoiItem | undefined> => {
      // 用户只提了一种口味时，和普通餐厅交替，避免顿顿都是同一种
      const keywords = foodKeywords.length === 1 ? ['餐厅', foodKeywords[0]] : foodKeywords;
      const keyword = keywords.length > 0 ? keywords[keywordIdx % keywords.length] : '餐厅';
      let pool = await this.mapProvider.searchNearbyPois(anchor.lng, anchor.lat, keyword, 'food', 2500);
      if (pool.length < 3) {
        pool = [...pool, ...(await this.mapProvider.searchNearbyPois(anchor.lng, anchor.lat, '餐厅', 'food', 4000))];
      }
      // 餐标较高时，常规搜索多是大众餐厅，再补搜一批价位更高的类型
      if (targetPerPerson >= 200) {
        pool = [
          ...pool,
          ...(await this.mapProvider.searchNearbyPois(anchor.lng, anchor.lat, '海鲜酒楼|西餐厅|日本料理', 'food', 5000)),
        ];
      }
      if (pool.length === 0) {
        // 离线（重庆内置库）兜底
        pool = (plan.constraints.city === '重庆' ? this.mapProvider.getSeedPool() : []).filter(
          (p) => p.category === 'food' && haversineM(anchor.lng, anchor.lat, p.lng, p.lat) <= 6000,
        );
      }
      foodPool.push(...pool);
      const options = pool.filter((p) => !usedFood.has(p.id) && !avoid.some((a) => nameMatches(p.name, a)));
      if (options.length === 0) return undefined;
      const score = (p: PoiItem) => {
        const km = haversineM(anchor.lng, anchor.lat, p.lng, p.lat) / 1000;
        const overBudget = Math.max(0, p.avgCost - targetPerPerson) / Math.max(20, targetPerPerson);
        const underBudget = Math.max(0, targetPerPerson - p.avgCost) / Math.max(20, targetPerPerson);
        const friendly = sensitive && p.tags.some((t) => /不辣|清汤|老少|家常|粤菜|茶餐厅|亲子/.test(t)) ? 0.6 : 0;
        return (
          p.rating * 1.5 + friendly - km * (spendUp ? 0.4 : 0.8) - overBudget * 4 - underBudget * (spendUp ? 4 : 0.8)
        );
      };
      return options.sort((a, b) => score(b) - score(a))[0];
    };

    for (let di = 0; di < plan.days.length; di++) {
      if (plan.days[di].stops.length === 0) continue;
      const insertMeal = async (kind: 'lunch' | 'dinner', keywordIdx: number) => {
        const day = plan.days[di];
        const earliest = kind === 'lunch' ? LUNCH_EARLIEST_MIN : DINNER_EARLIEST_MIN;
        // 放在「结束时已到饭点的第一个点」之后；都没到饭点就排在白天最后一个点之后（晚间项目之前）
        const isEvening = (s: TripStop) => s.poi.category !== 'food' && (s.earliestMin ?? 0) >= EVENING_EARLIEST_MIN;
        const firstEvening = day.stops.findIndex(isEvening);
        const dayEnd = firstEvening >= 0 ? firstEvening - 1 : day.stops.length - 1;
        // 排在哪个点之后：挑「离饭点最近」的位置——太早要干等，太晚就饿过头（比如上一个点要逛到下午四点）
        const ideal = earliest + 45;
        let after = Math.max(0, dayEnd);
        let bestCost = Infinity;
        const lastFood = day.stops.map((s) => s.poi.category).lastIndexOf('food');
        for (let i = Math.max(0, lastFood + 1); i <= dayEnd; i++) {
          const s = day.stops[i];
          if (s.poi.category === 'food') continue;
          if (s.depart && i === 0 && dayEnd > 0) continue; // 刚从酒店出发，不在这里吃
          const end = s.startMin + s.durationMin;
          const cost = end < earliest ? earliest - end : Math.max(0, end - ideal) * 1.5;
          if (cost < bestCost) {
            bestCost = cost;
            after = i;
          }
        }
        // 当天只有晚间项目时，饭排在它前面
        const insertAt = firstEvening === 0 ? 0 : after + 1;
        // 找餐厅的参照点：优先用还没吃过饭的景点，避免午餐晚餐挤在同一处
        let anchorIdx = after;
        if (day.stops[anchorIdx].poi.category === 'food') {
          if (firstEvening >= 0) anchorIdx = firstEvening;
          else {
            for (let i = after; i >= 0; i--) {
              if (day.stops[i].poi.category !== 'food') {
                anchorIdx = i;
                break;
              }
            }
          }
        }
        const anchor = day.stops[firstEvening === 0 ? 0 : anchorIdx].poi;
        const poi = await pick(anchor, keywordIdx);
        if (!poi) return;
        usedFood.add(poi.id);
        const stop: TripStop = {
          stopId: uid('stop'),
          poi,
          startMin: earliest,
          durationMin: poi.durationMin,
          totalCost: 0,
          status: 'normal',
          addedBy: 'foodie',
          earliestMin: earliest,
          note: `${kind === 'lunch' ? '午餐' : '晚餐'} · 离「${anchor.name}」约 ${(
            haversineM(anchor.lng, anchor.lat, poi.lng, poi.lat) / 1000
          ).toFixed(1)} 公里`,
        };
        day.stops.splice(insertAt, 0, stop);
        plan.days[di] = this.engine.recalcDay(day, c);
        count++;
        emitAction({
          role: 'foodie',
          action: 'add_stop',
          dayIndex: di + 1,
          message: `第 ${di + 1} 天${kind === 'lunch' ? '午餐' : '晚餐'}：${poi.name}（人均约 ¥${poi.avgCost}）`,
          payload: { stop: plan.days[di].stops.find((s) => s.stopId === stop.stopId) || stop },
        });
      };
      if (wantLunch) await insertMeal('lunch', di * 2);
      if (wantDinner) await insertMeal('dinner', di * 2 + 1);
      emitAction({
        role: 'foodie',
        action: 'draw_route',
        dayIndex: di + 1,
        payload: { legs: plan.days[di].legs, dayIndex: di + 1 },
      });
    }
    return count;
  }

  // ======================================================================
  // 5. 校验：有老人/孩子时，把陡坡多台阶的点换成附近的平路点
  // ======================================================================

  private guardSlopes(
    plan: TripPlan,
    candidates: PoiItem[],
    emitAction: (payload: AgentActionEvent) => void,
  ): number {
    const c = plan.constraints;
    if (!hasSensitiveTravelers(c.travelers)) return 0;
    const mustNames = c.mustInclude || [];
    const used = new Set<string>();
    plan.days.forEach((d) => d.stops.forEach((s) => used.add(s.poi.id)));
    let adjusted = 0;

    for (let di = 0; di < plan.days.length; di++) {
      const day = plan.days[di];
      for (let si = 0; si < day.stops.length; si++) {
        const stop = day.stops[si];
        if (stop.poi.slopeLevel !== 3) continue;
        if (stop.poi.category === 'food' || stop.poi.category === 'hotel' || stop.poi.category === 'rest') continue;
        if (mustNames.some((m) => nameMatches(stop.poi.name, m))) {
          stop.status = 'warning';
          stop.note = `${stop.note ? `${stop.note}；` : ''}注意：这里坡陡台阶多，带老人孩子会比较累`;
          continue;
        }
        emitAction({
          role: 'stamina',
          action: 'flag_warning',
          dayIndex: day.dayIndex,
          message: `第 ${day.dayIndex} 天「${stop.poi.name}」坡陡台阶多，不适合老人孩子`,
          payload: { stopId: stop.stopId, poi: stop.poi, reason: '陡坡台阶' },
        });
        const alt = candidates
          .filter((p) => !used.has(p.id) && p.slopeLevel === 1 && p.seniorFriendly && p.kidFriendly)
          .map((p) => ({ p, km: haversineM(stop.poi.lng, stop.poi.lat, p.lng, p.lat) / 1000 }))
          .filter((x) => x.km <= 8)
          .sort((a, b) => a.km - b.km)[0]?.p;
        if (!alt) {
          stop.status = 'warning';
          stop.note = `${stop.note ? `${stop.note}；` : ''}注意：这里坡陡台阶多，附近没有找到更合适的替代`;
          continue;
        }
        used.add(alt.id);
        const oldName = stop.poi.name;
        day.stops[si] = {
          ...stop,
          poi: alt,
          durationMin: alt.durationMin,
          status: 'replaced',
          replacedFromName: oldName,
          addedBy: 'stamina',
          note: `原本是「${oldName}」，坡陡台阶多，换成了附近平路的「${alt.name}」`,
        };
        plan.days[di] = this.engine.recalcDay(day, c);
        adjusted++;
        emitAction({
          role: 'stamina',
          action: 'replace_stop',
          dayIndex: day.dayIndex,
          message: `已把「${oldName}」换成平路的「${alt.name}」`,
          payload: { stopId: stop.stopId, oldPoi: stop.poi, newStop: plan.days[di].stops[si] },
        });
        emitAction({
          role: 'stamina',
          action: 'draw_route',
          dayIndex: day.dayIndex,
          payload: { legs: plan.days[di].legs, dayIndex: day.dayIndex },
        });
      }
    }
    return adjusted;
  }

  // ======================================================================
  // 模型调用
  // ======================================================================

  private getLlmConfig(): { baseURL: string; model: string; apiKey: string } | null {
    const key = (this.configService?.get('ai.llm.default') as string) || 'qwen';
    const cfg = this.configService?.get(`ai.llm.models.${key}`) as
      | { baseURL?: string; model?: string; apiKey?: string }
      | undefined;
    if (!cfg?.apiKey || !cfg.baseURL || !cfg.model) return null;
    return { baseURL: cfg.baseURL, model: cfg.model, apiKey: cfg.apiKey };
  }

  /**
   * 调用模型并解析 JSON。返回内容不是完整合法的 JSON 时重试一次；
   * 仍失败就抛出带原因的错误，由调用方决定如何告知用户（不做"截一段能解析的"这类猜测）。
   */
  private async callLlmJson(system: string, user: string, temperature: number): Promise<Record<string, unknown>> {
    let lastError: Error = new Error('未知错误');
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.callLlmJsonOnce(system, user, temperature);
      } catch (err) {
        lastError = err as Error;
        console.warn(`[wayplay] 模型调用第 ${attempt + 1} 次失败：${lastError.message}`);
      }
    }
    throw lastError;
  }

  private async callLlmJsonOnce(system: string, user: string, temperature: number): Promise<Record<string, unknown>> {
    const cfg = this.getLlmConfig();
    if (!cfg) throw new Error('未配置模型');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 40000);
    try {
      const resp = await fetch(`${cfg.baseURL.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model: cfg.model,
          temperature,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        throw new Error(`模型服务返回 ${resp.status}${body ? `：${body.slice(0, 120)}` : ''}`);
      }
      const json = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const raw = (json.choices?.[0]?.message?.content || '').trim();
      if (process.env.WAYPLAY_DEBUG) console.log('[wayplay] 模型原始返回：', raw);
      const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      let parsed: unknown;
      try {
        parsed = JSON.parse(cleaned);
      } catch {
        throw new Error('模型返回的内容不是合法 JSON');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('模型返回的内容不是 JSON 对象');
      }
      return parsed as Record<string, unknown>;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw new Error('模型响应超时');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

export { formatMinutes };
