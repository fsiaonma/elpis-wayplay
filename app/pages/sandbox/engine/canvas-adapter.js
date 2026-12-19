import { CATEGORY_META, getDayColor } from './constants';

// 没有高德 JS Key 时的底图来源：OpenStreetMap 的公开瓦片，不需要 Key。
// 瓦片是浅色的，用 CSS 滤镜压成和界面一致的深色。
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_FILTER = 'invert(1) hue-rotate(180deg) brightness(0.85) contrast(0.95) saturate(0.45)';
const TILE_CACHE_LIMIT = 260;

// 行程里的坐标来自高德（GCJ-02），OSM 瓦片是 WGS-84，两者在国内差几百米，画瓦片前要换算
function wgsToGcj(lng, lat) {
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return [lng, lat];
  const a = 6378245.0;
  const ee = 0.00669342162296594323;
  const x = lng - 105.0;
  const y = lat - 35.0;
  const PI = Math.PI;
  let dLat = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  dLat += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  dLat += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  dLat += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  let dLng = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  dLng += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  dLng += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  dLng += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - ee * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((a * (1 - ee)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((a / sqrtMagic) * Math.cos(radLat) * PI);
  return [lng + dLng, lat + dLat];
}

function gcjToWgs(lng, lat) {
  const [gLng, gLat] = wgsToGcj(lng, lat);
  return [lng * 2 - gLng, lat * 2 - gLat];
}

/**
 * 全屏 Canvas 2D 地图（没有高德 JS Key 时使用）
 * 底下一层是真实地图瓦片，上面一层画路线、标记和动画；瓦片加载不出来时退回网格 + 江河轮廓。
 * 支持真实经纬度投影、缩放/拖拽、发光折线、脉冲波纹、移动小人
 */
export class CanvasMapAdapter {
  constructor(options = {}) {
    this.riversData = options.rivers || null;
    this.onStopClick = options.onStopClick || null;
    this.onStopHover = options.onStopHover || null;
    this.onMapClick = options.onMapClick || null;

    this.container = null;
    this.canvas = null;
    this.ctx = null;
    this.width = 1280;
    this.height = 720;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    // Camera state (center in lng/lat, zoom ~ 10..16)
    this.center = this.riversData?.center ? [...this.riversData.center] : [106.562, 29.556];
    this.zoom = 12.2;
    this.targetCenter = [...this.center];
    this.targetZoom = this.zoom;

    // Scene data (non-reactive)
    this.markers = []; // { stopId, dayIndex, stop, addedAt, order }
    this.routes = []; // { dayIndex, legs, addedAt }
    this.pulses = []; // { lng, lat, color, createdAt, duration, maxRadius, label }
    this.traveler = null; // { lng, lat, label, dayIndex }
    this.selectedDay = 0; // 0 = all
    this.highlightedStopId = null;
    this.hoveredStopId = null;
    this.rainMode = false;

    this.dragging = false;
    this.dragMoved = false;
    this.dragStart = { x: 0, y: 0, lng: 0, lat: 0 };
    this.pinchStartDist = null;
    this.pinchStartZoom = this.zoom;
    this.gestureStartZoom = null;
    this.rafId = null;
    this.destroyed = false;

    // 底图瓦片
    this.tileCanvas = null;
    this.tileCtx = null;
    this.tiles = new Map(); // key "z/x/y" -> { img, loaded, failed, usedAt }
    this.tilesLoaded = 0;
    this.tilesFailed = 0;
    this.attributionEl = null;
  }

  mount(container) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    this.canvas.style.cursor = 'grab';
    this.canvas.style.touchAction = 'none';
    container.innerHTML = '';
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';

    this.tileCanvas = document.createElement('canvas');
    Object.assign(this.tileCanvas.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      display: 'block',
      pointerEvents: 'none',
      filter: TILE_FILTER,
    });
    this.tileCtx = this.tileCanvas.getContext('2d');
    container.appendChild(this.tileCanvas);

    Object.assign(this.canvas.style, { position: 'absolute', inset: '0' });
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    // OpenStreetMap 要求标注数据来源；有瓦片显示出来时才露出
    this.attributionEl = document.createElement('a');
    this.attributionEl.href = 'https://www.openstreetmap.org/copyright';
    this.attributionEl.target = '_blank';
    this.attributionEl.rel = 'noopener noreferrer';
    this.attributionEl.textContent = '© OpenStreetMap';
    Object.assign(this.attributionEl.style, {
      position: 'absolute',
      right: '14px',
      bottom: '222px',
      zIndex: '1',
      padding: '2px 7px',
      borderRadius: '6px',
      font: '10px/1.5 -apple-system, BlinkMacSystemFont, sans-serif',
      color: 'rgba(203, 213, 225, 0.75)',
      background: 'rgba(9, 14, 26, 0.6)',
      textDecoration: 'none',
      display: 'none',
    });
    container.appendChild(this.attributionEl);

    this._handleResize = () => this.resize();
    this._handleWheel = (e) => this.onWheel(e);
    this._handleDown = (e) => this.onPointerDown(e);
    this._handleMove = (e) => this.onPointerMove(e);
    this._handleUp = () => this.onPointerUp();
    this._handleClick = (e) => this.onClick(e);
    this._handleTouchStart = (e) => this.onTouchStart(e);
    this._handleTouchMove = (e) => this.onTouchMove(e);
    this._handleTouchEnd = (e) => this.onTouchEnd(e);
    this._handleGestureStart = (e) => this.onGestureStart(e);
    this._handleGestureChange = (e) => this.onGestureChange(e);
    this._handleGestureEnd = (e) => this.onGestureEnd(e);

    window.addEventListener('resize', this._handleResize);
    this.canvas.addEventListener('wheel', this._handleWheel, { passive: false });
    this.canvas.addEventListener('pointerdown', this._handleDown);
    window.addEventListener('pointermove', this._handleMove);
    window.addEventListener('pointerup', this._handleUp);
    this.canvas.addEventListener('click', this._handleClick);
    this.canvas.addEventListener('touchstart', this._handleTouchStart, { passive: false });
    this.canvas.addEventListener('touchmove', this._handleTouchMove, { passive: false });
    this.canvas.addEventListener('touchend', this._handleTouchEnd);
    this.canvas.addEventListener('touchcancel', this._handleTouchEnd);
    this.canvas.addEventListener('gesturestart', this._handleGestureStart, { passive: false });
    this.canvas.addEventListener('gesturechange', this._handleGestureChange, { passive: false });
    this.canvas.addEventListener('gestureend', this._handleGestureEnd);

    this.resize();
    this.loop();
  }

  destroy() {
    this.destroyed = true;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this._handleResize);
    if (this.canvas) {
      this.canvas.removeEventListener('wheel', this._handleWheel);
      this.canvas.removeEventListener('pointerdown', this._handleDown);
      this.canvas.removeEventListener('click', this._handleClick);
      this.canvas.removeEventListener('touchstart', this._handleTouchStart);
      this.canvas.removeEventListener('touchmove', this._handleTouchMove);
      this.canvas.removeEventListener('touchend', this._handleTouchEnd);
      this.canvas.removeEventListener('touchcancel', this._handleTouchEnd);
      this.canvas.removeEventListener('gesturestart', this._handleGestureStart);
      this.canvas.removeEventListener('gesturechange', this._handleGestureChange);
      this.canvas.removeEventListener('gestureend', this._handleGestureEnd);
    }
    window.removeEventListener('pointermove', this._handleMove);
    window.removeEventListener('pointerup', this._handleUp);
  }

  resize() {
    if (!this.container || !this.canvas) return;
    const rect = this.container.getBoundingClientRect();
    this.width = Math.max(300, rect.width);
    this.height = Math.max(300, rect.height);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    if (this.tileCanvas) {
      this.tileCanvas.width = this.canvas.width;
      this.tileCanvas.height = this.canvas.height;
    }
  }

  // Scale in pixels per degree longitude at current zoom
  getScale() {
    return 180 * Math.pow(2, this.zoom - 6.5);
  }

  project(lng, lat) {
    const scale = this.getScale();
    const cosLat = Math.cos((this.center[1] * Math.PI) / 180);
    const x = this.width / 2 + (lng - this.center[0]) * scale * cosLat;
    const y = this.height / 2 - (lat - this.center[1]) * scale;
    return [x, y];
  }

  unproject(x, y) {
    const scale = this.getScale();
    const cosLat = Math.cos((this.center[1] * Math.PI) / 180);
    const lng = this.center[0] + (x - this.width / 2) / (scale * cosLat);
    const lat = this.center[1] - (y - this.height / 2) / scale;
    return [lng, lat];
  }

  getZoom() {
    return this.targetZoom;
  }

  flyTo(center, zoom, options = {}) {
    if (Array.isArray(center) && center.length === 2) {
      this.targetCenter = [Number(center[0]), Number(center[1])];
    }
    if (typeof zoom === 'number') {
      this.targetZoom = Math.max(10.2, Math.min(15.5, zoom));
    }
    if (options.immediate) {
      this.center = [...this.targetCenter];
      this.zoom = this.targetZoom;
    }
  }

  fitPoints(points) {
    if (!points || points.length === 0) return;
    if (points.length === 1) {
      this.flyTo(points[0], 13.4);
      return;
    }
    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lng, lat] of points) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    const cLng = (minLng + maxLng) / 2;
    const cLat = (minLat + maxLat) / 2;
    const spanLng = Math.max(0.012, (maxLng - minLng) * 1.45);
    const spanLat = Math.max(0.010, (maxLat - minLat) * 1.65);
    const cosLat = Math.cos((cLat * Math.PI) / 180);
    const usableW = Math.max(320, this.width - 140);
    const usableH = Math.max(240, this.height - 340); // leave room for HUD + bottom dock
    const scaleX = usableW / (spanLng * cosLat);
    const scaleY = usableH / spanLat;
    const scale = Math.min(scaleX, scaleY);
    const zoom = Math.log2(scale / 180) + 6.5;
    // Offset slightly downward so markers sit visually above the bottom dock
    this.flyTo([cLng, cLat - spanLat * 0.09], Math.max(10.8, Math.min(14.2, zoom)));
  }

  setMarkers(markers) {
    const now = performance.now();
    const prevMap = new Map(this.markers.map((m) => [m.stopId, m]));
    this.markers = markers.map((m) => {
      const prev = prevMap.get(m.stopId);
      const changed = !prev || prev.stop.poi.id !== m.stop.poi.id;
      return {
        ...m,
        addedAt: changed ? now : prev.addedAt,
      };
    });
  }

  setRoutes(routes) {
    const now = performance.now();
    this.routes = routes.map((r) => ({ ...r, addedAt: now }));
  }

  addPulse(lng, lat, color = '#38bdf8', options = {}) {
    this.pulses.push({
      lng,
      lat,
      color,
      createdAt: performance.now(),
      duration: options.duration || 1100,
      maxRadius: options.maxRadius || 54,
      label: options.label || '',
    });
  }

  setTraveler(traveler) {
    this.traveler = traveler;
  }

  setSelectedDay(dayIndex) {
    this.selectedDay = dayIndex || 0;
  }

  setHighlightedStop(stopId) {
    this.highlightedStopId = stopId || null;
  }

  setRainMode(isRain) {
    this.rainMode = Boolean(isRain);
  }

  zoomAt(nextZoom, mx, my) {
    const clamped = Math.max(10.2, Math.min(15.6, nextZoom));
    if (typeof mx === 'number' && typeof my === 'number') {
      const oldScale = 180 * Math.pow(2, this.targetZoom - 6.5);
      const newScale = 180 * Math.pow(2, clamped - 6.5);
      const cosLat = Math.cos((this.targetCenter[1] * Math.PI) / 180);
      const ox = mx - this.width / 2;
      const oy = my - this.height / 2;
      const anchorLng = this.targetCenter[0] + ox / (oldScale * cosLat);
      const anchorLat = this.targetCenter[1] - oy / oldScale;
      this.targetCenter = [
        anchorLng - ox / (newScale * cosLat),
        anchorLat + oy / newScale,
      ];
    }
    this.targetZoom = clamped;
  }

  onWheel(e) {
    e.preventDefault();
    // 触控板双指捏合/扩散（Chrome/Firefox/Safari 会带 ctrlKey）才触发缩放
    if (e.ctrlKey || e.metaKey) {
      if (this.gestureStartZoom !== null) return; // Safari 已由 gesturechange 处理
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const delta = Math.max(-0.45, Math.min(0.45, -e.deltaY * 0.012));
      this.zoomAt(this.targetZoom + delta, mx, my);
      return;
    }

    // 双指上下/左右滑动改为平移地图，不缩放
    const mul = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.height : 1;
    const dx = e.deltaX * mul;
    const dy = e.deltaY * mul;
    const scale = this.getScale();
    const cosLat = Math.cos((this.center[1] * Math.PI) / 180);
    this.targetCenter = [
      this.targetCenter[0] + dx / (scale * cosLat),
      this.targetCenter[1] - dy / scale,
    ];
  }

  onGestureStart(e) {
    e.preventDefault();
    this.dragging = false;
    this.gestureStartZoom = this.targetZoom;
  }

  onGestureChange(e) {
    e.preventDefault();
    if (this.gestureStartZoom === null || !e.scale || e.scale <= 0) return;
    const rect = this.canvas.getBoundingClientRect();
    const mx = typeof e.clientX === 'number' ? e.clientX - rect.left : this.width / 2;
    const my = typeof e.clientY === 'number' ? e.clientY - rect.top : this.height / 2;
    this.zoomAt(this.gestureStartZoom + Math.log2(e.scale), mx, my);
  }

  onGestureEnd(e) {
    e.preventDefault();
    if (this.gestureStartZoom !== null) {
      this.center = [...this.targetCenter];
      this.zoom = this.targetZoom;
    }
    this.gestureStartZoom = null;
  }

  onTouchStart(e) {
    if (e.touches.length === 2) {
      e.preventDefault();
      this.dragging = false;
      this.dragMoved = true;
      const [t1, t2] = e.touches;
      this.pinchStartDist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      this.pinchStartZoom = this.targetZoom;
    }
  }

  onTouchMove(e) {
    if (e.touches.length === 2 && this.pinchStartDist) {
      e.preventDefault();
      const [t1, t2] = e.touches;
      const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);
      if (dist > 0) {
        const rect = this.canvas.getBoundingClientRect();
        const mx = (t1.clientX + t2.clientX) / 2 - rect.left;
        const my = (t1.clientY + t2.clientY) / 2 - rect.top;
        this.zoomAt(this.pinchStartZoom + Math.log2(dist / this.pinchStartDist), mx, my);
      }
    }
  }

  onTouchEnd(e) {
    if (e.touches.length < 2) {
      if (this.pinchStartDist) {
        // 捏合结束后立即贴合目标缩放，避免松手后相机回弹
        this.center = [...this.targetCenter];
        this.zoom = this.targetZoom;
      }
      this.pinchStartDist = null;
    }
  }

  onPointerDown(e) {
    if (e.pointerType === 'touch' && this.pinchStartDist) return;
    this.dragging = true;
    this.dragMoved = false;
    this.canvas.style.cursor = 'grabbing';
    this.dragStart = { x: e.clientX, y: e.clientY, lng: this.targetCenter[0], lat: this.targetCenter[1] };
  }

  onPointerMove(e) {
    if (this.dragging) {
      const dx = e.clientX - this.dragStart.x;
      const dy = e.clientY - this.dragStart.y;
      if (Math.hypot(dx, dy) > 5) this.dragMoved = true;
      const scale = this.getScale();
      const cosLat = Math.cos((this.center[1] * Math.PI) / 180);
      this.targetCenter = [
        this.dragStart.lng - dx / (scale * cosLat),
        this.dragStart.lat + dy / scale,
      ];
      return;
    }

    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const hit = this.hitTest(mx, my);
    const nextHover = hit ? hit.stopId : null;
    if (nextHover !== this.hoveredStopId) {
      this.hoveredStopId = nextHover;
      this.canvas.style.cursor = nextHover ? 'pointer' : 'grab';
      if (this.onStopHover) this.onStopHover(nextHover);
    }
  }

  onPointerUp() {
    if (!this.dragging) return;
    this.dragging = false;
    if (this.canvas) this.canvas.style.cursor = this.hoveredStopId ? 'pointer' : 'grab';
  }

  onClick(e) {
    if (!this.canvas) return;
    if (this.dragMoved) {
      this.dragMoved = false;
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const hit = this.hitTest(e.clientX - rect.left, e.clientY - rect.top);
    if (hit && this.onStopClick) {
      this.onStopClick(hit);
    } else if (!hit && this.onMapClick) {
      this.onMapClick();
    }
  }

  hitTest(mx, my) {
    for (let i = this.markers.length - 1; i >= 0; i--) {
      const m = this.markers[i];
      if (this.selectedDay && m.dayIndex !== this.selectedDay) continue;
      const [x, y] = this.project(m.stop.poi.lng, m.stop.poi.lat);
      if (Math.hypot(mx - x, my - y) <= 22) return m;
    }
    return null;
  }

  loop() {
    if (this.destroyed) return;
    const now = performance.now();

    // Smooth camera lerp
    const lerp = this.dragging ? 0.38 : 0.12;
    this.center[0] += (this.targetCenter[0] - this.center[0]) * lerp;
    this.center[1] += (this.targetCenter[1] - this.center[1]) * lerp;
    this.zoom += (this.targetZoom - this.zoom) * lerp;

    this.render(now);
    this.rafId = requestAnimationFrame(() => this.loop());
  }

  render(now) {
    const ctx = this.ctx;
    if (!ctx) return;

    const hasTiles = this.drawTiles();
    if (this.attributionEl) this.attributionEl.style.display = hasTiles ? 'block' : 'none';

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    if (hasTiles) {
      // 有真实底图：上层只压一层暗角，让路线和标记更突出
      ctx.clearRect(0, 0, this.width, this.height);
      const shade = ctx.createRadialGradient(
        this.width * 0.5,
        this.height * 0.45,
        Math.min(this.width, this.height) * 0.25,
        this.width * 0.5,
        this.height * 0.5,
        Math.max(this.width, this.height) * 0.75,
      );
      shade.addColorStop(0, this.rainMode ? 'rgba(5, 10, 22, 0.3)' : 'rgba(5, 8, 17, 0.08)');
      shade.addColorStop(1, this.rainMode ? 'rgba(5, 8, 17, 0.7)' : 'rgba(5, 8, 17, 0.55)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, this.width, this.height);
    } else {
      this.drawFallbackBase(ctx);
    }

    // 4. Routes (glowing polylines)
    this.drawRoutes(ctx, now);

    // 5. Pulses (sonar rings)
    this.drawPulses(ctx, now);

    // 6. Markers
    this.drawMarkers(ctx, now);

    // 7. Traveler avatar (30s playback)
    if (this.traveler) {
      this.drawTraveler(ctx, now);
    }

    ctx.restore();
  }

  // 瓦片的经纬度（WGS-84）→ 屏幕坐标
  tileCorner(x, y, n) {
    const lng = (x / n) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
    const [gLng, gLat] = wgsToGcj(lng, lat);
    return this.project(gLng, gLat);
  }

  getTile(z, x, y, load) {
    const key = `${z}/${x}/${y}`;
    let tile = this.tiles.get(key);
    if (!tile && load) {
      const img = new Image();
      tile = { img, loaded: false, failed: false, usedAt: 0 };
      img.decoding = 'async';
      img.onload = () => {
        tile.loaded = true;
        this.tilesLoaded += 1;
      };
      img.onerror = () => {
        tile.failed = true;
        this.tilesFailed += 1;
      };
      img.src = TILE_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y);
      this.tiles.set(key, tile);
    }
    return tile;
  }

  // 画底图瓦片；返回是否有真实底图可用（一张都没加载出来时返回 false，由调用方画降级底图）
  drawTiles() {
    const ctx = this.tileCtx;
    if (!ctx) return false;
    // 连续失败且一张都没成功：认为瓦片服务不可达，不再请求
    const unreachable = this.tilesLoaded === 0 && this.tilesFailed >= 6;

    // 瓦片层级和要下载的范围都按镜头的「目标位置」算：镜头飞行、缩放的过程中目标不变，
    // 不会沿途反复请求又取消；画的时候把已有瓦片按当前镜头缩放即可。
    const tScale = 180 * Math.pow(2, this.targetZoom - 6.5);
    const tCos = Math.cos((this.targetCenter[1] * Math.PI) / 180);
    // 让一张瓦片在屏幕上大约 256 × 0.8 像素宽，高分屏上更清晰
    const z = Math.max(3, Math.min(18, Math.round(Math.log2((tScale * tCos * 360) / 256) + 0.3)));
    const n = 2 ** z;
    const tx = (lng) => Math.floor(((lng + 180) / 360) * n);
    const ty = (lat) => {
      const rad = (lat * Math.PI) / 180;
      return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
    };
    const tileRange = (gcjWest, gcjNorth, gcjEast, gcjSouth) => {
      const [west, north] = gcjToWgs(gcjWest, gcjNorth);
      const [east, south] = gcjToWgs(gcjEast, gcjSouth);
      return { x0: tx(west), x1: tx(east), y0: ty(north), y1: ty(south) };
    };

    const halfLng = this.width / 2 / (tScale * tCos);
    const halfLat = this.height / 2 / tScale;
    const want = tileRange(
      this.targetCenter[0] - halfLng,
      this.targetCenter[1] + halfLat,
      this.targetCenter[0] + halfLng,
      this.targetCenter[1] - halfLat,
    );
    const wanted = (x, y) => x >= want.x0 && x <= want.x1 && y >= want.y0 && y <= want.y1;

    const [gw, gn] = this.unproject(0, 0);
    const [ge, gs] = this.unproject(this.width, this.height);
    const view = tileRange(gw, gn, ge, gs);

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#e8e4dc'; // 瓦片没到时的底色，经滤镜后是深色
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.imageSmoothingQuality = 'high';

    const now = performance.now();
    // 镜头离目标还很远时（当前视野比目标视野大很多或在另一个城市），格子太多就不画了
    const drawable = (view.x1 - view.x0 + 1) * (view.y1 - view.y0 + 1) <= 400;
    for (let y = view.y0; drawable && y <= view.y1; y++) {
      if (y < 0 || y >= n) continue;
      for (let x = view.x0; x <= view.x1; x++) {
        const wx = ((x % n) + n) % n;
        const [px0, py0] = this.tileCorner(x, y, n);
        const [px1, py1] = this.tileCorner(x + 1, y + 1, n);
        const w = px1 - px0 + 0.6;
        const h = py1 - py0 + 0.6;

        const tile = this.getTile(z, wx, y, !unreachable && wanted(x, y));
        if (tile?.loaded) {
          tile.usedAt = now;
          ctx.drawImage(tile.img, px0, py0, w, h);
          continue;
        }
        // 这一级还没加载完：先用已有的上级瓦片放大顶上，避免缩放时闪白
        for (let up = 1; up <= 4 && z - up >= 3; up++) {
          const parent = this.getTile(z - up, wx >> up, y >> up, false);
          if (!parent?.loaded) continue;
          parent.usedAt = now;
          const size = 256 / 2 ** up;
          const sx = (wx - ((wx >> up) << up)) * size;
          const sy = (y - ((y >> up) << up)) * size;
          ctx.drawImage(parent.img, sx, sy, size, size, px0, py0, w, h);
          break;
        }
      }
    }
    ctx.restore();

    if (this.tiles.size > TILE_CACHE_LIMIT) {
      const old = [...this.tiles.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt);
      for (const [key] of old.slice(0, this.tiles.size - TILE_CACHE_LIMIT + 40)) this.tiles.delete(key);
    }
    return this.tilesLoaded > 0;
  }

  // 没有瓦片时的底图：深色背景 + 经纬网格 + 江河轮廓
  drawFallbackBase(ctx) {
    const bgGrad = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.42,
      40,
      this.width * 0.5,
      this.height * 0.5,
      Math.max(this.width, this.height) * 0.78,
    );
    bgGrad.addColorStop(0, this.rainMode ? '#0b1628' : '#0f172a');
    bgGrad.addColorStop(1, '#050811');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, this.width, this.height);

    // 2. Subtle tactical lat/lng grid
    this.drawGrid(ctx);

    // 3. Rivers & District labels (Chongqing silhouette)
    this.drawRivers(ctx);
  }

  drawGrid(ctx) {
    const step = this.zoom > 13.2 ? 0.01 : 0.02;
    const [minLng, maxLat] = this.unproject(0, 0);
    const [maxLng, minLat] = this.unproject(this.width, this.height);
    const startLng = Math.floor(minLng / step) * step;
    const startLat = Math.floor(minLat / step) * step;

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let lng = startLng; lng <= maxLng; lng += step) {
      const [x] = this.project(lng, this.center[1]);
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.height);
    }
    for (let lat = startLat; lat <= maxLat; lat += step) {
      const [, y] = this.project(this.center[0], lat);
      ctx.moveTo(0, y);
      ctx.lineTo(this.width, y);
    }
    ctx.stroke();

    // Faint topographic rings around peninsula
    const [cx, cy] = this.project(106.566, 29.557);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.035)';
    for (const r of [110, 210, 330, 470]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * Math.pow(2, (this.zoom - 12.2) * 0.45), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  drawRivers(ctx) {
    if (!this.riversData) return;
    const zoomScale = Math.pow(2, (this.zoom - 12.2) * 0.7);

    for (const river of this.riversData.rivers || []) {
      if (!river.points || river.points.length < 2) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Outer river glow
      ctx.beginPath();
      river.points.forEach(([lng, lat], idx) => {
        const [x, y] = this.project(lng, lat);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = this.rainMode ? 'rgba(14, 116, 144, 0.36)' : 'rgba(14, 116, 144, 0.22)';
      ctx.lineWidth = (river.width + 14) * zoomScale;
      ctx.stroke();

      // Core water channel
      ctx.strokeStyle = this.rainMode ? 'rgba(8, 51, 68, 0.9)' : 'rgba(12, 42, 68, 0.85)';
      ctx.lineWidth = river.width * zoomScale;
      ctx.stroke();

      // Thin cyan shimmer line
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }

    // District watermarks
    ctx.save();
    ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.26)';
    for (const d of this.riversData.districts || []) {
      const [x, y] = this.project(d.lng, d.lat);
      ctx.fillText(d.name, x, y);
    }
    ctx.restore();
  }

  drawRoutes(ctx, now) {
    const dashOffset = -(now * 0.025) % 24;

    for (const route of this.routes) {
      const isDimmed = this.selectedDay && route.dayIndex !== this.selectedDay;
      const color = getDayColor(route.dayIndex);
      const alpha = isDimmed ? 0.18 : 0.92;

      for (const leg of route.legs || []) {
        const pts = leg.polyline || [];
        if (pts.length < 2) continue;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        ctx.beginPath();
        pts.forEach(([lng, lat], i) => {
          const [x, y] = this.project(lng, lat);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });

        // Outer neon halo
        ctx.strokeStyle = color;
        ctx.shadowColor = color;
        ctx.shadowBlur = isDimmed ? 0 : 12;
        ctx.lineWidth = isDimmed ? 2 : 3.4;
        ctx.stroke();

        // Animated flow dashes on active day
        if (!isDimmed) {
          ctx.shadowBlur = 0;
          ctx.strokeStyle = 'rgba(255,255,255,0.65)';
          ctx.lineWidth = 1.4;
          ctx.setLineDash(leg.mode === 'walk' ? [4, 6] : [8, 14]);
          ctx.lineDashOffset = dashOffset;
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();
      }
    }
  }

  drawPulses(ctx, now) {
    this.pulses = this.pulses.filter((p) => now - p.createdAt < p.duration);
    for (const p of this.pulses) {
      const t = (now - p.createdAt) / p.duration;
      const ease = 1 - Math.pow(1 - t, 3);
      const [x, y] = this.project(p.lng, p.lat);
      const r = 10 + ease * p.maxRadius;

      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 2.5 * (1 - t * 0.5);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = p.color;
      ctx.globalAlpha = (1 - t) * 0.2;
      ctx.beginPath();
      ctx.arc(x, y, r * 0.65, 0, Math.PI * 2);
      ctx.fill();

      if (p.label && t < 0.85) {
        ctx.globalAlpha = Math.min(1, (1 - t) * 1.4);
        ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(p.label, x, y - r - 6);
      }
      ctx.restore();
    }
  }

  drawMarkers(ctx, now) {
    for (const m of this.markers) {
      const { stop, dayIndex, order } = m;
      const isDimmed = this.selectedDay && dayIndex !== this.selectedDay;
      const isActive = stop.stopId === this.highlightedStopId || stop.stopId === this.hoveredStopId;
      const [x, y] = this.project(stop.poi.lng, stop.poi.lat);

      // Drop-in scale bounce
      const age = Math.min(1, (now - m.addedAt) / 360);
      const scale = age < 1 ? 0.2 + 0.95 * Math.sin(age * Math.PI * 0.72) : 1;

      const cat = CATEGORY_META[stop.poi.category] || CATEGORY_META.attraction;
      const pinColor =
        stop.status === 'warning'
          ? '#ef4444'
          : stop.status === 'replaced'
          ? '#2dd4bf'
          : stop.poi.category === 'food'
          ? '#fb923c'
          : stop.poi.category === 'rest'
          ? '#4ade80'
          : getDayColor(dayIndex);

      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale * (isActive ? 1.18 : 1), scale * (isActive ? 1.18 : 1));
      ctx.globalAlpha = isDimmed ? 0.24 : 1;

      // Halo
      ctx.beginPath();
      ctx.arc(0, 0, isActive ? 18 : 13, 0, Math.PI * 2);
      ctx.fillStyle = pinColor;
      ctx.globalAlpha = (isDimmed ? 0.08 : 0.22);
      ctx.fill();

      // Core circle
      ctx.globalAlpha = isDimmed ? 0.28 : 1;
      ctx.beginPath();
      ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
      ctx.fillStyle = '#0b1220';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = pinColor;
      ctx.shadowColor = pinColor;
      ctx.shadowBlur = isActive ? 16 : 8;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Inner glyph / order number
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 10px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        stop.poi.category === 'food' ? '食' : stop.poi.category === 'rest' ? '休' : stop.poi.category === 'hotel' ? '住' : String(order || cat.icon),
        0,
        0.5,
      );

      // Label pill
      if (!isDimmed && (this.zoom >= 11.4 || isActive)) {
        const shortName = stop.poi.name.replace(/（.*?）/g, '').slice(0, 9);
        const badge = stop.poi.category === 'food' ? ` ★${stop.poi.rating}` : '';
        const text = `${shortName}${badge}`;
        ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        const tw = ctx.measureText(text).width;
        const px = 6;
        const py = 3;
        const bx = -tw / 2 - px;
        const by = 14;

        ctx.fillStyle = isActive ? 'rgba(15, 23, 42, 0.96)' : 'rgba(9, 14, 26, 0.84)';
        ctx.strokeStyle = isActive ? pinColor : 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 1;
        this.roundRect(ctx, bx, by, tw + px * 2, 18 + py, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#f1f5f9';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, 0, by + (18 + py) / 2);
      }

      ctx.restore();
    }
  }

  drawTraveler(ctx, now) {
    const { lng, lat, label, dayIndex } = this.traveler;
    const [x, y] = this.project(lng, lat);
    const color = getDayColor(dayIndex || 1);
    const pulse = 1 + 0.22 * Math.sin(now * 0.008);

    ctx.save();
    ctx.translate(x, y);

    // Expanding glow
    ctx.beginPath();
    ctx.arc(0, 0, 22 * pulse, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.25;
    ctx.fill();

    // White avatar puck
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = color;
    ctx.shadowBlur = 18;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🧭', 0, 0.5);

    if (label) {
      ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = color;
      this.roundRect(ctx, -tw / 2 - 8, -36, tw + 16, 20, 10);
      ctx.fill();
      ctx.fillStyle = '#070b14';
      ctx.fillText(label, 0, -26);
    }
    ctx.restore();
  }

  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
