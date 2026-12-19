// 途演的图标：一条从起点出发的弯路，尽头是一个播放键。
// 同一份图形也在 docs/site/icon.svg（官网）和 demo/index.html 里，改动时三处一起改。
export const BRAND_ICON_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%2338bdf8'/%3E%3Cg fill='none' stroke='%2304121f' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='8.9' cy='22.6' r='2.3'/%3E%3Cpath d='M11.9 22.6h6.4a3.3 3.3 0 0 0 0-6.6h-4.6a3.1 3.1 0 0 1 0-6.2h3.6'/%3E%3C/g%3E%3Cpath d='M19.2 6.4v6.8a.7.7 0 0 0 1.06.6l5.6-3.4a.7.7 0 0 0 0-1.2l-5.6-3.4a.7.7 0 0 0-1.06.6z' fill='%2304121f'/%3E%3C/svg%3E";

// Elpis 的页面模板不带本项目的图标，这里在页面启动时补上
if (typeof document !== 'undefined') {
  let icon = document.querySelector('link[rel~="icon"]');
  if (!icon) {
    icon = document.createElement('link');
    icon.rel = 'icon';
    document.head.appendChild(icon);
  }
  icon.type = 'image/svg+xml';
  icon.href = BRAND_ICON_URI;
}
