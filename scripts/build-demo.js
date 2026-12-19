// 构建纯静态的在线体验到 docs/demo/。
// GitHub Pages 发布整个 docs/：docs/index.html 是官网，docs/demo/ 是在线体验。
// 用法：npm run demo:build   构建
//       npm run demo:dev     本地预览（http://localhost:9010）
// 可选环境变量：
//   DEMO_REPO_URL                 仓库地址（页面目前没有用到，保留给以后的「源码」入口）
//   DEMO_AMAP_JS_KEY / DEMO_AMAP_SECURITY_JS_CODE
//                                 用高德底图代替内置画布地图。这两个值会公开在页面里，
//                                 请单独申请一个 Key 并在高德后台绑定域名白名单，不要用本地开发的 Key。
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const elpisRoot = fs.realpathSync(path.dirname(require.resolve('@fsiaonma/elpis')));
const fromElpis = (id) => require(require.resolve(id, { paths: [elpisRoot] }));

const vite = fromElpis('vite');
const vuePlugin = fromElpis('@vitejs/plugin-vue');
const vue = vuePlugin.default || vuePlugin;
const depsFallback = require(path.join(elpisRoot, 'app/vite/plugins/elpis-deps-fallback-plugin.js'));
const { baseConfig } = require(path.join(elpisRoot, 'app/vite/config/vite.base.js'));

const demoDir = path.join(root, 'demo');
const docsDir = path.join(root, 'docs');
const outDir = path.join(docsDir, 'demo');

const scenarios = require(path.join(demoDir, 'scenario-list.json'));
const missing = scenarios.filter((s) => !fs.existsSync(path.join(demoDir, 'scenarios', `${s.id}.json`)));
if (missing.length > 0) {
  console.error(`缺少示例数据：${missing.map((s) => s.id).join('、')}。请先运行 npm run demo:record`);
  process.exit(1);
}

// 「源码」链接：没指定就从 git 远程地址推断
function repoUrl() {
  if (process.env.DEMO_REPO_URL) return process.env.DEMO_REPO_URL;
  try {
    const remote = require('child_process')
      .execSync('git remote get-url origin', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    const m = remote.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/);
    return m ? `https://github.com/${m[1]}/${m[2]}` : '';
  } catch {
    return '';
  }
}

const config = {
  configFile: false,
  root: demoDir,
  base: './', // 相对路径，放在 https://<用户名>.github.io/<仓库名>/demo/ 下也能用
  plugins: [depsFallback(), vue()],
  resolve: {
    extensions: ['.js', '.ts', '.vue', '.less', '.css', '.json'],
    dedupe: baseConfig.resolve.dedupe,
    alias: {
      ...baseConfig.resolve.alias,
      '@nestjs/common': path.join(demoDir, 'nest-stub.js'),
    },
  },
  define: {
    __DEMO_REPO_URL__: JSON.stringify(repoUrl()),
    __DEMO_AMAP_JS_KEY__: JSON.stringify(process.env.DEMO_AMAP_JS_KEY || ''),
    __DEMO_AMAP_SECURITY_JS_CODE__: JSON.stringify(process.env.DEMO_AMAP_SECURITY_JS_CODE || ''),
  },
  build: {
    outDir,
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
  },
  server: {
    port: 9010,
    fs: { allow: [root, elpisRoot] },
  },
};

(async () => {
  if (process.argv[2] === 'dev') {
    const server = await vite.createServer(config);
    await server.listen();
    server.printUrls();
    return;
  }
  await vite.build(config);
  // 告诉 GitHub Pages 不要用 Jekyll 处理（否则下划线开头的文件会被忽略）
  fs.writeFileSync(path.join(docsDir, '.nojekyll'), '');
  console.log(`\n在线体验已生成到 ${path.relative(root, outDir)}/`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
