// 演示版入口：页面代码和正式版是同一份（app/pages/sandbox），只是把后端换成了浏览器里的假后端。
import boot from '$elpisBoot';
import sandbox from '../app/pages/sandbox/sandbox.vue';
import { installMockApi } from './mock-api.js';
import './demo.css';

installMockApi();
boot(sandbox);
