/**
 * 30 秒快进播放器：将多日行程平滑插值为 0..1 的进度条
 */
export class PlaybackEngine {
  constructor(onFrame, onFinish) {
    this.onFrame = onFrame;
    this.onFinish = onFinish;
    this.durationMs = 30000;
    this.speed = 1;
    this.progress = 0; // 0..1
    this.playing = false;
    this.lastTs = 0;
    this.rafId = null;
    this.plan = null;
  }

  load(plan) {
    this.plan = plan;
    this.progress = 0;
  }

  start() {
    if (!this.plan || !this.plan.days || this.plan.days.length === 0) return;
    if (this.progress >= 0.999) this.progress = 0;
    this.playing = true;
    this.lastTs = performance.now();
    this.tick(this.lastTs);
  }

  pause() {
    this.playing = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  stop() {
    this.pause();
    this.progress = 0;
  }

  setSpeed(speed) {
    this.speed = speed === 2 ? 2 : 1;
  }

  seek(progress) {
    this.progress = Math.max(0, Math.min(1, progress));
    this.emitSample();
  }

  tick(ts) {
    if (!this.playing) return;
    // rAF 回调时间戳可能略早于 start() 时的 performance.now()，需避免 dt < 0 导致 dayIdx = -1
    const dt = Math.max(0, Math.min(250, ts - this.lastTs));
    this.lastTs = ts;
    this.progress = Math.max(0, this.progress + (dt * this.speed) / this.durationMs);

    if (this.progress >= 1) {
      this.progress = 1;
      this.emitSample();
      this.playing = false;
      if (this.onFinish) this.onFinish();
      return;
    }

    this.emitSample();
    this.rafId = requestAnimationFrame((next) => this.tick(next));
  }

  emitSample() {
    const plan = this.plan;
    if (!plan || !plan.days.length) return;

    const totalDays = plan.days.length;
    const progress = Math.max(0, Math.min(1, this.progress || 0));
    const scaled = progress * totalDays;
    const dayIdx = Math.max(0, Math.min(totalDays - 1, Math.floor(scaled)));
    const dayFrac = Math.max(0, Math.min(1, scaled - dayIdx));
    const day = plan.days[dayIdx];
    if (!day) return;

    const startMin = 9 * 60;
    const lastStopEnd =
      day.stops?.length > 0
        ? Math.max(...day.stops.map((s) => s.startMin + (s.durationMin || 60)))
        : startMin + 8 * 60;
    const metricsEnd = day.metrics?.endMin || lastStopEnd;
    // 行程若异常超时（如 endMin 跨日上千分钟），播放时间轴按最后一站收口
    const endMin = Math.max(
      startMin + 60,
      metricsEnd > 24 * 60 ? lastStopEnd : Math.max(lastStopEnd, metricsEnd),
    );
    const currentMin = startMin + (endMin - startMin) * dayFrac;

    // Accumulate previous days
    let costSoFar = 0;
    let stepsSoFar = 0;
    for (let i = 0; i < dayIdx; i++) {
      costSoFar += plan.days[i].metrics?.cost || 0;
      stepsSoFar += plan.days[i].metrics?.steps || 0;
    }

    let lng = day.stops[0]?.poi.lng || 106.562;
    let lat = day.stops[0]?.poi.lat || 29.556;
    let activeStop = day.stops[0] || null;
    let label = activeStop ? activeStop.poi.name.replace(/（.*?）/g, '').slice(0, 7) : '';

    // Find current position along stops & legs
    for (let i = 0; i < day.stops.length; i++) {
      const stop = day.stops[i];
      const stopEnd = stop.startMin + stop.durationMin;

      if (currentMin >= stop.startMin) {
        costSoFar += stop.totalCost || 0;
      }

      if (currentMin >= stop.startMin && currentMin <= stopEnd) {
        lng = stop.poi.lng;
        lat = stop.poi.lat;
        activeStop = stop;
        label = stop.poi.name.replace(/（.*?）/g, '').slice(0, 7);
        break;
      }

      const leg = day.legs?.[i];
      if (leg && i + 1 < day.stops.length) {
        const nextStop = day.stops[i + 1];
        if (currentMin > stopEnd && currentMin < nextStop.startMin) {
          const t = (currentMin - stopEnd) / Math.max(1, nextStop.startMin - stopEnd);
          const pt = this.samplePolyline(leg.polyline, t, [stop.poi.lng, stop.poi.lat], [nextStop.poi.lng, nextStop.poi.lat]);
          lng = pt[0];
          lat = pt[1];
          activeStop = nextStop;
          label = `前往 ${nextStop.poi.name.replace(/（.*?）/g, '').slice(0, 5)}`;
          costSoFar += Math.round((leg.cost || 0) * t);
          break;
        }
        if (currentMin >= nextStop.startMin) {
          costSoFar += leg.cost || 0;
        }
      }
    }

    stepsSoFar += Math.round((day.metrics?.steps || 0) * dayFrac);

    const skyPhase =
      currentMin < 10 * 60
        ? 'dawn'
        : currentMin < 16.5 * 60
        ? 'day'
        : currentMin < 19 * 60
        ? 'sunset'
        : 'night';

    if (this.onFrame) {
      this.onFrame({
        progress: this.progress,
        dayIndex: day.dayIndex,
        currentMin,
        lng,
        lat,
        costSoFar: Math.round(costSoFar),
        stepsSoFar: Math.round(stepsSoFar),
        activeStop,
        label,
        skyPhase,
      });
    }
  }

  samplePolyline(pts, t, fallbackFrom, fallbackTo) {
    if (!pts || pts.length < 2) {
      return [
        fallbackFrom[0] + (fallbackTo[0] - fallbackFrom[0]) * t,
        fallbackFrom[1] + (fallbackTo[1] - fallbackFrom[1]) * t,
      ];
    }
    const idxFloat = t * (pts.length - 1);
    const i = Math.min(pts.length - 2, Math.floor(idxFloat));
    const localT = idxFloat - i;
    return [
      pts[i][0] + (pts[i + 1][0] - pts[i][0]) * localT,
      pts[i][1] + (pts[i + 1][1] - pts[i][1]) * localT,
    ];
  }
}
