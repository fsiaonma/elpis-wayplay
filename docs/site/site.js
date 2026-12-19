(function () {
  var KEY = 'elpis-wayplay.language';
  var root = document.documentElement;

  // ---- 语言：默认跟随浏览器，切换后记住 ----
  var lang;
  try {
    lang = localStorage.getItem(KEY);
  } catch (_) {
    /* ignore */
  }
  if (lang !== 'en' && lang !== 'zh') {
    lang = /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
  }
  function setLang(value, persist) {
    root.dataset.lang = value;
    root.lang = value === 'zh' ? 'zh-CN' : 'en';
    document.title =
      value === 'zh'
        ? '途演 Wayplay · 一句话，排好整段行程'
        : 'Wayplay · One sentence in. A whole trip out.';
    if (persist) {
      try {
        localStorage.setItem(KEY, value);
      } catch (_) {
        /* ignore */
      }
    }
  }
  setLang(lang, true);

  document.addEventListener('click', function (event) {
    var button = event.target.closest('[data-set]');
    if (button) setLang(button.dataset.set, true);
  });

  // ---- 复制安装命令 ----
  document.querySelectorAll('[data-copy]').forEach(function (button) {
    button.addEventListener('click', function () {
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(button.getAttribute('data-copy') || '').then(function () {
        var spans = button.querySelectorAll('span');
        var before = [];
        spans.forEach(function (span) {
          before.push(span.textContent);
          span.textContent = span.dataset.l === 'zh' ? '已复制' : 'Copied';
        });
        setTimeout(function () {
          spans.forEach(function (span, index) {
            span.textContent = before[index];
          });
        }, 1600);
      });
    });
  });

  // ---- 滚动到时淡入 ----
  function reveal(targets) {
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !('IntersectionObserver' in window)) return;
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('in');
            observer.unobserve(entry.target);
          }
        });
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
    );
    targets.forEach(function (el) {
      var index = el.parentElement ? Array.prototype.indexOf.call(el.parentElement.children, el) : 0;
      el.style.setProperty('--d', (index % 4) * 70 + 'ms');
      el.classList.add('reveal');
      observer.observe(el);
    });
  }
  reveal(document.querySelectorAll('.head, .promise, .chapter, .step, .panel, .facts, .preview, .band'));
})();
