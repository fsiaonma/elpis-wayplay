// 演示版入口：页面代码和正式版是同一份（app/pages/sandbox），只是把后端换成了浏览器里的假后端。
import boot from '$elpisBoot';
import sandbox from '../app/pages/sandbox/sandbox.vue';
import { installMockApi } from './mock-api.js';
import './demo.css';

installMockApi();
boot(sandbox);

// 页面最上沿常驻一个标记，说明这是模拟数据，并能回到官网
const badge = document.createElement('div');
badge.className = 'wp-demo-badge';
badge.innerHTML =
  '<a href="../">← 官网</a><strong>在线体验</strong><span>内置示例，未接入真实 AI 与地图</span>' +
  (__DEMO_REPO_URL__ ? `<a href="${__DEMO_REPO_URL__}" target="_blank" rel="noopener">源码</a>` : '');
document.body.appendChild(badge);
