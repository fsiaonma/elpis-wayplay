import { getDayColor } from './constants';

function loadAmapScript(key, securityJsCode) {
  if (window.AMap) return Promise.resolve(window.AMap);
  return new Promise((resolve, reject) => {
    if (securityJsCode) {
      window._AMapSecurityConfig = { securityJsCode };
    }
    const script = document.createElement('script');
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(key)}`;
    script.async = true;
    script.onload = () => (window.AMap ? resolve(window.AMap) : reject(new Error('AMap load failed')));
    script.onerror = () => reject(new Error('AMap script error'));
    document.head.appendChild(script);
  });
}

/**
 * 高德 JS API 2.0 适配器（与 CanvasMapAdapter 保持同一套接口）
 */
export class AmapMapAdapter {
  constructor(options = {}) {
    this.key = options.amapJsKey;
    this.securityJsCode = options.amapSecurityJsCode;
    this.onStopClick = options.onStopClick || null;
    this.onMapClick = options.onMapClick || null;
    this.container = null;
    this.map = null;
    this.AMap = null;
    this.markerObjs = [];
    this.polylineObjs = [];
    this.pulseObjs = [];
    this.travelerObj = null;
    this.selectedDay = 0;
    this.highlightedStopId = null;
    this.rawMarkers = [];
    this.rawRoutes = [];
    this.gestureStartZoom = null;
  }

  async mount(container) {
    this.container = container;
    this.AMap = await loadAmapScript(this.key, this.securityJsCode);
    this.map = new this.AMap.Map(container, {
      zoom: 12.2,
      center: [106.562, 29.556],
      mapStyle: 'amap://styles/darkblue',
      viewMode: '2D',
      scrollWheel: false,
      touchZoom: true,
      zoomEnable: true,
      pinchEnable: true,
    });
    this.map.on('click', () => {
      if (this.onMapClick) this.onMapClick();
    });
    // 禁用双指滑动缩放后，仅在捏合/扩散（ctrlKey）时缩放，普通滑动改为平移
    this._handleWheel = (e) => {
      e.preventDefault();
      if (!this.map) return;
      if (e.ctrlKey || e.metaKey) {
        if (this.gestureStartZoom !== null) return; // Safari 已由 gesturechange 处理
        const cur = this.map.getZoom();
        if (!Number.isFinite(cur)) return;
        const delta = Math.max(-0.55, Math.min(0.55, -e.deltaY * 0.014));
        const next = Math.max(3, Math.min(18, cur + delta));
        this.map.setZoom(next, true);
      } else {
        this.map.panBy(-e.deltaX, -e.deltaY, 0);
      }
    };
    // Safari 触控板双指捏合触发 gesture*，阻止网页整体缩放并转为地图缩放
    this._handleGestureStart = (e) => {
      e.preventDefault();
      if (!this.map) return;
      const cur = this.map.getZoom();
      this.gestureStartZoom = Number.isFinite(cur) ? cur : 12.2;
    };
    this._handleGestureChange = (e) => {
      e.preventDefault();
      if (!this.map || this.gestureStartZoom === null || !e.scale || e.scale <= 0) return;
      const next = Math.max(3, Math.min(18, this.gestureStartZoom + Math.log2(e.scale)));
      this.map.setZoom(next, true);
    };
    this._handleGestureEnd = (e) => {
      e.preventDefault();
      this.gestureStartZoom = null;
    };
    container.addEventListener('wheel', this._handleWheel, { passive: false, capture: true });
    container.addEventListener('gesturestart', this._handleGestureStart, { passive: false });
    container.addEventListener('gesturechange', this._handleGestureChange, { passive: false });
    container.addEventListener('gestureend', this._handleGestureEnd, { passive: false });
  }

  destroy() {
    if (this.container) {
      if (this._handleWheel) this.container.removeEventListener('wheel', this._handleWheel, { capture: true });
      if (this._handleGestureStart) this.container.removeEventListener('gesturestart', this._handleGestureStart);
      if (this._handleGestureChange) this.container.removeEventListener('gesturechange', this._handleGestureChange);
      if (this._handleGestureEnd) this.container.removeEventListener('gestureend', this._handleGestureEnd);
    }
    if (this.map) {
      this.map.destroy();
      this.map = null;
    }
  }

  getZoom() {
    if (!this.map) return null;
    const z = this.map.getZoom();
    return Number.isFinite(z) ? z : null;
  }

  flyTo(center, zoom, options = {}) {
    if (!this.map || !Array.isArray(center) || center.length < 2) return;
    const lng = Number(center[0]);
    const lat = Number(center[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    const immediate = Boolean(options.immediate);
    if (typeof zoom === 'number' && Number.isFinite(zoom)) {
      if (immediate) {
        this.map.setZoomAndCenter(zoom, [lng, lat], true);
      } else {
        this.map.setZoomAndCenter(zoom, [lng, lat], false, 600);
      }
    } else if (immediate) {
      this.map.setCenter([lng, lat], true);
    } else {
      this.map.panTo([lng, lat], 600);
    }
  }

  fitPoints(points) {
    if (!this.map || !this.AMap || !points || points.length === 0) return;
    const valid = points.filter(
      (pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])),
    );
    if (valid.length === 0) return;

    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const [rawLng, rawLat] of valid) {
      const lng = Number(rawLng);
      const lat = Number(rawLat);
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }

    // 高德 2.0 中用相同点构造 new AMap.Bounds(p, p) 会产生 NaN 并破坏地图相机
    if (maxLng - minLng < 0.0005 && maxLat - minLat < 0.0005) {
      this.flyTo([minLng, minLat], 13.8);
      return;
    }
    const bounds = new this.AMap.Bounds([minLng, minLat], [maxLng, maxLat]);
    // 高德的留白顺序是 [上, 下, 左, 右]：上方留给顶栏和「我的理解」，下方留给时间轴
    this.map.setBounds(bounds, false, [200, 280, 80, 80]);
  }

  setMarkers(markers) {
    this.rawMarkers = markers;
    this.renderMarkers();
  }

  renderMarkers() {
    if (!this.map || !this.AMap) return;
    this.map.remove(this.markerObjs);
    this.markerObjs = [];

    for (const m of this.rawMarkers) {
      const { stop, dayIndex, order } = m;
      const isDimmed = this.selectedDay && dayIndex !== this.selectedDay;
      const isActive = stop.stopId === this.highlightedStopId;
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
      const shortName = stop.poi.name.replace(/（.*?）/g, '').slice(0, 8);
      const glyph =
        stop.poi.category === 'food'
          ? '食'
          : stop.poi.category === 'rest'
          ? '休'
          : stop.poi.category === 'hotel'
          ? '住'
          : String(order || '●');

      const el = document.createElement('div');
      el.style.cssText = `
        display:flex;flex-direction:column;align-items:center;
        opacity:${isDimmed ? 0.25 : 1};transform:scale(${isActive ? 1.15 : 1});
        transition:transform .2s,opacity .2s;cursor:pointer;
      `;
      el.innerHTML = `
        <div style="width:24px;height:24px;border-radius:50%;background:#0b1220;border:2.5px solid ${pinColor};
          box-shadow:0 0 12px ${pinColor};color:#fff;font-size:10px;font-weight:700;
          display:flex;align-items:center;justify-content:center;">${glyph}</div>
        <div style="margin-top:4px;padding:2px 6px;border-radius:6px;background:rgba(9,14,26,.86);
          border:1px solid ${isActive ? pinColor : 'rgba(148,163,184,.25)'};color:#f1f5f9;
          font-size:11px;white-space:nowrap;">${shortName}</div>
      `;

      const marker = new this.AMap.Marker({
        position: [stop.poi.lng, stop.poi.lat],
        content: el,
        offset: new this.AMap.Pixel(-12, -12),
        zIndex: isActive ? 140 : 100,
      });
      marker.on('click', () => {
        if (this.onStopClick) this.onStopClick(m);
      });
      this.markerObjs.push(marker);
    }
    this.map.add(this.markerObjs);
  }

  setRoutes(routes) {
    this.rawRoutes = routes;
    this.renderRoutes();
  }

  renderRoutes() {
    if (!this.map || !this.AMap) return;
    this.map.remove(this.polylineObjs);
    this.polylineObjs = [];

    for (const r of this.rawRoutes) {
      const isDimmed = this.selectedDay && r.dayIndex !== this.selectedDay;
      const color = getDayColor(r.dayIndex);
      for (const leg of r.legs || []) {
        if (!leg.polyline || leg.polyline.length < 2) continue;
        const poly = new this.AMap.Polyline({
          path: leg.polyline,
          strokeColor: color,
          strokeOpacity: isDimmed ? 0.2 : 0.9,
          strokeWeight: isDimmed ? 2 : 4,
          strokeStyle: leg.mode === 'walk' ? 'dashed' : 'solid',
          lineJoin: 'round',
        });
        this.polylineObjs.push(poly);
      }
    }
    this.map.add(this.polylineObjs);
  }

  addPulse(lng, lat, color = '#38bdf8') {
    if (!this.map || !this.AMap) return;
    const circle = new this.AMap.CircleMarker({
      center: [lng, lat],
      radius: 26,
      strokeColor: color,
      strokeWeight: 2,
      strokeOpacity: 0.9,
      fillColor: color,
      fillOpacity: 0.25,
      zIndex: 130,
    });
    this.map.add(circle);
    setTimeout(() => {
      if (this.map) this.map.remove(circle);
    }, 900);
  }

  setTraveler(traveler) {
    if (!this.map || !this.AMap) return;
    if (!traveler) {
      if (this.travelerObj) {
        this.map.remove(this.travelerObj);
        this.travelerObj = null;
      }
      return;
    }
    if (!Number.isFinite(Number(traveler.lng)) || !Number.isFinite(Number(traveler.lat))) return;
    const pos = [Number(traveler.lng), Number(traveler.lat)];
    if (!this.travelerObj) {
      const el = document.createElement('div');
      el.style.cssText =
        'width:28px;height:28px;border-radius:50%;background:#fff;border:3px solid #38bdf8;box-shadow:0 0 18px #38bdf8;display:flex;align-items:center;justify-content:center;font-size:14px;';
      el.textContent = '🧭';
      this.travelerObj = new this.AMap.Marker({
        position: pos,
        content: el,
        offset: new this.AMap.Pixel(-14, -14),
        zIndex: 200,
      });
      this.map.add(this.travelerObj);
    } else {
      this.travelerObj.setPosition(pos);
    }
  }

  setSelectedDay(dayIndex) {
    const next = dayIndex || 0;
    if (this.selectedDay === next) return;
    this.selectedDay = next;
    this.renderMarkers();
    this.renderRoutes();
  }

  setHighlightedStop(stopId) {
    const next = stopId || null;
    if (this.highlightedStopId === next) return;
    this.highlightedStopId = next;
    this.renderMarkers();
  }

  setRainMode(isRain) {
    if (!this.map) return;
    this.map.setMapStyle(isRain ? 'amap://styles/grey' : 'amap://styles/darkblue');
  }
}
