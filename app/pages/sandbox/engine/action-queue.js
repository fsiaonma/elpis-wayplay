/**
 * 前端 RTS 动作演出队列：避免后端 SSE 推得太快导致地图动画一闪而过
 */
export class ActionQueue {
  constructor(handler, options = {}) {
    this.handler = handler;
    this.defaultDelay = options.defaultDelay || 280;
    this.queue = [];
    this.running = false;
    this.aborted = false;
  }

  push(item, delayMs) {
    if (this.aborted) return;
    this.queue.push({ item, delayMs: delayMs ?? this.defaultDelay });
    if (!this.running) this.drain();
  }

  clear() {
    this.queue = [];
    this.running = false;
  }

  async drain() {
    this.running = true;
    while (this.queue.length > 0 && !this.aborted) {
      const { item, delayMs } = this.queue.shift();
      try {
        await this.handler(item);
      } catch {
        // ignore single frame error
      }
      if (delayMs > 0 && !this.aborted) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    this.running = false;
  }
}
