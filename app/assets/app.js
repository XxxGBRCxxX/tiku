/* 刷题宝典 · 应用主体
 * 纯静态、零依赖：题库、错题、收藏、记录全部存在 localStorage（键 tiku.state.v1）。
 * 题库核心逻辑在 bank-core.js（判分/选题/文本解析），本文件只做状态与界面。
 */
(function () {
  'use strict';

  var C = window.TikuCore;
  var TK = window.TK = window.TK || {};
  var KEY = 'tiku.state.v1';

  /* ---------------- 小工具 ---------------- */

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function normName(s) {
    return String(s == null ? '' : s)
      .replace(/[（(]/g, '').replace(/[）)]/g, '')
      .replace(/[\s·・．.,，、_\-—]/g, '')
      .toLowerCase();
  }
  /* 题库名的主干：去掉「期末/复习/作业/题库」这些尾巴，用来认「同一份题库的旧版本」 */
  function nameStem(s) {
    var t = normName(s);
    var last = '';
    while (t && t !== last) {
      last = t;
      t = t.replace(/(期末|期中|复习|作业|练习|模拟|考试|题库|真题|试卷)+$/, '');
    }
    return t;
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function nowISO() { return new Date().toISOString(); }
  function dateText(iso) {
    var d = new Date(iso || Date.now());
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function uid(p) { return C.uid(p); }
  function toast(msg, kind) {
    var box = $('#toast');
    box.textContent = msg;
    box.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { box.className = 'toast'; }, 2200);
  }
  function download(name, blob) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  function downloadText(name, text, mime) {
    download(name, new Blob([text], { type: mime || 'application/json;charset=utf-8' }));
  }
  function copyText(text, okMsg) {
    var done = function () { toast(okMsg || '已复制'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    } else fallback();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('复制失败，请手动全选', 'err'); }
      ta.remove();
    }
  }

  /* ---------------- 状态 ---------------- */

  var state = null;

  function blankState() {
    return {
      version: 1,
      banks: [],
      records: [],
      wrong: {},
      fav: {},
      notes: {},
      marks: {},
      collections: [],
      prefs: {
        theme: 'auto',
        font: 'm',
        counts: { single: 20, multiple: 10, judge: 10, blank: 10 },
        diffs: [],
        order: 'random',
        feedback: 'per',
        limitMin: 0,
        autoNext: false,
        showScore: true,
        wrongClearN: 2,
        evalSkin: 'dark',
        sheetOpen: true,
        fxCorrect: true,
        fxCombo: true,
        evalPreset: 'default',
        evalCustom: null,
        evalWeights: { on: false, accuracy: 60, speed: 20, completion: 20 }
      },
      evalHist: [],
      lastBank: '',
      createdAt: nowISO()
    };
  }

  function load() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { raw = null; }
    var s = blankState();
    if (raw) {
      try {
        var o = JSON.parse(raw);
        s = Object.assign(s, o);
        s.prefs = Object.assign(blankState().prefs, o.prefs || {});
        s.prefs.counts = Object.assign(blankState().prefs.counts, (o.prefs || {}).counts || {});
        s.prefs.evalWeights = Object.assign(blankState().prefs.evalWeights, (o.prefs || {}).evalWeights || {});
        s.banks = (o.banks || []).map(function (b) { return C.normalizeBank(b, b.name); });
        s.records = Array.isArray(o.records) ? o.records : [];
        s.wrong = o.wrong && typeof o.wrong === 'object' ? o.wrong : {};
        s.fav = o.fav && typeof o.fav === 'object' ? o.fav : {};
        s.notes = o.notes && typeof o.notes === 'object' ? o.notes : {};
        s.marks = o.marks && typeof o.marks === 'object' ? o.marks : {};
        s.collections = Array.isArray(o.collections) ? o.collections : [];
        s.evalHist = Array.isArray(o.evalHist) ? o.evalHist : [];
      } catch (e) {
        toast('本地数据损坏，已重置（原数据仍在浏览器里，可在设置里清空）', 'err');
      }
    }
    return s;
  }

  var saveTimer = null;
  function save(immediate) {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    var write = function () {
      try { localStorage.setItem(KEY, JSON.stringify(state)); }
      catch (e) { toast('保存失败：本地空间可能满了（' + (e && e.name || '') + '）', 'err'); }
    };
    if (immediate) write();
    else saveTimer = setTimeout(write, 220);
  }

  function bankById(id) {
    for (var i = 0; i < state.banks.length; i++) if (state.banks[i].id === id) return state.banks[i];
    return null;
  }
  function bankIndexOf(id) {
    for (var i = 0; i < state.banks.length; i++) if (state.banks[i].id === id) return i;
    return -1;
  }
  function touchBank(b) {
    b.updatedAt = nowISO();
    b.counts = C.countTypes(b.questions);
    /* 题目改了，章节 / 知识点清单跟着重算，不然选题弹窗里还是旧的 */
    b.index = C.buildIndex(b.questions);
  }

  /* 内置题库原件（按名字找）：用来判断本机这份题库有没有新版可更新 */
  var builtinSrcCache = {};
  function builtinRawFor(b) {
    var all = window.TIKU_BUILTIN || {};
    var n = normName(b && b.name);
    var ids = Object.keys(all);
    for (var i = 0; i < ids.length; i++) {
      if (normName((all[ids[i]] || {}).name) === n) return { id: ids[i], raw: all[ids[i]] };
    }
    return null;
  }
  function builtinNormalized(id, raw) {
    if (!builtinSrcCache[id]) builtinSrcCache[id] = C.normalizeBank(raw, raw.name || id);
    return builtinSrcCache[id];
  }
  /* 本机题库与同名内置题库比一比：有新增或改动才返回非空 */
  function builtinUpdateOf(b) {
    var hit = builtinRawFor(b);
    if (!hit) return null;
    var src = builtinNormalized(hit.id, hit.raw);
    var r = C.updateBank(b, src);
    if (!r.added && !r.updated) return null;
    return { bi: hit.id, name: hit.raw.name, added: r.added, updated: r.updated };
  }

  /* ---------------- 主题 / 字号 ---------------- */

  function applyTheme() {
    var t = state.prefs.theme || 'auto';
    var dark = t === 'dark' || (t === 'auto' && window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-font', state.prefs.font || 'm');
  }

  /* ---------------- 路由 ---------------- */

  var route = { view: 'home', bankId: '', qid: '' };
  var VIEWS = {};

  function nav(view, opts) {
    opts = opts || {};
    route.view = view;
    if (opts.bankId !== undefined) route.bankId = opts.bankId;
    if (opts.qid !== undefined) route.qid = opts.qid;
    if (location.hash !== '#/' + view) {
      try { history.replaceState(null, '', '#/' + view); } catch (e) { /* file:// 下也能用 */ }
    }
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    var fn = VIEWS[route.view] || VIEWS.home;
    $('#app').innerHTML = fn();
    $('#app').scrollTop = 0;
    document.body.classList.toggle('in-quiz', route.view === 'practice' || route.view === 'editor');
    $$('.tab').forEach(function (el) {
      el.classList.toggle('on', el.getAttribute('data-tab') === (route.view === 'bank' ? 'home' : route.view));
    });
    if (route.view === 'read' && window.TikuReader) {
      window.TikuReader.render(render);
      window.TikuReader.mount();
      if (window.TikuReader.afterPaint) window.TikuReader.afterPaint();
    }
    if (route.view === 'home' && focusBankSearch) {
      var si = $('#bankSearch');
      if (si) {
        si.focus();
        try { si.setSelectionRange(si.value.length, si.value.length); } catch (e) { /* type=search 在部分浏览器不支持 */ }
      }
      focusBankSearch = false;
    }
    if (typeof TK.afterRender === 'function') TK.afterRender(route);
  }

  /* ---------------- 外链（宣传位） ---------------- */
  var LINKS = {
    site: 'https://xxxgbrcxxx.github.io/p/tiku.html',
    repo: 'https://github.com/XxxGBRCxxX/tiku',
    qq: 'https://qun.qq.com/'   /* 换成自己的群邀请链接即可 */
  };

  /* ---------------- 通用片段 ---------------- */
  /* ---------------- 图标（全部内联 SVG，不引任何图标库） ---------------- */
  var ICON = {
    bank: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    dice: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="9" cy="9" r="1.3" fill="currentColor"/><circle cx="15" cy="15" r="1.3" fill="currentColor"/><circle cx="15" cy="9" r="1.3" fill="currentColor"/><circle cx="9" cy="15" r="1.3" fill="currentColor"/></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    minus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    cross: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    tri: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6l7 12H5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    inbox: '<svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true"><path d="M4 13h4l2 3h4l2-3h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 5h14l2 8v6H3v-6l2-8z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>'
  };


  function typeChips(counts) {
    return C.TYPE_ORDER.filter(function (k) { return counts[k]; }).map(function (k) {
      return '<span class="chip t-' + k + '">' + C.TYPES[k].label.replace('题', '') + ' ' + counts[k] + '</span>';
    }).join('');
  }

  function emptyBox(text, action) {
    return '<div class="empty"><div class="empty-ico">' + ICON.inbox + '</div><p>' + esc(text) + '</p>' + (action || '') + '</div>';
  }

  /* 内置题库：和本机题库一样直接排成卡片（图二那种），按钮一按就「载入 + 开练」 */
  function builtinCard(id, b) {
    var bi = b.index || C.buildIndex(b.questions);
    var counts = C.countTypes(b.questions);
    var chs = bi.chapters || [];
    return '' +
      '<article class="card bank bi" data-bi="' + esc(id) + '">' +
      '<div class="bank-top">' +
      '<div class="bank-name">' + esc(b.name) + '</div>' +
      '<span class="tag tag-bi">内置</span>' +
      '</div>' +
      '<div class="chips">' + typeChips(counts) + '<span class="chip muted">共 ' + counts.total + ' 题</span></div>' +
      (chs.length
        ? '<div class="bk-idx">' + esc(chs.slice(0, 2).map(function (x) { return x.name; }).join(' / ')) +
          (chs.length > 2 ? ' 等 ' + chs.length + ' 章' : '') +
          ' · ' + (bi.tags || []).length + ' 个知识点</div>'
        : '') +
      '<div class="bank-meta">内置题 · 按按钮即载入本机</div>' +
      '<div class="bank-acts">' +
      '<button class="btn pri" data-act="startBuiltin" data-mode="practice" data-id="' + esc(id) + '">开始练习</button>' +
      '<button class="btn" data-act="startBuiltin" data-mode="recite" data-id="' + esc(id) + '">背题</button>' +
      '<button class="btn" data-act="startBuiltin" data-mode="exam" data-id="' + esc(id) + '">模拟考</button>' +
      '</div>' +
      '<div class="bank-acts sub">' +
      '<button class="btn ghost sm" data-act="dlBiJson" data-id="' + esc(id) + '">下载 JSON</button>' +
      '<button class="btn ghost sm" data-act="dlBiWord" data-id="' + esc(id) + '">下载 Word</button>' +
      '</div></article>';
  }

  function builtinCards(q) {
    var all = window.TIKU_BUILTIN || {};
    var ids = Object.keys(all);
    if (!ids.length) return '';
    var has = {};
    state.banks.forEach(function (b) { has[normName(b.name)] = b.id; });
    return ids.filter(function (id) {
      var raw = all[id] || {};
      if (has[normName(raw.name)]) return false;
      if (homeFilter.subject !== '' && String(raw.subject || '') !== homeFilter.subject) return false;
      if (!q) return true;
      var nb;
      try { nb = builtinNormalized(id, raw); } catch (e) { nb = raw; }
      var chs = ((nb.index && nb.index.chapters) || []).map(function (c) { return c.name; }).join(' ');
      var hay = [raw.name, raw.subject, chs].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    }).map(function (id) { return builtinCard(id, all[id]); }).join('');
  }

  /* 首页搜索 / 学科筛选（只在内存里，不写进本地存储） */
  var homeFilter = { q: '', subject: '' };
  var focusBankSearch = false;

  function bankHit(b, q) {
    if (!q) return true;
    var chs = ((b.index && b.index.chapters) || []).map(function (c) { return c.name; }).join(' ');
    var hay = [b.name, b.subject, b.description, chs].join(' ').toLowerCase();
    return hay.indexOf(q) >= 0;
  }

  function subjectBar() {
    var subs = [];
    state.banks.forEach(function (b) { var s = b.subject || ''; if (subs.indexOf(s) < 0) subs.push(s); });
    if (subs.length < 2) return '';
    var cnt = function (s) { return state.banks.filter(function (b) { return (b.subject || '') === s; }).length; };
    return '<div class="chips subj-bar">' +
      '<button class="chip-pick' + (homeFilter.subject === '' ? ' on' : '') + '" data-act="subjFilter" data-v="">全部<i>' + state.banks.length + '</i></button>' +
      subs.map(function (s) {
        return '<button class="chip-pick' + (homeFilter.subject === s ? ' on' : '') + '" data-act="subjFilter" data-v="' + esc(s) + '">' +
          esc(s || '未分学科') + '<i>' + cnt(s) + '</i></button>';
      }).join('') + '</div>';
  }

  /* 某个题库最近一次练习记录（按时间取最新一条） */
  function lastRecordOf(bankId) {
    var best = null;
    (state.records || []).forEach(function (r) {
      if (!r || r.bankId !== bankId) return;
      if (!best || String(r.at || '') >= String(best.at || '')) best = r;
    });
    return best;
  }
  function rateOf(r) {
    if (!r || !r.total) return 0;
    return Math.round(Number(r.right || 0) * 1000 / Number(r.total)) / 10;
  }

  function bankCard(b) {
    var c = b.counts || C.countTypes(b.questions);
    var favN = Object.keys(state.fav[b.id] || {}).length;
    var wrongN = Object.keys(state.wrong[b.id] || {}).length;
    var last = lastRecordOf(b.id);
    var upd = builtinUpdateOf(b);
    return '' +
      '<article class="card bank" data-bank="' + esc(b.id) + '">' +
      '<div class="bank-top">' +
      '<div class="bank-name">' + esc(b.name) + '</div>' +
      (upd
        ? '<button class="tag tag-upd" data-act="updateBank" data-bank="' + esc(b.id) + '" title="用内置题库更新：新增 ' + upd.added + ' 题，更新 ' + upd.updated + ' 题">有更新 +' + upd.added + '</button>'
        : '') +
      (b.subject ? '<span class="tag">' + esc(b.subject) + '</span>' : '') +
      '</div>' +
      '<div class="chips">' + typeChips(c) + '<span class="chip muted">共 ' + c.total + ' 题</span></div>' +
      (b.index && (b.index.chapters || []).length
        ? '<div class="bk-idx">' + esc((b.index.chapters || []).map(function (x) { return x.name; }).slice(0, 2).join(' / ')) +
          ((b.index.chapters || []).length > 2 ? ' 等 ' + b.index.chapters.length + ' 章' : '') +
          ' · ' + (b.index.tags || []).length + ' 个知识点</div>'
        : '') +
      '<div class="bank-meta">错题 ' + wrongN + ' · 收藏 ' + favN + ' · ' + dateText(b.updatedAt) + '</div>' +
      '<div class="bank-last">' +
      (last
        ? '上次练习 ' + dateText(last.at) + ' · 正确率 ' + rateOf(last).toFixed(1) + '%（对 ' + (last.right || 0) + '/' + last.total + '）'
        : '还没练过 · 点「开始练习」开一局') +
      '</div>' +
      '<div class="bank-acts">' +
      '<button class="btn pri" data-act="practice" data-bank="' + esc(b.id) + '">开始练习</button>' +
      (window.TK && TK.savedSession && TK.savedSession(b.id)
        ? '<button class="btn" data-act="resume" data-id="' + esc(b.id) + '">继续上次</button>' : '') +
      (wrongN ? '<button class="btn warn" data-act="wrongQuick" data-bank="' + esc(b.id) + '">错题速刷 ' + wrongN + '</button>' : '') +
      '<button class="btn" data-act="recite" data-bank="' + esc(b.id) + '">背题</button>' +
      '<button class="btn" data-act="exam" data-bank="' + esc(b.id) + '">模拟考</button>' +
      '</div>' +
      '<div class="bank-acts sub">' +
      '<button class="btn ghost sm" data-act="editor" data-bank="' + esc(b.id) + '">编辑题库</button>' +
      '<button class="btn ghost sm" data-act="dlJson" data-bank="' + esc(b.id) + '">JSON</button>' +
      '<button class="btn ghost sm" data-act="dlWord" data-bank="' + esc(b.id) + '">Word</button>' +
      '<button class="btn ghost sm" data-act="bankMenu" data-bank="' + esc(b.id) + '">更多</button>' +
      '</div></article>';
  }

  /* ---------------- 视图：题库 ---------------- */

  VIEWS.home = function () {
    var all = state.banks.slice().sort(function (a, b) {
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
    var q = normName(homeFilter.q);
    var list = all.filter(function (b) {
      if (homeFilter.subject !== '' && (b.subject || '') !== homeFilter.subject) return false;
      return bankHit(b, q);
    });
    var totalQ = all.reduce(function (a, b) { return a + b.questions.length; }, 0);
    var wrongN = Object.keys(state.wrong).reduce(function (a, k) { return a + Object.keys(state.wrong[k] || {}).length; }, 0);
    var rec = C.summarize(state.records);
    var groups = [];
    var gmap = {};
    list.forEach(function (b) {
      var s = b.subject || '';
      if (!gmap[s]) { gmap[s] = { name: s, items: [] }; groups.push(gmap[s]); }
      gmap[s].items.push(b);
    });
    var listHtml = groups.map(function (g) {
      return ((groups.length > 1 || g.name) ? '<div class="group-h"><b>' + esc(g.name || '未分学科') + '</b> <span class="chip muted">' + g.items.length + ' 份</span></div>' : '') +
        g.items.map(bankCard).join('');
    }).join('');
    var biHtml = builtinCards(q);
    var filtering = !!(q || homeFilter.subject);
    var emptyHtml = filtering
      ? emptyBox('没有匹配的题库，换个关键词或学科试试', '<div class="row"><button class="btn ghost sm" data-act="bankSearchClear">清空筛选</button></div>')
      : emptyBox('还没有题库。点上面的「导入 / 新建题库」载入。');
    var searchHtml = all.length
      ? '<div class="bank-search">' +
        '<input id="bankSearch" class="input" type="search" autocomplete="off" placeholder="搜索题库 / 学科 / 章节" value="' + esc(homeFilter.q) + '">' +
        (homeFilter.q ? '<button class="x" data-act="bankSearchClear" title="清空搜索">×</button>' : '') +
        '</div>' + subjectBar()
      : '';
    return '' +
      '<div class="promo">' +
      '<a class="promo-a" href="' + LINKS.site + '" target="_blank" rel="noopener">项目主页</a>' +
      '<a class="promo-a" href="' + LINKS.qq + '" target="_blank" rel="noopener">QQ 群</a>' +
      '<a class="promo-a" href="' + LINKS.repo + '" target="_blank" rel="noopener">GitHub</a>' +
      '<span class="promo-t">题库开源 · 欢迎提题 / 报错</span></div>' +
      '<section class="hero">' +
      '<div class="hero-main"><h1>刷题宝典</h1>' +
      '<p>题库自己传 · 刷题/背题/错题/收藏一体 · 数据只存在这台设备</p></div>' +
      (totalQ ? '<div class="hero-stat"><b>' + totalQ + '</b><span>题</span></div>' : '') +
      '</section>' +
      '<div class="quick">' +
      '<button class="btn pri block" data-act="import"><i class="i-ico">' + ICON.plus + '</i>导入 / 新建题库</button>' +
      (all.length ? '<button class="btn block" data-act="tidy">整理题库</button>' : '') +
      '<button class="btn block" data-act="wrong">错题本 <b>' + wrongN + '</b></button>' +
      '<button class="btn block" data-act="collections">我的分类 <b>' + (state.collections || []).length + '</b></button>' +
      '<button class="btn block" data-act="stats">统计 · 平均 ' + (rec.sessions ? rec.avgScore : '—') + '</button>' +
      '</div>' +
      searchHtml +
      '<div class="list">' + biHtml + listHtml + '</div>' +
      (!list.length && !biHtml
        ? (all.length ? emptyHtml : emptyBox('还没有题库。点上面的「导入 / 新建题库」载入。'))
        : '');
  };

  /* ---------------- 视图：导入 ---------------- */

  VIEWS.import = function () {
    return '' +
      '<h2 class="page-title">导入 / 新建题库</h2>' +
      '<div class="card">' +
      '<h3>① 选文件</h3>' +
      '<p class="hint">支持题库 JSON（本应用的格式，或学习通导出助手导出的 JSON）、纯文本 / Markdown、CSV / TSV 表格。文件名会作为题库名。</p>' +
      '<p class="hint">CSV 表头（可缺省，有表头就按列名认）：题型,题干,选项,答案,解析,分值,章节,知识点；选项用 | 分隔或写 A. … B. …。导入时会自动去掉完全重复的题。</p>' +
      '<input type="file" id="fileIn" accept=".json,.txt,.md,.csv,.zip,.docx,application/json,text/plain" multiple>' +
      '<p class="hint">也可以整包导入：一个 zip 里放同名讲义（.md / .docx）加题库 .json，两个一起进。</p>' +
      '</div>' +
      '<div class="canvas-2col">' +
      '<div class="card">' +
      '<h3>② 粘贴 JSON</h3>' +
      '<textarea id="pasteJson" class="area" rows="6" placeholder=\'{"name":"我的题库","questions":[{"type":"single","stem":"…","options":[{"key":"A","text":"…"}],"answer":["A"]}]}\'></textarea>' +
      '<div class="row"><button class="btn pri" data-act="importJson">解析并导入</button></div>' +
      '</div>' +
      '<div class="card">' +
      '<h3>③ 粘贴题目文本（Word 里直接复制）</h3>' +
      '<p class="hint">认「1.」「（单选题）」「A.」「答案：」「解析：」这些行形态；认不出的会在导入后提示。</p>' +
      '<textarea id="pasteText" class="area" rows="8" placeholder="1.（单选题）极限 lim(x→0) sinx/x =（ ）&#10;A. 0&#10;B. 1&#10;C. ∞&#10;D. 不存在&#10;答案：B&#10;解析：重要极限"></textarea>' +
      '<div class="row"><button class="btn pri" data-act="importText">解析文本</button></div>' +
      '</div>' +
      '</div>' +
      '<div class="card">' +
      '<h3>④ 让大模型把 Word 变成题库</h3>' +
      '<p class="hint">先复制提示词，连同你的 Word 内容一起发给任意大模型，把它回给你的 JSON 贴到上面第 ② 步。</p>' +
      '<div class="row"><button class="btn" data-act="copyPrompt">复制提示词</button>' +
      '<button class="btn ghost" data-act="viewPrompt">查看 / 修改提示词</button></div>' +
      '</div>' +
      '<div class="card">' +
      '<h3>⑤ 新建空题库</h3>' +
      '<p class="hint">建完直接进编辑器一道一道录题。</p>' +
      '<div class="row"><button class="btn" data-act="newBank">新建空题库</button></div>' +
      '</div>';
  };

  /* ---------------- 视图：错题 / 收藏 ---------------- */

  function poolView(kind) {
    var store = kind === 'wrong' ? state.wrong : state.fav;
    var blocks = [];
    state.banks.forEach(function (b) {
      var ids = Object.keys(store[b.id] || {});
      if (!ids.length) return;
      var map = {};
      b.questions.forEach(function (q) { map[q.id] = q; });
      if (kind === 'wrong') {
        ids = C.wrongList(state.wrong, b.id)
          .map(function (x) { return x.id; })
          .filter(function (id) { return !!map[id]; });
      }
      var qs = ids.map(function (id) { return map[id]; }).filter(Boolean);
      if (!qs.length) return;
      blocks.push('' +
        '<div class="card">' +
        '<div class="row between"><div><b>' + esc(b.name) + '</b> <span class="chip muted">' + qs.length + ' 题</span></div>' +
        '<button class="btn pri sm" data-act="poolPractice" data-kind="' + kind + '" data-bank="' + esc(b.id) + '">练这些</button></div>' +
        (function () {
          var pool = C.tagPool(qs);
          if (!pool.list.length) return '<p class="hint">这些题还没标知识点；想按知识点刷，可以先用「编辑题库」补标签。</p>';
          return '<p class="hint">按知识点刷：</p><div class="chips tgp">' + pool.list.slice(0, 12).map(function (x) {
            return '<button class="chip-pick" data-act="poolTag" data-kind="' + kind + '" data-bank="' + esc(b.id) +
              '" data-tag="' + esc(x.tag) + '">' + esc(x.tag) + '<i>' + x.n + '</i></button>';
          }).join('') + (pool.untagged ? '<span class="chip muted">未标 ' + pool.untagged + ' 题</span>' : '') + '</div>';
        })() +
        '<ul class="qbrief">' + qs.map(function (q) {
          var wm = kind === 'wrong' ? (store[b.id] || {})[q.id] : null;
          return '<li><span class="chip t-' + q.type + '">' + C.TYPES[q.type].short + '</span>' +
            '<span class="t">' + C.mixHtml(C.stripTex(q.stem).slice(0, 48)) + '</span>' +
            (wm ? '<span class="chip muted" title="累计答错 ' + (wm.count || 0) + ' 次，已连续答对 ' + (wm.streak || 0) + ' 次">错 ' + (wm.count || 0) + ' 次</span>' : '') +
            '<button class="x" data-act="poolDrop" data-kind="' + kind + '" data-bank="' + esc(b.id) + '" data-qid="' + esc(q.id) + '" title="移出">×</button></li>';
        }).join('') + '</ul></div>');
    });
    var clearN = state.prefs.wrongClearN == null ? 2 : Number(state.prefs.wrongClearN);
    var wrongHint = kind === 'wrong'
      ? '<p class="hint">按错误次数从多到少排；同一道题连续答对 ' + clearN + ' 次会自动移出错题本' + (clearN > 0 ? '' : '（当前设为不移出）') + '，可在「设置」里改。</p>'
      : '';
    return '<h2 class="page-title">' + (kind === 'wrong' ? '错题本' : '收藏夹') + '</h2>' + wrongHint +
      (blocks.length ? blocks.join('') : emptyBox(kind === 'wrong' ? '还没有错题。练习中做错的题会自动进来。' : '还没有收藏。题卡右上角的星标（键盘 F）就是收藏。'));
  }

  VIEWS.wrong = function () { return poolView('wrong'); };
  VIEWS.fav = function () { return poolView('fav'); };

  /* ---------------- 视图：我的分类（收藏题的自建标签） ---------------- */
  VIEWS.collections = function () {
    var cols = Array.isArray(state.collections) ? state.collections : [];
    if (!cols.length) {
      return '<h2 class="page-title">我的分类</h2>' +
        emptyBox('还没有自建分类。在练习页或结果页点「标签」，就能给这道题新建一个分类（比如「易错」「考前必看」）。',
          '<div class="row"><button class="btn ghost sm" data-act="fav">去收藏夹</button></div>');
    }
    var sections = cols.map(function (name) {
      var blocks = [];
      var total = 0;
      state.banks.forEach(function (b) {
        var m = state.marks[b.id] || {};
        var ids = Object.keys(m).filter(function (qid) { return (m[qid] || []).indexOf(name) >= 0; });
        if (!ids.length) return;
        var map = {};
        b.questions.forEach(function (q) { map[q.id] = q; });
        ids = ids.filter(function (id) { return !!map[id]; });
        if (!ids.length) return;
        total += ids.length;
        blocks.push('<div class="row between col-bank"><div><b>' + esc(b.name) + '</b> ' +
          '<span class="chip muted">' + ids.length + ' 题</span></div>' +
          '<button class="btn pri sm" data-act="colPractice" data-col="' + esc(name) + '" data-bank="' + esc(b.id) + '">练这些</button></div>');
      });
      return '<div class="card"><div class="row between"><b class="col-name">#' + esc(name) + '</b>' +
        '<span class="chip muted">' + total + ' 题</span></div>' +
        (blocks.length ? blocks.join('') : '<p class="hint">分类里的题已经不在任何题库里了。</p>') +
        '<div class="row"><button class="btn ghost sm" data-act="colDel" data-col="' + esc(name) + '">删除这个分类</button></div></div>';
    });
    return '<h2 class="page-title">我的分类</h2>' +
      '<p class="hint">给收藏的题打的标签都在这里；同一道题可以进多个分类。</p>' + sections.join('');
  };

  /* ---------------- 视图：文档阅读 ---------------- */

  VIEWS.read = function () {
    if (!window.TikuReader) return '<div class="empty">阅读器脚本没加载（assets/reader.js）</div>';
    return window.TikuReader.page();
  };

  /* ---------------- 视图：统计 ---------------- */

  /* 正确率趋势：答对率 / 得分率两条折线，纯内联 SVG */
  function trendSvg(pts) {
    if (pts.length < 2) return '<p class="hint">至少练两次才会出现趋势图（现在 ' + pts.length + ' 次）。</p>';
    var W = 640, H = 200, padL = 34, padR = 14, padT = 12, padB = 24;
    var iw = W - padL - padR, ih = H - padT - padB;
    var x = function (i) { return padL + iw * i / (pts.length - 1); };
    var y = function (v) { return padT + ih * (1 - Math.max(0, Math.min(100, v)) / 100); };
    var line = function (key) {
      return pts.map(function (p, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p[key]).toFixed(1); }).join(' ');
    };
    var dots = function (key, cls, name) {
      return pts.map(function (p, i) {
        return '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(p[key]).toFixed(1) + '" r="' + (pts.length > 24 ? 1.6 : 3) + '" class="' + cls + '">' +
          '<title>第 ' + (i + 1) + ' 次 · ' + name + ' ' + p[key] + '%（对 ' + p.right + '/' + p.total + '）</title></circle>';
      }).join('');
    };
    var grid = [0, 25, 50, 75, 100].map(function (v) {
      return '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y(v) + '" y2="' + y(v) + '" class="tr-grid"/>' +
        '<text x="' + (padL - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end" class="tr-lbl">' + v + '</text>';
    }).join('');
    return '<div class="trend">' +
      '<div class="row between"><b>正确率趋势（最近 ' + pts.length + ' 次）</b>' +
      '<span class="tr-legend"><i class="tr-dot tr-a"></i>答对率&nbsp;&nbsp;<i class="tr-dot tr-b"></i>得分率</span></div>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" class="trend-svg" role="img" aria-label="正确率趋势折线图">' +
      grid +
      '<path d="' + line('scoreRate') + '" class="tr-line tr-b"/>' +
      '<path d="' + line('rate') + '" class="tr-line tr-a"/>' +
      dots('scoreRate', 'tr-db', '得分率') + dots('rate', 'tr-da', '答对率') +
      '</svg></div>';
  }

  VIEWS.stats = function () {
    var rec = C.summarize(state.records);
    var rows = state.banks.map(function (b) {
      var list = state.records.filter(function (r) { return r.bankId === b.id; });
      var s = C.summarize(list);
      return '<tr><td>' + esc(b.name) + '</td><td>' + s.sessions + '</td><td>' + s.questions + '</td>' +
        '<td>' + (s.sessions ? s.avgScore + ' / ' + (s.max / s.sessions).toFixed(1) : '—') + '</td>' +
        '<td>' + (s.sessions ? s.avgRate + '%' : '—') + '</td>' +
        '<td>' + (s.sessions ? C.fmtDuration(s.avgUsedMs) : '—') + '</td></tr>';
    }).join('');
    var recent = state.records.slice(-20).reverse().map(function (r) {
      var b = bankById(r.bankId);
      return '<tr><td>' + dateText(r.at) + '</td><td>' + esc(b ? b.name : r.bankName || '已删除题库') + '</td>' +
        '<td>' + (r.mode === 'exam' ? '模拟考' : r.mode === 'recite' ? '背题' : '练习') + '</td>' +
        '<td>' + r.total + '</td><td>' + r.score + '/' + r.max + '</td><td>' + C.fmtDuration(r.usedMs) + '</td></tr>';
    }).join('');
    return '' +
      '<h2 class="page-title">学习统计</h2>' +
      '<div class="grid4">' +
      '<div class="kpi"><b>' + rec.sessions + '</b><span>练习次数</span></div>' +
      '<div class="kpi"><b>' + rec.questions + '</b><span>累计题数</span></div>' +
      '<div class="kpi"><b>' + (rec.sessions ? rec.avgScore : '—') + '</b><span>平均分</span></div>' +
      '<div class="kpi"><b>' + (rec.sessions ? rec.avgRate + '%' : '—') + '</b><span>正确率</span></div>' +
      '</div>' +
      '<div class="card">' + trendSvg(C.trendPoints(state.records, 30)) + '</div>' +
      '<div class="card"><div class="row between"><h3>按题库</h3><button class="btn ghost sm" data-act="clearRecords">清空记录</button></div>' +
      (rows ? '<div class="scroll"><table class="tbl"><thead><tr><th>题库</th><th>次数</th><th>题数</th><th>平均分</th><th>正确率</th><th>平均用时</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<p class="hint">还没有练习记录。</p>') + '</div>' +
      '<div class="card"><h3>最近 20 次</h3>' +
      (recent ? '<div class="scroll"><table class="tbl"><thead><tr><th>时间</th><th>题库</th><th>方式</th><th>题数</th><th>得分</th><th>用时</th></tr></thead><tbody>' + recent + '</tbody></table></div>'
        : '<p class="hint">还没有记录。</p>') + '</div>';
  };

  /* ---------------- 视图：设置 ---------------- */

  VIEWS.settings = function () {
    var p = state.prefs;
    var themeBtn = function (v, label) {
      return '<button class="seg' + (p.theme === v ? ' on' : '') + '" data-act="theme" data-v="' + v + '">' + label + '</button>';
    };
    var fontBtn = function (v, label) {
      return '<button class="seg' + (p.font === v ? ' on' : '') + '" data-act="font" data-v="' + v + '">' + label + '</button>';
    };
    return '' +
      '<h2 class="page-title">设置</h2>' +
      '<div class="card"><h3>外观</h3>' +
      '<div class="field"><label>主题</label><div class="segbar">' + themeBtn('auto', '跟随系统') + themeBtn('light', '浅色') + themeBtn('dark', '深色') + '</div></div>' +
      '<div class="field"><label>字号</label><div class="segbar">' + fontBtn('s', '小') + fontBtn('m', '中') + fontBtn('l', '大') + '</div></div>' +
      '</div>' +
      '<div class="card"><h3>答题偏好</h3>' +
      '<div class="field"><label>默认题量（按题型）</label>' +
      C.TYPE_ORDER.map(function (k) {
        return '<div class="inline"><span class="chip t-' + k + '">' + C.TYPES[k].label + '</span>' +
          '<input type="number" min="0" max="999" class="num" data-count="' + k + '" value="' + (p.counts[k] || 0) + '"></div>';
      }).join('') + '</div>' +
      '<div class="field"><label>默认限时（分钟，0 = 不限）</label>' +
      '<input type="number" min="0" max="600" class="num" data-pref="limitMin" value="' + (p.limitMin || 0) + '"></div>' +
      '<div class="field"><label>判分方式</label><div class="segbar">' +
      '<button class="seg' + (p.feedback === 'per' ? ' on' : '') + '" data-act="feedback" data-v="per">边做边判</button>' +
      '<button class="seg' + (p.feedback === 'end' ? ' on' : '') + '" data-act="feedback" data-v="end">交卷后判</button></div></div>' +
      '<div class="field"><label>答对自动下一题</label><label class="switch"><input type="checkbox" data-pref="autoNext"' + (p.autoNext ? ' checked' : '') + '><i></i></label></div>' +
      '<div class="field"><label>错题本：同一题连续答对几次自动移出（0 = 不移出）</label>' +
      '<input type="number" min="0" max="20" class="num" data-pref="wrongClearN" value="' + (p.wrongClearN == null ? 2 : p.wrongClearN) + '"></div>' +
      '<div class="field"><label>答题卡默认展开（关掉后进入练习先折叠，点一下再展开）</label><label class="switch"><input type="checkbox" data-pref="sheetOpen"' + (p.sheetOpen !== false ? ' checked' : '') + '><i></i></label></div>' +
      '<div class="field"><label>答对特效（答对时卡片闪一下并飞出 ✓ 粒子）</label><label class="switch"><input type="checkbox" data-pref="fxCorrect"' + (p.fxCorrect !== false ? ' checked' : '') + '><i></i></label></div>' +
      '<div class="field"><label>连对特效（连续答对 2 题起飘出 Combo 字样）</label><label class="switch"><input type="checkbox" data-pref="fxCombo"' + (p.fxCombo !== false ? ' checked' : '') + '><i></i></label></div>' +
      '</div>' +
      evaluationCard(p) +
      '<div class="card"><h3>数据</h3>' +
      '<p class="hint">题库、记录、错题、收藏全在这台设备的浏览器里，不上传。</p>' +
      '<div class="row wrap">' +
      '<button class="btn" data-act="backup">导出全部数据</button>' +
      '<button class="btn" data-act="restore">从备份恢复</button>' +
      '<button class="btn danger" data-act="wipe">清空所有本地数据</button>' +
      '</div>' +
      '<p class="hint">备份是 JSON，含题库与记录，换设备时导入即可。</p>' +
      '</div>' +
      '<div class="card"><h3>关于</h3>' +
      '<p class="hint">刷题宝典 · 单页静态应用（' + C.SCHEMA + '）<br>' +
      '作者 <a href="https://github.com/XxxGBRCxxX" target="_blank" rel="noopener">XxxGBRCxxX</a> · ' +
      '<a href="https://XxxGBRCxxX.github.io/" target="_blank" rel="noopener">个人主页</a></p>' +
      '<div class="row wrap"><button class="btn ghost" data-act="copyPrompt">复制「Word → 题库」提示词</button>' +
      '<button class="btn ghost" data-act="viewPrompt">题库 JSON 规范</button></div></div>';
  };

  /* 评价等级方案：custom 用 prefs.evalCustom.grades，否则用预设名 */
  function schemeGrades(p) {
    if (p.evalPreset === 'custom' && p.evalCustom && p.evalCustom.grades && p.evalCustom.grades.length) {
      return C.resolveGrades({ grades: p.evalCustom.grades });
    }
    return C.resolveGrades(p.evalPreset || 'default');
  }
  function evaluationCard(p) {
    var cur = p.evalPreset || 'default';
    var btn = function (v, label) {
      return '<button class="seg' + (cur === v ? ' on' : '') + '" data-act="evalPreset" data-v="' + v + '">' + label + '</button>';
    };
    var grades = schemeGrades(p);
    var w = Object.assign({ on: false, accuracy: 60, speed: 20, completion: 20 }, p.evalWeights || {});
    var wSum = (Number(w.accuracy) || 0) + (Number(w.speed) || 0) + (Number(w.completion) || 0);
    var wPct = function (v) { return wSum > 0 ? Math.round((Number(v) || 0) / wSum * 1000) / 10 : 0; };
    var wRow = function (k, label, tip) {
      return '<div class="inline w-row"><span title="' + tip + '">' + label + '</span>' +
        '<input type="number" min="0" max="100" class="num" data-evalw="' + k + '" value="' + (w[k] || 0) + '"' +
        (w.on ? '' : ' disabled') + '><em class="wpc" data-wpc="' + k + '">' + wPct(w[k]) + '%</em></div>';
    };
    return '<div class="card"><h3>评价</h3>' +
      '<p class="hint">结果页与评价图用这套等级方案；可切预设，也可自己改每一档的名称、分数线和评语。</p>' +
      '<div class="field"><label>等级预设</label><div class="segbar">' +
      btn('default', '默认') + btn('phi', 'Phi') + btn('arc', 'Arc') + btn('custom', '自定义') + '</div></div>' +
      '<div class="field"><label>当前档位（得分率 ≥ 下限即评为此档）</label><div class="grade-chips">' +
      grades.map(function (g) {
        return '<span class="grade-chip" style="--gc:' + g.color + '"><b>' + esc(g.grade) + '</b>' + esc(g.name) + '<i>≥' + g.min + '%</i></span>';
      }).join('') + '</div></div>' +
      '<div class="row wrap">' +
      '<button class="btn" data-act="evalEdit">编辑等级…</button>' +
      '<button class="btn ghost" data-act="evalResetPreset">恢复默认预设</button></div>' +
      '<div class="field"><label>自定义评价权重（综合分 = 正确率×占比 + 速度×占比 + 完成率×占比，再按上面的档位评级）</label>' +
      '<label class="switch"><input type="checkbox" data-evalw="on"' + (w.on ? ' checked' : '') + '><i></i></label>' +
      '<div class="weights' + (w.on ? '' : ' off') + '" id="evalWeights">' +
      wRow('accuracy', '正确率', '答对题数 / 总题数') +
      wRow('speed', '速度', '每题 ≤ 15 秒满分，每多 1 秒 -2 分，≥ 65 秒归零') +
      wRow('completion', '完成率', '作答题数（不含未作答）/ 总题数') +
      '<p class="hint">三项按比例自动归一化，不必凑够 100；不开权重时按得分率评级。</p>' +
      '</div></div>' +
      '<p class="hint">默认：S A B C D E · Phi：φ V S A B C F · Arc：EX+ EX AA A B C TrackLost</p>' +
      '</div>';
  }
  function updateWeightsUI(w) {
    var box = document.getElementById('evalWeights');
    if (!box) return;
    box.classList.toggle('off', !w.on);
    var sum = (Number(w.accuracy) || 0) + (Number(w.speed) || 0) + (Number(w.completion) || 0);
    Array.prototype.forEach.call(box.querySelectorAll('input[data-evalw]'), function (inp) {
      inp.disabled = !w.on;
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-wpc]'), function (em) {
      var k = em.getAttribute('data-wpc');
      em.textContent = (sum > 0 ? Math.round((Number(w[k]) || 0) / sum * 1000) / 10 : 0) + '%';
    });
  }

  /* ---------------- 提示词 ---------------- */

  var PROMPT_DEFAULT = [
    '你是题库整理助手。下面是课程复习资料（Word 里的题目或知识点），请整理成题库 JSON。',
    '',
    '只输出 JSON，不要解释，不要 Markdown 代码围栏。结构如下：',
    '{"name":"题库名","subject":"科目","questions":[',
    ' {"type":"single","stem":"题干","options":[{"key":"A","text":"选项A"}],"answer":["A"],"analysis":"解析","score":2,"tags":["章节"]},',
    ' {"type":"multiple","options":[…],"answer":["A","C"],"partial":"1/4"},',
    ' {"type":"judge","answer":"对"},',
    ' {"type":"blank","blanks":[["答案1","同义答案"],["答案2"]],"answer":["答案1","答案2"]},',
    ' {"type":"short","answer":["要点1","要点2"]}',
    ']}',
    '',
    '规则：',
    '1. type 只能是 single / multiple / judge / blank / short。',
    '2. answer：单选用 ["A"]，多选用 ["A","C"]，判断用 "对" 或 "错"，填空/简答用字符串数组并按空顺序排列。',
    '3. 多选题若允许少选给分，加 "partial":"1/4"（表示每选对一个正确项得总分 1/4）。',
    '4. 数学公式用纯文本写法（如 lim(x→0) sinx/x、∫₀¹），不要用 LaTeX 图片；确有必要可加 "latex":["源码"]。',
    '5. 题干不要带题号，选项 key 从 A 开始；答案与解析能读到才写，读不到就留空，不要编。',
    '6. 表格题把表格转成文字题干。题干、选项、解析里可以带图片，用 Markdown 写法 ![图](https://图片地址)。',
    '',
    '下面是资料：'
  ].join('\n');

  function promptText() {
    return localStorage.getItem('tiku.prompt') || PROMPT_DEFAULT;
  }

  /* ---------------- 弹窗 ---------------- */

  function modal(title, bodyHtml, footHtml) {
    closeModal();
    var wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.id = 'modalWrap';
    wrap.innerHTML = '<div class="modal"><header><h3>' + esc(title) + '</h3>' +
      '<button class="x" data-act="closeModal">×</button></header>' +
      '<div class="modal-body">' + bodyHtml + '</div>' +
      (footHtml ? '<footer>' + footHtml + '</footer>' : '') + '</div>';
    document.body.appendChild(wrap);
    return wrap;
  }
  function closeModal() {
    var w = $('#modalWrap');
    if (w) w.remove();
  }
  function confirmBox(title, text, okLabel, onOk) {
    modal(title, '<p>' + esc(text) + '</p>',
      '<button class="btn ghost" data-act="closeModal">取消</button>' +
      '<button class="btn danger" id="okBtn">' + esc(okLabel || '确定') + '</button>');
    $('#okBtn').onclick = function () { closeModal(); onOk(); };
  }
  function promptBox(title, label, value, onOk) {
    modal(title, '<div class="field"><label>' + esc(label) + '</label>' +
      '<input type="text" id="pbIn" class="input" value="' + esc(value || '') + '"></div>',
      '<button class="btn ghost" data-act="closeModal">取消</button><button class="btn pri" id="pbOk">确定</button>');
    var inp = $('#pbIn');
    inp.focus(); inp.select();
    var go = function () { var v = inp.value.trim(); if (!v) return inp.focus(); closeModal(); onOk(v); };
    $('#pbOk').onclick = go;
    inp.onkeydown = function (e) { if (e.key === 'Enter') go(); };
  }

  /* ---------------- 题库操作 ---------------- */

  function addBank(bank) {
    var i = bankIndexOf(bank.id);
    if (i >= 0) state.banks[i] = bank; else state.banks.unshift(bank);
    state.lastBank = bank.id;
    save(true);
  }

  /* 本机题库里与内置题库重复的旧版本：名字主干相同，或同一学科但题更少 */
  /* 手动「整理题库」与启动自动清理用的是同一套判据（bank-core.js 的 legacyBanks）：
     不再按「科目相同 + 题数不超过内置」乱认，那样会把自编的数学小测也当成旧版。 */
  function tidyPlan() {
    return legacyPlan();
  }
  var tidyPending = [];

  /* 启动时自动清理的旧版残留：判定在 bank-core.js 的 legacyBanks 里（示例题库 / 已下线的旧内置名 / 题目与内置 90% 以上重复） */
  function legacyPlan() {
    return C.legacyBanks(state.banks, window.TIKU_BUILTIN || {});
  }

  /* 按 plan 删题库，同时清掉它的错题 / 收藏 / 暂存的练习进度（练习统计记录保留） */
  function purgeBanks(plan) {
    var gone = 0, removed = {};
    (plan || []).forEach(function (x) {
      var i = state.banks.findIndex(function (b) { return b.id === x.id; });
      if (i < 0) return;
      state.banks.splice(i, 1);
      delete state.wrong[x.id];
      delete state.fav[x.id];
      removed[x.id] = 1;
      if (TK.dropSession) TK.dropSession(x.id);
      gone++;
    });
    if (removed[state.lastBank]) state.lastBank = '';
    return gone;
  }

  function importBank(raw, fallbackName) {
    var bank;
    try {
      bank = C.normalizeBank(raw, fallbackName);
    } catch (e) {
      toast('题库格式不对：' + e.message, 'err');
      return null;
    }
    /* 同一份题库里重复的题只留一条（题干+题型+选项+答案完全相同），并告诉用户去掉了多少 */
    var dd = C.dedupeReport(bank.questions);
    var dupN = dd.removed;
    if (dupN) {
      bank.questions = dd.list;
      bank.counts = C.countTypes(bank.questions);
      bank.index = C.buildIndex(bank.questions);
    }
    if (!bank.questions.length) {
      toast('这份数据里没有题目', 'err');
      return null;
    }
    var same = state.banks.filter(function (b) { return normName(b.name) === normName(bank.name); })[0];
    if (same) {
      /* 同名题库一律走「更新合并」：新版题顶替旧题、保留本机自加的题，错题/收藏/记录不动 */
      var ur = C.updateBank(same, bank);
      ur.bank.id = same.id;
      ur.bank.createdAt = same.createdAt;
      addBank(ur.bank);
      if (ur.added || ur.updated) toast('已更新「' + ur.bank.name + '」：新增 ' + ur.added + ' 题，更新 ' + ur.updated + ' 题' + (ur.kept ? '，保留本机 ' + ur.kept + ' 题' : '') + (dupN ? '，去掉重复 ' + dupN + ' 题' : ''));
      else toast('「' + ur.bank.name + '」已是最新，共 ' + ur.total + ' 题' + (dupN ? '（已去掉重复 ' + dupN + ' 题）' : ''));
      return ur.bank;
    }
    addBank(bank);
    toast('已导入「' + bank.name + '」' + bank.questions.length + ' 题' + (dupN ? '（去掉重复 ' + dupN + ' 题）' : ''));
    return bank;
  }

  function importFile(file) {
    var base = file.name.replace(/\.[^.]+$/, '');
    /* .docx：先看像不像题库（两处以上「答案：」），是就当题库导，不是就当讲义 */
    if (/\.docx$/i.test(file.name)) {
      if (!window.TikuDocx) { toast('Word 解析模块没加载', 'err'); return; }
      var frd = new FileReader();
      frd.onload = function () {
        window.TikuDocx.read(new Uint8Array(frd.result)).then(function (blocks) {
          var text = blocks.map(function (b) { return b.text; }).join('\n');
          var hits = (text.match(/答案\s*[:：]/g) || []).length;
          var t = hits >= 2 ? C.parseText(text, base) : { questions: [] };
          if (t.questions.length >= 2) {
            var nb = importBank({ name: base, questions: t.questions }, base);
            if (nb) nav('home');
            return;
          }
          nav('read');
          if (window.TikuReader && window.TikuReader.importBundle) window.TikuReader.importBundle(file);
          toast('这份 Word 更像讲义，已按文档导入');
        }).catch(function (e) { toast('Word 读不了：' + (e.message || e), 'err'); });
      };
      frd.onerror = function () { toast('文件读不出来', 'err'); };
      frd.readAsArrayBuffer(file);
      return;
    }
    /* 课程包：.md/.docx 讲义 + 题库 .json 打成一个 zip */
    if (/\.zip$/i.test(file.name)) {
      if (!window.TikuReader || !window.TikuReader.importBundle) { toast('阅读模块没加载', 'err'); return; }
      nav('read');
      window.TikuReader.importBundle(file);
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var text = String(reader.result || '');
      var bank = null;
      if (/\.json$/i.test(file.name)) {
        try {
          bank = importBank(C.parseJSONLoose(text), base);
        } catch (e) {
          var parsed = C.parseText(text, base);
          bank = parsed.questions.length ? importBank({ name: base, questions: parsed.questions }, base) : null;
          if (!bank) toast(file.name + '：' + e.message, 'err');
        }
      } else if (/\.(csv|tsv)$/i.test(file.name)) {
        var cr = C.parseCSV(text, base);
        if (!cr.questions.length) { toast(file.name + '：' + (cr.warnings[0] || '没识别出题目'), 'err'); return; }
        bank = importBank({ name: base, questions: cr.questions }, base);
        if (cr.warnings.length) toast('CSV：' + cr.warnings.join('；'));
        else toast('CSV 识别 ' + cr.questions.length + ' 题');
      } else {
        var t = C.parseText(text, base);
        if (!t.questions.length) { toast(file.name + '：' + (t.warnings[0] || '没识别出题目'), 'err'); return; }
        bank = importBank({ name: base, questions: t.questions }, base);
        if (t.warnings.length) toast(t.warnings.join('；'), 'warn');
      }
      if (bank) nav('home');
    };
    reader.readAsText(file);
  }

  function exportBankJSON(b) {
    var out = {
      schema: C.SCHEMA, name: b.name, subject: b.subject, description: b.description,
      version: b.version || 1, updatedAt: b.updatedAt,
      questions: b.questions.map(C.toPlain)
    };
    downloadText(safeName(b.name) + '.json', JSON.stringify(out, null, 2));
  }

  function safeName(s) {
    return String(s || '题库').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 60);
  }

  /* ---------------- 事件 ---------------- */

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t) {
      if (e.target.id === 'modalWrap') closeModal();
      return;
    }
    var act = t.getAttribute('data-act');
    var bankId = t.getAttribute('data-bank') || '';

    switch (act) {
      case 'import': nav('import'); break;
      case 'home': nav('home'); break;
      case 'wrong': nav('wrong'); break;
      case 'fav': nav('fav'); break;
      case 'collections': nav('collections'); break;
      case 'colPractice': {
        var cn = t.getAttribute('data-col') || '';
        var cbid = bankId;
        var cb = state.banks.filter(function (x) { return x.id === cbid; })[0];
        if (!cb) break;
        var cm = state.marks[cbid] || {};
        var cids = Object.keys(cm).filter(function (qid) {
          return (cm[qid] || []).indexOf(cn) >= 0 && cb.questions.some(function (q) { return q.id === qid; });
        });
        if (!cids.length) { toast('这个分类里没有可练的题', 'err'); break; }
        TK.startSession({ bankId: cbid, ids: cids, mode: 'practice', feedback: state.prefs.feedback || 'per', order: 'seq' });
        break;
      }
      case 'colDel': {
        var dn = t.getAttribute('data-col') || '';
        confirmBox('删除分类「' + dn + '」', '只删这个分类标签，题目本身和收藏都还在。', '删除', function () {
          state.collections = (state.collections || []).filter(function (x) { return x !== dn; });
          state.banks.forEach(function (b) {
            var m = state.marks[b.id] || {};
            Object.keys(m).forEach(function (qid) {
              m[qid] = (m[qid] || []).filter(function (x) { return x !== dn; });
              if (!m[qid].length) delete m[qid];
            });
          });
          save(true); render(); toast('分类已删除');
        });
        break;
      }
      case 'stats': nav('stats'); break;
      case 'settings': nav('settings'); break;
      case 'closeModal': closeModal(); break;
      case 'subjFilter':
        homeFilter.subject = t.getAttribute('data-v') || '';
        render();
        break;
      case 'bankSearchClear':
        homeFilter.q = '';
        homeFilter.subject = '';
        render();
        break;
      case 'loadBuiltin':
        (function () {
          var id = t.getAttribute('data-id');
          var raw = (window.TIKU_BUILTIN || {})[id];
          if (!raw) { toast('这份内置题库没打包进来', 'err'); return; }
          var b = importBank(JSON.parse(JSON.stringify(raw)), id);
          if (b) nav('home');
        })();
        break;
      case 'startBuiltin':
        (function () {
          var bid = t.getAttribute('data-id');
          var mode = t.getAttribute('data-mode') || 'practice';
          var raw = (window.TIKU_BUILTIN || {})[bid];
          if (!raw) { toast('这份内置题库没打包进来', 'err'); return; }
          var b = importBank(JSON.parse(JSON.stringify(raw)), bid);
          if (b) TK.startConfig(mode, b.id);
        })();
        break;
      case 'newBank':
        promptBox('新建题库', '题库名称', '新题库', function (name) {
          var b = C.normalizeBank({ name: name, questions: [] }, name);
          addBank(b);
          nav('editor', { bankId: b.id });
        });
        break;
      case 'importJson':
        try {
          var raw = C.parseJSONLoose($('#pasteJson').value);
          var b = importBank(raw, '粘贴导入');
          if (b) nav('home');
        } catch (err) { toast(err.message, 'err'); }
        break;
      case 'importText': {
        var txt = $('#pasteText').value;
        if (!txt.trim()) { toast('先把题目文本贴进来', 'err'); break; }
        var r = C.parseText(txt, '文本导入');
        if (!r.questions.length) { toast(r.warnings[0] || '没识别出题目', 'err'); break; }
        var nb = importBank({ name: '文本导入 ' + dateText(nowISO()), questions: r.questions }, '文本导入');
        if (nb) { toast('识别 ' + r.questions.length + ' 题' + (r.warnings.length ? '；' + r.warnings.join('；') : '')); nav('home'); }
        break;
      }
      case 'copyPrompt':
        copyText(promptText(), '提示词已复制，粘给大模型即可');
        break;
      case 'viewPrompt':
        modal('题库 JSON 规范 / 提示词',
          '<p class="hint">改完会存在本机，下次「复制提示词」用的就是改后的版本。</p>' +
          '<textarea id="promptArea" class="area" rows="14">' + esc(promptText()) + '</textarea>',
          '<button class="btn ghost" data-act="resetPrompt">恢复默认</button>' +
          '<button class="btn pri" id="savePrompt">保存</button>');
        $('#savePrompt').onclick = function () {
          localStorage.setItem('tiku.prompt', $('#promptArea').value);
          closeModal(); toast('已保存');
        };
        break;
      case 'resetPrompt':
        localStorage.removeItem('tiku.prompt');
        $('#promptArea').value = PROMPT_DEFAULT;
        toast('已恢复默认');
        break;
      case 'bankMenu': {
        var bk = bankById(bankId);
        if (!bk) break;
        var bupd = builtinUpdateOf(bk);
        modal(bk.name,
          '<div class="menu">' +
          '<button class="btn block pri" data-act="updateBank" data-bank="' + esc(bk.id) + '">' +
          (bupd ? '从内置题库更新（新增 ' + bupd.added + ' 题，更新 ' + bupd.updated + ' 题）' : '从内置题库更新（已是最新）') + '</button>' +
          '<button class="btn block" data-act="bankImport" data-bank="' + esc(bk.id) + '">导入新题更新（JSON 合并）</button>' +
          '<button class="btn block" data-act="renameBank" data-bank="' + esc(bk.id) + '">重命名</button>' +
          '<button class="btn block" data-act="exportBank" data-bank="' + esc(bk.id) + '">导出题库 JSON</button>' +
          '<button class="btn block" data-act="exportDocx" data-bank="' + esc(bk.id) + '">导出 Word（.docx）</button>' +
          '<button class="btn block" data-act="exportTxt" data-bank="' + esc(bk.id) + '">导出可粘贴文本</button>' +
          '<button class="btn block" data-act="dupBank" data-bank="' + esc(bk.id) + '">复制一份</button>' +
          '<button class="btn block" data-act="bankCheck" data-bank="' + esc(bk.id) + '">题库体检（查缺答案 / 选项对不上）</button>' +
          '<button class="btn block danger" data-act="delBank" data-bank="' + esc(bk.id) + '">删除题库</button>' +
          '</div>');
        break;
      }
      case 'updateBank': {
        var bu = bankById(bankId);
        if (!bu) break;
        var hitU = builtinRawFor(bu);
        if (!hitU) { toast('内置题库里没有同名的「' + bu.name + '」，可以用「导入新题更新」自己合并', 'warn'); break; }
        var srcU = builtinNormalized(hitU.id, hitU.raw);
        var preU = C.updateBank(bu, srcU);
        if (!preU.added && !preU.updated) { closeModal(); toast('这份题库已经是最新版'); break; }
        confirmBox('更新题库',
          '用内置「' + hitU.raw.name + '」更新本机这份题库：新增 ' + preU.added + ' 题，更新 ' + preU.updated + ' 题' +
          (preU.kept ? '，保留本机自加的 ' + preU.kept + ' 题' : '') +
          '，更新后共 ' + preU.total + ' 题。错题本、收藏和练习记录不受影响。',
          '更新', function () {
            var cur = bankById(bankId) || bu;
            var ur = C.updateBank(cur, srcU);
            var i = bankIndexOf(cur.id);
            if (i >= 0) state.banks[i] = ur.bank;
            touchBank(ur.bank);
            save(true); render();
            toast('已更新：新增 ' + ur.added + ' 题，更新 ' + ur.updated + ' 题' + (ur.kept ? '，保留本机 ' + ur.kept + ' 题' : ''));
          });
        break;
      }
      case 'bankImport': {
        var bc = bankById(bankId);
        if (!bc) break;
        closeModal();
        var fin = document.createElement('input');
        fin.type = 'file'; fin.accept = '.json,application/json';
        fin.onchange = function () {
          var f = fin.files[0]; if (!f) return;
          var rd = new FileReader();
          rd.onload = function () {
            try {
              var data = C.parseJSONLoose(String(rd.result || ''));
              if (Array.isArray(data)) data = { questions: data };
              if (!data || !Array.isArray(data.questions)) throw new Error('JSON 里没有 questions 数组');
              data.name = bc.name;
              var nb = importBank(data, bc.name);
              if (nb) { render(); }
            } catch (err) { toast('更新失败：' + err.message, 'err'); }
          };
          rd.onerror = function () { toast('文件读不出来', 'err'); };
          rd.readAsText(f);
        };
        fin.click();
        break;
      }
      case 'renameBank': {
        var b0 = bankById(bankId);
        if (!b0) break;
        promptBox('重命名', '题库名称', b0.name, function (v) {
          b0.name = v; touchBank(b0); save(true); render(); toast('已改名');
        });
        break;
      }
      case 'tidy': {
        tidyPending = tidyPlan();
        if (!tidyPending.length) { toast('本机题库里没有认出的旧版残留'); break; }
        var rows = tidyPending.map(function (x) {
          return '<li><b>' + esc(x.name) + '</b>（' + x.n + ' 题）<span class="muted">' + (x.into ? '→ 用内置的「' + esc(x.into) + '」' : '→ 可直接删掉') + '</span></li>';
        }).join('');
        TK.modal('整理题库',
          '<p class="hint">下面 ' + tidyPending.length + ' 份是本机里认出的旧版题库残留（示例题库 / 已下线的旧版 / 和内置题库重复的裁剪件）。删掉的只是题库本身与它的错题、收藏和暂存进度，练习统计还留着。</p>' +
          '<ul class="tidy-list">' + rows + '</ul>',
          '<button class="btn ghost" data-act="closeModal">取消</button>' +
          '<button class="btn warn" data-act="tidyGo">删掉这 ' + tidyPending.length + ' 份</button>');
        break;
      }
      case 'tidyGo': {
        var gone = purgeBanks(tidyPending);
        tidyPending = [];
        save(true); TK.closeModal(); nav('home');
        toast('清掉 ' + gone + ' 份旧题库');
        break;
      }
      case 'delBank':
        confirmBox('删除题库', '会同时删掉它的错题与收藏记录，题目本身删了就找不回来。', '删除', function () {
          var i = bankIndexOf(bankId);
          if (i >= 0) state.banks.splice(i, 1);
          delete state.wrong[bankId];
          delete state.fav[bankId];
          save(true); nav('home'); toast('已删除');
        });
        break;
      case 'dupBank': {
        var b1 = bankById(bankId);
        if (!b1) break;
        var copy = C.normalizeBank(JSON.parse(JSON.stringify({
          name: b1.name + ' 副本', subject: b1.subject, questions: b1.questions
        })), b1.name + ' 副本');
        copy.id = uid('bank');
        addBank(copy);
        nav('home'); toast('已复制');
        break;
      }
      case 'exportBank': {
        var b2 = bankById(bankId);
        if (b2) { exportBankJSON(b2); closeModal(); toast('已导出 JSON'); }
        break;
      }
      case 'bankCheck': {
        var bck = bankById(bankId);
        if (!bck) break;
        var r = C.validateBank(bck);
        var line = function (x) { return '<li>' + C.mixHtml(String(x)) + '</li>'; };
        modal('题库体检 · ' + bck.name,
          '<p class="hint">共 ' + r.stats.total + ' 题 · 打了知识点的 ' + r.stats.tagged + ' 题 · 章节 ' + r.stats.chapters + ' 个</p>' +
          (r.ok ? '<p><b>没有发现会算错分的问题。</b></p>' : '<p><b>有 ' + r.errors.length + ' 处必须先改（不改会算错或导不出去）：</b></p><ul class="qbrief">' + r.errors.slice(0, 40).map(line).join('') + '</ul>' +
            (r.errors.length > 40 ? '<p class="hint">还有 ' + (r.errors.length - 40) + ' 条没列出来，改完再体检一次。</p>' : '')) +
          (r.warnings.length ? '<p><b>提醒 ' + r.warnings.length + ' 处（不影响算分，但建议顺手改）：</b></p><ul class="qbrief">' + r.warnings.slice(0, 20).map(line).join('') + '</ul>' : ''));
        break;
      }
      case 'exportDocx': {
        var b3 = bankById(bankId);
        if (b3) { TK.exportDocx(b3); closeModal(); }
        break;
      }
      case 'exportTxt': {
        var b4 = bankById(bankId);
        if (b4) { downloadText(safeName(b4.name) + '.txt', TK.bankToText(b4), 'text/plain;charset=utf-8'); closeModal(); }
        break;
      }
      case 'dlJson': {
        var bj = bankById(bankId);
        if (bj) { exportBankJSON(bj); toast('已下载 ' + TK.safeName(bj.name) + '.json'); }
        break;
      }
      case 'dlWord': {
        var bw = bankById(bankId);
        if (bw) TK.exportDocx(bw);
        break;
      }
      case 'dlBiJson': {
        var biId = t.getAttribute('data-id');
        var bbi = (window.TIKU_BUILTIN || {})[biId];
        if (bbi) { exportBankJSON(bbi); toast('已下载 ' + TK.safeName(bbi.name) + '.json'); }
        break;
      }
      case 'dlBiWord': {
        var biId2 = t.getAttribute('data-id');
        var bbi2 = (window.TIKU_BUILTIN || {})[biId2];
        if (bbi2) TK.exportDocx(bbi2);
        break;
      }
      case 'practice':
      case 'recite':
      case 'exam':
        TK.startConfig(act, bankId);
        break;
      case 'poolPractice': {
        var kind = t.getAttribute('data-kind');
        var store = kind === 'wrong' ? state.wrong : state.fav;
        var ids = Object.keys(store[bankId] || {});
        TK.startSession({ bankId: bankId, ids: ids, mode: 'practice', feedback: 'per', limitMin: 0 });
        break;
      }
      case 'wrongQuick': {
        var idsW = Object.keys(state.wrong[bankId] || {});
        if (!idsW.length) { toast('这个题库还没有错题'); break; }
        TK.startSession({ bankId: bankId, ids: idsW, mode: 'practice', feedback: 'per', limitMin: 0 });
        break;
      }
      case 'poolTag': {
        var poolKind = t.getAttribute('data-kind');
        var tag = t.getAttribute('data-tag');
        var poolStore = poolKind === 'wrong' ? state.wrong : state.fav;
        var bq = bankById(bankId);
        if (!bq) break;
        var only = Object.keys(poolStore[bankId] || {});
        var picked = bq.questions.filter(function (q) {
          return only.indexOf(q.id) >= 0 && Array.isArray(q.tags) && q.tags.indexOf(tag) >= 0;
        }).map(function (q) { return q.id; });
        if (!picked.length) { toast('这个知识点下没有题了'); break; }
        TK.startSession({ bankId: bankId, ids: picked, mode: 'practice', feedback: 'per', limitMin: 0 });
        break;
      }
      case 'poolDrop': {
        var k2 = t.getAttribute('data-kind');
        var st = k2 === 'wrong' ? state.wrong : state.fav;
        var qid = t.getAttribute('data-qid');
        if (st[bankId]) { delete st[bankId][qid]; save(true); render(); }
        break;
      }
      case 'clearRecords':
        confirmBox('清空练习记录', '只清统计，不动题库与错题。', '清空', function () {
          state.records = []; save(true); render(); toast('已清空记录');
        });
        break;
      case 'theme':
        state.prefs.theme = t.getAttribute('data-v'); save(true); applyTheme(); render();
        break;
      case 'font':
        state.prefs.font = t.getAttribute('data-v'); save(true); applyTheme(); render();
        break;
      case 'feedback':
        state.prefs.feedback = t.getAttribute('data-v'); save(true); render();
        break;
      case 'evalPreset': {
        var pv = t.getAttribute('data-v');
        if (pv === 'custom') {
          if (!state.prefs.evalCustom || !state.prefs.evalCustom.grades || !state.prefs.evalCustom.grades.length) {
            state.prefs.evalCustom = { grades: schemeGrades(state.prefs).map(function (g) { return Object.assign({}, g); }) };
          }
          state.prefs.evalPreset = 'custom';
        } else if (pv === 'phi' || pv === 'arc') {
          state.prefs.evalPreset = pv;
        } else {
          state.prefs.evalPreset = 'default';
        }
        save(true); render();
        break;
      }
      case 'evalResetPreset':
        state.prefs.evalPreset = 'default';
        state.prefs.evalCustom = null;
        save(true); render(); toast('已恢复默认等级方案');
        break;
      case 'backup': {
        var dump = {
          kind: 'tiku.backup', at: nowISO(), state: state
        };
        downloadText('刷题宝典-备份-' + dateText(nowISO()).replace(/[: ]/g, '') + '.json', JSON.stringify(dump, null, 2));
        toast('备份已下载');
        break;
      }
      case 'restore': {
        var inp = document.createElement('input');
        inp.type = 'file'; inp.accept = '.json,application/json';
        inp.onchange = function () {
          var f = inp.files[0]; if (!f) return;
          var rd = new FileReader();
          rd.onload = function () {
            try {
              var o = JSON.parse(String(rd.result));
              var st = o.state || o;
              if (!Array.isArray(st.banks)) throw new Error('不是备份文件');
              confirmBox('恢复备份', '会覆盖当前题库与记录（共 ' + st.banks.length + ' 个题库）。', '覆盖', function () {
                state = Object.assign(blankState(), st);
                state.prefs = Object.assign(blankState().prefs, st.prefs || {});
                state.banks = state.banks.map(function (b) { return C.normalizeBank(b, b.name); });
                save(true); applyTheme(); nav('home'); toast('已恢复');
              });
            } catch (e) { toast('恢复失败：' + e.message, 'err'); }
          };
          rd.readAsText(f);
        };
        inp.click();
        break;
      }
      case 'wipe':
        confirmBox('清空所有本地数据', '题库、错题、收藏、记录全部删除，不可撤销。建议先导出备份。', '全部清空', function () {
          localStorage.removeItem(KEY);
          state = load(); save(true); applyTheme(); nav('home'); toast('已清空');
        });
        break;
      case 'editor':
        nav('editor', { bankId: bankId });
        break;
    }
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'fileIn') {
      var files = Array.prototype.slice.call(t.files || []);
      files.forEach(importFile);
      t.value = '';
      return;
    }
    if (t.hasAttribute && t.hasAttribute('data-count')) {
      state.prefs.counts[t.getAttribute('data-count')] = Math.max(0, Math.min(999, Number(t.value) || 0));
      save();
      return;
    }
    if (t.hasAttribute && t.hasAttribute('data-pref')) {
      var k = t.getAttribute('data-pref');
      state.prefs[k] = t.type === 'checkbox' ? t.checked : Math.max(0, Number(t.value) || 0);
      save();
      return;
    }
    if (t.hasAttribute && t.hasAttribute('data-evalw')) {
      var wk = t.getAttribute('data-evalw');
      var ww = Object.assign({ on: false, accuracy: 60, speed: 20, completion: 20 }, state.prefs.evalWeights || {});
      if (wk === 'on') ww.on = t.checked;
      else ww[wk] = Math.max(0, Math.min(100, Number(t.value) || 0));
      state.prefs.evalWeights = ww;
      save();
      updateWeightsUI(ww);
      return;
    }
  });

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t && t.id === 'bankSearch') {
      homeFilter.q = t.value || '';
      focusBankSearch = true;
      render();
    }
    if (t && t.hasAttribute && t.hasAttribute('data-evalw') && t.getAttribute('data-evalw') !== 'on') {
      var wk2 = t.getAttribute('data-evalw');
      var ww2 = Object.assign({ on: false, accuracy: 60, speed: 20, completion: 20 }, state.prefs.evalWeights || {});
      ww2[wk2] = Math.max(0, Math.min(100, Number(t.value) || 0));
      state.prefs.evalWeights = ww2;
      save();
      updateWeightsUI(ww2);
    }
  });

  /* ---------------- 启动 ---------------- */

  state = load();
  /* 历史遗留的旧版 / 示例题库会在首页多出一张旧卡：启动时按内容认出来直接清掉（判定在 bank-core.js 的 legacyBanks） */
  var legacy = legacyPlan();
  var legacyN = legacy.length ? purgeBanks(legacy) : 0;
  if (legacyN) save(true);
  applyTheme();
  TK.state = function () { return state; };
  TK.save = save;
  TK.render = render;
  TK.nav = nav;
  TK.route = function () { return route; };
  TK.modal = modal;
  TK.closeModal = closeModal;
  TK.toast = toast;
  TK.confirmBox = confirmBox;
  TK.promptBox = promptBox;
  TK.bankById = bankById;
  TK.touchBank = touchBank;
  TK.esc = esc;
  TK.downloadText = downloadText;
  TK.download = download;
  TK.copyText = copyText;
  TK.now = function () { return new Date().toISOString(); };
  TK.dateText = dateText;
  TK.safeName = safeName;
  TK.VIEWS = VIEWS;
  TK.promptText = promptText;
  TK.uid = uid;
  TK.ICON = ICON;
  TK.importBank = importBank;
  TK.addBank = addBank;

  var h = (location.hash || '').replace(/^#\//, '');
  if (h && VIEWS[h]) route.view = h;
  render();
  if (legacyN) toast('已自动清理 ' + legacyN + ' 份旧版题库');

  window.addEventListener('hashchange', function () {
    var v = (location.hash || '').replace(/^#\//, '');
    if (v && VIEWS[v] && v !== route.view) { route.view = v; render(); }
  });

  /* 底部标签栏 */
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('.tab') : null;
    if (!t) return;
    var v = t.getAttribute('data-tab');
    if (v && VIEWS[v] && route.view !== v) nav(v);
  });
})();
