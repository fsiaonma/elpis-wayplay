export type StopCategory = 'attraction' | 'food' | 'hotel' | 'rest' | 'indoor_alt';
export type TransportMode = 'walk' | 'subway' | 'taxi' | 'drive';
export type AgentRole = 'planner' | 'router' | 'foodie' | 'stamina';
export type WeatherType = 'sunny' | 'rain';
export type StopStatus = 'normal' | 'warning' | 'replaced' | 'removed';

export interface Travelers {
  adults: number;
  seniors: number;
  kids: number;
}

export interface TripConstraints {
  prompt: string;
  city: string;
  days: number;
  halfDay?: boolean;
  travelers: Travelers;
  budget: number;
  pace: 'relaxed' | 'balanced' | 'packed';
  preferences?: string[];
  parsedBy?: 'llm' | 'rule';
  /** false 表示用户没提预算：此时 budget 为 0，不做超支判断 */
  budgetSpecified?: boolean;
  /** 用户明确的出行方式；未提及则由引擎按距离选择步行/地铁/打车 */
  transport?: 'drive' | 'public';
  /** 当天出发时间（距 00:00 的分钟数），默认 09:00 */
  dayStartMin?: number;
  /** 关于孩子/老人的补充说明，如「10 个月宝宝」 */
  travelerNote?: string;
  /** 用户点名要去的地方 */
  mustInclude?: string[];
  /** 用户明确不想去的地方或类型 */
  avoid?: string[];
  /** 是否安排正餐；用户明确说不用安排吃饭时为 'none' */
  meals?: 'auto' | 'none';
  /** 多日行程是否安排住宿；用户明确说不用（住家里、已订好）时为 'none' */
  lodging?: 'auto' | 'none';
  /** 用户明确希望把预算花够（花够 / 花完 / 不用省），而不只是当作上限 */
  spendUp?: boolean;
  /** 其他原话要求（无法结构化的部分），原样交给选点环节 */
  otherRequirements?: string[];
  /** 需要让用户看到的提示：没满足的要求、降级说明等 */
  warnings?: string[];
}

export interface PoiItem {
  id: string;
  name: string;
  category: StopCategory;
  lng: number;
  lat: number;
  address: string;
  rating: number;
  avgCost: number;
  durationMin: number;
  indoor: boolean;
  slopeLevel: 1 | 2 | 3;
  seniorFriendly: boolean;
  kidFriendly: boolean;
  district: string;
  tags: string[];
  openTime?: string;
  source: 'amap' | 'seed';
  /** 地图上查不到价格，avgCost 为 0 且未计入花费 */
  costUnknown?: boolean;
  /** avgCost 是估算值（地图上没有价格时由模型按常识给出），以现场为准 */
  costEstimated?: boolean;
}

export interface LegSegment {
  fromStopId: string;
  toStopId: string;
  mode: TransportMode;
  distanceM: number;
  durationMin: number;
  cost: number;
  steps: number;
  polyline: [number, number][];
}

export interface TripStop {
  stopId: string;
  poi: PoiItem;
  startMin: number;
  durationMin: number;
  totalCost: number;
  status: StopStatus;
  note?: string;
  addedBy?: AgentRole;
  replacedFromName?: string;
  /** 最早开始时间（正餐用：午餐不早于 11:30，晚餐不早于 17:30） */
  earliestMin?: number;
  /** 用户点名要去的地点：下雨重排、收紧预算时不会被替换或移除 */
  pinned?: boolean;
  /** 当天从住处出发的起点（排在当天第一个）：不停留、不计费，只为让路线从酒店接上 */
  depart?: boolean;
}

export interface DayMetrics {
  cost: number;
  steps: number;
  distanceM: number;
  staminaScore: number;
  overtime: boolean;
  endMin: number;
}

export interface TripDay {
  dayIndex: number;
  theme: string;
  weather: WeatherType;
  stops: TripStop[];
  legs: LegSegment[];
  metrics: DayMetrics;
  locked?: boolean;
}

export interface TripSummary {
  totalCost: number;
  budgetDiff: number;
  totalSteps: number;
  avgStamina: number;
  totalDistanceM: number;
}

export interface TripPlan {
  id: string;
  version: number;
  constraints: TripConstraints;
  days: TripDay[];
  summary: TripSummary;
  weatherSnapshots?: Record<number, TripDay>;
  /** 本城候选池：暴雨重排 / 预算收紧时使用，避免误用其他城市种子库 */
  poiPool?: PoiItem[];
  createdAt: string;
  updatedAt: string;
}

export interface WeatherReplanResult {
  plan: TripPlan;
  changes: {
    dayIndex: number;
    weather: WeatherType;
    replacedCount: number;
    upgradedLegs: number;
    costDelta: number;
    stepsDelta: number;
    replacedStopIds: string[];
    summaryText: string;
  };
}

export interface TightenResult {
  plan: TripPlan;
  actions: string[];
  savedCost: number;
}

export type AgentActionType =
  | 'focus'
  | 'add_stop'
  | 'draw_route'
  | 'flag_warning'
  | 'move_stop'
  | 'replace_stop'
  | 'insert_rest';

export interface AgentStatusEvent {
  role: AgentRole;
  state: 'thinking' | 'acting' | 'done';
  message: string;
}

export interface AgentActionEvent {
  role: AgentRole;
  action: AgentActionType;
  dayIndex: number;
  message?: string;
  payload: Record<string, unknown>;
}

export interface TripPreset {
  id: string;
  label: string;
  shortLabel: string;
  prompt: string;
  city: string;
  days: number;
  budget: number;
  tags: string[];
}
